"use strict";

/**
 * One-time removal of the loot keys the old boss rates overpaid (silver 1 in 12 kills, bronze 1 in
 * 20: 83 silver keys in a day). At the first login after this update, up to 80 silver keys and every
 * bronze key leave the bank. Keys carried in the inventory stay.
 */

const IdleWorld = require("./IdleWorld");

const DONE_ATTRIBUTE = "idle:key-repair-2026-12";
const BRONZE_KEY = 50027;
const SILVER_KEY = 50028;
const SILVER_TAKEN = 80;

const isRealPlayer = (player) => player?.isPlayer?.() === true && player.isPlayerBot?.() !== true;

/** Takes up to `amount` of `id` from the player's bank tabs; returns how many. */
function takeFromBank(player, id, amount) {
  let left = amount;
  for (const tab of player.getBanks?.() ?? []) {
    const removed = Math.min(tab?.getAmount?.(id) ?? 0, left);
    if (removed <= 0) continue;
    tab.delete(id, removed);
    tab.refreshItems?.();
    left -= removed;
  }
  return amount - left;
}

function repair({ player }) {
  if (!IdleWorld.active() || !isRealPlayer(player) || player.getAttribute(DONE_ATTRIBUTE) === true) return;
  player.setAttribute(DONE_ATTRIBUTE, true);
  const silver = takeFromBank(player, SILVER_KEY, SILVER_TAKEN);
  const bronze = takeFromBank(player, BRONZE_KEY, Number.MAX_SAFE_INTEGER);
  const taken = [silver && `${silver} silver`, bronze && `${bronze.toLocaleString("en-US")} bronze`].filter(Boolean);
  if (taken.length) player.sendMessage(`<col=ff981f>Bosses dropped far too many loot keys: ${taken.join(" and ")} left your bank.</col>`);
}

module.exports = {
  attach(api) {
    // Kept in the save, so it never runs twice.
    api.persistAttribute(DONE_ATTRIBUTE, false);
    api.onPlayerLogin(repair);
  },
  _test: { repair, DONE_ATTRIBUTE, BRONZE_KEY, SILVER_KEY },
};
