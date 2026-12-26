/**
 * Shared by the Relics units: the plugin data (data/relics.json), the saved attributes, and the
 * points and tiers: a tier opens by the relic points EARNED in Tasks (spending never closes one;
 * the last tier also needs Hard trial wins), and relics are bought from the UNSPENT points
 * (earned + the talents' one-time credit - spent).
 *
 *   ask "tasks:points-earned" { player } -> points      (plugins/tasks)
 *   ask "tasks:hard-trial-wins" { player } -> wins       (plugins/tasks)
 */
const DATA = require("../data/relics.json");
const IdleWorld = require("../../idleworld/IdleWorld");

/** The relics owned, by name. */
const OWNED_ATTRIBUTE = "relics:owned";
/** Relic points spent on relics. */
const SPENT_ATTRIBUTE = "relics:spent";
/** Relic points refunded once for the talents (spendable, not earned). */
const TALENT_CREDIT_ATTRIBUTE = "relics:talent-credit";
/** True once the talent refund was paid. */
const TALENT_REFUNDED_ATTRIBUTE = "relics:talent-refunded";
/** The tier the window last showed (1-12). */
const TIER_ATTRIBUTE = "relics:tier";
/** Relics owned when they were toned down (data `weakened`), each to be returned once for its price; null until that login. */
const RETURNABLE_ATTRIBUTE = "relics:returnable";

const TIERS = DATA.tiers;
const RELICS = TIERS.flatMap((tier) => tier.relics.map((relic, slot) => ({ ...relic, tier: tier.tier, slot, price: tier.price })));
const BY_NAME = new Map(RELICS.map((relic) => [relic.name, relic]));
const LAST_TIER = TIERS.length;

const state = { api: null };
// Per player: the owned set as last read, rebuilt when the saved list changes (has() runs per hit).
const ownedCache = new WeakMap();

const isRealPlayer = (player) => player?.isPlayer?.() === true && player.isPlayerBot?.() !== true;
const fmt = (value) => Math.floor(Number(value) || 0).toLocaleString("en-US");

function init(api) {
  state.api = api;
}

/** A saved list of relic names, by the names they have now (data `renamed`). */
const names = (saved) => (Array.isArray(saved) ? saved : []).map((name) => DATA.renamed[name] ?? name);

/** The relic names a player owns. */
function owned(player) {
  const saved = player?.getAttribute?.(OWNED_ATTRIBUTE);
  const list = Array.isArray(saved) ? saved : [];
  const cached = ownedCache.get(player);
  if (cached && cached.list === list) return cached.set;
  const set = new Set(names(list).filter((name) => BY_NAME.has(name)));
  if (player && typeof player === "object") ownedCache.set(player, { list, set });
  return set;
}

