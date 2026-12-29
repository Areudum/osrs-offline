"use strict";

/**
 * Supplies for fighting ordinary monsters while away (Idle World, custom): Slayer task chains
 * (SlayerAway.IdleWorld.js) and plain fights. The same rules as a boss run (BossAway.IdleWorld.js,
 * data/boss-supplies.json), for a monster that has no boss settings:
 * - its hits: SlayerAway.estimate's damage (its max hit, attack speed and accuracy against your
 *   defence and gear, less your damage-reduction relics), only while a kill's fight lasts;
 * - protection: the prayer against its attack style, when you have the Prayer level, hold prayer
 *   potions or super restores (inventory or bank) and its hits would otherwise cost food, at least
 *   half what the prayer drains (PRAY_FOR_FOOD). It blocks
 *   that style's hits (OSRS: an NPC's protected hits do nothing) and drains 12 a tick against
 *   60 + 2 x your prayer bonus while the monster is alive, restored by a dose at a time (7 or 8 +
 *   a quarter of your Prayer level). Out of doses, the fight goes on unprotected. No offensive
 *   prayer: the away maths don't give its damage, so it would only cost potions;
 * - food: the hits you take less Hitpoints regeneration (1 every 100 ticks, over the whole kill),
 *   eaten best heal first from the inventory and the bank. A monster your regeneration outpaces
 *   costs nothing. Short of food, "idle-boss:restock" may buy more (Auto-Restock); then the run
 *   stops at the last kill the food covered;
 * - a boosting potion for your style carried in the inventory, a dose per `minutes` of fighting
 *   (as bosses use them); out of doses, the fight goes on unboosted;
 * - ammo, runes and charges for each attack of the kill's fight (AwaySupplies.IdleWorld.js: what live
 *   pays a shot or a cast, less Ava's recovery and saving effects on average), from the inventory,
 *   the rune pouch, the bank and what's worn. Out of them, the run stops at the last kill they
 *   covered (Idle.plugin.js may carry on with another switch the inventory holds: `outOf`);
 * - a dwarf multicannon's balls (CannonAway.IdleWorld.js), a ball a shot: out of them, only the
 *   cannon stops (`cannonOut`) and the fight goes on at your own pace;
 * - overloads and Prayer overloads (plugins/tradegoods), by the time a kill takes: out of them the fight
 *   goes on without (`boostOut`), and the caller works it out again.
 */
const DATA = require("./data/boss-supplies.json");
const SlayerAway = require("./SlayerAway.IdleWorld");
const AwaySupplies = require("./AwaySupplies.IdleWorld");
const Drinks = require("../tradegoods/tradegoods/Drinks.TradeGoods");

const TICKS_PER_HOUR = 6000;
const TICK_MS = 600;
const HOUR = 3_600_000;
/** Hitpoints regenerate 1 every 100 ticks without boosts. */
const REGEN_TICKS = 100;
const PRAYER_BONUS = 3;
/**
 * Protection is used once the food it saves is at least half the prayer points it drains: a dose
 * holds about as much as a shark heals and a potion four of them, so a weak monster's odd hit is
 * eaten through, and one that hits hard (or often) is prayed against.
 */
const PRAY_FOR_FOOD = 0.5;
const PROTECT = {
  melee: { level: 43, name: "Protect from Melee" },
  ranged: { level: 40, name: "Protect from Missiles" },
  magic: { level: 37, name: "Protect from Magic" },
};

let api;
let core;

function bind(pluginApi) {
  api = pluginApi;
  core = pluginApi.core;
}

/** Where supplies come from, in order: the inventory, then the bank. */
const sources = (player) => [player.getInventory(), ...(player.getBanks?.() ?? [])];

