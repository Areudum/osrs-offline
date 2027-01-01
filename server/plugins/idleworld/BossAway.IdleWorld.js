"use strict";

/**
 * Idling a boss while away (Idle World, custom). A boss run carries on by the combat maths, like
 * Slayer while away, and pays for itself in supplies worked out from your setup
 * (data/boss-supplies.json, hand-written):
 * - kills: your accuracy and max hit against the boss (SlayerAway.estimate), with your mastery
 *   damage and variant, plus the boss's respawn and looting time and a bank trip every few kills;
 * - prayer: the protection prayer the boss needs and the best offensive prayer you can use, whose
 *   damage the fight counts (FightBoosts.IdleWorld.js), only while the boss is alive, drained against 60 + 2 x your prayer bonus, restored by prayer potions or super
 *   restores (7 or 8 + a quarter of your Prayer level a dose);
 * - food: the damage you can't pray against (dragonfire splash, acid, specials), all of its hits
 *   when you have no protection, less what Hitpoints regenerate;
 * - potions by how long a dose lasts while fighting: the antifire or anti-venom a boss needs (it
 *   can't be idled without them) and the boosting potions you carry;
 * - ammo, runes and charges per attack, as live pays them (AwaySupplies.IdleWorld.js: Ava's devices
 *   and the Ranging cape by live's own recovery, rune and charge saving on average).
 * Each fight (each member of a set) is fought in the worn gear or the fastest switch the inventory
 * holds (GearSwitch.IdleWorld.js): its offensive prayer, boosting potion, ammo and runes are that
 * loadout's.
 * Supplies come from the inventory first, then the bank. When the first runs out the run stops
 * safely and says which, when and after how many kills. Two mastery stars use 10% fewer.
 *
 * A set boss (`set` in data/boss-supplies.json: Barrows, the six brothers on their mounds) has a
 * set of monsters for one kill: its run carries the first member's id (`setOf`), its kill time is
 * each member's fight added up with a walk to each, its prayer and food are each member's (its own
 * protection prayer) added up, and its loot and kill count come from its plugin (`rollEvent`,
 * `countEvent`): one set is one kill.
 *
 * Kill-time medals (Medals.IdleWorld.js) set the share of that kill speed a run gets: 60% with no
 * medal, 80/100/120% with bronze/silver/gold (`fight.speed`); food and ammo per kill don't change,
 * prayer and potions go by the time it takes.
 *
 * Hook for anything that cuts supplies (relics): "idle-boss:supplies" { player, npcId, boss, fight,
 * supplies } is emitted once per estimate before the cuts are applied; lower
 * supplies.factors.{food, prayer, potions, ammo, runes} (1 = full use; the relics subtract their cut
 * from the stars', so cuts add), add to supplies.prayerRestore (prayer points a kill restores
 * without potions: Divine Restoration) and drop `missing` needs. Before a supply would run out,
 * "idle-boss:restock" { player, pool: { key, label, itemId, perUnit }, missing, bought } may buy more
 * into the bank (Auto-Restock); bank trips take `bankTripFactor` of their time (Packrat).
 *
 * A team (the companion, plugins/companion): "idle-boss:companion" { player, npcId, boss, without }
 * -> team asks who fights beside you; `estimate`'s `team` option gives one (null: nobody).
 * A team is { fight(own, npcId, override, damage, hitpoints) -> how a fight of theirs goes (Fight.Companion.js),
 * lootTicks (saved after a kill), trip (a companion farming alone: no medal speed, no relics) }.
 * `fight.companion` then holds who dealt what; away, "idle-boss:companion-paid" { player, boss, fight, kills,
 * used, reserved } pays the companion, and once its own ammo or runes run out the rest of the run is
 * yours ("idle-boss:companion-covers" -> covers, key).
 */
const DATA = require("./data/boss-supplies.json");
const IdleWorld = require("./IdleWorld");
const SlayerAway = require("./SlayerAway.IdleWorld");
const Momentum = require("./Momentum.IdleWorld");
const Medals = require("./Medals.IdleWorld");
const GearSwitch = require("./GearSwitch.IdleWorld");
const AwaySupplies = require("./AwaySupplies.IdleWorld");
const Drinks = require("../tradegoods/tradegoods/Drinks.TradeGoods");
const FightBoosts = require("./FightBoosts.IdleWorld");

const TICKS_PER_HOUR = 6000;
const TICK_SECONDS = 0.6;
const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
/** Hitpoints regenerate 1 every 100 ticks without boosts. */
const REGEN_TICKS = 100;
const PRAYER_BONUS = 3;
const PROTECT_LEVELS = { magic: 37, ranged: 40, melee: 43 };

let api;
let core;

function bind(pluginApi) {
  api = pluginApi;
  core = pluginApi.core;
  FightBoosts.bind(pluginApi);
}

/** While set, only the bank gives supplies (the companion's own trip: your backpack and worn gear are yours). */
let bankOnly = false;
function fromBank(fn) {
  const before = bankOnly;
  bankOnly = true;
  try { return fn(); } finally { bankOnly = before; }
}

/** The bank's tabs, without the search results. */
const bankTabs = (player) => (player.getBanks?.() ?? []).filter((tab, index) => tab && index !== core.Bank.BANK_SEARCH_TAB_INDEX);

/** Where supplies come from, in order: the inventory, the bank, then worn ammo (bolts, darts). */
const sources = (player) => (bankOnly ? bankTabs(player) : [player.getInventory(), ...(player.getBanks?.() ?? [])]);

/** Every item the player holds, inventory, bank and worn, by id. */
function held(player) {
  const counts = new Map();
  for (const container of [...sources(player), bankOnly ? null : player.getEquipment?.()]) {
    for (const item of container?.getItems?.() ?? []) {
      const id = item?.getId?.() ?? -1;
      const amount = item?.getAmount?.() ?? 0;
      if (id > 0 && amount > 0) counts.set(id, (counts.get(id) ?? 0) + amount);
    }
  }
  return counts;
}

