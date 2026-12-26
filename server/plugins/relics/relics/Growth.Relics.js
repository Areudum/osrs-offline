/**
 * Relics that grow (custom, Idle World): a relic starts at its first numbers and gains two levels by
 * the relic points EARNED in Tasks, at the points its tier names (data tiers[].grows); spending never
 * lowers it. `effectOf(name, player)` is the relic's numbers at the player's level: each level's `set`
 * (data effects[name].grows: [{ set, text, gain }]) laid over the first ones (supplyCuts merged).
 *
 *   hear "relics:grew" { player, relic, level }   an owned relic reached a level
 */
const DATA = require("../data/relics.json");

/** The level each owned relic was last announced at: { relic: level }; null before the first login with growing relics. */
const TOLD_ATTRIBUTE = "relics:growth-told";
const GOLD_MS = 5000;

let Common;
let api;

const fmt = (value) => Math.floor(Number(value) || 0).toLocaleString("en-US");
const saved = (player) => {
  const value = player.getAttribute?.(TOLD_ATTRIBUTE);
  return value && typeof value === "object" && !Array.isArray(value) ? value : {};
};

/** Each relic's numbers by level: [first, second, third]. */
const LEVELS = new Map(Object.entries(DATA.effects).filter(([, effect]) => effect && typeof effect === "object").map(([name, effect]) => {
  const { grows = [], ...first } = effect;
  const list = [first];
  for (const { set } of grows) {
    const last = list.at(-1);
    list.push({ ...last, ...set, ...(set.supplyCuts ? { supplyCuts: { ...last.supplyCuts, ...set.supplyCuts } } : {}),
      ...(set.league ? { league: { ...last.league, fields: { ...last.league?.fields, ...set.league.fields } } } : {}) });
  }
  return [name, list];
}));
const growsOf = (name) => DATA.effects[name]?.grows ?? [];
/** relic -> the points earned its levels come at. */
const POINTS = new Map(DATA.tiers.flatMap((tier) => tier.relics.map((relic) => [relic.name, growsOf(relic.name).length ? tier.grows : []])));

/** A relic's level for the player, 0 to 2, by the points earned. */
function levelOf(player, name) {
  const points = POINTS.get(name) ?? [];
  if (!points.length || !Common?.api || player?.isPlayer?.() !== true) return 0;
  const earned = Common.earned(player);
  return points.filter((at) => earned >= at).length;
}

/** The relic's numbers, at the player's level (without a player: its first ones). */
function effectOf(name, player = null) {
  const list = LEVELS.get(name);
  return list ? list[player ? levelOf(player, name) : 0] : {};
}

/** What the relic does at the player's level. */
function textOf(player, relic) {
  const level = levelOf(player, relic.name);
  return level > 0 ? growsOf(relic.name)[level - 1].text : relic.text;
}

/** "Level 2 at 2,000 points earned: 12%", "Highest level", or null for a relic that doesn't grow. */
function nextText(player, name) {
  const grows = growsOf(name);
  if (!grows.length) return null;
  const level = levelOf(player, name);
  if (level >= grows.length) return "Highest level";
  return `Level ${level + 2} at ${fmt(POINTS.get(name)[level])} points earned: ${grows[level].gain}`;
}

/** player -> { at, count }: read at most every few seconds (drop rolls ask it one by one). */
const gold = new WeakMap();
/** The bosses with a gold kill-time medal (Trophy Hunter). */
function goldMedals(player) {
  const last = gold.get(player);
  if (last && Date.now() - last.at < GOLD_MS) return last.count;
  const Medals = require("../../idleworld/Medals.IdleWorld");
  const count = Object.keys(Medals.DATA.times).filter((boss) => Medals.medalOf(player, boss) === "gold").length;
  gold.set(player, { at: Date.now(), count });
  return count;
}

/** Tells of the owned relics that grew (`quiet`: only notes them). */
function check(player, { quiet = false } = {}) {
  if (!Common.isRealPlayer(player)) return;
  const told = saved(player);
  const next = { ...told };
  const grown = [];
  for (const name of Common.owned(player)) {
    const level = levelOf(player, name);
    if (level <= (Number(told[name]) || 0)) continue;
    next[name] = level;
    grown.push([name, level]);
  }
  if (!grown.length) return;
  player.setAttribute(TOLD_ATTRIBUTE, next);
  if (quiet) return;
  for (const [name, level] of grown) {
    player.sendMessage(`<col=a35400>${name} is now level ${level + 1}: ${growsOf(name)[level - 1].text}.</col>`);
    api.emitCustomEvent("relics:grew", { player, relic: name, level });
  }
}

function attach(pluginApi, common) {
  api = pluginApi;
  Common = common;
  api.persistAttribute(TOLD_ATTRIBUTE, null);
  api.onCustomEvent("tasks:points-changed", ({ player }) => { if (player) check(player); });
  api.onPlayerLogin(({ player }) => {
    // The first login with growing relics: points earned before count, told in one line.
    const first = Common.isRealPlayer(player) && !player.getAttribute(TOLD_ATTRIBUTE);
    check(player, { quiet: first });
    if (!first) return;
    if (!player.getAttribute(TOLD_ATTRIBUTE)) player.setAttribute(TOLD_ATTRIBUTE, {});
    const grown = Object.keys(saved(player)).length;
    if (grown > 0) player.sendMessage(`<col=a35400>Relics now grow with the task points you earn: ${grown} of yours already ${grown > 1 ? "have" : "has"}. See the Relics window.</col>`);
  });
  // A relic bought already grown says so in its text, not as news.
  api.onCustomEvent("relics:unlocked", ({ player }) => check(player, { quiet: true }));
}

module.exports = { bind: (common) => { Common = common; }, attach, effectOf, levelOf, textOf, nextText, goldMedals, check, growsOf, POINTS, TOLD_ATTRIBUTE };
