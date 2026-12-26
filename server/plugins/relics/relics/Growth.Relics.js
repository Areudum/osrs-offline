/**
 * Relics that grow (custom, Idle World): a relic starts at its first numbers and gains up to two
 * levels, each from its own goal (data effects[name].grows: [{ goal, set, text }]): win Hard trials
 * with melee, finish Slayer tasks, catch creatures. Goals are read from what is already saved
 * (levels, tasks, kills, the collection log), so past progress counts, owned or not; only the Hard
 * trial wins by style and the creatures caught are counted from now on (COUNTS_ATTRIBUTE).
 *
 * `effectOf(name, player)` is the relic's numbers at the player's level: `set` laid over the first
 * ones (supplyCuts merged). Progress is read at most every few seconds a player (numbers are asked
 * per hit), and again after anything that can finish a goal.
 *
 *   hear "relics:grew" { player, relic, level }   an owned relic reached a level
 */
const DATA = require("../data/relics.json");

/** { catches, trials: { any, MELEE, RANGED, MAGIC } }: what only this unit counts. */
const COUNTS_ATTRIBUTE = "relics:growth-counts";
/** The level each owned relic was last announced at: { relic: level }. */
const TOLD_ATTRIBUTE = "relics:growth-told";
const FRESH_MS = 5000;
const STYLE_WORDS = { MELEE: "melee", RANGED: "ranged", MAGIC: "magic" };
const TASK_PREFIX = { skills: /^(skill|total-level)-/, bosses: /^boss-/, combat: /^ca-/ };
const TASK_WORDS = { skills: "skill tasks", bosses: "boss tasks", combat: "combat tasks" };

let Common;
let api;
/** player -> { at, have: Map(goal key -> progress), levels: Map(relic -> level) }. */
const reads = new WeakMap();

const fmt = (value) => Math.floor(Number(value) || 0).toLocaleString("en-US");
const whole = (value) => Math.max(0, Math.floor(Number(value) || 0));
const saved = (player, key) => {
  const value = player.getAttribute?.(key);
  return value && typeof value === "object" && !Array.isArray(value) ? value : {};
};
const ask = (event, request) => Common.ask(event, request);

/** Each relic's numbers by level: [first, one goal done, both done]. */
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

/** Gold kill-time medals (idleworld/Medals). */
function goldMedals(player) {
  const Medals = require("../../idleworld/Medals.IdleWorld");
  return Object.keys(Medals.DATA.times).filter((boss) => Medals.medalOf(player, boss) === "gold").length;
}

function measure(player, goal) {
  switch (goal.kind) {
    case "trials": {
      const trials = saved(player, COUNTS_ATTRIBUTE).trials ?? {};
      return goal.style ? whole(trials[goal.style]) : Math.max(whole(trials.any), Common.hardTrialWins(player));
    }
    case "catches": return whole(saved(player, COUNTS_ATTRIBUTE).catches);
    case "tasks": return (ask("tasks:status", { player, completed: [] }).completed ?? []).filter((id) => TASK_PREFIX[goal.group].test(id)).length;
    case "slayerTasks": return whole(require("../../achievements/achievements/Tracker.Achievements").progress(player, { goal: { type: "slayer-tasks", count: goal.count } })[0]);
    case "clues": return whole(require("../../achievements/achievements/Tracker.Achievements").progress(player, { goal: { type: "clues", count: goal.count } })[0]);
    case "bossKills": return Object.values(saved(player, "combat-achievements:kills")).reduce((sum, kills) => sum + whole(kills), 0);
    case "slots": return whole(ask("collection-log:slots", { player, category: null, count: 0 }).count);
    case "pets": return whole(require("../../feats/Feats.plugin").progress(player, { type: "pets", count: goal.count })[0]);
    case "gold": return goldMedals(player);
    case "level": {
      const skills = player.getSkillManager();
      return Math.min(...goal.skills.map((key) => skills.getMaxLevel(Common.api.core.Skill[key])));
    }
    default: return 0;
  }
}

const keyOf = (goal) => `${goal.kind}:${goal.style ?? goal.group ?? goal.skills?.join() ?? ""}`;

function read(player) {
  let entry = reads.get(player);
  if (!entry || Date.now() - entry.at > FRESH_MS) {
    entry = { at: Date.now(), have: new Map(), levels: new Map() };
    reads.set(player, entry);
  }
  return entry;
}

/** How far the player is with a goal. A plugin that isn't loaded answers 0. */
function progress(player, goal) {
  const { have } = read(player);
  const key = keyOf(goal);
  if (!have.has(key)) {
    let value = 0;
    try { value = measure(player, goal); } catch { value = 0; }
    have.set(key, value);
  }
  return have.get(key);
}

