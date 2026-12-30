/**
 * Shared by the units of the perk web: the plugin data (data/relics.json), the saved attributes,
 * the levels and the web itself.
 *
 * Task points (earned in Tasks, plus the talents' one-time credit) give levels; every level is one
 * web point, and a perk costs its size in web points. Perks are unlocked one at a time: a perk
 * opens when it touches an owned one (the Heart, id 0, is everyone's) and every perk it `needs` is
 * owned. A combo touches nothing: it only needs its two perks. All of them can be owned.
 *
 *   ask "tasks:points-earned" { player } -> points      (plugins/tasks)
 */
const DATA = require("../data/relics.json");
const IdleWorld = require("../../idleworld/IdleWorld");

/** The perks owned, by name. */
const OWNED_ATTRIBUTE = "relics:owned";
/** True once the character's web has begun; before that OWNED holds relics of the old tiers. */
const WEB_ATTRIBUTE = "relics:web";
/** The web's layout the owned perks were last fitted to (LAYOUT). */
const LAYOUT_ATTRIBUTE = "relics:web-layout";
/** 2: perks open at levels, the strongest last. 3: Auto-Restock and Green Thumb changed places (refit). */
const LAYOUT = 3;
/** The level last told to the player. */
const LEVEL_ATTRIBUTE = "relics:level";
/** Task points refunded once for the talents. */
const TALENT_CREDIT_ATTRIBUTE = "relics:talent-credit";
/** True once the talent refund was paid. */
const TALENT_REFUNDED_ATTRIBUTE = "relics:talent-refunded";

const PERKS = DATA.perks;
const BY_NAME = new Map(PERKS.map((perk) => [perk.name, perk]));
const BY_ID = new Map(PERKS.map((perk) => [perk.id, perk]));
const HEART = 0;
/** id -> the ids it touches, both ways. */
const TOUCHES = new Map([[HEART, new Set()], ...PERKS.map((perk) => [perk.id, new Set()])]);
for (const perk of PERKS) {
  for (const id of perk.links) {
    TOUCHES.get(perk.id).add(id);
    TOUCHES.get(id).add(perk.id);
  }
}
const isCombo = (perk) => perk.links.length === 0;
const LARGE = PERKS.filter((perk) => perk.size === 4);
/** Every level there is: one for each web point the whole web costs. */
const MAX_LEVEL = PERKS.reduce((sum, perk) => sum + perk.size, 0);
const STEP = (DATA.levels.points - MAX_LEVEL * DATA.levels.base) / ((MAX_LEVEL * (MAX_LEVEL - 1)) / 2);

const state = { api: null };
// Per player: the owned set as last read, rebuilt when the saved list changes (has() runs per hit).
const ownedCache = new WeakMap();

const isRealPlayer = (player) => player?.isPlayer?.() === true && player.isPlayerBot?.() !== true;
const fmt = (value) => Math.floor(Number(value) || 0).toLocaleString("en-US");

function init(api) {
  state.api = api;
}

const begun = (player) => player?.getAttribute?.(WEB_ATTRIBUTE) === true;

/**
 * The perk names a player owns. Before the web has begun, the old tiers' relics count under the
 * perk that carries their effect (data `renamed`), so the trip running at the change still pays.
 */
function owned(player) {
  const saved = player?.getAttribute?.(OWNED_ATTRIBUTE);
  const list = Array.isArray(saved) ? saved : [];
  const cached = ownedCache.get(player);
  if (cached && cached.list === list) return cached.set;
  const set = new Set(list.map((name) => DATA.renamed[name] ?? name).filter((name) => BY_NAME.has(name)));
  if (player && typeof player === "object") ownedCache.set(player, { list, set });
  return set;
}

/** Whether the player owns perk `name` (Idle World only; nobody owns one anywhere else). */
function has(player, name) {
  if (!IdleWorld.active() || player?.isPlayer?.() !== true) return false;
  return owned(player).has(name);
}

