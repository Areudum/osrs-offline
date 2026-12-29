"use strict";

/**
 * Gathering while away (Idle World, custom): the time away pays what the autopilot was gathering
 * (that spot option, tree or rock) at the OSRS rate for the player's level and best tool, from
 * each skill's own success roll (Fishing, Woodcutting, Mining `awayRate`). Thieving (pickpocket
 * or stall), Cooking (that food on that fire or range), Agility (the course's OSRS lap time, falls
 * by level, XP by level) and Hunter (a fixed attempt pace per trap, catch chance and trap count by
 * level) the same way (AwaySpeeds.IdleWorld.js). What was measured while playing only says what
 * was being done (the creature, the course), never how fast: a slow start, a lucky streak, a
 * near-zero measured time or a level gained while away no longer skews it. Shrimp at 90 Fishing
 * pay shrimp, at the level-90 shrimp catch rate. No rate goes past its skill's ceiling (XP an
 * hour, AwaySpeeds): one over it is slowed to it, items, bait and other XP with it (`capped`).
 *
 * Outside the AFK zone the autopilot banks each full inventory with a teleport to the hub and
 * back; that time comes off the rate. In the zone gathering goes straight to the bank.
 *
 * While you play, Idle World rocks and stalls never run out (Autopilot.IdleWorld.js). Away they do,
 * everywhere, the AFK zone too: the rocks or stalls of that kind near where you logged out are
 * counted with their OSRS respawn time (targetFor), and the time spent waiting on them comes off.
 */
const HOUR = 60 * 60 * 1000;
const TICKS_PER_HOUR = HOUR / 600;
const BANK_TRIP_MS = 12_000; // teleport to the hub bank, bank, teleport back
const INVENTORY_LOAD = 26; // slots a load fills: the tool and bait take the others
const INPUT_TRIP_MS = 3_600; // the autopilot's in-place bank (3 ticks) and the first cook again

// Loaded on first use: the skill plugins load with the server's path resolver.
const skills = () => ({
  Fishing: require("../skills/Fishing.plugin"),
  Woodcutting: require("../skills/Woodcutting.plugin"),
  Mining: require("../skills/Mining.plugin"),
  Pickpocket: require("../skills/thieving/Pickpocket.Thieving"),
  Stalls: require("../skills/thieving/Stalls.Thieving"),
  Cooking: require("../skills/cooking/Cookers.Cooking"),
  Agility: require("../skills/Agility.plugin"),
  Hunter: require("../skills/hunter/Traps.Hunter"),
});
const Food = () => require("../items/Food.plugin");
const AwaySpeeds = require("./AwaySpeeds.IdleWorld");
const Methods = require("./GatherMethods.IdleWorld");

let api = null;
/** Idle.plugin.js binds the plugin api, for the modifiers below. */
function bind(pluginApi) {
  api = pluginApi;
}

/**
 * What other systems change about gathering away: "idle-world:gather-modifiers" { player, skill
 * (core Skill), skillName, target, extra: [{ name, percent }], bankTripFactor, healFactor, tickCut,
 * pace, at, finds, process }. Extra resources ADD together (Endless Harvest +10%, a golden tool
 * +50%, a skilling pet +25%: x1.85); bank trips take `bankTripFactor` of their time (Packrat);
 * food heals `healFactor` more; each roll comes `tickCut` ticks sooner and `pace` times as fast at
 * the moment `at` of the trip (Specialist's Eye).
 * - finds: [{ name, everyTicks, items: [[itemId, share]], xp: [[skillName, xp]] }]: something found
 *   on a successful gather, at most once every `everyTicks` (Friendly Forager's herbs), each find
 *   one item split by `share`, with its XP.
 * - process(itemId) -> { itemId (null: used up), skillName, xp } | null: what a gathered item is
 *   turned into as it's gathered (Hotfoot), XP for the gather itself, not the
 *   extra resources; `keepsExtra`: the extra resources stay as they came (logs burnt, extras banked).
 */
function modifiers(player, skillName, target = null, at = Date.now()) {
  const request = { player, skill: null, skillName, target, at, extra: [], bankTripFactor: 1, healFactor: 1, tickCut: 0, pace: 1, finds: [], process: null };
  if (!api) return request;
  request.skill = api.core.Skill.values().find((skill) => skill.getName() === skillName) ?? null;
  api.emitCustomEvent("idle-world:gather-modifiers", request);
  return request;
}

/**
 * The skill's per-roll rate for a target, or null (no tool, the level's too low, unknown target).
 * What the skills' own formulas don't know (Motherlode's ore veins, implings, chests, Plunder) is a
 * fixed method rate (GatherMethods.IdleWorld.js).
 */
function perRoll(player, target) {
  if (!target) return null;
  return skillRoll(player, target) ?? Methods.awayRate(player, target);
}