const itemName = (id) => core.ItemDefinition.forId(Number(id))?.getName?.() ?? `item ${id}`;
const npcName = (npcId) => core.NpcDefinition.forId(Number(npcId))?.getName?.() ?? null;

/** Boss mastery for this boss (plugins/bossmastery): its boss log name, stars, damage, variant. */
function masteryOf(player, npcId, boss = null) {
  const request = { player, npcName: boss ?? npcName(npcId), boss: null };
  api.emitCustomEvent("boss-mastery:against-npc", request);
  return request.boss ? request : null;
}

/** The boss a fight run killed most, when it's a boss: { npcId, boss }, else null. */
function target(player, killed) {
  const npcId = Number(Object.entries(killed ?? {}).sort((a, b) => b[1] - a[1])[0]?.[0]);
  if (!Number.isInteger(npcId)) return null;
  const mastery = masteryOf(player, npcId);
  return mastery ? { npcId, boss: mastery.boss } : null;
}

const settingsOf = (boss) => ({ ...DATA.defaults, ...(DATA.bosses[boss] ?? {}) });

const setMembers = new Map(); // set boss -> its members, once its plugin has listed them

/**
 * A set boss's members, in order: [{ name, npcId, protect, unavoidableShare?, weight, estimateFor? }],
 * or null. The members event may give a member's settings itself (`settings`, where `set.members`
 * has none), how many times a set fights it on average (`weight`: a raid run's rooms are drawn from
 * a pool) and `estimateFor(player)` -> { hitpoints, prepare(npc) }, the stats it really fights with.
 */
function membersOf(boss) {
  const set = DATA.bosses[boss]?.set;
  if (!set) return null;
  if (!setMembers.has(boss)) {
    const request = { boss, members: null };
    api?.emitCustomEvent(set.membersEvent, request);
    const settingsFor = (member) => set.members?.[member.name] ?? member.settings ?? null;
    const members = (request.members ?? []).filter(settingsFor)
      .map((member) => ({
        ...settingsFor(member), name: member.name, npcId: member.npcId, surface: member.surface ?? null,
        weight: Number.isFinite(member.weight) ? member.weight : 1, estimateFor: member.estimateFor ?? null,
      }));
    if (!members.length) return null;
    setMembers.set(boss, members);
  }
  return setMembers.get(boss);
}

/**
 * The set boss a boss log name or an NPC id is (an id: one of its members), as its run has it:
 * { boss, npcId: its first member's, npcIds, members }, or null (and always outside the Idle World).
 */
function setOf(key) {
  if (!IdleWorld.active()) return null;
  const bosses = typeof key === "string" ? [key] : Object.keys(DATA.bosses);
  for (const boss of bosses) {
    const members = membersOf(boss);
    if (!members || (typeof key !== "string" && !members.some((member) => member.npcId === Number(key)))) continue;
    return { boss, npcId: members[0].npcId, npcIds: members.map((member) => member.npcId), members };
  }
  return null;
}

function styleOf(player) {
  let type;
  try { type = core.CombatFactory.getMethod(player).type(); } catch { type = core.CombatType.MELEE; }
  if (type === core.CombatType.RANGED) return "ranged";
  if (type === core.CombatType.MAGIC) return "magic";
  return "melee";
}

function bossStyle(npcId) {
  const type = core.NpcDefinition.forId(npcId)?.getAttackType?.();
  if (type === core.CombatType.RANGED) return "ranged";
  if (type === core.CombatType.MAGIC) return "magic";
  return "melee";
}

/**
 * How a fight with this boss goes away: { killsPerHour, fightTicks, ticksPerKill, damagePerKill,
 * xpPerKill, name, boss, mastery, speed }, or killsPerHour 0 when you can't hurt it.
 * `killsPerHour` is at the kill-time medal's speed (`speed`: Medals.speedOf, null for a boss with
 * no medals); `ticksPerKill` and the supplies stay the maths' own.
 */
function estimate(player, npcId, options = {}) {
  const set = setOf(Number(npcId));
  if (set) return setEstimate(player, set, options);
  const mastery = masteryOf(player, npcId);
  const team = teamOf(player, npcId, mastery?.boss ?? npcName(npcId), options);
  // A lone idler may fight another form of the boss than the teleport's (Scurrius: his private
  // instance, a third of the public lair's hitpoints): `fightNpc` in data/boss-supplies.json.
  const fightNpc = Number(settingsOf(mastery?.boss ?? npcName(npcId)).fightNpc);
  const foe = Number.isInteger(fightNpc) && npcName(fightNpc) ? fightNpc : npcId;
  const { fight, fightTicks, damagePerKill, takenFactor, xp: xpPerKill, companion, attackTicks } = memberFight(player, foe, null, mastery, team, boostsOf(player, team));
  const boss = mastery?.boss ?? fight.name;
  if (!(fight.killsPerHour > 0)) return { killsPerHour: 0, name: fight.name, boss, mastery, cannot: fight.loadout?.cannot ?? fight.cannot ?? null };
  const ticksPerKill = fightTicks + overheadTicks(player, settingsOf(boss), 0, team);
  const speed = team?.trip ? null : Medals.speedOf(player, boss);
  const killsPerHour = (TICKS_PER_HOUR / ticksPerKill) * (speed?.factor ?? 1);
  return { slayerXp: fight.xpPerKill.Slayer, npcId, name: fight.name, boss, mastery, killsPerHour, fightTicks, ticksPerKill, damagePerKill, takenFactor, xpPerKill, speed, attackTicks, loadout: fight.loadout ?? null, overload: fight.overload ?? null, prayer: fight.prayer ?? null, boost: fight.boost ?? null, companion };
}

/** A boss fought with nothing of yours (`set.inside`: the Gauntlet): no supplies, no companion. */
const isInside = (boss) => DATA.bosses[boss]?.set?.inside === true;

