"use strict";

/**
 * Idling a boss while away (Idle World, custom). A boss run carries on by the combat maths, like
 * Slayer while away, and pays for itself in supplies worked out from your setup
 * (data/boss-supplies.json, hand-written):
 * - kills: your accuracy and max hit against the boss (SlayerAway.estimate), with your mastery
 *   damage and variant, plus the boss's respawn and looting time and a bank trip every few kills;
 * - prayer: the protection prayer the boss needs and your best offensive prayer, only while the boss
 *   is alive, drained against 60 + 2 x your prayer bonus, restored by prayer potions or super
 *   restores (7 or 8 + a quarter of your Prayer level a dose);
 * - food: the damage you can't pray against (dragonfire splash, acid, specials), all of its hits
 *   when you have no protection, less what Hitpoints regenerate;
 * - potions by how long a dose lasts while fighting: the antifire or anti-venom a boss needs (it
 *   can't be idled without them) and the boosting potions you carry;
 * - ammo (less what Ava's device saves) and runes, per attack.
 * Supplies come from the inventory first, then the bank. When the first runs out the run stops
 * safely and says which, when and after how many kills. Two mastery stars use 10% fewer.
 *
 * Kill-time medals (Medals.IdleWorld.js) set the share of that kill speed a run gets: 60% with no
 * medal, 80/100/120% with bronze/silver/gold (`fight.speed`); supplies per kill don't change.
 *
 * Hook for anything that cuts supplies (relics): "idle-boss:supplies" { player, npcId, boss, fight,
 * supplies } is emitted once per estimate before the cuts are applied; lower
 * supplies.factors.{food, prayer, potions, ammo, runes} (1 = full use; the relics subtract their cut
 * from the stars', so cuts add), add to supplies.prayerRestore (prayer points a kill restores
 * without potions: Divine Restoration) and drop `missing` needs. Before a supply would run out,
 * "idle-boss:restock" { player, pool: { key, label, itemId, perUnit }, missing, bought } may buy more
 * into the bank (Auto-Restock); bank trips take `bankTripFactor` of their time (Packrat, Tireless).
 */
const DATA = require("./data/boss-supplies.json");
const SlayerAway = require("./SlayerAway.IdleWorld");
const Momentum = require("./Momentum.IdleWorld");
const Medals = require("./Medals.IdleWorld");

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
}

/** Where supplies come from, in order: the inventory, the bank, then worn ammo (bolts, darts). */
const sources = (player) => [player.getInventory(), ...(player.getBanks?.() ?? [])];

/** Every item the player holds, inventory, bank and worn, by id. */
function held(player) {
  const counts = new Map();
  for (const container of [...sources(player), player.getEquipment?.()]) {
    for (const item of container?.getItems?.() ?? []) {
      const id = item?.getId?.() ?? -1;
      const amount = item?.getAmount?.() ?? 0;
      if (id > 0 && amount > 0) counts.set(id, (counts.get(id) ?? 0) + amount);
    }
  }
  return counts;
}

const carried = (player, id) => player.getInventory()?.getAmount?.(id) ?? 0;
const itemName = (id) => core.ItemDefinition.forId(Number(id))?.getName?.() ?? `item ${id}`;
const npcName = (npcId) => core.NpcDefinition.forId(Number(npcId))?.getName?.() ?? null;