/** What the inventory and the bank hold (and what's worn, with `worn`), by id. */
function held(player, worn = false) {
  const counts = new Map();
  for (const container of worn ? [...sources(player), player.getEquipment?.()] : sources(player)) {
    for (const item of container?.getItems?.() ?? []) {
      const id = item?.getId?.() ?? -1;
      const amount = item?.getAmount?.() ?? 0;
      if (id > 0 && amount > 0) counts.set(id, (counts.get(id) ?? 0) + amount);
    }
  }
  return counts;
}

const itemName = (id) => core.ItemDefinition.forId(Number(id))?.getName?.() ?? `item ${id}`;

function styleOf(type) {
  if (type === core.CombatType.RANGED) return "ranged";
  if (type === core.CombatType.MAGIC) return "magic";
  return "melee";
}

function playerStyle(player) {
  try {
    return styleOf(core.CombatFactory.getMethod(player).type());
  } catch {
    return "melee";
  }
}

/** A potion family's items by dose: [{ id, dose }], 4 doses first. */
const familyItems = (family) => (DATA.families[family]?.ids ?? []).map((id, index) => ({ id, dose: 4 - index }));
const familyDoses = (counts, family) => familyItems(family).reduce((sum, { id, dose }) => sum + (counts.get(id) ?? 0) * dose, 0);
const RESTORES = Object.keys(DATA.restores);

/** Prayer points a dose of a restore family gives at this Prayer level. */
function restoreOf(player, family) {
  const { flat, perLevel } = DATA.restores[family];
  return flat + Math.floor(player.getSkillManager().getMaxLevel(core.Skill.PRAYER) / perLevel);
}

/**
 * Takes up to `doses` of a potion family, inventory first then the bank, the fewest-dose potions
 * first; a potion with doses to spare goes back as the smaller one. Returns the doses taken. The
 * recap counts them as 4-dose potions (state.doses), however the potions were split.
 */
function takeDoses(player, family, doses, state, used) {
  const items = familyItems(family).slice().reverse();
  let left = doses;
  for (const container of sources(player)) {
    for (const { id, dose } of items) {
      if (left <= 0) break;
      const have = container?.getAmount?.(id) ?? 0;
      if (have <= 0) continue;
      const whole = Math.min(have, Math.ceil(left / dose));
      container.delete(id, whole);
      const spare = Math.max(0, whole * dose - left);
      left -= whole * dose;
      const back = spare > 0 ? familyItems(family).find((entry) => entry.dose === spare) : null;
      if (back) container.add(new core.Item(back.id, 1), true);
    }
  }
  const taken = doses - Math.max(0, left);
  state.doses[family] = (state.doses[family] ?? 0) + taken;
  if (state.doses[family] > 0) used.set(familyItems(family)[0].id, Math.ceil(state.doses[family] / 4));
  return taken;
}

/** Food held, best heal first: [[id, amount, heal]], heal with Hearty Meals' factor. */
function foods(player, counts = held(player)) {
  const factor = Math.max(1, Number(SlayerAway.awayModifiers(player).healFactor) || 1);
  return [...counts.entries()]
    .map(([id, amount]) => [id, amount, SlayerAway.healOf(id) * factor])
    .filter(([, , heal]) => heal > 0)
    .sort((a, b) => b[2] - a[2]);
}

/**
 * What one kill of `npcId` costs, from its fight (SlayerAway.estimate) and how long a kill takes
 * all in (`msPerKill`: the maths' own, or the run's measured pace):
 * { hitsPerKill, hpPerKill (unprotected, less regeneration), protect: { name, pointsPerKill } | null,
 *   boost: { family, dosesPerKill } | null }. `protect.restored`: the points a kill's time gives back.
 */
