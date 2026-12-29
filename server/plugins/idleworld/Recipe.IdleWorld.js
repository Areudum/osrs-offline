"use strict";

/**
 * Production while away by recipe (Idle World, custom): Cooking (off a fire or range), Fletching,
 * Herblore, Crafting, Smithing, Firemaking, Prayer, Magic on items, Runecrafting and Construction.
 *
 * Before this, a production run was paid by how much the player's whole bank changed while it was
 * measured: logs bought at the Grand Exchange looked like logs being made, and time spent buying or
 * walking slowed the rate. A recipe run reads each action instead:
 * - every XP drop of the skill is one action; the inventory's change since the drop before is
 *   what that action used and made (a log out, a longbow (u) in);
 * - the run's recipe is the change seen most often (at least `MIN_ACTIONS` times; Runecrafting once, see `minActions`), so a bank trip,
 *   a purchase or an item picked up between two actions never counts;
 * - the action time is the OSRS time of that action (AwayProduction.IdleWorld.js: the skill's own
 *   data, or data/away-production.json), plus a trip per inventory of unstackable inputs (laps,
 *   the Blast Furnace and the Ectofuntus already include theirs). The time measured between drops
 *   never sets the pace: an action nothing knows doesn't continue while you're away (`unknown`).
 * Inputs come out of the bank while away and the run stops when one runs out (plugins/idle payRun).
 */

const AwayProduction = require("./AwayProduction.IdleWorld");

const SKILLS = new Set(["Cooking", "Fletching", "Herblore", "Crafting", "Smithing", "Firemaking", "Prayer", "Magic", "Runecrafting", "Construction"]);
/** Skills whose actions are told apart by what they use, not what they make (Ourania's random runes, pouches emptied). */
const BY_INPUTS = new Set(["Runecrafting"]);
/**
 * One craft at an altar uses the whole load, and the same load is back in the inventory by the next
 * one: between two XP drops nothing changed. Those skills compare with the inventory a tick before
 * the drop (`snapshot`), so their first action says it all.
 */
const minActions = (skill) => (BY_INPUTS.has(skill) ? 1 : MIN_ACTIONS);
const MIN_ACTIONS = 3; // drops with the same recipe before it's safe to leave
const HOUR = 3_600_000;
const MAX_GAP_MS = 10 * 60_000; // a gap this long isn't the action's pace (a break, a trip elsewhere)

let core = null;

function attach(pluginApi) {
  core = pluginApi.core;
}

function inventoryOf(player) {
  const counts = new Map();
  for (const item of player.getInventory?.()?.getItems?.() ?? []) {
    const id = item?.getId?.() ?? -1;
    const amount = item?.getAmount?.() ?? 0;
    if (id > 0 && amount > 0) counts.set(id, (counts.get(id) ?? 0) + amount);
  }
  return counts;
}

const lastTick = new WeakMap(); // player -> the inventory at the last tick
/** Every tick of an Idle World player (plugins/idle). */
function snapshot(player) {
  lastTick.set(player, inventoryOf(player));
}

function change(before, after) {
  const out = [];
  for (const id of new Set([...before.keys(), ...after.keys()])) {
    const delta = (after.get(id) ?? 0) - (before.get(id) ?? 0);
    if (delta !== 0) out.push([id, delta]);
  }
  return out.sort((a, b) => a[0] - b[0]);
}

/**
 * One XP drop of a production skill (plugins/idle experienceGained), the session's first included.
 * Records the action's inventory change, what the skill says the player is doing (AwayProduction
 * contextOf) and the time since the action before, for each skill of the run apart (Wintertodt's
 * fletching and firemaking).
 */
function record(player, session, skill, experience, now = Date.now()) {
  if (!core || !SKILLS.has(skill) || !session) return;
  session.recipes ??= {};
  const state = (session.recipes[skill] ??= { skill, inventory: inventoryOf(player), at: now, patterns: new Map() });
  const inventory = inventoryOf(player);
  const before = BY_INPUTS.has(skill) ? lastTick.get(player) : null;
  const delta = change(before ?? state.inventory, inventory);
  // Counted: the next drop of the same tick starts from here.
  if (before) lastTick.set(player, inventory);
  if (state.started || before) {
    const gap = now - state.at;
    if (delta.length) {
      const key = BY_INPUTS.has(skill)
        ? JSON.stringify(delta.filter(([, amount]) => amount < 0).map(([id]) => id))
        : JSON.stringify(delta);
      const pattern = state.patterns.get(key) ?? { delta, sum: new Map(), count: 0, xp: 0, gaps: [], contexts: new Map() };
      pattern.count++;
      pattern.xp += experience;
      for (const [id, amount] of delta) pattern.sum.set(id, (pattern.sum.get(id) ?? 0) + amount);
      const context = AwayProduction.contextOf(player, skill) ?? "";
      pattern.contexts.set(context, (pattern.contexts.get(context) ?? 0) + 1);
      if (gap > 0 && gap <= MAX_GAP_MS) pattern.gaps.push(gap);
      state.patterns.set(key, pattern);
      state.last = key;
      const used = delta.filter(([, amount]) => amount < 0).map(([id, amount]) => [id, -amount]);
      if (used.length) core.PluginManager?.emitCustomEvent("idle-world:action-made", { player, skill, inputs: used });
    } else {
      // Two drops in one tick (or an action that changes nothing): its XP joins the last action's.
      const last = state.last ? state.patterns.get(state.last) : null;
      if (last) last.xp += experience;
    }
  }
  state.started = true;
  state.inventory = inventory;
  state.at = now;
}

