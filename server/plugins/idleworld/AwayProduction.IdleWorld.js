"use strict";

/**
 * The fixed paces of production away (Idle World, custom; data/away-production.json, audit in
 * docs/away-production-audit.md): Cooking, Crafting, Smithing, Fletching, Herblore, Firemaking,
 * Prayer, Magic, Runecrafting and Construction.
 *
 * What the run did while you played (each XP drop's inventory change, Recipe.IdleWorld.js) only
 * identifies the action: the recipe, the spell, the altar, the furniture. Its time comes from here:
 * the skill's own data (Fletching, Herblore, churning, bones), else the first rule of the skill that
 * matches, else none, and then the run doesn't continue while you're away. A time measured live
 * never sets the pace: two drops in one tick, or a lap cut short, would pay millions an hour.
 */
const DATA = require("./data/away-production.json");

const TICK_MS = 600;
const HOUR = 3_600_000;
const FIXED_ONLY = new Set(DATA.fixedOnly);

/** Whether away pay of `skillName` comes only from a fixed pace: no measured fallback, ever. */
function fixedOnly(skillName) {
  return FIXED_ONLY.has(skillName);
}

const patterns = new Map();
const regex = (source) => {
  if (!patterns.has(source)) patterns.set(source, new RegExp(source));
  return patterns.get(source);
};

function objIds(core, names) {
  const ids = new Map();
  for (const [name, value] of names) {
    const id = Number.isInteger(name) ? name : core.CacheDefinitions.getObjId?.(name);
    if (Number.isInteger(id) && id >= 0 && !ids.has(id)) ids.set(id, value);
  }
  return ids;
}

const tables = {};
/** A table of product (or input) id -> value from a skill's own data, built once. */
function table(core, key, build) {
  tables[key] ??= objIds(core, build());
  return tables[key];
}

/** Herblore product -> its mixing ticks (plugins/skills/data/herblore.json). */
const herbloreTicks = (core) => table(core, "herblore", () => require("../skills/data/herblore.json").recipes
  .filter((entry) => entry?.product && entry.ticks > 0).map((entry) => [entry.product, entry.ticks]));

/** Churned product -> its ticks (plugins/skills/data/cooking.json churn). */
const churnTicks = (core) => table(core, "churn", () => (require("../skills/data/cooking.json").churn?.products ?? [])
  .filter((entry) => entry?.product && entry.ticks > 0).map((entry) => [entry.product, entry.ticks]));

/** Bone -> its burying XP (plugins/skills/data/bones.json). */
const buryXp = (core) => table(core, "bones", () => (require("../skills/data/bones.json").bones ?? [])
  .filter((bone) => bone?.obj && bone.xp > 0).map((bone) => [bone.obj, bone.xp]));

const nameOf = (core, id) => core.ItemDefinition.forId(Number(id))?.getName?.() ?? "";

/**
 * What the player is doing, past what the inventory shows, for the rules' `context`: "tend"
 * (a Forester's campfire), "mahogany-homes" (a contract's furniture away from your house), or null.
 */
function contextOf(player, skillName) {
  try {
    if (skillName === "Firemaking") return require("../skills/firemaking/Logs.Firemaking").sessionMode?.(player) ?? null;
    if (skillName === "Construction") {
      const House = require("../skills/construction/House.Construction");
      if (player?.getAttribute?.("construction:contract") && !House.houseFor?.(player)) return "mahogany-homes";
    }
  } catch {
    // A skill not loaded (a test without it): no context.
  }
  return null;
}

const matchesAll = (spec, names) => (Array.isArray(spec) ? spec : [spec]).every((source) => names.some((name) => regex(source).test(name)));

/** How many of the first item matching `spec` the action used or made. */
function unitsOf(spec, pairs, names) {
  const first = (Array.isArray(spec) ? spec : [spec])[0];
  const index = names.findIndex((name) => regex(first).test(name));
  return index >= 0 ? pairs[index][1] : 1;
}

/**
 * The first rule of `skillName` that matches the action ({ inputs, outputs, inNames, outNames,
 * xp, context }), or null. A `minOutput` rule needs a load at once: a furnace makes one bar at a
 * time, the Blast Furnace a dispenser full.
 */
function ruleFor(skillName, action) {
  for (const rule of DATA.rules[skillName] ?? []) {
    if (rule.context && rule.context !== action.context) continue;
    if (rule.input && !matchesAll(rule.input, action.inNames)) continue;
    if (rule.output && !matchesAll(rule.output, action.outNames)) continue;
    if (rule.noOutput && action.outNames.length) continue;
    if (rule.maxXp !== undefined && !(action.xp <= rule.maxXp)) continue;
    if (rule.minOutput > 1 && !(unitsOf(rule.output, action.outputs, action.outNames) >= rule.minOutput)) continue;
    return rule;
  }
  return null;
}