function model(player, npcId, fight, msPerKill = HOUR / fight.killsPerHour) {
  // The monster is alive for the maths' fight, or less when the run measured faster kills.
  const overhead = SlayerAway.overheadTicks(player);
  const mathsTicks = Math.max(1, TICKS_PER_HOUR / fight.killsPerHour - overhead);
  const fightTicks = Math.min(mathsTicks, Math.max(1, msPerKill / TICK_MS - overhead));
  const hitsPerKill = Math.max(0, (Number(fight.damagePerHour) || 0) / fight.killsPerHour) * (fightTicks / mathsTicks);
  const regenPerKill = msPerKill / TICK_MS / REGEN_TICKS;
  const hpPerKill = Math.max(0, hitsPerKill - regenPerKill);
  const monsterStyle = styleOf(core.NpcDefinition.forId(Number(npcId))?.getAttackType?.());
  const protect = PROTECT[monsterStyle];
  const prayerLevel = player.getSkillManager().getMaxLevel(core.Skill.PRAYER);
  const bonus = Number(player.getBonusManager?.()?.getOtherBonus?.()?.[PRAYER_BONUS]) || 0;
  const pointsPerKill = (DATA.prayers.protect * fightTicks) / Math.max(1, 60 + 2 * bonus);
  // Only worth praying when the hits would cost food, at least PRAY_FOR_FOOD of what it drains.
  const prays = hpPerKill > 0 && hpPerKill >= pointsPerKill * PRAY_FOR_FOOD && prayerLevel >= protect.level;
  // The style it's fought with: the worn gear's, or the inventory switch's (GearSwitch.IdleWorld.js).
  const style = fight.loadout?.style ?? playerStyle(player);
  const carried = (family) => familyItems(family).some(({ id }) => (player.getInventory()?.getAmount?.(id) ?? 0) > 0);
  const boostFamily = Object.keys(DATA.families).find((name) => DATA.families[name].kind === `boost-${style}` && carried(name));
  const fightMinutes = (fightTicks * TICK_MS) / 60_000;
  // Ammo, runes and charges: each attack of the fight, at the loadout's speed (the maths' own).
  const loadout = fight.loadout ?? null;
  const attacks = loadout ? fightTicks / Math.max(1, Number(fight.attackTicks) || loadout.speed) : 0;
  const ticksPerKill = msPerKill / TICK_MS;
  const items = AwaySupplies.hooked(player, npcId, fight, attacks, [...AwaySupplies.forAttacks(loadout, attacks).values()], ticksPerKill);
  // The perks' cuts, as a boss run takes them ("idle-boss:supplies"; `plain`: food goes by its heal
  // here, "idle-world:away-modifiers", and there are no stars).
  const cuts = { player, npcId, boss: null, plain: true, fight, supplies: { factors: { food: 1, prayer: 1, potions: 1, ammo: 1, runes: 1, charges: 1 }, prayerRestore: 0, missing: [], needs: [], doses: {} } };
  api?.emitCustomEvent("idle-boss:supplies", cuts);
  const { factors } = cuts.supplies;
  // (A cannon's balls and an overload's time aren't the fight's ammo: no relic saves them.)
  for (const entry of items) {
    if (!entry.optional) entry.perKill *= Math.max(0, Number(factors[["runes", "charges"].includes(entry.kind) ? entry.kind : "ammo"]) || 0);
  }
  // A Prayer overload gives points back all the while (Drinks.TradeGoods.js).
  const overload = prays ? Drinks.prayerOver(player, ticksPerKill) : 0;
  if (overload > 0) items.push(Drinks.prayerEntry(ticksPerKill));
  // Divine Restoration gives some back too.
  const restored = prays ? overload + ticksPerKill * (Number(cuts.supplies.restorePerTick) || 0) : 0;
  return {
    name: fight.name, hitsPerKill, hpPerKill,
    protect: prays ? { name: protect.name, pointsPerKill: Math.max(1e-6, pointsPerKill * factors.prayer), restored } : null,
    // An overload of the style leaves the ordinary potions alone.
    boost: boostFamily && !fight.overload ? { family: boostFamily, dosesPerKill: (fightMinutes / DATA.families[boostFamily].minutes) * factors.potions } : null,
    items: items.filter((entry) => entry.perKill > 0),
  };
}