/** Whether the web has begun and its perks stand on today's layout. */
const settled = (player) => begun(player) && Number(player.getAttribute(LAYOUT_ATTRIBUTE)) >= LAYOUT;

/**
 * Fits a web of an older layout once. From 2, Auto-Restock turns into Green Thumb, which stands in its
 * place for the same points; before 2 it starts over: every perk goes, every point comes back.
 */
function refit(player) {
  if (settled(player)) return false;
  const had = owned(player).size;
  const from = Number(player.getAttribute(LAYOUT_ATTRIBUTE)) || 0;
  player.setAttribute(LAYOUT_ATTRIBUTE, LAYOUT);
  if (from === 2) {
    if (!owned(player).has("Auto-Restock")) return true;
    // Green Thumb was already there: Auto-Restock's points come back instead.
    player.setAttribute(OWNED_ATTRIBUTE, [...new Set([...owned(player)].map((name) => (name === "Auto-Restock" ? "Green Thumb" : name)))]);
    player.sendMessage(`<col=8a6400>Auto-Restock now opens at perk web level ${BY_NAME.get("Auto-Restock").level}. Green Thumb took its place in your web.</col>`);
    return true;
  }
  player.setAttribute(OWNED_ATTRIBUTE, []);
  if (had > 0) player.sendMessage(`<col=8a6400>The perk web is rebalanced and starts over: all ${fmt(unspent(player))} of your perk points are back to spend (::perks).</col>`);
  return true;
}

/** Starts the character's web, empty: the old relics go, and every level's point is there to spend. */
function begin(player) {
  if (begun(player)) return refit(player);
  const old = owned(player).size;
  player.setAttribute(OWNED_ATTRIBUTE, []);
  player.setAttribute(WEB_ATTRIBUTE, true);
  player.setAttribute(LAYOUT_ATTRIBUTE, LAYOUT);
  player.setAttribute(LEVEL_ATTRIBUTE, level(player));
  if (old > 0) {
    player.sendMessage(`<col=8a6400>Relics are now a perk web. Your tasks so far make you level ${level(player)}: ${fmt(unspent(player))} perk points to spend (::perks).</col>`);
  }
  return true;
}

function ask(event, request) {
  try {
    state.api?.emitCustomEvent(event, request);
  } catch {
    // a plugin that isn't loaded answers nothing
  }
  return request;
}

/** A whole count of 0 or more: anything else saved or answered (a word, a list, NaN, Infinity, below 0) counts as 0. */
const count = (value) => {
  if (typeof value !== "number" && !(typeof value === "string" && /^\s*\d+(\.\d+)?\s*$/.test(value))) return 0;
  const number = Math.floor(Number(value));
  return Number.isFinite(number) && number > 0 ? number : 0;
};
const talentCredit = (player) => count(player.getAttribute(TALENT_CREDIT_ATTRIBUTE));
/** Points that count toward levels: earned in Tasks, plus the talents' credit. */
const earned = (player) => count(ask("tasks:points-earned", { player, points: 0 }).points) + talentCredit(player);

/** The task points level `level` takes in all. */
const pointsFor = (level) => Math.round(level * DATA.levels.base + (STEP * level * (level - 1)) / 2);
function levelFor(points) {
  let level = 0;
  while (level < MAX_LEVEL && pointsFor(level + 1) <= points) level++;
  return level;
}
const level = (player) => levelFor(earned(player));
/** Web points spent: the size of every perk owned. */
const spent = (player) => [...owned(player)].reduce((sum, name) => sum + BY_NAME.get(name).size, 0);
/** Web points left to spend. */
const unspent = (player) => (begun(player) ? Math.max(0, level(player) - spent(player)) : 0);

const ownedIds = (player) => new Set([...owned(player)].map((name) => BY_NAME.get(name).id));

