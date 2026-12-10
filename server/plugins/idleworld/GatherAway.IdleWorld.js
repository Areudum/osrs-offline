"use strict";

/**
 * Gathering while away (Idle World, custom): the time away pays what the autopilot was gathering
 * (that spot option, tree or rock) at the OSRS rate for the player's level and best tool, from
 * each skill's own success roll (Fishing, Woodcutting, Mining `awayRate`). Not the few catches
 * measured before logging out: a slow start, a lucky streak or a level gained while away no
 * longer skews it. Shrimp at 90 Fishing pay shrimp, at the level-90 shrimp catch rate.
 *
 * Outside the AFK zone the autopilot banks each full inventory with a teleport to the hub and
 * back; that time comes off the rate. In the zone gathering goes straight to the bank.
 */
const HOUR = 60 * 60 * 1000;
const TICKS_PER_HOUR = HOUR / 600;
const BANK_TRIP_MS = 12_000; // teleport to the hub bank, bank, teleport back
const INVENTORY_LOAD = 26; // slots a load fills: the tool and bait take the others

// Loaded on first use: the skill plugins load with the server's path resolver.
const skills = () => ({
  Fishing: require("../skills/Fishing.plugin"),
  Woodcutting: require("../skills/Woodcutting.plugin"),
  Mining: require("../skills/Mining.plugin"),
});

/** The skill's per-roll rate for a target, or null (no tool, the level's too low, unknown target). */
function perRoll(player, target) {
  if (!target) return null;
  const { Fishing, Woodcutting, Mining } = skills();
  if (target.kind === "spot") return Fishing.awayRate?.(player, target) ?? null;
  if (target.kind !== "object") return null;
  return Woodcutting.awayRate?.(player, target) ?? Mining.awayRate?.(player, target) ?? null;
}

/**
 * The rate per hour of being away: { skill, xp, items: [[itemId, amount]], bait, baitUsed }.
 * `toBank`: gathering goes to the bank (the AFK zone), so no bank trips.
 */
function perHour(player, target, toBank = false) {
  const roll = perRoll(player, target);
  if (!roll || !(roll.intervalTicks > 0)) return null;
  const rolls = TICKS_PER_HOUR / roll.intervalTicks;
  const gathered = roll.perRoll.reduce((sum, [, amount]) => sum + amount, 0) * rolls;
  const working = toBank ? 1 : HOUR / (HOUR + (gathered / INVENTORY_LOAD) * BANK_TRIP_MS);
  const scale = rolls * working;
  return {
    skill: roll.skill,
    xp: roll.xpPerRoll * scale,
    items: roll.perRoll.map(([id, amount]) => [id, amount * scale]),
    bait: roll.bait ?? [],
    baitUsed: (roll.baitPerRoll ?? 0) * scale,
  };
}

module.exports = { perHour, perRoll, HOUR, BANK_TRIP_MS };