/** A run's running totals across calls of consume: fractions owed, and why it stopped. */
function newState() {
  return {
    owedHp: 0, prayerLeft: 0, owedBoost: 0, owedItems: {}, doses: {}, lastFood: null, ateAny: false, stopped: null, starvedOn: null,
    outOf: null, cannonOut: null, boostOut: null, kills: 0, notes: [],
  };
}

/** Eats `need` hitpoints' worth, best heal first: the hitpoints healed. */
function eat(player, need, state, used) {
  let healed = 0;
  for (const [id, amount, heal] of foods(player)) {
    if (healed >= need) break;
    const bites = Math.min(amount, Math.ceil((need - healed) / heal));
    let left = bites;
    for (const container of sources(player)) {
      if (left <= 0) break;
      const taken = Math.min(left, container?.getAmount?.(id) ?? 0);
      if (taken > 0) { container.delete(id, taken); left -= taken; }
    }
    const taken = bites - left;
    if (taken > 0) {
      used.set(id, (used.get(id) ?? 0) + taken);
      state.ateAny = true;
      if (!(state.lastFood?.heal >= heal)) state.lastFood = { id, heal };
    }
    healed += taken * heal;
  }
  return healed;
}

/**
 * The supplies for `kills` kills of a fight (model): prayer first, food for the hits left, then the
 * boosting potion. Returns the kills they covered; short of food, sets state.stopped (and
 * state.starvedOn, the food last eaten, when the character had been eating: it dies there).
 */