/** Boss mastery for this boss (plugins/bossmastery): its boss log name, stars, damage, variant. */
function masteryOf(player, npcId) {
  const request = { player, npcName: npcName(npcId), boss: null };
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
function estimate(player, npcId) {
  const mastery = masteryOf(player, npcId);
  // A lone idler may fight another form of the boss than the teleport's (Scurrius: his private
  // instance, a third of the public lair's hitpoints): `fightNpc` in data/boss-supplies.json.
  const fightNpc = Number(settingsOf(mastery?.boss ?? npcName(npcId)).fightNpc);
  const fight = SlayerAway.estimate(player, Number.isInteger(fightNpc) && npcName(fightNpc) ? fightNpc : npcId);
  const boss = mastery?.boss ?? fight.name;
  if (!(fight.killsPerHour > 0)) return { killsPerHour: 0, name: fight.name, boss, mastery };
  const settings = settingsOf(boss);
  const baseFight = TICKS_PER_HOUR / fight.killsPerHour - SlayerAway.settings().killOverheadTicks;
  // Mastery damage and the variant picked change how long the boss lasts and how hard it hits.
  const damage = (1 + (Number(mastery?.damage) || 0) / 100) * (Number(mastery?.variant?.damageDealt) || 1);
  const fightTicks = Math.max(1, baseFight / damage);
  const ticksPerKill = fightTicks + settings.respawnSeconds / TICK_SECONDS + (settings.bankTripSeconds * Math.max(0, SlayerAway.awayModifiers(player).bankTripFactor)) / TICK_SECONDS / settings.killsPerTrip;
  const damagePerKill = (fight.damagePerHour / fight.killsPerHour) * (fightTicks / baseFight) * (Number(mastery?.variant?.damageTaken) || 1);
  const xpPerKill = Object.fromEntries(Object.entries(fight.xpPerKill).filter(([skill]) => skill !== "Slayer"));
  const speed = Medals.speedOf(player, boss);
  const killsPerHour = (TICKS_PER_HOUR / ticksPerKill) * (speed?.factor ?? 1);
  return { npcId, name: fight.name, boss, mastery, killsPerHour, fightTicks, ticksPerKill, damagePerKill, xpPerKill, speed };
}

/** A potion family's doses held, by item: [{ id, dose, amount }], from data/boss-supplies.json. */
function familyItems(family) {
  return (DATA.families[family]?.ids ?? []).map((id, index) => ({ id, dose: 4 - index }));
}

const familyDoses = (counts, family) => familyItems(family).reduce((sum, { id, dose }) => sum + (counts.get(id) ?? 0) * dose, 0);
const familyCarried = (player, family) => familyItems(family).some(({ id }) => carried(player, id) > 0);

function wears(player, names) {
  const wanted = new Set(names);
  return (player.getEquipment?.()?.getItems?.() ?? []).some((item) => item && wanted.has(itemName(item.getId())));
}

/** What one away kill of this boss uses, before and after the cuts (see the file comment). */
function suppliesPerKill(player, npcId, fight = estimate(player, npcId)) {
  const settings = settingsOf(fight.boss);
  const counts = held(player);
  const skills = player.getSkillManager();
  const prayerLevel = skills.getMaxLevel(core.Skill.PRAYER);
  const style = styleOf(player);
  const supplies = {
    prayerPoints: 0, hitpoints: 0, doses: {}, items: {}, prayers: [], restores: [], needs: [], missing: [],
    factors: { food: 1, prayer: 1, potions: 1, ammo: 1, runes: 1 }, prayerRestore: 0,
  };
  if (!(fight.killsPerHour > 0)) return supplies;
  // Prayer, when there's anything to restore it with.
  supplies.restores = Object.keys(DATA.restores).filter((family) => familyDoses(counts, family) > 0);
  const protect = settings.protect ?? bossStyle(npcId);
  let protectedHits = false;
  let drain = 0;
  if (supplies.restores.length) {
    if (protect !== "none" && prayerLevel >= (PROTECT_LEVELS[protect] ?? 99)) {
      drain += DATA.prayers.protect;
      protectedHits = true;
      supplies.prayers.push(`Protect from ${protect === "ranged" ? "Missiles" : protect === "magic" ? "Magic" : "Melee"}`);
    }
    const offensive = (DATA.prayers.offensive[style] ?? []).find(([level]) => prayerLevel >= level);
    if (offensive) {
      drain += offensive[2];
      supplies.prayers.push(offensive[1]);
    }
  }
  const bonus = Number(player.getBonusManager?.()?.getOtherBonus?.()?.[PRAYER_BONUS]) || 0;
  supplies.prayerPoints = (drain * fight.fightTicks) / Math.max(1, 60 + 2 * bonus);
  // Food: hits you can't pray against, all of them without protection, less regeneration.
  // A need a worn item can stand in for (`instead`: the King Black Dragon's dragonfire and an
  // anti-dragon shield), with no potion of that kind held: no potion, but its extra damage.
  const fallbacks = Object.entries(settings.instead ?? {})
    .filter(([kind, alt]) => wears(player, alt.worn ?? []) && !wears(player, DATA.immune[kind] ?? []) && !Object.keys(DATA.families).some((name) => DATA.families[name].kind === kind && familyDoses(counts, name) > 0));
  const extra = fallbacks.reduce((sum, [, alt]) => sum + (Number(alt.unavoidable) || 0), 0);
  const unavoidable = (Number.isFinite(settings.unavoidable) ? settings.unavoidable : fight.damagePerKill * settings.unavoidableShare) + extra;
  const hits = protectedHits || protect === "none" ? unavoidable : fight.damagePerKill + unavoidable;
  supplies.hitpoints = Math.max(0, hits - fight.ticksPerKill / REGEN_TICKS);
  // Potions, by how long a dose lasts while the boss is alive.
  const fightMinutes = (fight.fightTicks * TICK_SECONDS) / 60;
  for (const kind of settings.needs ?? []) {
    supplies.needs.push(kind);
    if (wears(player, DATA.immune[kind] ?? [])) continue;
    if (fallbacks.some(([k]) => k === kind)) continue;
    const family = Object.keys(DATA.families).filter((name) => DATA.families[name].kind === kind && familyDoses(counts, name) > 0)
      .sort((a, b) => DATA.families[b].minutes - DATA.families[a].minutes)[0];
    if (!family) supplies.missing.push(kind);
    else supplies.doses[family] = fightMinutes / DATA.families[family].minutes;
  }
  const boost = Object.keys(DATA.families).find((name) => DATA.families[name].kind === `boost-${style}` && familyCarried(player, name));
  if (boost) supplies.doses[boost] = fightMinutes / DATA.families[boost].minutes;
  // Ammo and runes, per attack.
  const speed = Math.max(1, Number(player.getBaseAttackSpeed?.()) || 4);
  const attacks = fight.fightTicks / speed;
  const equipment = player.getEquipment?.();
  if (style === "ranged") {
    const weapon = equipment?.getWeapon?.();
    const ammo = equipment?.getItems?.()?.[core.Equipment?.AMMUNITION_SLOT ?? 13];
    const thrown = weapon && core.ItemDefinition.forId(weapon.getId())?.isStackable?.() === true;
    if (thrown) supplies.items[weapon.getId()] = { amount: attacks, kind: "ammo" };
    else if (ammo && ammo.getId() > 0 && !(DATA.noAmmoWeapons ?? []).includes(itemName(weapon?.getId?.()))) {
      const cape = equipment?.getItems?.()?.[core.Equipment?.CAPE_SLOT ?? 1];
      const saved = cape ? Number(DATA.avas[itemName(cape.getId())]) || 0 : 0;
      supplies.items[ammo.getId()] = { amount: attacks * (1 - saved), kind: "ammo" };
    }
  } else if (style === "magic") {
    let runes = [];
    try { runes = player.getCombat?.()?.getAutocastSpell?.()?.itemsToConsume?.(player) ?? []; } catch { runes = []; }
    for (const rune of runes) {
      const id = rune?.getId?.() ?? rune?.id;
      const amount = Number(rune?.getAmount?.() ?? rune?.amount) || 0;
      if (id > 0 && amount > 0) supplies.items[id] = { amount: (supplies.items[id]?.amount ?? 0) + amount * attacks, kind: "runes" };
    }
  }
  // The cuts: two mastery stars (fight.mastery.suppliesFactor), then anything hooked in (relics).
  const starFactor = Number(fight.mastery?.suppliesFactor) || 1;
  for (const key of Object.keys(supplies.factors)) supplies.factors[key] = starFactor;
  api.emitCustomEvent("idle-boss:supplies", { player, npcId, boss: fight.boss, fight, supplies });
  const { factors } = supplies;
  // Prayer points restored over a kill by other means (Divine Restoration) come off what potions restore.
  supplies.prayerPoints = Math.max(0, supplies.prayerPoints * factors.prayer - Math.max(0, Number(supplies.prayerRestore) || 0));
  supplies.hitpoints *= factors.food;
  for (const family of Object.keys(supplies.doses)) supplies.doses[family] *= factors.potions;
  for (const entry of Object.values(supplies.items)) entry.amount *= entry.kind === "runes" ? factors.runes : factors.ammo;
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
 * The supply pools a run draws on: [{ key, label, perKill, have(counts), take(amount) }], `perKill`
 * in the pool's unit (prayer points, hitpoints, doses, items).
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
          left -= takeDoses(player, family, Math.ceil(left / per), used) * per;
        }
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
          left -= takeDoses(player, name, Math.ceil(left / worth), used) * worth;
        }
      },
    });
  }
  for (const [id, entry] of Object.entries(supplies.items)) {
    if (!(entry.amount > 0)) continue;
    list.push({
      key: `item-${id}`, label: itemName(id), perKill: entry.amount,
      have: (counts) => counts.get(Number(id)) ?? 0,
      take: (amount, used) => takeItem(player, Number(id), Math.ceil(amount), used),
    });
  }
  return list;
}