/** Who fights beside the player there: `options.team` when given (null: nobody), else the companion plugin's answer. */
function teamOf(player, npcId, boss, options) {
  if (isInside(boss)) return null;
  if (options.team !== undefined) return options.team;
  const request = { player, npcId, boss, without: options.without ?? null, team: null };
  api?.emitCustomEvent("idle-boss:companion", request);
  return request.team;
}

/** The prayer and potion your fights are worked out with (FightBoosts.IdleWorld.js); a companion's own trip brings its own. */
const boostsOf = (player, team) => (team?.trip ? undefined : FightBoosts.around(player));

/**
 * One monster fought by you and your team: SlayerAway's `fight`, and with your mastery damage and the
 * variant picked `fightTicks`, `damagePerKill` (taken), `ownShare` (of the damage) and `companion`.
 */
function memberFight(player, npcId, override, mastery, team, boosts) {
  // Mastery damage and the variant picked change how long the boss lasts and how hard it hits.
  const damage = (1 + (Number(mastery?.damage) || 0) / 100) * (Number(mastery?.variant?.damageDealt) || 1);
  const taken = Number(mastery?.variant?.damageTaken) || 1;
  const own = (changed = override) => SlayerAway.estimate(player, npcId, changed, boosts);
  const joint = team?.fight(own, npcId, override, damage) ?? null;
  const fight = joint?.fight ?? own();
  if (!(fight.killsPerHour > 0)) return { fight };
  const baseFight = TICKS_PER_HOUR / fight.killsPerHour - SlayerAway.overheadTicks(player);
  const fightTicks = joint?.ticks ?? Math.max(1, baseFight / damage);
  return {
    fight, fightTicks, xp: bossXp(fight, joint?.ownShare ?? 1, fightTicks / baseFight), ownShare: joint?.ownShare ?? 1, companion: joint?.companion ?? null, attackTicks: joint?.attackTicks ?? fight.attackTicks,
    damagePerKill: (fight.damagePerHour / fight.killsPerHour) * (fightTicks / baseFight) * taken, takenFactor: taken * (fight.takenFactor ?? 1),
  };
}

/**
 * The combat XP a kill pays you (Slayer's is the task's, payOut): what your share of the damage
 * pays, and each spell's own for the casts of the fight (`casts`: this fight's length over the plain one's).
 */
function bossXp(fight, share, casts) {
  const xp = {};
  for (const [skill, amount] of Object.entries(fight.xpPerKill)) if (skill !== "Slayer") xp[skill] = amount * share;
  if (fight.castXp > 0) xp.Magic += fight.castXp * ((share > 0 ? casts : 0) - share);
  return xp;
}

/** Everything of a kill but the fight: the walks, the respawn, looting and a share of a bank trip. */
function overheadTicks(player, settings, walkTicks, team) {
  const bankTrip = team?.trip ? 1 : Math.max(0, SlayerAway.awayModifiers(player).bankTripFactor);
  const ticks = walkTicks + settings.respawnSeconds / TICK_SECONDS + (settings.bankTripSeconds * bankTrip) / TICK_SECONDS / settings.killsPerTrip;
  return Math.max(0, ticks - (team?.lootTicks ?? 0));
}

/**
 * A set boss's estimate (see the file comment): estimate's fields for one set, with `members`
 * [{ name, npcId, protect, unavoidableShare, fightTicks, damagePerKill }] and `set: true`.
 */
function setEstimate(player, set, options = {}) {
  const { boss, members } = set;
  const mastery = masteryOf(player, null, boss);
  const team = teamOf(player, set.npcId, boss, options);
  const settings = settingsOf(boss);
  const boosts = boostsOf(player, team);
  const fights = [];
  const xpPerKill = {};
  let companion = null;
  for (const member of members) {
    const one = memberFight(player, member.npcId, member.estimateFor?.(player) ?? null, mastery, team, boosts);
    const { fight } = one;
    if (!(fight.killsPerHour > 0)) return { killsPerHour: 0, name: fight.name, boss, mastery, cannot: fight.loadout?.cannot ?? fight.cannot ?? null };
    // A member a set fights `weight` times on average (a raid run's room drawn from a pool) counts that share.
    const fightTicks = one.fightTicks * member.weight;
    fights.push({ name: member.name, npcId: member.npcId, protect: member.protect ?? bossStyle(member.npcId), unavoidableShare: member.unavoidableShare, fightTicks, damagePerKill: one.damagePerKill * member.weight, takenFactor: one.takenFactor, weight: member.weight, attackTicks: one.attackTicks, loadout: fight.loadout ?? null, overload: fight.overload ?? null, prayer: fight.prayer ?? null, boost: fight.boost ?? null });
    for (const [skill, xp] of Object.entries(one.xp)) xpPerKill[skill] = (xpPerKill[skill] ?? 0) + xp * member.weight;
    if (one.companion) companion = one.companion.add(companion, member.weight);
  }
  const fightTicks = fights.reduce((sum, fight) => sum + fight.fightTicks, 0);
  // `set.walks`: the walks a set makes, where it isn't one to each member (a raid run's rooms).
  const walks = Number(settings.set.walks) || members.length;
  const walkTicks = (walks * (Number(settings.set.walkSeconds) || 0)) / TICK_SECONDS;
  const ticksPerKill = fightTicks + overheadTicks(player, settings, walkTicks, team);
  const damagePerKill = fights.reduce((sum, fight) => sum + fight.damagePerKill, 0);
  const speed = team?.trip ? null : Medals.speedOf(player, boss);
  const killsPerHour = (TICKS_PER_HOUR / ticksPerKill) * (speed?.factor ?? 1);
  return { npcId: set.npcId, name: boss, boss, mastery, killsPerHour, fightTicks, ticksPerKill, damagePerKill, takenFactor: fights[0]?.takenFactor ?? 1, xpPerKill, speed, members: fights, set: true, companion };
}