function consume(player, m, kills, state, used) {
  if (!(kills > 0)) return 0;
  // Ammo, runes and charges first: the kills they cover (fractions owed carry into the next kills).
  let short = null;
  for (const entry of m.items ?? []) {
    const have = AwaySupplies.have(player, entry);
    const can = have > 0 ? Math.max(0, Math.floor((have - (state.owedItems[entry.key] ?? 0)) / entry.perKill + 1e-9)) : 0;
    if (can < kills) { kills = can; short = entry; }
  }
  const asked = kills;
  // Protected kills, as far as the prayer doses go.
  let prayed = 0;
  if (m.protect) {
    const restored = m.protect.restored * kills;
    let points = state.prayerLeft + restored;
    const need = m.protect.pointsPerKill * kills;
    for (const family of RESTORES) {
      if (points >= need) break;
      const per = restoreOf(player, family);
      points += takeDoses(player, family, Math.ceil((need - points) / per), state, used) * per;
    }
    prayed = Math.min(kills, Math.floor(points / m.protect.pointsPerKill + 1e-9));
    // What's restored past what's used is lost: Prayer was full.
    state.prayerLeft = Math.min(Math.max(state.prayerLeft, points - restored), Math.max(0, points - prayed * m.protect.pointsPerKill));
  }
  // Food for the unprotected kills.
  let covered = kills;
  const open = kills - prayed;
  if (open > 0 && m.hpPerKill > 0) {
    const need = state.owedHp + m.hpPerKill * open;
    let healed = eat(player, need, state, used);
    if (healed < need && state.lastFood && api) {
      const request = { player, pool: { key: "food", label: itemName(state.lastFood.id), itemId: state.lastFood.id, perUnit: state.lastFood.heal }, missing: need - healed, bought: 0 };
      api.emitCustomEvent("idle-boss:restock", request);
      if (request.bought > 0) healed += eat(player, need - healed, state, used);
    }
    if (healed < need) {
      covered = prayed + Math.max(0, Math.floor((healed - state.owedHp) / m.hpPerKill + 1e-9));
      state.stopped = state.ateAny
        ? `You ran out of food fighting ${m.name}: your character stopped where they'd have died.`
        : `You had no food, and ${m.name} hits harder than your Hitpoints regenerate${m.protect ? " without protection" : ""}: your character stopped.`;
      state.starvedOn = state.ateAny ? state.lastFood?.id ?? null : null;
      state.owedHp = 0;
    } else {
      state.owedHp = need - healed; // a bite's surplus carries into the next kills
    }
  }
  // The boosting potion, while it lasts.
  if (m.boost && covered > 0) {
    const need = state.owedBoost + m.boost.dosesPerKill * covered;
    const whole = Math.floor(need);
    const taken = whole > 0 ? takeDoses(player, m.boost.family, whole, state, used) : 0;
    state.owedBoost = need - whole;
    if (taken < whole) m.boost = null;
  }
  // The ammo, runes and charges the covered kills fired.
  for (const entry of m.items ?? []) {
    if (!(covered > 0)) break;
    const need = (state.owedItems[entry.key] ?? 0) + entry.perKill * covered;
    const whole = Math.floor(need + 1e-9);
    const taken = AwaySupplies.take(player, entry, whole, used);
    state.owedItems[entry.key] = Math.max(0, need - taken);
  }
  if (m.protect && prayed < covered && !state.notes.some((note) => note.startsWith("Prayer potions"))) {
    state.notes.push(`Prayer potions ran out: your character fought ${m.name} on without ${m.protect.name}, eating instead.`);
  }
  state.kills += covered;
  if (short?.outNote && covered >= asked && !state.stopped) {
    // An overload is out: the last of it goes, and the caller works the fight out again without it.
    AwaySupplies.take(player, short, AwaySupplies.have(player, short), used);
    state.owedItems[short.key] = 0;
    state.boostOut = { label: AwaySupplies.label(short), key: short.key };
    if (!state.notes.includes(short.outNote)) state.notes.push(short.outNote);
  } else if (short?.optional && covered >= asked && !state.stopped) {
    // An optional supply (a cannon's balls) out: the last few go, and only its part stops; the
    // caller fights on without it (Idle.plugin.js refit, payRun).
    AwaySupplies.take(player, short, AwaySupplies.have(player, short), used);
    state.owedItems[short.key] = 0;
    state.cannonOut = { kind: short.kind, label: AwaySupplies.label(short), key: short.key };
    const note = `You ran out of ${AwaySupplies.label(short)}: your character fought ${m.name} on without the cannon.`;
    if (!state.notes.includes(note)) state.notes.push(note);
  } else if (short && covered >= asked && !state.stopped) {
    // The last few (too few for a whole kill) go at the next monster before it stops or switches.
    AwaySupplies.take(player, short, AwaySupplies.have(player, short), used);
    state.owedItems[short.key] = 0;
    state.outOf = { kind: short.kind, label: AwaySupplies.label(short), key: short.key };
    state.stopped = `You ran out of ${AwaySupplies.label(short)} fighting ${m.name}: your character stopped safely.`;
  }
  return covered;
}

/**
 * What a fight uses an hour and how long the supplies last (the check-in card, ::idle):
 * { items: [{ name, perHour, have }] (perHour < 0: used), lastsMs (null: no end), runsOut, prayers }.
 */