function skillRoll(player, target) {
  const s = skills();
  switch (target.kind) {
    case "spot": return s.Fishing.awayRate?.(player, target) ?? s.Pickpocket.awayRate?.(player, target) ?? null;
    case "object": return s.Woodcutting.awayRate?.(player, target) ?? s.Mining.awayRate?.(player, target)
      ?? s.Stalls.awayRate?.(player, target) ?? null;
    case "cook": return s.Cooking.awayRate?.(player, target) ?? null;
    case "course": return s.Agility.awayRate?.(player, target) ?? null;
    case "hunt": return s.Hunter.awayRate?.(player, target) ?? null;
    default: return null;
  }
}

const SPOT_RADIUS = 12; // the autopilot's: it moves between same-named rocks and stalls this far from its start

/**
 * The rocks or stalls named `objectName` around the player, as { count, respawnTicks } (the
 * respawn of the first, content's changes included: the Mining Guild's halved times), or {} for
 * none or for trees, which keep OSRS's own depletion away.
 */
function spotOf(player, objectName) {
  const { MapObjects } = require("../../src/main/typescript/elvarg/game/entity/impl/object/MapObjects");
  const { Location } = require("../../src/main/typescript/elvarg/game/model/Location");
  const at = player.getLocation?.();
  if (!at || !objectName) return {};
  const area = player.getPrivateArea?.() ?? null;
  const found = new Set();
  for (let dx = -SPOT_RADIUS; dx <= SPOT_RADIUS; dx += 1) {
    for (let dy = -SPOT_RADIUS; dy <= SPOT_RADIUS; dy += 1) {
      for (const object of MapObjects.getObjectsAt(new Location(at.getX() + dx, at.getY() + dy, at.getZ()), area) ?? []) {
        const definition = object?.getDefinition?.();
        if ((definition?.getName?.() ?? definition?.name) === objectName) found.add(object);
      }
    }
  }
  const first = found.values().next().value;
  if (!first) return {};
  const s = skills();
  const respawnTicks = s.Mining.respawnTicksAt?.(first) ?? s.Stalls.respawnTicksAt?.(first) ?? null;
  return respawnTicks == null ? {} : { count: found.size, respawnTicks };
}

/**
 * The away target for a skill that isn't the autopilot's tree, rock or spot, with what was
 * seen while playing: the food last cooked, the creature the trap line caught most. A rock or
 * stall also gets how many of it stand around the player and how long each stays empty (spotOf).
 * A method of the skill done by hand since `since` (the run's start: a chest, implings, Plunder)
 * goes before an autopilot target the autopilot isn't running now; traps laid by hand go by the
 * trap kind that caught most.
 */
function targetFor(player, skill, autopilotTarget, since = null) {
  if (since !== null && Methods.fixedOnly(skill)) {
    const method = Methods.targetFor(player, skill, since);
    if (method && !autopilotRunning(player, autopilotTarget)) return method;
    if (skill === "Hunter" && autopilotTarget?.kind !== "hunt") {
      const trapKind = skills().Hunter.mostCaught?.(player);
      if (trapKind) autopilotTarget = { kind: "hunt", trapKind };
    }
    // The autopilot off: what was last clicked, if the skill's own formula knows it. Its target is
    // only what it last gathered (a tree before this course) once it has stopped: a click wins.
    if (!autopilotTarget || !autopilotRunning(player, autopilotTarget)) {
      autopilotTarget = Methods.recentTargets(player, since).find((target) => skillRoll(player, target)?.skill === skill) ?? autopilotTarget ?? null;
    }
  }
  if (skill === "Cooking") {
    const cook = skills().Cooking.lastCook?.(player);
    return cook ? { kind: "cook", ...cook } : null;
  }
  if (skill === "Hunter" && autopilotTarget?.kind === "hunt") {
    const stats = skills().Hunter.huntStats?.(player, autopilotTarget.trapKind);
    return stats ? { ...autopilotTarget, ...stats } : null;
  }
  if (autopilotTarget?.kind === "object" && autopilotTarget.count === undefined) {
    return { ...autopilotTarget, ...spotOf(player, autopilotTarget.objectName) };
  }
  return autopilotTarget ?? null;
}

/** Whether the autopilot is gathering `target` right now. */
function autopilotRunning(player, target) {
  if (!api || !target) return false;
  const request = { player, run: null };
  api.emitCustomEvent("autopilot:running", request);
  return !!request.run?.target;
}

/** HP back an hour (1 every 100 ticks), and the food to cover the rest: the kind you hold most of. */
const REGEN_PER_HOUR = TICKS_PER_HOUR / 100;
function foodFor(player, healFactor = 1) {
  const { isFoodItem, foodBite, _test } = Food();
  const counts = new Map();
  const count = (container) => {
    for (const item of container?.getItems?.() ?? []) {
      const id = item?.getId?.();
      if (id > 0 && isFoodItem(id)) counts.set(id, (counts.get(id) ?? 0) + item.getAmount());
    }
  };
  count(player.getInventory());
  for (const tab of player.getBanks?.() ?? []) count(tab);
  const best = [...counts].sort((a, b) => b[1] - a[1])[0];
  if (!best) return null;
  const { Skill } = require("../../src/main/typescript/elvarg/game/model/Skill");
  const maxHp = player.getSkillManager().getMaxLevel(Skill.HITPOINTS);
  const heal = _test.healAmount(foodBite(best[0])?.food?.heal, maxHp, () => 0.5);
  return heal > 0 ? { id: best[0], heal: heal * healFactor } : null;
}