/** A potion family's doses held, by item: [{ id, dose, amount }], from data/boss-supplies.json. */
function familyItems(family) {
  return (DATA.families[family]?.ids ?? []).map((id, index) => ({ id, dose: 4 - index }));
}

const familyDoses = (counts, family) => familyItems(family).reduce((sum, { id, dose }) => sum + (counts.get(id) ?? 0) * dose, 0);

function wears(player, names) {
  const wanted = new Set(names);
  return (player.getEquipment?.()?.getItems?.() ?? []).some((item) => item && wanted.has(itemName(item.getId())));
}

/**
 * What one away kill of this boss uses, before and after the cuts (see the file comment). `trip`: a
 * companion's own trip, which your relics don't cut; `frostfire`: a trip that has drunk one already.
 */
function suppliesPerKill(player, npcId, fight = estimate(player, npcId), { trip = false, frostfire = false } = {}) {
  const settings = settingsOf(fight.boss);
  const counts = held(player);
  const skills = player.getSkillManager();
  const prayerLevel = skills.getMaxLevel(core.Skill.PRAYER);
  const supplies = {
    prayerPoints: 0, hitpoints: 0, doses: {}, items: {}, prayers: [], protectBy: {}, restores: [], needs: [], missing: [],
    factors: { food: 1, prayer: 1, potions: 1, ammo: 1, runes: 1, charges: 1 }, prayerRestore: 0,
  };
  if (!(fight.killsPerHour > 0) || isInside(fight.boss)) return supplies;
  // Prayer, when there's anything to restore it with.
  supplies.restores = Object.keys(DATA.restores).filter((family) => familyDoses(counts, family) > 0);
  // What a kill fights: the boss, or a set boss's members in turn, each with its own protection prayer.
  // With `foodPerHour` what an hour there takes is known (the Wiki's), however fast the kills go.
  const takenFactor = fight.takenFactor ?? 1;
  const hourly = Number.isFinite(settings.foodPerHour) ? settings.foodPerHour * takenFactor : null;
  const fixed = hourly !== null ? 0 : Number.isFinite(settings.unavoidable) ? settings.unavoidable * takenFactor : null;
  // Each fought in its own loadout (GearSwitch.IdleWorld.js: the worn gear or a switch from the inventory).
  const members = (fight.members ?? [{ name: fight.name, fightTicks: fight.fightTicks, damagePerKill: fight.damagePerKill, protect: settings.protect ?? bossStyle(npcId), attackTicks: fight.attackTicks, loadout: fight.loadout, overload: fight.overload, prayer: fight.prayer, boost: fight.boost }])
    .map((member) => ({ ...member, unavoidable: fixed ?? member.damagePerKill * (member.unavoidableShare ?? settings.unavoidableShare), prayed: false }));
  // Prayers and potions go by the clock: a boss killed at a medal's 60% speed is alive that much longer.
  const pace = 1 / (fight.speed?.factor ?? 1);
  // Prayer drain (prayer points x ticks) over the kill.
  let drain = 0;
  const bonus = Number(player.getBonusManager?.()?.getOtherBonus?.()?.[PRAYER_BONUS]) || 0;
  // The time a kill takes, all in, at the pace it's paid at.
  const ticksPerKill = TICKS_PER_HOUR / fight.killsPerHour;
  // What a Prayer overload gives back over that time. With no potions, only prayers it can pay for by itself.
  const restored = trip ? 0 : Drinks.prayerOver(player, ticksPerKill);
  const affords = (more) => supplies.restores.length > 0 || (drain + more) / Math.max(1, 60 + 2 * bonus) <= restored;
  if (supplies.restores.length || restored > 0) {
    for (const member of members) {
      // A boss that switches styles (a list) is prayed against by turns: one prayer up at a time.
      const styles = [member.protect].flat();
      if (styles.includes("none") || styles.some((style) => prayerLevel < (PROTECT_LEVELS[style] ?? 99))) continue;
      if (!affords(DATA.prayers.protect * member.fightTicks * pace)) continue;
      drain += DATA.prayers.protect * member.fightTicks * pace;
      member.prayed = true;
      const prayers = styles.map((style) => `Protect from ${style === "ranged" ? "Missiles" : style === "magic" ? "Magic" : "Melee"}`);
      for (const prayer of prayers) if (!supplies.prayers.includes(prayer)) supplies.prayers.push(prayer);
      supplies.protectBy[member.name] = prayers.join(" and ");
    }
    // The offensive prayer each member's fight was worked out with (FightBoosts.IdleWorld.js).
    for (const member of members) {
      const offensive = trip ? FightBoosts.offensive(player, member.loadout?.style ?? styleOf(player)) : member.prayer;
      if (!offensive) continue;
      drain += offensive.drain * member.fightTicks * pace;
      if (!supplies.prayers.includes(offensive.name)) supplies.prayers.push(offensive.name);
    }
  }
  for (const member of members) if (!member.prayed) supplies.protectBy[member.name] = null;
  supplies.prayerPoints = drain / Math.max(1, 60 + 2 * bonus);
  if (restored > 0 && drain > 0) supplies.prayerRestore += restored;
  // Food: hits you can't pray against, all of them without protection, less regeneration.
  // A need a worn item can stand in for (`instead`: the King Black Dragon's dragonfire and an
  // anti-dragon shield), with no potion of that kind held: no potion, but its extra damage.
  const fallbacks = Object.entries(settings.instead ?? {})
    .filter(([kind, alt]) => wears(player, alt.worn ?? []) && !wears(player, DATA.immune[kind] ?? []) && !Object.keys(DATA.families).some((name) => DATA.families[name].kind === kind && familyDoses(counts, name) > 0));
  const extra = fallbacks.reduce((sum, [, alt]) => sum + (Number(alt.unavoidable) || 0) * takenFactor, 0);
  const hits = extra + members.reduce((sum, member) => sum + member.unavoidable
    + (member.prayed || member.protect === "none" ? 0 : member.damagePerKill), 0);
  // (The Wiki's food is what's eaten: regeneration is off it already. Damage goes by the clock, like prayer.)
  supplies.hitpoints = Math.max(0, hits * pace - ticksPerKill / REGEN_TICKS) + (hourly ?? 0) / fight.killsPerHour;
  // Potions, by how long a dose lasts while the boss is alive.
  const fightMinutes = (fight.fightTicks * pace * TICK_SECONDS) / 60;
  for (const kind of settings.needs ?? []) {
    supplies.needs.push(kind);
    if (wears(player, DATA.immune[kind] ?? [])) continue;
    if (fallbacks.some(([k]) => k === kind)) continue;
    // One Frostfire potion covers them all, the whole trip.
    if (frostfire || (!trip && Drinks.frostfireCovers(player))) { supplies.frostfire = true; continue; }
    const family = Object.keys(DATA.families).filter((name) => DATA.families[name].kind === kind && familyDoses(counts, name) > 0)
      .sort((a, b) => DATA.families[b].minutes - DATA.families[a].minutes)[0];
    if (!family) supplies.missing.push(kind);
    else supplies.doses[family] = fightMinutes / DATA.families[family].minutes;
  }
  // A boosting potion carried for each style fought with, while those members are alive.
  for (const member of members) {
    const { boost } = member;
    if (!boost || member.overload) continue; // none carried, or an overload of the style instead
    supplies.doses[boost] = (supplies.doses[boost] ?? 0) + (member.fightTicks * pace * TICK_SECONDS) / 60 / DATA.families[boost].minutes;
  }
  // Ammo, runes and charges, per attack of each member's loadout (AwaySupplies.IdleWorld.js: what
  // live pays a shot or a cast, less Ava's recovery and saving effects on average).
  const entries = new Map();
  for (const member of members) {
    const loadout = member.loadout ?? GearSwitch.worn(player);
    if (!loadout) continue;
    AwaySupplies.forAttacks(loadout, member.fightTicks / Math.max(1, Number(member.attackTicks) || loadout.speed), entries);
  }
  const perKill = [...entries.values()].filter((entry) => entry.perKill > 0);
  const listed = trip ? perKill : AwaySupplies.hooked(player, npcId, fight, null, perKill, ticksPerKill);
  if (restored > 0 && drain > 0) listed.push(Drinks.prayerEntry(ticksPerKill));
  for (const entry of listed) {
    supplies.items[entry.id > 0 ? entry.id : entry.key] = { ...entry, amount: entry.perKill, kind: entry.kind === "runes" ? "runes" : "ammo", charges: entry.kind === "charges" };
  }
  // The cuts: two mastery stars (fight.mastery.suppliesFactor), then anything hooked in (relics).
  const starFactor = Number(fight.mastery?.suppliesFactor) || 1;
  for (const key of Object.keys(supplies.factors)) supplies.factors[key] = starFactor;
  if (!trip) api.emitCustomEvent("idle-boss:supplies", { player, npcId, boss: fight.boss, fight, supplies });
  const { factors } = supplies;
  // Prayer points restored over a kill by other means (Divine Restoration) come off what potions restore.
  supplies.prayerPoints = Math.max(0, supplies.prayerPoints * factors.prayer - Math.max(0, Number(supplies.prayerRestore) || 0));
  supplies.hitpoints *= factors.food;
  for (const family of Object.keys(supplies.doses)) supplies.doses[family] *= factors.potions;
  // (An overload's time is no ammo: nothing saves it.)
  // (Nor is an entry counted by the kill, `fixed`: an echo orb, plugins/echogate.)
  for (const entry of Object.values(supplies.items)) if (!entry.optional && !entry.fixed) entry.amount *= factors[entry.kind === "runes" ? "runes" : entry.charges ? "charges" : "ammo"];
  return supplies;
}

