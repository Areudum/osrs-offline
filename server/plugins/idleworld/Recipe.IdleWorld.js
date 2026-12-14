"use strict";

/**
 * Production while away by recipe (Idle World, custom): Fletching, Herblore, Crafting, Smithing,
 * Firemaking, Prayer, Magic on items and Runecrafting.
 *
 * Before this, a production run was paid by how much the player's whole bank changed while it was
 * measured: logs bought at the Grand Exchange looked like logs being made, and time spent buying or
 * walking slowed the rate. A recipe run reads each action instead:
 * - every XP drop of the skill is one action; the inventory's change since the drop before is
 *   what that action used and made (a log out, a longbow (u) in);
 * - the run's recipe is the change seen most often (at least `MIN_ACTIONS` times), so a bank trip,
 *   a purchase or an item picked up between two actions never counts;
 * - the action time is the OSRS time of that action (AwaySpeeds.IdleWorld.js: the skill's own
 *   recipe data, or data/away-speeds.json), plus a bank trip per inventory of unstackable inputs
 *   (Runecrafting's laps already include theirs). The time measured between drops only says what
 *   the action was: it never sets the pace, except for an action the tables don't know, and then
 *   never faster than the skill's fastest real action.
 * Inputs come out of the bank while away and the run stops when one runs out (plugins/idle payRun).
 */

const AwaySpeeds = require("./AwaySpeeds.IdleWorld");

const SKILLS = new Set(["Fletching", "Herblore", "Crafting", "Smithing", "Firemaking", "Prayer", "Magic", "Runecrafting"]);
const MIN_ACTIONS = 3; // drops with the same recipe before it's safe to leave
const BANK_TRIP_MS = 6_000;
const INVENTORY = 28;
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
 * Records the action's inventory change and the time since the action before.
 */
function record(player, session, skill, experience, now = Date.now()) {
  if (!core || !SKILLS.has(skill) || !session) return;
  const state = (session.recipe ??= { skill, inventory: inventoryOf(player), at: now, patterns: new Map(), gaps: [] });
  if (state.skill !== skill) return; // a second skill's drop in the same run: the main one stays
  const inventory = inventoryOf(player);
  const delta = change(state.inventory, inventory);
  if (state.started) {
    const gap = now - state.at;
    if (delta.length) {
      const key = JSON.stringify(delta);
      const pattern = state.patterns.get(key) ?? { delta, count: 0, xp: 0, gaps: [] };
      pattern.count++;
      pattern.xp += experience;
      if (gap > 0 && gap <= MAX_GAP_MS) pattern.gaps.push(gap);
      state.patterns.set(key, pattern);
    } else {
      // Two drops in one tick (or an action that changes nothing): its XP joins the last action's.
      const last = state.last ? state.patterns.get(state.last) : null;
      if (last) last.xp += experience;
    }
    if (delta.length) state.last = JSON.stringify(delta);
  }
  state.started = true;
  state.inventory = inventory;
  state.at = now;
}

const median = (values) => {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const middle = sorted.length >> 1;
  return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
};

const stackable = (id) => core.ItemDefinition.forId(Number(id))?.isStackable?.() === true;

/**
 * The run's recipe once it's seen `MIN_ACTIONS` times: { skill, inputs, outputs, xp, actionMs,
 * fixed, perHour }, or null. `player`: the gear the pace depends on (a fletching knife).
 */
function recipeOf(session, player = null) {
  const state = session?.recipe;
  if (!core || !state) return null;
  let best = null;
  for (const pattern of state.patterns.values()) if (!best || pattern.count > best.count) best = pattern;
  if (!best || best.count < MIN_ACTIONS || best.gaps.length < MIN_ACTIONS - 1) return null;
  const inputs = best.delta.filter(([, delta]) => delta < 0).map(([id, delta]) => [id, -delta]);
  const outputs = best.delta.filter(([, delta]) => delta > 0);
  // Something has to be used up: an action that only gains items isn't production.
  if (!inputs.length) return null;
  const xp = best.xp / best.count;
  const measured = median(best.gaps);
  if (!(measured > 0) || !(xp > 0)) return null;
  const { ms: action, fixed } = AwaySpeeds.actionMs(core, player, state.skill, inputs, outputs, xp, measured);
  // A bank trip per inventory of unstackable inputs; a Runecrafting lap already has its trip in it.
  const units = inputs.reduce((sum, [id, amount]) => sum + (stackable(id) ? 0 : amount), 0);
  const bankMs = state.skill === "Runecrafting" || units === 0 ? 0 : (BANK_TRIP_MS * units) / INVENTORY;
  const actionMs = action + bankMs;
  const perHour = HOUR / actionMs;
  return { skill: state.skill, inputs, outputs, xp, actionMs, fixed, perHour };
}

function ready(session) {
  return recipeOf(session) !== null;
}

/** The run as an idle task paid by its recipe, per hour (plugins/idle payRun), or null. */
function task(player, session, now, activity, production) {
  const recipe = recipeOf(session, player);
  if (!recipe) return null;
  const items = {};
  for (const [id, amount] of recipe.inputs) items[id] = -amount * recipe.perHour;
  for (const [id, amount] of recipe.outputs) items[id] = amount * recipe.perHour;
  return {
    id: `${now.toString(36)}-${Math.random().toString(36).slice(2, 8)}`,
    logoutAt: now, span: HOUR, xp: { [recipe.skill]: recipe.xp * recipe.perHour }, items, activity,
    kills: 0, taskKills: 0, slayerTask: null, damageTaken: 0, tokens: {}, killed: {},
    recipe: { skill: recipe.skill, actionMs: Math.round(recipe.actionMs), fixed: recipe.fixed, perHour: Math.round(recipe.perHour) },
    ...(production ? { production } : {}),
  };
}

module.exports = { attach, record, recipeOf, ready, task, SKILLS, MIN_ACTIONS };
