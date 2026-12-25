"use strict";
/** Shared by the trade goods' units: the numbers (data/trade-goods.json), what a player holds, and taking it. */
const DATA = require("../data/trade-goods.json");
const IdleWorld = require("../../idleworld/IdleWorld");
const Owned = require("../../trading/trading/Owned.Trading");

const state = { api: null, core: null };
function bind(api) {
  state.api = api;
  state.core = api.core;
}

const isReal = (player) => player?.isPlayer?.() === true && player.isPlayerBot?.() !== true;
/** Whether these items do anything for this player: only in the Idle World. */
const works = (player) => IdleWorld.active() && !!state.core && isReal(player);
const owns = (player, key) => works(player) && Owned.has(player, key);

const itemName = (id) => state.core.ItemDefinition.forId(Number(id))?.getName?.() ?? `item ${id}`;
const fmt = (value) => Math.floor(Number(value) || 0).toLocaleString("en-US");

/** The bank's tabs, without the search results. */
const banks = (player) => (player.getBanks?.() ?? []).filter((tab, index) => tab && index !== state.core.Bank.BANK_SEARCH_TAB_INDEX);
const places = (player) => [player.getInventory?.(), ...banks(player)].filter(Boolean);
/** How many of an item the bag and the bank hold. */
const held = (player, id) => places(player).reduce((sum, container) => sum + (container.getAmount?.(id) ?? 0), 0);

/** Takes up to `amount` of an item, the bag first, then the bank; returns what it took. */
function take(player, id, amount) {
  let left = Math.max(0, Math.floor(amount));
  for (const container of places(player)) {
    if (left <= 0) break;
    const taken = Math.min(left, container.getAmount?.(id) ?? 0);
    if (!(taken > 0)) continue;
    container.delete(id, taken);
    left -= taken;
  }
  return Math.max(0, Math.floor(amount)) - left;
}

/** Puts items in the bag, or in the bank when it's full; false when neither has room. */
function give(player, id, amount) {
  const { core } = state;
  const item = new core.Item(id, amount);
  const inventory = player.getInventory();
  if (inventory.getFreeSlots() > 0 || (item.getDefinition().isStackable() && inventory.contains(id))) {
    inventory.adds(id, amount);
    return true;
  }
  return bank(player, id, amount);
}
/** Puts items in the bank; false when it has no room. */
function bank(player, id, amount) {
  const { core } = state;
  const tab = player.getBank(core.Bank.getTabForItem(player, id));
  if (!tab || (!tab.contains(id) && tab.getFreeSlots() <= 0)) return false;
  tab.add(new core.Item(id, amount), true);
  return true;
}

/** Notes an item used up while away (the recap's "Used"). */
const note = (used, id, amount) => { if (used && amount > 0) used.set(id, (used.get(id) ?? 0) + amount); };

/** Ticks as words: "30 minutes". */
function minutes(ticks) {
  const count = Math.max(1, Math.round((ticks * 0.6) / 60));
  return `${count} minute${count === 1 ? "" : "s"}`;
}

module.exports = { DATA, state, bind, isReal, works, owns, Owned, itemName, fmt, places, banks, held, take, give, bank, note, minutes };