/**
 * What more of a pool would be bought as (Auto-Restock): { itemId, perUnit } (pool units one item
 * gives), the pool's best supply: the 4-dose potion, the best-healing food held, the item itself.
 */
function restockItem(player, pool, supplies, counts) {
  if (pool.key === "prayer") {
    const family = supplies.restores[0];
    const id = familyItems(family)[0]?.id;
    return id ? { itemId: id, perUnit: 4 * restoreOf(player, family) } : null;
  }
  if (pool.key === "food") {
    const best = [...counts.keys()].map((id) => [id, SlayerAway.healOf(id)]).filter(([, heal]) => heal > 0).sort((a, b) => b[1] - a[1])[0];
    return best ? { itemId: best[0], perUnit: best[1] } : null;
  }
  if (pool.entry?.optional || pool.entry?.fixed) return null; // from the kingdoms, or a drop, only
  if (pool.key.startsWith("item-")) return { itemId: Number(pool.key.slice(5)), perUnit: 1 };
  const id = familyItems(pool.key)[0]?.id;
  return id ? { itemId: id, perUnit: 4 } : null;
}

/** What a dose of a restore family gives at this Prayer level. */
function restoreOf(player, family) {
  const { flat, perLevel } = DATA.restores[family];
  return flat + Math.floor(player.getSkillManager().getMaxLevel(core.Skill.PRAYER) / perLevel);
}

/**
 * The supply pools a run draws on: [{ key, label, perKill, have(counts), take(amount) -> taken }],
 * `perKill` in the pool's unit (prayer points, hitpoints, doses, items).
 */