/** Why the perk can't be unlocked now, or null. */
function unlockRefusal(player, name) {
  const perk = BY_NAME.get(name);
  if (!perk) return "There is no such perk.";
  if (ownedIds(player).has(perk.id)) return `You already own ${name}.`;
  const why = shut(player, perk);
  if (why) return why;
  const left = unspent(player);
  if (left < perk.size) return `${name} costs ${perk.size} perk point${perk.size > 1 ? "s" : ""}; you have ${left}.`;
  return null;
}

/** Why a perk can't stand on the player's web, points aside: its level, what it needs, what it touches. Null when it can. */
function shut(player, perk) {
  const { name } = perk;
  const own = ownedIds(player);
  if (level(player) < (perk.level ?? 0)) return `${name} opens at perk web level ${perk.level}.`;
  const missing = perk.needs.filter((id) => !own.has(id)).map((id) => BY_ID.get(id).name);
  if (missing.length) return `${name} needs ${missing.join(" and ")} first.`;
  if (!isCombo(perk) && ![...TOUCHES.get(perk.id)].some((id) => id === HEART || own.has(id))) {
    return `${name} opens once you own a perk next to it.`;
  }
  return null;
}

/** Unlocks one perk; returns null on success or the reason it can't be. */
function unlock(player, name) {
  if (!isRealPlayer(player)) return "Only players own perks.";
  begin(player);
  const why = unlockRefusal(player, name);
  if (why) return why;
  player.setAttribute(OWNED_ATTRIBUTE, [...owned(player), name]);
  state.api?.emitCustomEvent("relics:unlocked", { player, relic: name, size: BY_NAME.get(name).size });
  return null;
}

/** Whether the web still holds without the perk: nothing owned needs it or hangs loose. */
function canGiveBack(player, name) {
  const perk = BY_NAME.get(name);
  const own = ownedIds(player);
  if (!perk || !own.delete(perk.id)) return false;
  if ([...own].some((id) => BY_ID.get(id).needs.includes(perk.id))) return false;
  const reached = new Set([HEART]);
  const queue = [HEART];
  while (queue.length) {
    for (const id of TOUCHES.get(queue.pop())) {
      if (reached.has(id) || !own.has(id)) continue;
      reached.add(id);
      queue.push(id);
    }
  }
  return [...own].every((id) => isCombo(BY_ID.get(id)) || reached.has(id));
}

/** Gives a perk back for its points; returns the points (0 when other perks hang on it). */
function giveBack(player, name) {
  if (!isRealPlayer(player) || !canGiveBack(player, name)) return 0;
  player.setAttribute(OWNED_ATTRIBUTE, [...owned(player)].filter((perk) => perk !== name));
  state.api?.emitCustomEvent("relics:given-back", { player, relic: name });
  return BY_NAME.get(name).size;
}

/** Every large perk owned. */
const legend = (player) => LARGE.every((perk) => owned(player).has(perk.name));

/** A perk's numbers (data `effects[name]`). */
const effect = (name) => DATA.effects[name] ?? {};

/** The sum of `field` over the perks of `names` the player owns. */
const sum = (player, names, field) => names.reduce((total, name) => total + (has(player, name) ? Number(effect(name)[field]) || 0 : 0), 0);

module.exports = {
  DATA, PERKS, BY_NAME, BY_ID, MAX_LEVEL, LARGE, init, isRealPlayer, fmt, owned, ownedIds, has, begun, begin, ask, earned, pointsFor, levelFor, level,
  spent, talentCredit, unspent, unlockRefusal, unlock, canGiveBack, giveBack, legend, effect, sum,
  settled, OWNED_ATTRIBUTE, WEB_ATTRIBUTE, LAYOUT_ATTRIBUTE, LAYOUT, LEVEL_ATTRIBUTE, TALENT_CREDIT_ATTRIBUTE, TALENT_REFUNDED_ATTRIBUTE,
  get api() { return state.api; },
};
