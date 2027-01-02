"use strict";

/**
 * Production while away (Idle World, custom): a production run is paid as measured (plugins/idle),
 * so a relic's luck during the few minutes measured would be multiplied by the hours away, or be
 * missing when it was bought later. Instead the measured run keeps only what the skill itself
 * made, and the payout adds the relics' share as a steady rate:
 * - "skills:produced" { player, skill, itemId, amount, xp }: what the skill made (counted while
 *   the run is measured);
 * - "skills:extra-product" { player, skill, itemId, amount, xp }: a relic's extra product (Production
 *   Prodigy), taken back out of the measured run;
 * - "skills:secondary-saved" { player, itemId, amount }: a secondary a relic kept (Friendly Forager),
 *   counted back in as used.
 * At the payout, "idle-world:production-modifiers" { player, task, extra: { skill name: share },
 * saved: share } asks for the shares: `extra` of each skill's products come again with their XP,
 * `saved` of the secondaries are kept.
 */
const IdleWorld = require("./IdleWorld");

let api;
let sessions; // Idle.plugin.js's runs being measured: player -> session

const skillName = (skill) => skill?.getName?.() ?? String(skill ?? "");

/** The run being measured, once it has measured anything past its first action. */
function measuring(player) {
  const session = sessions?.get(player);
  return session && session.xp?.size > 0 ? session : null;
}

function produced({ player, skill, itemId, amount, xp }) {
  const session = measuring(player);
  if (!session || !Number.isInteger(itemId) || !(amount > 0)) return;
  const name = skillName(skill);
  session.produced ??= {};
  const entry = (session.produced[name] ??= { items: {}, xp: 0 });
  entry.items[itemId] = (entry.items[itemId] ?? 0) + amount;
  entry.xp += Number(xp) || 0;
}

function extraProduct({ player, skill, itemId, amount, xp }) {
  const session = measuring(player);
  if (!session || !Number.isInteger(itemId) || !(amount > 0)) return;
  session.extraItems ??= {};
  session.extraItems[itemId] = (session.extraItems[itemId] ?? 0) + amount;
  session.extraXp ??= {};
  const name = skillName(skill);
  session.extraXp[name] = (session.extraXp[name] ?? 0) + (Number(xp) || 0);
}

function secondarySaved({ player, itemId, amount }) {
  const session = measuring(player);
  if (!session || !Number.isInteger(itemId) || !(amount > 0)) return;
  session.savedItems ??= {};
  session.savedItems[itemId] = (session.savedItems[itemId] ?? 0) + amount;
}

/**
 * The measured run without the relics' luck (changes `items` and `xp` in place), and what the
 * payout needs to add it back as a rate: { produced, secondaries } or null.
 */
function measure(session, items, xp) {
  if (!IdleWorld.active() || !session) return null;
  for (const [id, amount] of Object.entries(session.extraItems ?? {})) {
    if (!(id in items)) continue;
    items[id] -= amount;
    if (!(items[id] > 0)) delete items[id];
  }
  for (const [name, amount] of Object.entries(session.extraXp ?? {})) if (name in xp) xp[name] = Math.max(0, xp[name] - amount);
  const secondaries = {};
  for (const [id, amount] of Object.entries(session.savedItems ?? {})) {
    items[id] = (items[id] ?? 0) - amount;
    secondaries[id] = -items[id];
  }
  const produced = Object.fromEntries(Object.entries(session.produced ?? {}).filter(([name]) => name in xp));
  if (!Object.keys(produced).length && !Object.keys(secondaries).length) return null;
  return { produced, secondaries };
}

/**
 * The relics' shares on a measured production run, before the payout replays it: extra products
 * join `outputs` ([id, amount per span]), saved secondaries leave `inputs`; returns the XP per span
 * with the extra products' XP.
 */
function apply(player, task, inputs, outputs, taskXp) {
  // Runecrafting makes runes and nothing else, so all its outputs count; its extra runes give no XP.
  const runes = task?.recipe?.skill === "Runecrafting" ? { Runecrafting: { items: Object.fromEntries(outputs), xp: 0 } } : null;
  const production = task?.production || runes ? { ...task.production, produced: { ...task.production?.produced, ...runes } } : null;
  if (!IdleWorld.active() || !production || !api) return taskXp;
  const request = { player, task, extra: {}, saved: 0 };
  api.emitCustomEvent("idle-world:production-modifiers", request);
  const xp = { ...taskXp };
  for (const [name, share] of Object.entries(request.extra)) {
    const made = production.produced?.[name];
    if (!made || !(share > 0)) continue;
    for (const [id, amount] of Object.entries(made.items)) {
      const entry = outputs.find(([itemId]) => itemId === Number(id));
      if (entry) entry[1] += amount * share;
      else outputs.push([Number(id), amount * share]);
    }
    if (xp[name] > 0) xp[name] += share * Math.min(xp[name], made.xp);
  }
  const saved = Math.min(1, Math.max(0, Number(request.saved) || 0));
  if (saved > 0) {
    for (const id of Object.keys(production.secondaries ?? {})) {
      const entry = inputs.find(([itemId]) => itemId === Number(id));
      if (entry) entry[1] *= 1 - saved;
    }
  }
  return xp;
}

function attach(pluginApi, measuredRuns) {
  api = pluginApi;
  sessions = measuredRuns;
  if (!IdleWorld.active()) return;
  pluginApi.onCustomEvent("skills:produced", produced);
  pluginApi.onCustomEvent("skills:extra-product", extraProduct);
  pluginApi.onCustomEvent("skills:secondary-saved", secondarySaved);
}

module.exports = { attach, measure, apply, produced, extraProduct, secondarySaved };