function pools(player, supplies) {
  const list = [];
  if (supplies.prayerPoints > 0) {
    list.push({
      key: "prayer", label: supplies.restores.join(" and ") || "Prayer potion", perKill: supplies.prayerPoints,
      have: (counts) => supplies.restores.reduce((sum, family) => sum + familyDoses(counts, family) * restoreOf(player, family), 0),
      take: (points, used) => {
        let left = points;
        for (const family of supplies.restores) {
          if (left <= 0) break;
          const per = restoreOf(player, family);
          left -= takeDoses(player, family, Math.ceil(left / per - 1e-9), used) * per;
        }
        return points - left;
      },
    });
  }
  if (supplies.hitpoints > 0) {
    list.push({
      key: "food", label: "food", perKill: supplies.hitpoints,
      have: (counts) => [...counts.entries()].reduce((sum, [id, amount]) => sum + amount * SlayerAway.healOf(id), 0),
      take: (hitpoints, used) => takeFood(player, hitpoints, used),
    });
  }
  for (const [family, perKill] of Object.entries(supplies.doses)) {
    if (!(perKill > 0)) continue;
    const kind = DATA.families[family].kind;
    // Any potion of the same kind will do (an antifire or an extended one), longest-lasting first.
    const families = kind.startsWith("boost-") ? [family]
      : Object.keys(DATA.families).filter((name) => DATA.families[name].kind === kind).sort((a, b) => DATA.families[b].minutes - DATA.families[a].minutes);
    const minutes = DATA.families[family].minutes;
    list.push({
      key: family, label: family, perKill,
      have: (counts) => families.reduce((sum, name) => sum + familyDoses(counts, name) * (DATA.families[name].minutes / minutes), 0),
      take: (doses, used) => {
        let left = doses;
        for (const name of families) {
          if (left <= 0) break;
          const worth = DATA.families[name].minutes / minutes;
          left -= takeDoses(player, name, Math.ceil(left / worth - 1e-9), used) * worth;
        }
        return doses - left;
      },
    });
  }
  for (const [key, entry] of Object.entries(supplies.items)) {
    if (!(entry.amount > 0)) continue;
    // A companion's own trip takes plain items from the bank alone, never your rune pouch or quiver.
    const banked = bankOnly && typeof entry.take !== "function";
    list.push({
      key: entry.id > 0 ? `item-${entry.id}` : key, label: AwaySupplies.label(entry), perKill: entry.amount, entry,
      have: (counts) => (banked ? counts.get(Number(entry.id)) ?? 0 : AwaySupplies.have(player, entry, counts)),
      take: (amount, used) => (banked ? takeBanked(player, entry.id, Math.ceil(amount - 1e-9), used) : AwaySupplies.take(player, entry, Math.ceil(amount - 1e-9), used)),
    });
  }
  return list;
}

/**
 * Takes `doses` of a potion family, inventory first then the bank, the fewest-dose potions first;
 * a potion with doses to spare goes back as the smaller one. Returns the doses taken.
 */
function takeDoses(player, family, doses, used) {
  const items = familyItems(family).slice().reverse(); // 1 dose first
  let left = doses;
  for (const container of sources(player)) {
    for (const { id, dose } of items) {
      if (left <= 0) return doses;
      const have = container?.getAmount?.(id) ?? 0;
      if (have <= 0) continue;
      const whole = Math.min(have, Math.ceil(left / dose));
      container.delete(id, whole);
      const spare = whole * dose - left;
      left -= whole * dose;
      // A potion with doses to spare goes back as the smaller one (and isn't counted as used).
      const back = spare > 0 ? familyItems(family).find((entry) => entry.dose === spare) : null;
      if (back) container.add(new core.Item(back.id, 1), true);
      if (whole - (back ? 1 : 0) > 0) used.set(id, (used.get(id) ?? 0) + whole - (back ? 1 : 0));
    }
  }
  return doses - Math.max(0, left);
}

/** Takes `amount` of an item from the bank alone; returns what it took. */
function takeBanked(player, itemId, amount, used) {
  const id = Number(itemId);
  let left = amount;
  for (const tab of bankTabs(player)) {
    const taken = Math.min(left, tab.getAmount(id));
    if (!(taken > 0)) continue;
    tab.delete(id, taken);
    left -= taken;
  }
  if (amount > left) used?.set(id, (used.get(id) ?? 0) + amount - left);
  return amount - left;
}

/** Eats `hitpoints` worth of food, inventory first then the bank, best heal first in each; returns what it healed. */
function takeFood(player, hitpoints, used) {
  let left = hitpoints;
  for (const container of sources(player)) {
    const foods = [...new Set((container?.getItems?.() ?? []).filter(Boolean).map((item) => item.getId()))]
      .map((id) => [id, SlayerAway.healOf(id)]).filter(([, heal]) => heal > 0).sort((a, b) => b[1] - a[1]);
    for (const [id, heal] of foods) {
      if (left <= 0) return hitpoints - left;
      const bites = Math.min(container.getAmount(id), Math.ceil(left / heal));
      container.delete(id, bites);
      used.set(id, (used.get(id) ?? 0) + bites);
      left -= bites * heal;
    }
  }
  return hitpoints - left;
}

/**
 * The plan for idling this boss right now (the Boss log and the check-in card): kills an hour,
 * supplies an hour by pool, how long the bank lasts and what runs out first. `options`: estimate's
 * (`team`: with or without the companion). A pool's `each` is what one of its item gives (a potion's
 * prayer points or doses, the best food's healing), `itemId` that item.
 */
function plan(player, npcId, options = {}) {
  const fight = estimate(player, npcId, options);
  if (!(fight.killsPerHour > 0)) return { fight, supplies: null, perHour: [], lastsMs: 0, runsOut: null, canIdle: false, reason: SlayerAway.cantHurt(fight, "You") };
  const supplies = suppliesPerKill(player, npcId, fight);
  if (supplies.missing.length) {
    return { fight, supplies, perHour: [], lastsMs: 0, runsOut: null, canIdle: false, reason: `${fight.boss} needs ${supplies.missing.map((kind) => needText(fight.boss, kind)).join(" and ")}.` };
  }
  const counts = held(player);
  let lastsKills = Infinity;
  let runsOut = null;
  const perHour = pools(player, supplies).map((pool) => {
    const covers = pool.have(counts) / pool.perKill;
    if (!pool.entry?.optional && covers < lastsKills) { lastsKills = covers; runsOut = pool.label; }
    const unit = pool.entry?.unit ?? 1;
    const item = pool.entry ? null : restockItem(player, pool, supplies, counts);
    return { key: pool.key, label: pool.label, perKill: pool.perKill / unit, perHour: (pool.perKill * fight.killsPerHour) / unit, each: item?.perUnit ?? 1, itemId: item?.itemId ?? null };
  });
  return { fight, supplies, perHour, lastsMs: Number.isFinite(lastsKills) ? (lastsKills / fight.killsPerHour) * HOUR : null, runsOut, lastsKills, canIdle: true, reason: null };
}