const stackable = (id) => core.ItemDefinition.forId(Number(id))?.isStackable?.() === true;

/** The skill of the run with the most XP recorded (the one paid), or null. */
function mainOf(session) {
  let best = null;
  for (const state of Object.values(session?.recipes ?? {})) {
    let xp = 0;
    for (const pattern of state.patterns.values()) xp += pattern.xp;
    if (!best || xp > best.xp) best = { skill: state.skill, xp };
  }
  return best?.skill ?? null;
}

/** The skill's action seen most often, once it's been seen `MIN_ACTIONS` times: { state, pattern } or null. */
function bestOf(session, skill) {
  const state = session?.recipes?.[skill ?? mainOf(session)];
  if (!state) return null;
  let best = null;
  // A whole load at once: the craft, not what prepares it (essence blocks at the Dark Altar), pays the XP.
  const weight = BY_INPUTS.has(state.skill) ? (pattern) => pattern.xp : (pattern) => pattern.count;
  for (const pattern of state.patterns.values()) if (!best || weight(pattern) > weight(best)) best = pattern;
  const least = minActions(state.skill);
  if (!best || best.count < least || best.gaps.length < least - 1) return null;
  return { state, pattern: best };
}

/**
 * The run's recipe once it's seen `MIN_ACTIONS` times and has a fixed time: { skill, inputs,
 * outputs, xp, actionMs, fixed, perHour, source }, or null. `player`: the gear and level the pace
 * depends on (a fletching knife, the light chance, the pouches carried). `skill`: the run's main
 * skill (else the one with most XP recorded).
 */
function recipeOf(session, player = null, skill = null) {
  if (!core) return null;
  const found = bestOf(session, skill);
  if (!found) return null;
  const { state, pattern } = found;
  // An average action (Ourania's random runes, a pouch emptied): the sum of what they all did.
  const average = [...pattern.sum].map(([id, amount]) => [id, amount / pattern.count]).filter(([, amount]) => amount !== 0);
  const inputs = average.filter(([, delta]) => delta < 0).map(([id, delta]) => [id, -delta]);
  const outputs = average.filter(([, delta]) => delta > 0);
  // Something has to be used up: an action that only gains items isn't production.
  if (!inputs.length) return null;
  const xp = pattern.xp / pattern.count;
  if (!(xp > 0)) return null;
  const context = [...pattern.contexts].sort((a, b) => b[1] - a[1])[0]?.[0] || null;
  const action = AwayProduction.actionMs(core, player, state.skill, inputs, outputs, xp, context);
  if (!action) return null;
  // A trip per inventory of unstackable inputs, unless the pace already has it (laps, the Blast Furnace).
  const units = inputs.reduce((sum, [id, amount]) => sum + (stackable(id) ? 0 : amount), 0);
  // Content may speed it up, shorten the trips and save materials (plugins/relics, Pace.Relics.js).
  const pace = { player, skill: state.skill, pace: 1, trip: 1, saved: 0 };
  if (player) core.PluginManager?.emitCustomEvent("idle-world:production-pace", pace);
  const tripMs = action.tripMs > 0 && units > 0 ? (action.tripMs * pace.trip * units) / action.inventory : 0;
  const actionMs = action.ms / Math.max(1, pace.pace) + tripMs;
  if (pace.saved > 0) for (const entry of inputs) entry[1] *= 1 - Math.min(1, pace.saved);
  const perHour = HOUR / actionMs;
  return { skill: state.skill, inputs, outputs, xp, actionMs, fixed: true, perHour, source: action.source };
}

function ready(session, skill = null, player = null) {
  return recipeOf(session, player, skill) !== null;
}

/**
 * Whether the run's action is known (seen `MIN_ACTIONS` times) but has no fixed time: it doesn't
 * continue while you're away, and the badge says so.
 */
function unknown(session, player = null, skill = null) {
  return bestOf(session, skill) !== null && recipeOf(session, player, skill) === null;
}

/**
 * A cooking run the autopilot's fire or range would pay (GatherAway: the food last cooked) that is
 * really making something else (wine, a pizza's toppings): its own recipe pays it instead.
 */
function supersedes(session, gather) {
  if (gather?.target?.kind !== "cook" || gather.rate?.skill !== "Cooking") return false;
  const found = bestOf(session, "Cooking");
  if (!found) return false;
  return !found.pattern.delta.some(([id, amount]) => amount < 0 && id === gather.target.raw);
}

/** The run as an idle task paid by its recipe, per hour (plugins/idle payRun), or null. */
function task(player, session, now, activity, production, skill = null) {
  const recipe = recipeOf(session, player, skill);
  if (!recipe) return null;
  const items = {};
  for (const [id, amount] of recipe.inputs) items[id] = -amount * recipe.perHour;
  for (const [id, amount] of recipe.outputs) items[id] = amount * recipe.perHour;
  return {
    id: `${now.toString(36)}-${Math.random().toString(36).slice(2, 8)}`,
    logoutAt: now, span: HOUR, xp: { [recipe.skill]: recipe.xp * recipe.perHour }, items, activity,
    kills: 0, taskKills: 0, slayerTask: null, damageTaken: 0, tokens: {}, killed: {},
    recipe: { skill: recipe.skill, actionMs: Math.round(recipe.actionMs), fixed: true, perHour: Math.round(recipe.perHour), source: recipe.source },
    ...(production ? { production } : {}),
  };
}

module.exports = { attach, record, snapshot, BY_INPUTS, recipeOf, ready, unknown, supersedes, task, SKILLS, MIN_ACTIONS };