/**
 * The rate per hour of being away: { skill, xp, items: [[itemId, amount]], bait, baitUsed }.
 * `toBank`: gathering goes to the bank (the AFK zone), so no bank trips. `at`: the moment of the trip.
 */
function perHour(player, target, toBank = false, at = Date.now()) {
  const roll = perRoll(player, target);
  if (!roll || !(roll.intervalTicks > 0)) return null;
  const mods = modifiers(player, roll.skill, target, at);
  // A faster pace, never under one tick a roll.
  const rolls = TICKS_PER_HOUR / Math.max(1, (roll.intervalTicks - Math.max(0, Number(mods.tickCut) || 0)) / Math.max(1, Number(mods.pace) || 1));
  const extra = 1 + mods.extra.reduce((sum, entry) => sum + (Number(entry.percent) || 0), 0) / 100;
  const gathered = roll.perRoll.reduce((sum, [, amount]) => sum + amount, 0) * rolls;
  // Inputs used up (cooking): a bank trip in place every inventory of them. Gathering: one per
  // load to the hub bank and back, none in the AFK zone.
  // A method's own logistics (GatherMethods: Motherlode's sack, a Plunder run) say how much of it fills the inventory.
  const load = roll.loadPerRoll !== undefined ? roll.loadPerRoll * rolls : gathered;
  const trips = roll.perTrip ? rolls / roll.perTrip : toBank ? 0 : load / INVENTORY_LOAD;
  const tripMs = (roll.perTrip ? INPUT_TRIP_MS : BANK_TRIP_MS) * Math.max(0, mods.bankTripFactor);
  const working = HOUR / (HOUR + trips * tripMs);
  const scale = rolls * working;
  let bait = roll.bait ?? [];
  let baitUsed = (roll.baitPerRoll ?? 0) * scale * (1 - Math.min(1, Math.max(0, Number(mods.saved) || 0)));
  let noFood = false;
  // Damage taken (a pickpocket's stuns): food to cover what doesn't heal back by itself.
  const hurt = (roll.damagePerRoll ?? 0) * scale - REGEN_PER_HOUR;
  if (hurt > 0) {
    const food = foodFor(player, mods.healFactor);
    if (food) { bait = [food.id]; baitUsed = hurt / food.heal; } else noFood = true;
  }
  let items = roll.perRoll.map(([id, amount]) => [id, amount * scale * extra]);
  const otherXp = new Map();
  const addXp = (name, amount) => { if (name && amount > 0) otherXp.set(name, (otherXp.get(name) ?? 0) + amount); };
  for (const [name, amount] of roll.otherXpPerRoll ?? []) addXp(name, amount * scale);
  // Finds on a successful gather (one a gather, at most one every `everyTicks`).
  const successes = (roll.caughtPerRoll ?? roll.perRoll.reduce((sum, [, amount]) => sum + amount, 0)) * rolls;
  for (const find of mods.finds) {
    const perHour = Math.min(successes, find.everyTicks > 0 ? TICKS_PER_HOUR / find.everyTicks : Infinity) * working;
    if (!(perHour > 0)) continue;
    for (const [id, share] of find.items ?? []) items.push([id, perHour * share]);
    for (const [name, amount] of find.xp ?? []) addXp(name, perHour * amount);
  }
  // Processed as gathered: the product for each gathered item, the processing XP for the gather.
  if (typeof mods.process === "function") {
    const made = [];
    for (const [id, amount] of items) {
      const done = mods.process(id);
      if (!done) { made.push([id, amount]); continue; }
      const base = amount / extra;
      addXp(done.skillName, base * (Number(done.xp) || 0));
      if (done.keepsExtra) {
        if (amount - base > 0) made.push([id, amount - base]);
        if (done.itemId != null) made.push([done.itemId, base]);
      } else if (done.itemId != null) made.push([done.itemId, amount]);
    }
    items = made;
  }
  // The ceiling: a rate past its skill's XP an hour is slowed to it, with all it makes and uses.
  const xp = roll.xpPerRoll * scale;
  const { factor, capped } = AwaySpeeds.limit({ ...Object.fromEntries(otherXp), [roll.skill]: xp }, player);
  return {
    skill: roll.skill,
    xp: xp * factor,
    items: items.map(([id, amount]) => [id, amount * factor]),
    otherXp: [...otherXp].map(([name, amount]) => [name, amount * factor]),
    extra: mods.extra,
    bait,
    baitUsed: baitUsed * factor,
    noFood,
    capped,
  };
}

module.exports = { bind, modifiers, perHour, perRoll, targetFor, spotOf, HOUR, BANK_TRIP_MS };