const needName = (kind) => ({ antifire: "antifire potions", antivenom: "anti-venom" }[kind] ?? kind);
/** A missing need in words, with the worn item that can stand in for it (`instead`) if the boss has one. */
function needText(boss, kind) {
  const alt = settingsOf(boss).instead?.[kind];
  return alt?.worn?.length ? `${needName(kind)} in your bank, or an ${alt.worn[0].toLowerCase()} worn` : `${needName(kind)} in your bank`;
}

function hoursText(ms) {
  const minutes = Math.round(ms / MINUTE);
  return minutes >= 60 ? `${Math.floor(minutes / 60)}h ${minutes % 60}m` : `${minutes}m`;
}

/**
 * Pays out a boss run while away: kills as the maths and supplies allow, then loot, XP and tokens.
 * `deps` from Idle.plugin.js: { rolledLoot, giveTokens(kills), addXp(xp: Map) -> levels }.
 * Null when the run has no boss to fight (it falls back to the measured run).
 */
function payOut(player, task, away, limit, killStop, deps) {
  const npcId = Number(task.boss?.npcId);
  if (!Number.isInteger(npcId) || !npcName(npcId)) return null;
  const empty = (stopped) => ({
    away, elapsed: 0, effective: 0, levels: [], made: new Map(), used: new Map(), tokens: 0, bonusKind: "skilling",
    killTokens: {}, stopped, activity: task.activity, slayer: { left: null, kills: 0, completed: false }, kills: 0,
    planDone: false, timeUp: false, credited: [],
  });
  const gate = { player, boss: task.boss.boss, npcId, since: Date.now() - away, allowed: true, reason: null };
  api.emitCustomEvent("boss-trial:can-idle", gate);
  if (!gate.allowed) return empty(gate.reason ?? `You can't idle ${task.boss.boss} yet.`);
  const first = estimate(player, npcId);
  if (!(first.killsPerHour > 0)) return empty(SlayerAway.cantHurt(first));
  const needs = suppliesPerKill(player, npcId, first);
  if (needs.missing.length) return empty(`${first.boss} can't be idled without ${needs.missing.map(needName).join(" and ")}: your character didn't start.`);
  // The run in one stretch, or, once the companion beside you is out of ammo or runes, a second without them.
  const used = new Map();
  const xp = new Map();
  const without = new Set(); // the companion, once out of supplies
  let fight = first;
  let supplies = needs;
  let kills = 0;
  let together = 0; // of them, those a companion joined
  let elapsed = 0;
  let momentumUsed = 0;
  let short = null;
  const notes = [];
  for (;;) {
    const msPerKill = HOUR / fight.killsPerHour;
    // Momentum (Momentum.IdleWorld.js): its stored hours, at the start of the run, go 25% faster.
    const momentum = Momentum.of(player, fight.boss);
    let now = Momentum.killsIn(limit - elapsed, msPerKill, momentum);
    if (killStop !== null) now = Math.min(now, killStop - kills);
    const list = pools(player, supplies);
    const counts = restock(player, list, supplies, now);
    // The first supply to run out caps the kills.
    for (const pool of list) {
      const covers = Math.floor(pool.have(counts) / pool.perKill + 1e-9);
      if (covers < now) { now = covers; short = pool; }
    }
    // An overload running out ends only its own part.
    const spent = short?.entry?.optional ? short : null;
    if (spent) short = null;
    // The companion's own ammo and runes, after what you need yourself: out of them, it leaves.
    const team = { player, boss: fight.boss, fight, kills: now, used, reserved: reservedOf(list, now), covers: now, key: null };
    if (fight.companion) api.emitCustomEvent("idle-boss:companion-covers", team);
    const apart = Boolean(team.key && team.covers < now);
    if (apart) { now = team.covers; short = null; }
    if (now > 0) {
      for (const pool of list) pool.take(pool.perKill * now, used);
      if (fight.companion) api.emitCustomEvent("idle-boss:companion-paid", { player, boss: fight.boss, fight, kills: now, used });
      const took = Math.min(away - elapsed, Momentum.timeFor(now, msPerKill, momentum));
      momentumUsed += Momentum.consume(player, fight.boss, Math.min(momentum, took));
      elapsed += took;
      kills += now;
      if (fight.companion) together += now;
      for (const [skill, perKill] of Object.entries(fight.xpPerKill)) xp.set(skill, (xp.get(skill) ?? 0) + perKill * now * SlayerAway.settings().xpShare);
    }
    if (apart) without.add(team.key);
    else if (spent && elapsed < limit) {
      const { entry } = spent;
      AwaySupplies.take(player, entry, AwaySupplies.have(player, entry), used);
      if (!notes.includes(entry.outNote)) notes.push(entry.outNote);
    } else break;
    fight = estimate(player, npcId, { without });
    supplies = suppliesPerKill(player, npcId, fight, { frostfire: needs.frostfire });
  }
  if (needs.frostfire && kills > 0) Drinks.useFrostfire(player, used);
  let stopped = null;
  let planDone = false;
  const unit = fight.set ? "sets" : "kills";
  if (short) stopped = `You ran out of ${short.label} after ${hoursText(elapsed)} (${kills.toLocaleString("en-US")} ${unit}): your character stopped safely.`;
  else if (killStop !== null && kills >= killStop) { stopped = `Plan finished (${killStop.toLocaleString("en-US")} ${unit}).`; planDone = true; }
  const slayer = onTaskKills(player, npcId, fight, kills);
  if (slayer.xp > 0) xp.set("Slayer", (xp.get("Slayer") ?? 0) + slayer.xp);
  const levels = deps.addXp(xp);
  const made = new Map();
  const credited = [];
  if (kills > 0) {
    // "idle-boss:companion-loot" { player, share }: the share of the kills a companion joined, while their loot is rolled.
    if (together > 0) api.emitCustomEvent("idle-boss:companion-loot", { player, share: together / kills });
    const why = fight.set ? setLoot(player, fight, kills, made, credited, deps) : deps.rolledLoot(player, { [npcId]: kills }, kills, made, credited);
    if (together > 0) api.emitCustomEvent("idle-boss:companion-loot", { player, share: 0 });
    if (why && !stopped) stopped = why;
  }
  // Kill tokens go by the monsters killed: a set's members each count.
  const killTokens = deps.giveTokens(kills * (fight.members?.length ?? 1));
  const timeUp = !stopped && elapsed >= away - 1000;
  return {
    away, elapsed, effective: elapsed, levels, made, used, tokens: 0, bonusKind: "skilling", killTokens, stopped,
    activity: task.activity, slayer, kills, planDone, timeUp, credited,
    momentum: momentumUsed > 0 ? { boss: fight.boss, usedMs: momentumUsed, leftMs: Momentum.of(player, fight.boss) } : null,
    // The kill-time medal's share of the speed (Medals.IdleWorld.js), for the recap.
    speed: fight.speed ? { boss: fight.boss, ...fight.speed } : null,
    notes,
    // No endAt: the autopilot picks its saved boss run back up by itself (a plain fight would be a real one).
  };
}

