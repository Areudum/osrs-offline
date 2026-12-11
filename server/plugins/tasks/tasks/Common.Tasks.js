/**
 * Shared by the Tasks units: the plugin data (data/tasks.json), the saved attributes and small
 * helpers (who counts, handing over an item, a tier's points and name).
 */
const DATA = require("../data/tasks.json");

/** Completed task ids, each paid once. */
const COMPLETED_ATTRIBUTE = "tasks:completed";
/** Every relic point Tasks has paid (tasks and collection log slots); Relics keeps its own spent count. */
const POINTS_ATTRIBUTE = "tasks:points-earned";
/** Collection log slots (item ids) already paid. */
const CLOG_PAID_ATTRIBUTE = "tasks:clog-paid";
/** Boss trials won: { boss log name: best difficulty, "normal" | "hard" | "master" }. */
const TRIALS_ATTRIBUTE = "tasks:trials";
/** The highest sacrifice rank heard of. */
const SACRIFICE_ATTRIBUTE = "tasks:sacrifice-rank";
/** True once the first login with Tasks has credited everything done before. */
const STARTED_ATTRIBUTE = "tasks:started";
/** The task list's saved dropdown filters: filter key -> value. */
const FILTERS_ATTRIBUTE = "tasks:filters";
/** The Rested bounty: { day, list: [{ boss, need, kills }] }. */
const BOUNTY_ATTRIBUTE = "tasks:bounty";
/** True once the progress shop's unspent points were refunded. */
const REFUNDED_ATTRIBUTE = "tasks:shop-refunded";

const state = { api: null, core: null };

const isRealPlayer = (player) => player?.isPlayer?.() === true && player.isPlayerBot?.() !== true;
const fmt = (value) => Math.floor(Number(value) || 0).toLocaleString("en-US");

/** The points a list tier pays: tiers 1-5 the Leagues amounts, 6-11 a combat achievement tier's. */
function pointsOfTier(tier) {
  if (tier >= 1 && tier <= DATA.tiers.length) return DATA.tiers[tier - 1].points;
  const index = DATA.combat.listTiers.indexOf(tier);
  return index >= 0 ? DATA.combat.points[index] : 0;
}

/** "Easy" .. "Master" for 1-5. */
const tierName = (tier) => DATA.tiers[tier - 1]?.name ?? "";

/** Into the inventory, or the bank when it's full; tokens through the rewards plugin. */
function give(player, itemId, amount) {
  if (!(amount > 0)) return;
  const token = { player, itemId, amount, handled: false };
  state.api.emitCustomEvent("rewards:give-token", token);
  if (token.handled) return;
  const { Item, Bank } = state.core;
  const inventory = player.getInventory();
  const item = new Item(itemId, amount);
  if ((inventory.getAddableAmount?.(item) ?? 0) >= amount) inventory.adds(itemId, amount);
  else player.getBank(Bank.getTabForItem(player, itemId)).add(item, true);
}

function ask(event, request) {
  state.api.emitCustomEvent(event, request);
  return request;
}

function init(api) {
  state.api = api;
  state.core = api.core;
}

module.exports = {
  DATA, init, isRealPlayer, fmt, pointsOfTier, tierName, give, ask,
  COMPLETED_ATTRIBUTE, POINTS_ATTRIBUTE, CLOG_PAID_ATTRIBUTE, TRIALS_ATTRIBUTE, SACRIFICE_ATTRIBUTE,
  STARTED_ATTRIBUTE, FILTERS_ATTRIBUTE, BOUNTY_ATTRIBUTE, REFUNDED_ATTRIBUTE,
  get api() { return state.api; },
  get core() { return state.core; },
};
