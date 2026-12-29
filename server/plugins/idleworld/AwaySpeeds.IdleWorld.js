"use strict";

/**
 * The paces and ceilings of Idle World away pay (custom; data/away-speeds.json).
 *
 * Away pay is a fixed pace from what was being done, the level and the gear: what a run measured
 * while you played only identifies the activity (the creature, the course, the recipe). A pace
 * measured live can come out near zero (two drops in one tick, a trap tallied wrong) and then
 * pays millions an hour, so it never sets the speed. The ceilings are the safety net on top: no
 * away payout of a non-combat skill goes past its XP an hour.
 */
const DATA = require("./data/away-speeds.json");

const TICK_MS = 600;
const HOUR = 3_600_000;

/** XP an hour no away payout of `skillName` goes past, or null (combat skills, Farming). */
function ceiling(skillName) {
  const value = DATA.ceilings[skillName];
  return typeof value === "number" && value > 0 ? value : null;
}

/**
 * How much of a rate is paid under the ceilings: `xpPerHour` { skill name: XP an hour } ->
 * { factor (0-1, 1: nothing capped), capped: [skill names over theirs] }. One factor for the
 * whole run (`player`: whose perks lift the ceilings): an action slowed for one skill makes less of everything.
 */
function limit(xpPerHour, player = null) {
  let factor = 1;
  const capped = [];
  for (const [name, xp] of Object.entries(xpPerHour ?? {})) {
    const base = ceiling(name);
    const max = base === null ? null : base * paceOf(player, name);
    if (max === null || !(xp > max)) continue;
    capped.push(name);
    factor = Math.min(factor, max / xp);
  }
  return { factor, capped };
}

/** How much a character's perks speed a skill up (plugins/relics, Pace.Relics.js): its ceiling rises as much. */
const paceOf = (player, skill) => (player ? Math.max(1, require("../relics/relics/Pace.Relics").paceOf(player, skill)) : 1);

/** The recap's line for a skill paid at its ceiling. */
function cappedLine(skillName, player = null) {
  return `${skillName} was capped at ${Math.round(ceiling(skillName) * paceOf(player, skillName)).toLocaleString("en-US")} XP an hour.`;
}

/** Ticks between creatures trying one trap of `trapKind`, a reset included. */
function trapAttemptTicks(trapKind) {
  const ticks = DATA.hunterAttemptTicks;
  return Number(ticks[trapKind]) > 0 ? Number(ticks[trapKind]) : ticks.default;
}

/**
 * A clean lap of `course` in ticks: the course's lap time, or `unknownTicksPerObstacle` an
 * obstacle, never under `minTicksPerObstacle` an obstacle.
 */
function lapTicks(course, obstacles) {
  const seconds = Number(DATA.agilityLapSeconds[course?.key]);
  const count = Math.max(1, obstacles);
  const ticks = seconds > 0 ? (seconds * 1000) / TICK_MS : count * DATA.agilityUnknownTicksPerObstacle;
  return Math.max(ticks, count * DATA.agilityMinTicksPerObstacle);
}

/**
 * Production away (Recipe.IdleWorld.js): the fixed time of one action from what it used and made,
 * or null when nothing knows it (AwayProduction.IdleWorld.js, data/away-production.json). There is
 * no measured fallback: an action without a fixed time doesn't continue while you're away.
 */
function actionMs(core, player, skill, inputs, outputs, xp, context = null) {
  return require("./AwayProduction.IdleWorld").actionMs(core, player, skill, inputs, outputs, xp, context);
}

/**
 * Whether `skillName` is paid away only at a fixed pace, never a measured one: production skills
 * and Farming (AwayProduction), and any skill in this data's `fixedOnly`.
 */
function fixedOnly(skillName) {
  return (DATA.fixedOnly ?? []).includes(skillName) || require("./AwayProduction.IdleWorld").fixedOnly(skillName);
}

module.exports = { ceiling, limit, cappedLine, trapAttemptTicks, lapTicks, actionMs, fixedOnly, DATA, TICK_MS, HOUR };