function perHour(player, npcId, fight, msPerKill = HOUR / fight.killsPerHour) {
  const m = model(player, npcId, fight, msPerKill);
  const counts = held(player);
  const killsPerHour = HOUR / msPerKill;
  const items = [];
  let lastsKills = Infinity;
  // Prayer, from the best restore held.
  let prayedKills = 0;
  const restore = RESTORES.find((family) => familyDoses(counts, family) > 0);
  // The kills prayed through with `points` in potions: while a Prayer overload lasts it pays its part.
  const vials = m.items.find((entry) => entry.key === "trade-goods-prayer");
  const overloadKills = (points) => {
    const { pointsPerKill, restored } = m.protect;
    if (!vials) return points / pointsPerKill;
    const lasts = AwaySupplies.have(player, vials) / vials.perKill;
    const spent = Math.max(0, pointsPerKill - restored) * lasts;
    if (spent <= points) return lasts + (points - spent) / pointsPerKill;
    const both = points / (pointsPerKill - restored);
    return both + ((lasts - both) * restored) / pointsPerKill;
  };
  if (m.protect && restore) {
    const doses = RESTORES.reduce((sum, family) => sum + familyDoses(counts, family), 0);
    const points = RESTORES.reduce((sum, family) => sum + familyDoses(counts, family) * restoreOf(player, family), 0);
    prayedKills = overloadKills(points);
    const net = Math.max(0, m.protect.pointsPerKill - m.protect.restored);
    if (net > 0) items.push({ name: `${restore} doses`, perHour: -(net * killsPerHour) / restoreOf(player, restore), have: doses });
  } else if (m.protect) prayedKills = overloadKills(0);
  // Food without protection (or once the doses are out: lastsMs counts both), in the best food held.
  const food = foods(player, counts);
  if (m.hpPerKill > 0) {
    const hp = food.reduce((sum, [, amount, heal]) => sum + amount * heal, 0);
    lastsKills = prayedKills + hp / m.hpPerKill;
    const best = food[0];
    if (best && !(prayedKills > 0)) items.push({ name: itemName(best[0]), perHour: -(m.hpPerKill * killsPerHour) / best[2], have: hp / best[2] });
  }
  let runsOut = Number.isFinite(lastsKills) ? "food" : null;
  if (m.boost) {
    const doses = familyDoses(counts, m.boost.family);
    items.push({ name: `${m.boost.family} doses`, perHour: -m.boost.dosesPerKill * killsPerHour, have: doses });
  }
  // Ammo, runes and charges: the run stops when the first runs out.
  for (const entry of m.items ?? []) {
    const have = AwaySupplies.have(player, entry);
    items.push({ name: AwaySupplies.label(entry), perHour: (-entry.perKill * killsPerHour) / (entry.unit ?? 1), have: have / (entry.unit ?? 1) });
    const covers = have / entry.perKill;
    // An optional supply (a cannon's balls) running out stops only its part, never the run.
    if (!entry.optional && covers < lastsKills) { lastsKills = covers; runsOut = AwaySupplies.label(entry); }
  }
  return {
    items,
    lastsMs: Number.isFinite(lastsKills) ? lastsKills * msPerKill : null,
    runsOut,
    prayers: m.protect && prayedKills > 0 ? [m.protect.name] : [],
  };
}

/**
 * A boss plan's supplies an hour (BossAway.plan: pools in hitpoints, prayer points, doses or items)
 * as the check-in card shows them: food in the best food held, prayer in doses, with what you have.
 */
function bossItems(player, poolsPerHour) {
  const counts = held(player, true);
  return poolsPerHour.map(({ label, perHour: amount }) => {
    if (label === "food") {
      const all = foods(player, held(player));
      const best = all[0];
      if (!best) return { name: "Food", perHour: -amount, have: 0 };
      return { name: itemName(best[0]), perHour: -amount / best[2], have: all.reduce((sum, [, n, heal]) => sum + n * heal, 0) / best[2] };
    }
    const restores = String(label).split(" and ").filter((family) => DATA.restores[family]);
    if (restores.length) {
      return { name: `${restores[0]} doses`, perHour: -amount / restoreOf(player, restores[0]), have: restores.reduce((sum, family) => sum + familyDoses(counts, family), 0) };
    }
    if (DATA.families[label]) {
      const kind = DATA.families[label].kind;
      const alike = kind.startsWith("boost-") ? [label] : Object.keys(DATA.families).filter((name) => DATA.families[name].kind === kind);
      return { name: `${label} doses`, perHour: -amount, have: alike.reduce((sum, family) => sum + familyDoses(counts, family), 0) };
    }
    const have = [...counts.entries()].filter(([id]) => itemName(id) === label).reduce((sum, [, n]) => sum + n, 0);
    return { name: label, perHour: -amount, have };
  });
}

module.exports = { bind, model, newState, consume, perHour, bossItems, held };