/** A relic's level for the player: how many of its goals are done, in order (0-2). */
function levelOf(player, name) {
  const grows = growsOf(name);
  if (!grows.length || !Common?.api || player?.isPlayer?.() !== true) return 0;
  const { levels } = read(player);
  if (!levels.has(name)) {
    let level = 0;
    while (level < grows.length && progress(player, grows[level].goal) >= grows[level].goal.count) level += 1;
    levels.set(name, level);
  }
  return levels.get(name);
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

function goalWords(goal) {
  const n = fmt(goal.count);
  switch (goal.kind) {
    case "trials": return `win ${n} Hard trials${goal.style ? ` with ${STYLE_WORDS[goal.style]}` : ""}`;
    case "catches": return `catch ${n} creatures with Hunter`;
    case "tasks": return `finish ${n} ${TASK_WORDS[goal.group]}`;
    case "slayerTasks": return `finish ${n} Slayer tasks`;
    case "clues": return `open ${n} clue caskets`;
    case "bossKills": return `kill ${n} bosses`;
    case "slots": return `fill ${n} collection log slots`;
    case "pets": return `own ${n} pets`;
    case "level": return `reach ${n} ${goal.skills.map((key) => key[0] + key.slice(1).toLowerCase()).join(", ").replace(/, ([^,]*)$/, " and $1")}`;
    default: return "";
  }
}

/** The next level's goal in words, with how far you are: "Level 2: finish 50 Slayer tasks (12/50)"; null for a relic that doesn't grow. */
function nextText(player, name) {
  const grows = growsOf(name);
  if (!grows.length) return null;
  const level = levelOf(player, name);
  if (level >= grows.length) return "Fully grown";
  const { goal } = grows[level];
  return `Level ${level + 2}: ${goalWords(goal)} (${fmt(Math.min(progress(player, goal), goal.count))}/${fmt(goal.count)})`;
}

// ---------------------------------------------------------------- counting and telling

/** Reads everything again and tells of the owned relics that grew (`quiet`: only notes them). */
function check(player, { quiet = false } = {}) {
  if (!Common.isRealPlayer(player)) return;
  reads.delete(player);
  const told = saved(player, TOLD_ATTRIBUTE);
  const next = { ...told };
  let changed = false;
  for (const name of Common.owned(player)) {
    const level = levelOf(player, name);
    if (level <= whole(told[name])) continue;
    next[name] = level;
    changed = true;
    if (quiet) continue;
    player.sendMessage(`<col=a35400>${name} grew to level ${level + 1}: ${growsOf(name)[level - 1].text}.</col>`);
    api.emitCustomEvent("relics:grew", { player, relic: name, level });
  }
  if (changed) player.setAttribute(TOLD_ATTRIBUTE, next);
}

function count(player, change) {
  const counts = { ...saved(player, COUNTS_ATTRIBUTE) };
  change(counts);
  player.setAttribute(COUNTS_ATTRIBUTE, counts);
}

function caught(player, amount) {
  if (!Common.isRealPlayer(player) || !(amount > 0)) return;
  count(player, (counts) => { counts.catches = whole(counts.catches) + whole(amount); });
}

/** A trial won on Hard (a Master win says "hard" too), by the style you won it with. */
function trialWon({ player, difficulty }) {
  if (difficulty !== "hard" || !Common.isRealPlayer(player)) return;
  let style = null;
  try { style = require("./Combat.Relics").styleOf(api.core.CombatFactory.getMethod(player).type()); } catch { style = null; }
  count(player, (counts) => {
    const trials = { ...counts.trials };
    trials.any = whole(trials.any) + 1;
    if (style) trials[style] = whole(trials[style]) + 1;
    counts.trials = trials;
  });
  later(player);
}

const waiting = new Set();
/** Once the event's other hearers have counted it. */
function later(player) {
  if (!Common.isRealPlayer(player) || waiting.has(player)) return;
  waiting.add(player);
  queueMicrotask(() => {
    waiting.delete(player);
    if (player.isRegistered?.() !== false) check(player);
  });
}

function attach(pluginApi, common) {
  api = pluginApi;
  Common = common;
  api.persistAttribute(COUNTS_ATTRIBUTE, {});
  api.persistAttribute(TOLD_ATTRIBUTE, null);
  api.onCustomEvent("bosstrial:won", trialWon);
  api.onCustomEvent("hunter:success", ({ player }) => caught(player, 1));
  api.onCustomEvent("idle:gathered", ({ player, skill, caught: amount }) => { if (skill === "Hunter") caught(player, amount); });
  for (const event of ["tasks:completed", "idle:paid-out", "slayer:task-completed", "treasure-trails:casket-opened", "collection-log:slot-filled", "pets:obtained"]) {
    api.onCustomEvent(event, (heard) => later(heard?.player));
  }
  api.onPlayerLevelUp?.((event) => later(event?.player));
  api.onPlayerLogin(({ player }) => {
    // The first login with growing relics: progress made before counts, told in one line.
    const first = Common.isRealPlayer(player) && !player.getAttribute(TOLD_ATTRIBUTE);
    check(player, { quiet: first });
    if (!first) return;
    const grown = [...Common.owned(player)].filter((name) => levelOf(player, name) > 0).length;
    if (!player.getAttribute(TOLD_ATTRIBUTE)) player.setAttribute(TOLD_ATTRIBUTE, {});
    if (grown > 0) player.sendMessage(`<col=a35400>Relics now grow with your progress: ${grown} of yours ${grown > 1 ? "have" : "has"} already grown. See the Relics window.</col>`);
  });
  // A relic bought already grown says so in its text, not as news.
  api.onCustomEvent("relics:unlocked", ({ player }) => check(player, { quiet: true }));
}

const refresh = (player) => reads.delete(player);

module.exports = { bind: (common) => { Common = common; }, attach, effectOf, levelOf, textOf, nextText, progress, goldMedals, check, refresh, growsOf, COUNTS_ATTRIBUTE, TOLD_ATTRIBUTE };