/**
 * A boss that is your Slayer task counts it down and pays its Slayer XP, up to the task's last
 * kill (a run from the Boss log's Idle button; one begun with a kill on task is Slayer's own run).
 * At Slayer's away shares of the XP and points. Returns { left (null off task), kills, completed, xp }.
 */
function onTaskKills(player, npcId, fight, kills) {
  const result = { left: null, kills: 0, completed: false, xp: 0 };
  const current = SlayerAway.currentTask(player);
  if (fight.set || !(kills > 0) || !(current?.count > 0)) return result;
  const check = { player, npc: new core.NPC(npcId, player.getLocation().clone()), counts: false };
  api.emitCustomEvent("slayer:counts-for-task", check);
  if (!check.counts) return result;
  const { xpShare, pointsShare } = SlayerAway.settings();
  const counted = Math.min(kills, current.count);
  const xp = counted * fight.slayerXp * xpShare;
  const request = { player, kills: counted, xp, left: current.count - counted, completed: false, pointsMultiplier: pointsShare * SlayerAway.awayModifiers(player).slayerPointsFactor };
  api.emitCustomEvent("slayer:idle-kills", request);
  return { left: request.left, kills: counted, completed: request.completed === true, xp };
}

/**
 * A supply that would run out may be bought more of first (Auto-Restock, plugins/relics):
 * "idle-boss:restock" { player, pool: { key, label, itemId, perUnit }, missing } adds it to the bank.
 * Returns what the player holds then (`held`).
 */
function restock(player, list, supplies, kills) {
  const counts = held(player);
  let bought = false;
  for (const pool of list) {
    const missing = pool.perKill * kills - pool.have(counts);
    const item = missing > 0 ? restockItem(player, pool, supplies, counts) : null;
    if (!item) continue;
    const request = { player, pool: { key: pool.key, label: pool.label, ...item }, missing, bought: 0 };
    api.emitCustomEvent("idle-boss:restock", request);
    if (request.bought > 0) bought = true;
  }
  return bought ? held(player) : counts;
}

/** The items a run of `kills` uses itself, by id: what the companion beside you may not take. */
function reservedOf(list, kills) {
  const reserved = new Map();
  for (const pool of list) if (Number(pool.entry?.id) > 0) reserved.set(Number(pool.entry.id), Math.ceil(pool.perKill * kills));
  return reserved;
}

/** A set run's loot is rolled this many sets at most, then scaled (a long run costs a few rolls, not thousands). */
const MAX_SET_ROLLS = 2_000;

/**
 * A set boss's loot and kill count for `sets` sets (Barrows: each brother's pieces and a common
 * roll per kill, a chest counted per set, Hills.Barrows.js), banked through `deps.bankLoot` and
 * credited as the boss's kills. Returns a stop reason when the bank fills.
 */
function setLoot(player, fight, sets, made, credited, deps) {
  const { set } = settingsOf(fight.boss);
  const rolls = Math.min(sets, MAX_SET_ROLLS);
  const loot = new Map();
  api.emitCustomEvent(set.rollEvent, { player, boss: fight.boss, sets: rolls, loot });
  const full = deps.bankLoot(player, loot, sets / rolls, made, { name: fight.boss, kills: sets });
  const before = { player, monster: fight.boss, total: null };
  api.emitCustomEvent("combat-achievements:count", before);
  const request = { player, boss: fight.boss, amount: sets, total: null };
  api.emitCustomEvent(set.countEvent, request);
  const after = { player, monster: fight.boss, total: null };
  api.emitCustomEvent("combat-achievements:count", after);
  const previous = Number(before.total) || 0;
  const entry = { npcId: fight.npcId, name: fight.boss, monster: fight.boss, kills: sets, previous, total: Number.isFinite(after.total) ? after.total : previous + sets };
  api.emitCustomEvent("idle:kills", { player, ...entry });
  credited.push(entry);
  return full;
}

module.exports = { bind, target, estimate, suppliesPerKill, pools, held, familyDoses, fromBank, setLoot, plan, payOut, masteryOf, setOf, isInside, needName, DATA, _test: { takeDoses, takeFood, pools, held, setMembers } };