/** Takes `amount` of an item, inventory first, then the bank, then what's worn (ammo). */
function takeItem(player, id, amount, used) {
  let left = amount;
  for (const container of sources(player)) {
    if (left <= 0) break;
    const taken = Math.min(left, container?.getAmount?.(id) ?? 0);
    if (taken > 0) {
      container.delete(id, taken);
      left -= taken;
    }
  }
  const equipment = player.getEquipment?.();
  const items = equipment?.getItems?.() ?? [];
  for (let slot = 0; slot < items.length && left > 0; slot++) {
    const item = items[slot];
    if (item?.getId?.() !== id) continue;
    const taken = Math.min(left, item.getAmount());
    const rest = item.getAmount() - taken;
    equipment.setItem(slot, new core.Item(rest > 0 ? id : -1, rest));
    left -= taken;
  }
  if (equipment && left < amount) equipment.refreshItems?.();
  if (amount - left > 0) used.set(id, (used.get(id) ?? 0) + amount - left);
  return amount - left;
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

/** Eats `hitpoints` worth of food, inventory first then the bank, best heal first in each. */
function takeFood(player, hitpoints, used) {
  let left = hitpoints;
  for (const container of sources(player)) {
    const foods = [...new Set((container?.getItems?.() ?? []).filter(Boolean).map((item) => item.getId()))]
      .map((id) => [id, SlayerAway.healOf(id)]).filter(([, heal]) => heal > 0).sort((a, b) => b[1] - a[1]);
    for (const [id, heal] of foods) {
      if (left <= 0) return;
      const bites = Math.min(container.getAmount(id), Math.ceil(left / heal));
      container.delete(id, bites);
      used.set(id, (used.get(id) ?? 0) + bites);
      left -= bites * heal;
    }
  }
}

/**
 * The plan for idling this boss right now (the Boss log and the check-in card): kills an hour,
 * supplies an hour by pool, how long the bank lasts and what runs out first.
 */
function plan(player, npcId) {
  const fight = estimate(player, npcId);
  if (!(fight.killsPerHour > 0)) return { fight, supplies: null, perHour: [], lastsMs: 0, runsOut: null, canIdle: false, reason: `You can't hurt ${fight.name} with this gear.` };
  const supplies = suppliesPerKill(player, npcId, fight);
  if (supplies.missing.length) {
    return { fight, supplies, perHour: [], lastsMs: 0, runsOut: null, canIdle: false, reason: `${fight.boss} needs ${supplies.missing.map((kind) => needText(fight.boss, kind)).join(" and ")}.` };
  }
  const counts = held(player);
  let lastsKills = Infinity;
  let runsOut = null;
  const perHour = pools(player, supplies).map((pool) => {
    const covers = pool.have(counts) / pool.perKill;
    if (covers < lastsKills) { lastsKills = covers; runsOut = pool.label; }
    return { label: pool.label, perKill: pool.perKill, perHour: pool.perKill * fight.killsPerHour };
  });
  return { fight, supplies, perHour, lastsMs: Number.isFinite(lastsKills) ? (lastsKills / fight.killsPerHour) * HOUR : null, runsOut, canIdle: true, reason: null };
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
  const gate = { player, boss: task.boss.boss, npcId, allowed: true, reason: null };
  api.emitCustomEvent("boss-trial:can-idle", gate);
  if (!gate.allowed) return empty(gate.reason ?? `You can't idle ${task.boss.boss} yet.`);
  const fight = estimate(player, npcId);
  if (!(fight.killsPerHour > 0)) return empty(`Your character can't hurt ${fight.name} with this gear.`);
  const supplies = suppliesPerKill(player, npcId, fight);
  if (supplies.missing.length) return empty(`${fight.boss} can't be idled without ${supplies.missing.map(needName).join(" and ")}: your character didn't start.`);
  const msPerKill = HOUR / fight.killsPerHour;
  // Momentum (Momentum.IdleWorld.js): its stored hours, at the start of the run, go 25% faster.
  const momentum = Momentum.of(player, fight.boss);
  let kills = Momentum.killsIn(limit, msPerKill, momentum);
  if (killStop !== null) kills = Math.min(kills, killStop);
  // The first supply to run out caps the kills.
  let counts = held(player);
  const list = pools(player, supplies);
  // A supply that would run out may be bought more of first (Auto-Restock, plugins/relics):
  // "idle-boss:restock" { player, pool: { key, label, itemId, perUnit }, missing } adds it to the bank.
  let restocked = false;
  for (const pool of list) {
    const missing = pool.perKill * kills - pool.have(counts);
    const item = missing > 0 ? restockItem(player, pool, supplies, counts) : null;
    if (!item) continue;
    const request = { player, pool: { key: pool.key, label: pool.label, ...item }, missing, bought: 0 };
    api.emitCustomEvent("idle-boss:restock", request);
    if (request.bought > 0) restocked = true;
  }
  if (restocked) counts = held(player);
  let short = null;
  for (const pool of list) {
    const covers = Math.floor(pool.have(counts) / pool.perKill + 1e-9);
    if (covers < kills) { kills = covers; short = pool; }
  }
  const used = new Map();
  for (const pool of list) if (kills > 0) pool.take(pool.perKill * kills, used);
  const elapsed = Math.min(away, Momentum.timeFor(kills, msPerKill, momentum));
  const momentumUsed = Momentum.consume(player, fight.boss, Math.min(momentum, elapsed));
  let stopped = null;
  let planDone = false;
  if (short) stopped = `You ran out of ${short.label} after ${hoursText(elapsed)} (${kills.toLocaleString("en-US")} kills): your character stopped safely.`;
  else if (killStop !== null && kills >= killStop) { stopped = `Plan finished (${killStop.toLocaleString("en-US")} kills).`; planDone = true; }
  const xp = new Map(Object.entries(fight.xpPerKill).map(([skill, perKill]) => [skill, perKill * kills * SlayerAway.settings().xpShare]));
  const levels = deps.addXp(xp);
  const made = new Map();
  const credited = [];
  if (kills > 0) {
    const why = deps.rolledLoot(player, { [npcId]: kills }, kills, made, credited);
    if (why && !stopped) stopped = why;
  }
  const killTokens = deps.giveTokens(kills);
  const timeUp = !stopped && elapsed >= away - 1000;
  return {
    away, elapsed, effective: elapsed, levels, made, used, tokens: 0, bonusKind: "skilling", killTokens, stopped,
    activity: task.activity, slayer: { left: null, kills: 0, completed: false }, kills, planDone, timeUp, credited,
    momentum: momentumUsed > 0 ? { boss: fight.boss, usedMs: momentumUsed, leftMs: Momentum.of(player, fight.boss) } : null,
    // The kill-time medal's share of the speed (Medals.IdleWorld.js), for the recap.
    speed: fight.speed ? { boss: fight.boss, ...fight.speed } : null,
    // No endAt: the autopilot picks its saved boss run back up by itself (a plain fight would be a real one).
  };
}

module.exports = { bind, target, estimate, suppliesPerKill, plan, payOut, masteryOf, DATA, _test: { takeDoses, takeFood, pools, held } };