/** Whether the player owns relic `name` (Idle World only; nobody owns one anywhere else). */
function has(player, name) {
  if (!IdleWorld.active() || player?.isPlayer?.() !== true) return false;
  return owned(player).has(name);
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
/** Relic points earned in Tasks. */
const earned = (player) => count(ask("tasks:points-earned", { player, points: 0 }).points);
const hardTrialWins = (player) => count(ask("tasks:hard-trial-wins", { player, wins: 0 }).wins);
const spent = (player) => count(player.getAttribute(SPENT_ATTRIBUTE));
const talentCredit = (player) => count(player.getAttribute(TALENT_CREDIT_ATTRIBUTE));
/** Points left to spend: earned, plus the talents' credit, less what relics cost. */
const unspent = (player) => Math.max(0, earned(player) + talentCredit(player) - spent(player));

const tierRow = (tier) => TIERS[tier - 1] ?? null;

/** Why tier `tier` is still shut, or null when it's open. */
function tierRefusal(player, tier, points = earned(player)) {
  const row = tierRow(tier);
  if (!row) return "There is no such tier.";
  if (points < row.opens) return `Tier ${tier} opens at ${fmt(row.opens)} relic points earned (${fmt(row.opens - points)} more).`;
  if (tier === LAST_TIER) {
    const wins = hardTrialWins(player);
    if (wins < DATA.hardTrialWins) return `Tier ${tier} also needs ${DATA.hardTrialWins} Hard trial wins (you have ${wins}).`;
  }
  return null;
}

const tierOpen = (player, tier, points) => tierRefusal(player, tier, points) === null;

/** The highest open tier (1 at least: tier 1 opens at 0). */
function openTiers(player) {
  const points = earned(player);
  return TIERS.filter((row) => tierOpen(player, row.tier, points)).map((row) => row.tier);
}

/** The next tier still shut, as { tier, row, why }, or null when every tier is open. */
function nextTier(player) {
  const points = earned(player);
  for (const row of TIERS) {
    const why = tierRefusal(player, row.tier, points);
    if (why) return { tier: row.tier, row, why };
  }
  return null;
}

/** Why the relic can't be bought now, or null. */
function buyRefusal(player, name) {
  const relic = BY_NAME.get(name);
  if (!relic) return "There is no such relic.";
  if (owned(player).has(name)) return `You already own ${name}.`;
  const shut = tierRefusal(player, relic.tier);
  if (shut) return shut;
  if (relic.after && !owned(player).has(relic.after)) return `${name} needs ${relic.after} first.`;
  const left = unspent(player);
  if (left < relic.price) return `${name} costs ${fmt(relic.price)} relic points; you have ${fmt(left)} to spend.`;
  return null;
}

/** Buys a relic; returns null on success or the reason it can't be bought. */
function buy(player, name) {
  if (!isRealPlayer(player)) return "Only players own relics.";
  const why = buyRefusal(player, name);
  if (why) return why;
  const relic = BY_NAME.get(name);
  // The tier is checked again here, on its own: whatever the saved points, credit or window say,
  // a relic is only ever bought from a tier that is open now.
  if (!Number.isInteger(relic.tier) || !tierRow(relic.tier) || !openTiers(player).includes(relic.tier)) {
    return tierRefusal(player, relic.tier) ?? `Tier ${relic.tier} is not open.`;
  }
  player.setAttribute(SPENT_ATTRIBUTE, spent(player) + relic.price);
  player.setAttribute(OWNED_ATTRIBUTE, [...owned(player), name]);
  state.api?.emitCustomEvent("relics:unlocked", { player, relic: name, tier: relic.tier });
  return null;
}

const returnables = (player) => names(player.getAttribute(RETURNABLE_ATTRIBUTE));
/** Whether the relic can be handed back for its full price: owned since before it was toned down, not returned yet, and no owned relic needs it. */
const canReturn = (player, name) => owned(player).has(name) && returnables(player).includes(name)
  && !RELICS.some((relic) => relic.after === name && owned(player).has(relic.name));

/** The first login after the relics were toned down: whichever of them the player owns can be returned. */
function noteReturnable(player) {
  if (Array.isArray(player.getAttribute(RETURNABLE_ATTRIBUTE))) return;
  const list = DATA.weakened.filter((name) => owned(player).has(name));
  player.setAttribute(RETURNABLE_ATTRIBUTE, list);
  if (list.length) player.sendMessage(`<col=8a6400>Relics were rebalanced. You can return ${list.join(", ")} for a full refund in the Relics window, once each.</col>`);
}

/** Hands a toned-down relic back; returns the points refunded (0 when it can't be). */
function giveBack(player, name) {
  if (!isRealPlayer(player) || !canReturn(player, name)) return 0;
  const { price } = BY_NAME.get(name);
  player.setAttribute(OWNED_ATTRIBUTE, [...owned(player)].filter((relic) => relic !== name));
  player.setAttribute(RETURNABLE_ATTRIBUTE, returnables(player).filter((relic) => relic !== name));
  player.setAttribute(SPENT_ATTRIBUTE, Math.max(0, spent(player) - price));
  return price;
}

/** The legendary tier's relics all owned. */
const legend = (player) => tierRow(LAST_TIER).relics.every((relic) => owned(player).has(relic.name));

/** A relic's numbers (data `effects[name]`). */
const effect = (name) => DATA.effects[name] ?? {};

module.exports = {
  DATA, TIERS, RELICS, BY_NAME, LAST_TIER, init, isRealPlayer, fmt, owned, has, ask, earned, hardTrialWins, spent,
  talentCredit, unspent, tierRow, tierRefusal, tierOpen, openTiers, nextTier, buyRefusal, buy, legend, effect, canReturn, noteReturnable, giveBack,
  OWNED_ATTRIBUTE, SPENT_ATTRIBUTE, TALENT_CREDIT_ATTRIBUTE, TALENT_REFUNDED_ATTRIBUTE, TIER_ATTRIBUTE, RETURNABLE_ATTRIBUTE,
  get api() { return state.api; },
};
