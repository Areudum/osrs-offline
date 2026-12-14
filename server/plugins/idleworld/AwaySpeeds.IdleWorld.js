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
 * whole run: an action slowed for one skill makes less of everything.
 */
function limit(xpPerHour) {
  let factor = 1;
  const capped = [];
  for (const [name, xp] of Object.entries(xpPerHour ?? {})) {
    const max = ceiling(name);
    if (max === null || !(xp > max)) continue;
    capped.push(name);
    factor = Math.min(factor, max / xp);
  }
  return { factor, capped };
}

/** The recap's line for a skill paid at its ceiling. */
function cappedLine(skillName) {
  return `${skillName} was capped at ${ceiling(skillName).toLocaleString("en-US")} XP an hour.`;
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

const patterns = new Map();
const pattern = (source) => {
  if (!patterns.has(source)) patterns.set(source, new RegExp(source));
  return patterns.get(source);
};

let herbloreTicks = null;
/** Herblore product id -> its mixing ticks (plugins/skills/data/herblore.json). */
function herbloreProducts(core) {
  if (herbloreTicks) return herbloreTicks;
  herbloreTicks = new Map();
  const data = require("../skills/data/herblore.json");
  for (const entry of Object.values(data).flatMap((value) => (Array.isArray(value) ? value : []))) {
    if (!entry?.product || !(entry.ticks > 0)) continue;
    const id = core.CacheDefinitions.getObjId?.(entry.product);
    if (Number.isInteger(id) && !herbloreTicks.has(id)) herbloreTicks.set(id, entry.ticks);
  }
  return herbloreTicks;
}

let buryXp = null;
/** Bone id -> its burying XP (plugins/skills/data/bones.json). */
function bones(core) {
  if (buryXp) return buryXp;
  buryXp = new Map();
  for (const bone of require("../skills/data/bones.json").bones ?? []) {
    const id = core.CacheDefinitions.getObjId?.(bone.obj);
    if (Number.isInteger(id) && bone.xp > 0) buryXp.set(id, bone.xp);
  }
  return buryXp;
}

/**
 * The fixed time of one production action, in ms, or null for an action the tables don't know.
 * `inputs` and `outputs` are [itemId, amount] pairs of one action, `xp` its XP.
 */
function knownActionMs(core, player, skill, inputs, outputs, xp) {
  const nameOf = (id) => core.ItemDefinition.forId(Number(id))?.getName?.() ?? "";
  const table = DATA.recipes[skill] ?? {};
  let ticks = null;
  if (skill === "Fletching" && player) {
    const Shared = require("../skills/fletching/Shared.Fletching");
    for (const [id] of outputs) ticks ??= Shared.awayTicks?.(player, id) ?? null;
  }
  if (skill === "Herblore") {
    const products = herbloreProducts(core);
    for (const [id] of outputs) ticks ??= products.get(id) ?? null;
  }
  if (skill === "Prayer") {
    const known = bones(core);
    const bone = inputs.find(([id]) => known.has(id));
    if (bone) ticks = xp > known.get(bone[0]) * bone[1] * 1.5 ? table.altarTicks : table.buryTicks;
  }
  if (ticks === null) {
    const inNames = inputs.map(([id]) => nameOf(id));
    const outNames = outputs.map(([id]) => nameOf(id));
    const action = (table.actions ?? []).find((entry) =>
      (!entry.input || inNames.some((name) => pattern(entry.input).test(name)))
      && (!entry.output || outNames.some((name) => pattern(entry.output).test(name))));
    ticks = action?.ticks ?? null;
  }
  return ticks > 0 ? ticks * TICK_MS : null;
}

/**
 * The time of one production action away, in ms: the fixed time when the action is known;
 * otherwise the measured time, never under the skill's fastest real action (`floorTicks`, or
 * Runecrafting's `floorMs` a lap). `fixed` says which.
 */
function actionMs(core, player, skill, inputs, outputs, xp, measuredMs) {
  const table = DATA.recipes[skill] ?? {};
  const known = knownActionMs(core, player, skill, inputs, outputs, xp);
  if (known !== null) return { ms: known, fixed: true };
  const floor = Math.max(Number(table.floorMs) || 0, (Number(table.floorTicks) || 1) * TICK_MS);
  return { ms: Math.max(Number(measuredMs) || 0, floor), fixed: false };
}

module.exports = { ceiling, limit, cappedLine, trapAttemptTicks, lapTicks, actionMs, knownActionMs, DATA, TICK_MS, HOUR };