/** A Runecrafting lap's time per essence, or null: by the essence and the runes it made. */
function runecraftingMs(core, player, inputs, inNames, outNames) {
  const rc = DATA.runecrafting;
  const essence = inputs.findIndex((_, index) => / essence( fragments)?$/i.test(inNames[index]));
  if (essence < 0) return null;
  const perEssence = Number(rc.perEssenceTicks[inNames[essence]]);
  if (perEssence > 0) return { perUnitMs: perEssence * TICK_MS, units: inputs[essence][1], source: `${inNames[essence]} (fixed per essence)` };
  const runes = outNames.filter((name) => / rune$/.test(name));
  let seconds = null;
  let source = null;
  if (runes.length >= 3) { seconds = rc.ouraniaSeconds; source = "Ourania altar lap"; }
  else if (runes.some((name) => regex(rc.combination).test(name))) { seconds = rc.combinationSeconds; source = "combination rune lap"; }
  else if (runes.length === 1 && Number(rc.lapSeconds[runes[0]]) > 0) { seconds = rc.lapSeconds[runes[0]]; source = `${runes[0]} lap`; }
  if (!(seconds > 0)) return null;
  let pouches = 0;
  try {
    pouches = require("../skills/runecrafting/Pouches.Runecrafting").carriedCapacity?.(player) ?? 0;
  } catch {
    pouches = 0;
  }
  // Content may shorten the lap ("idle-world:runecraft-lap" { player, seconds }: the Moonstone lens).
  const lap = { player, seconds };
  core.PluginManager?.emitCustomEvent("idle-world:runecraft-lap", lap);
  seconds = lap.seconds;
  const perLap = rc.slots + pouches;
  return { perUnitMs: (seconds * 1000) / perLap, units: inputs[essence][1], source: `${source}, ${perLap} essence a lap` };
}

/**
 * The fixed time of one production action away, or null for an action nothing here knows (it
 * doesn't continue while you're away). `inputs`/`outputs`: [itemId, amount] pairs of one action,
 * `xp` its XP, `context` contextOf's. Returns { ms, tripMs, inventory, source }: `ms` the action,
 * `tripMs` a trip for every `inventory` unstackable inputs (0: none, the pace includes it).
 */
function actionMs(core, player, skillName, inputs, outputs, xp, context = null) {
  if (!core) return null;
  const inNames = inputs.map(([id]) => nameOf(core, id));
  const outNames = outputs.map(([id]) => nameOf(core, id));
  const trip = { tripMs: DATA.bankTripMs, inventory: DATA.inventory };
  const fixed = (ticks, source, extra = {}) => (ticks > 0 ? { ms: ticks * TICK_MS, ...trip, source, ...extra } : null);

  if (skillName === "Fletching" && player) {
    const Shared = require("../skills/fletching/Shared.Fletching");
    for (const [id] of outputs) {
      const ticks = Shared.awayTicks?.(player, id) ?? null;
      if (ticks > 0) return fixed(ticks, "data/fletching.json");
    }
  }
  if (skillName === "Herblore") {
    const ticks = outputs.map(([id]) => herbloreTicks(core).get(id)).find((value) => value > 0);
    if (ticks) return fixed(ticks, "data/herblore.json");
    if (inNames.some((name) => /^Grimy /.test(name))) return fixed(1, "cleaning: one a tick (Cleaning.Herblore.js)");
    if (outNames.some((name) => /dust$|^Crushed /.test(name))) return fixed(3, "grinding: every 3 ticks (Grinding.Herblore.js)");
    return null;
  }
  if (skillName === "Cooking") {
    const ticks = outputs.map(([id]) => churnTicks(core).get(id)).find((value) => value > 0);
    if (ticks) return fixed(ticks, "churning (data/cooking.json churn)");
  }
  if (skillName === "Prayer") {
    const bones = buryXp(core);
    const bone = inputs.find(([id]) => bones.has(id));
    if (bone && !inNames.some((name) => /^(Bucket of slime|Wrath rune)$/.test(name))) {
      const altar = xp > bones.get(bone[0]) * bone[1] * 1.5;
      const altarTicks = require("../skills/data/bone-altars.json").intervalTicks ?? 4;
      return altar ? fixed(altarTicks * bone[1], "an altar offering (data/bone-altars.json)") : fixed(2 * bone[1], "burying (Prayer.plugin.js BURY_DELAY_MS)");
    }
  }
  if (skillName === "Runecrafting") {
    const lap = runecraftingMs(core, player, inputs, inNames, outNames);
    return lap ? { ms: lap.perUnitMs * lap.units, tripMs: 0, inventory: DATA.inventory, source: lap.source } : null;
  }

  const rule = ruleFor(skillName, { inputs, outputs, inNames, outNames, xp, context });
  if (!rule) return null;
  let ms;
  if (rule.barsPerHour > 0) ms = (HOUR / rule.barsPerHour) * unitsOf(rule.output, outputs, outNames);
  else {
    let ticks = Number(rule.ticks) || 0;
    if (rule.lightChance && player) {
      // Each log takes as many 4-tick attempts as the level's light chance needs (Logs.Firemaking.js).
      const Logs = require("../skills/firemaking/Logs.Firemaking");
      const level = player.getSkillManager?.()?.getCurrentLevel?.(core.Skill.FIREMAKING) ?? 1;
      const chance = Logs.lightingSuccessChance?.(level) ?? 1;
      if (chance > 0) ticks /= Math.min(1, chance);
    }
    if (rule.perUnit === "input") ticks *= unitsOf(rule.input, inputs, inNames);
    if (rule.perUnit === "output") ticks *= unitsOf(rule.output, outputs, outNames);
    ms = ticks * TICK_MS;
  }
  if (!(ms > 0)) return null;
  return {
    ms,
    tripMs: rule.noTrip ? 0 : Number(rule.tripMs) || DATA.bankTripMs,
    inventory: Number(rule.inventory) || DATA.inventory,
    source: rule.why ?? "data/away-production.json",
  };
}

module.exports = { fixedOnly, contextOf, actionMs, FIXED_ONLY, DATA, TICK_MS };
