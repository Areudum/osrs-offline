"use strict";

/**
 * "Gear up": puts on what the player owns of a set, from the inventory first and else from the bank.
 * A forged copy counts as the item and goes before a plain one. What comes off goes to the bank.
 * It never buys anything, and an item that can't be worn yet (level, boss lock) stays where it is.
 */
const Guide = require("./Guide.GearGuide");

let core = null;
function bind(api) { core = api.core; }

/** Names a set's item goes by, the most forged first. */
const names = (itemId) => { const name = Guide.nameOf(itemId); return [...[...Guide.FORGED].reverse().map((tier) => `${name} ${tier}`), name].map((entry) => entry.toLowerCase()); };
const nameOf = (item) => (item?.getId?.() > 0 && item.getAmount?.() > 0 ? String(item.getDefinition().getName()).toLowerCase() : null);

/** Where the best copy is: { from: "worn" | container, slot, item }, or null. */
function find(player, itemId) {
  const slot = Guide.SLOTS.find((entry) => entry.slot === core.ItemDefinition.forId(itemId)?.getEquipmentType?.()?.getSlot?.())?.slot;
  for (const name of names(itemId)) {
    if (nameOf(player.getEquipment().getItems()[slot]) === name) return { from: "worn" };
    for (const from of [player.getInventory(), ...(player.getBanks?.() ?? []).slice(0, core.Bank.BANK_SEARCH_TAB_INDEX)]) {
      const at = from?.getItems?.().findIndex((item) => nameOf(item) === name) ?? -1;
      if (at >= 0) return { from, slot: at, item: from.getItems()[at] };
    }
  }
  return null;
}

/** Puts an inventory slot's item in the bank. */
const bank = (player, slot) => core.Bank.deposit(player, player.getInventory().getItems()[slot].getId(), slot, player.getInventory().getItems()[slot].getDefinition().isStackable() ? -1 : 1, true);

function wear(player, itemId) {
  const found = find(player, itemId);
  if (!found) return "missing";
  if (found.from === "worn") return "worn";
  const inventory = player.getInventory();
  const before = inventory.getItems().map((item) => item?.getId?.() ?? -1);
  let at = found.slot;
  const banked = found.from !== inventory;
  if (banked) {
    // One place for the item, and one more for a shield a two-handed weapon takes off.
    if (inventory.getFreeSlots() < 2) return "full";
    const amount = found.item.getDefinition().isStackable() ? found.item.getAmount() : 1;
    const id = found.item.getId();
    const stacked = found.item.getDefinition().isStackable() ? before.indexOf(id) : -1;
    // With its own state (charges, enchantments).
    const moved = found.item.clone();
    moved.setAmount(amount);
    found.from.deleteAtSlot(found.slot, amount);
    inventory.add(moved, true);
    at = inventory.getItems().findIndex((item, slot) => item?.getId?.() === id && (slot === stacked || before[slot] !== id));
  }
  const item = inventory.getItems()[at];
  if (nameOf(item) === null) return "missing";
  const id = item.getId();
  core.EquipPacketListener.equip(player, id, at, core.Inventory.INTERFACE_ID);
  const worn = player.getEquipment().getItems().some((entry) => entry?.getId?.() === id);
  // Whatever wasn't in the inventory before (the old gear, or the item itself when it can't be worn) goes to the bank.
  if (banked) inventory.getItems().forEach((entry, slot) => { if (nameOf(entry) !== null && entry.getId() !== before[slot]) bank(player, slot); });
  inventory.refreshItems();
  return worn ? "put on" : "refused";
}

/** `gear`: { slot name: item id }. Returns { worn, missing, refused, full } as item ids, or { busy: true }. */
function gearUp(player, gear) {
  if (core.CombatFactory.inCombat(player)) { player.sendMessage("You can't change gear from your bank during a fight."); return { busy: true }; }
  const result = { worn: [], missing: [], refused: [], full: [] };
  const already = [];
  for (const { key } of Guide.SLOTS) {
    if (!gear[key]) continue;
    const outcome = wear(player, gear[key]);
    (outcome === "worn" ? already : outcome === "put on" ? result.worn : result[outcome]).push(gear[key]);
  }
  const parts = [result.worn.length ? `You put on ${result.worn.length} item${result.worn.length === 1 ? "" : "s"}` : already.length ? "You already wear what you own of this set" : "You own nothing of this set yet"];
  if (result.missing.length && (result.worn.length || already.length)) parts.push(`${result.missing.length} still to get`);
  if (result.refused.length) parts.push(`${result.refused.map(Guide.nameOf).join(", ")} can't be worn yet`);
  if (result.full.length) parts.push("free two inventory slots for the rest");
  player.sendMessage(`${parts.join("; ")}.`);
  return result;
}

module.exports = { bind, gearUp, find };
