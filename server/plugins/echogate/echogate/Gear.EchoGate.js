"use strict";
/**
 * Echo equipment as end-game gear (Idle World, custom; data/echo-gear.json): its own stats and
 * Exchange price, tradeable, and only bought on the Grand Exchange by a player who has had that item
 * as an Echo's drop (live or away; saved with the Echo loot, so selling it keeps the right to buy).
 *
 *   "item-overrides" definition source   the stats and prices, before the items load
 *   "ge:buy-lock" { player, itemId } -> reason, "ge:offer-confirmed"   the lock on the Exchange
 */
const GEAR = require("../data/echo-gear.json");
const variants = require("../../../data/definitions/npc-encounter-variants.json").bosses;

const byId = new Map(GEAR.items.map((item) => [item.id, item]));
/** The item a form of it stands for (the empty Drygore blowpipe: the loaded one). */
const baseOf = (itemId) => GEAR.also[itemId]?.of ?? Number(itemId);
const gearOf = (itemId) => byId.get(baseOf(itemId)) ?? null;

/** Each item's boss, by the table that drops it (under any of its forms). */
const bossOf = new Map(Object.entries(variants).flatMap(([boss, { unique_table: table }]) =>
  (table?.entries ?? []).map((entry) => [baseOf(entry.item_id), boss])));

function rows() {
  const row = (id, { price, bonuses }) => ({ id, tradeable: true, ...(price ? { grandExchangeValue: price } : {}), ...(bonuses ? { bonuses } : {}) });
  return [...GEAR.items.map((item) => row(item.id, item)), ...Object.entries(GEAR.also).filter(([, form]) => form.price).map(([id, form]) => row(Number(id), form))];
}

/** Whether an Echo has ever dropped this item for the player. */
function received(player, itemId) {
  const { stateOf } = require("../../modes/echobosses/Loot.EchoBosses");
  const base = baseOf(itemId);
  return Object.keys(stateOf(player)?.received ?? {}).some((key) => baseOf(key.split(":").pop()) === base);
}

/** Why the player can't buy this item on the Exchange yet, or null. */
function buyRefusal(player, itemId) {
  if (!gearOf(itemId) || received(player, itemId)) return null;
  const boss = require("./Gate.EchoGate").byKey(bossOf.get(baseOf(itemId)));
  return `You can't buy this until ${boss?.name ?? "its Echo boss"} has dropped it for you once.`;
}

function attach(api) {
  api.onCustomEvent("ge:buy-lock", (request) => {
    request.reason ??= buyRefusal(request.player, request.itemId);
  });
  api.onCustomEvent("ge:offer-confirmed", (offer) => {
    if (offer.sell || offer.accepted === false) return;
    const reason = buyRefusal(offer.player, api.core.ItemDefinition.forId(offer.itemId).unNote());
    if (!reason) return;
    offer.accepted = false;
    offer.player.sendMessage(`<col=ef1020>${reason}</col>`);
  });
}

module.exports = { GEAR, rows, attach, gearOf, baseOf, received, buyRefusal };
