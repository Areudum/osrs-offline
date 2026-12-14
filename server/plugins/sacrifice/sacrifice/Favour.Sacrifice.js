/**
 * Favour, ranks and boons (custom, not OSRS): what the altar takes and what it gives for it, the
 * offerings log (a first offering gives more), buying and refunding boons, the auto-offer list
 * and the altar tray (swept items wait there a day before they burn).
 *
 * Every point of favour earned goes to the balance (spent on boons) and to lifetime favour (sets
 * the rank). Spending never lowers the rank.
 */
const DATA = require("../data/sacrifice.json");

const BALANCE_ATTRIBUTE = "sacrifice:balance";
const LIFETIME_ATTRIBUTE = "sacrifice:lifetime";
const BOONS_ATTRIBUTE = "sacrifice:boons"; // { key: level }
const OFFERED_ATTRIBUTE = "sacrifice:offered"; // { itemId: count }: the offerings log
const AUTO_OFFER_ATTRIBUTE = "sacrifice:auto-offer"; // [itemId]
const TRAY_ATTRIBUTE = "sacrifice:tray"; // [{ id, amount, at }]
const REFUND_AT_ATTRIBUTE = "sacrifice:refund-at"; // when the last weekly refund was used
const RANK_REACHED_ATTRIBUTE = "sacrifice:rank-reached"; // the highest rank announced ("sacrifice:rank")

const COINS = 995;
const CUSTOM_FIRST_ID = 50000;
const DAY_MS = 24 * 60 * 60 * 1000;
const TRAY_MS = DAY_MS;
const AMMUNITION_SLOT = 13;
const AMULET_SLOT = 2;
const RING_SLOT = 12;
const WEAPON_SLOT = 3;
/** Tools Sweep never takes, whatever they're worth (the plan: no pickaxes, axes or harpoons). */
const TOOL_NAME = /\b(pickaxe|axe|harpoon|hammer|chisel|knife|tinderbox|secateurs|rake|spade|trowel|dibber|net|rod|machete|saw|shears|bucket)\b/i;
/** Never offered: things you eat, drink or use up. */
const CONSUMABLE_ACTION = /^(eat|drink|bury|scatter|read|open|break|crush|rub)$/i;

let api;
let core;
const BOONS = DATA.boons.map((boon) => ({ ...boon, levels: boon.costs.length }));
const BOON_BY_KEY = new Map(BOONS.map((boon) => [boon.key, boon]));
/** Gilded items (Gilded.Sacrifice.js) answer with their base item; set on attach. */
let gildedBaseOf = () => null;

const fmt = (value) => Math.floor(Number(value) || 0).toLocaleString("en-US");
const isReal = (player) => player?.isPlayer?.() === true && player.isPlayerBot?.() !== true;
const objectAttribute = (player, key) => {
  const value = player.getAttribute(key);
  return value && typeof value === "object" && !Array.isArray(value) ? { ...value } : {};
};
const arrayAttribute = (player, key) => {
  const value = player.getAttribute(key);
  return Array.isArray(value) ? [...value] : [];
};

const balance = (player) => Math.max(0, Number(player.getAttribute(BALANCE_ATTRIBUTE)) || 0);
const lifetime = (player) => Math.max(0, Number(player.getAttribute(LIFETIME_ATTRIBUTE)) || 0);

/** The rank for this much lifetime favour (1 to 20). */
function rankFor(favour) {
  let rank = 1;
  DATA.ranks.forEach((need, index) => { if (favour >= need) rank = index + 1; });
  return rank;
}
const rank = (player) => rankFor(lifetime(player));
const maxRank = () => DATA.ranks.length;
/** Lifetime favour the next rank needs, or null at the top rank. */
const nextRankAt = (player) => DATA.ranks[rank(player)] ?? null;

// ---------------------------------------------------------------- What the altar takes

const definitionOf = (itemId) => core.ItemDefinition.forId(Number(itemId));
const baseIdOf = (itemId) => definitionOf(itemId)?.unNote?.() ?? Number(itemId);
const nameOf = (itemId) => definitionOf(itemId)?.getName?.() ?? `item ${itemId}`;

function inventoryActions(itemId) {
  const cached = core.CacheDefinitions?.getItem?.(itemId);
  return (cached?.inventoryActions ?? cached?.options ?? []).filter(Boolean).map(String);
}

/** Worn gear: a weapon, armour or jewellery slot (not ammunition), one per slot. */
function isGear(itemId) {
  const definition = definitionOf(itemId);
  if (!definition || definition.isStackable?.()) return false;
  const slot = definition.getEquipmentType?.()?.getSlot?.() ?? -1;
  return slot >= 0 && slot !== AMMUNITION_SLOT;
}
const isJewellery = (itemId) => [AMULET_SLOT, RING_SLOT].includes(definitionOf(itemId)?.getEquipmentType?.()?.getSlot?.());
const isTool = (itemId) => TOOL_NAME.test(nameOf(itemId)) && !/battleaxe|thrownaxe|throwing axe/i.test(nameOf(itemId));

/** A collection log item (a boss or monster's unique drop). */
function isLogItem(itemId) {
  const request = { itemId: Number(itemId), logged: false };
  api.emitCustomEvent("collection-log:is-item", request);
  return request.logged === true;
}

/** Whether the player has filled this item's collection log slot (true for items the log doesn't have). */
function logSlotFilled(player, itemId) {
  if (!isLogItem(itemId)) return true;
  const request = { player, itemId: Number(itemId), count: 0 };
  api.emitCustomEvent("collection-log:obtained", request);
  return Number(request.count) > 0;
}

/** GE value of one (a gilded item counts as its base item). */
function geValue(itemId) {
  const base = baseIdOf(itemId);
  const gildedOf = gildedBaseOf(base);
  const definition = definitionOf(gildedOf ?? base);
  return Math.max(0, Number(definition?.getGrandExchangeValue?.()) || 0);
}

/**
 * Why the altar won't take this item by hand, or null when it will: gear or a unique drop worth
 * 50k or more, tradeable, not a custom item (a gilded item is the one exception), nothing you eat,
 * drink or use up.
 */
function refusal(itemId) {
  const base = baseIdOf(itemId);
  if (base === COINS) return "The altar has no use for coins.";
  if (gildedBaseOf(base) !== null) return null;
  if (base >= CUSTOM_FIRST_ID) return "The altar won't take that.";
  const definition = definitionOf(base);
  if (!definition?.isTradeable?.()) return "The altar only takes items you could trade.";
  if (definition.isStackable?.()) return "The altar takes gear and unique drops, not supplies.";
  if (inventoryActions(base).some((action) => CONSUMABLE_ACTION.test(action))) return "The altar takes gear and unique drops, not supplies.";
  if (!isGear(base) && !isLogItem(base)) return "The altar takes gear and unique drops: weapons, armour, tools, jewellery and boss uniques.";
  if (geValue(base) < DATA.minimumValue) return `The altar only takes items worth ${fmt(DATA.minimumValue)} coins or more.`;
  return null;
}

/**
 * Whether Sweep may take this drop: worn gear (weapons, armour, jewellery) under its limit, never a
 * tool, stackable or untradeable item, and never one whose collection log slot isn't filled yet.
 */
function sweepable(player, itemId) {
  const base = baseIdOf(itemId);
  if (base === COINS || base >= CUSTOM_FIRST_ID) return false;
  const definition = definitionOf(base);
  if (!definition?.isTradeable?.() || !isGear(base) || isTool(base)) return false;
  if (inventoryActions(base).some((action) => CONSUMABLE_ACTION.test(action))) return false;
  const value = geValue(base);
  const limit = BOON_BY_KEY.get("sweep").maxValue;
  if (!(value > 0) || value >= limit) return false;
  const slot = definition.getEquipmentType().getSlot();
  if (slot !== WEAPON_SLOT && !isJewellery(base) && slot < 0) return false;
  return logSlotFilled(player, base);
}

/**
 * Favour for `amount` of an item offered together: 1 per 1,000 coins of GE value (a gilded item
 * 10 times its base's), +50% on one of them if it's never been offered before, +20% on all with
 * Bulk Rites when 10 or more go at once. Swept items are worth their real (small) value.
 */
function favourFor(player, itemId, amount) {
  const base = baseIdOf(itemId);
  const gilded = gildedBaseOf(base) !== null;
  const each = (geValue(base) / DATA.coinsPerFavour) * (gilded ? BOON_BY_KEY.get("gilded-drops").favourMultiplier : 1);
  let total = each * amount;
  const first = !(Number(objectAttribute(player, OFFERED_ATTRIBUTE)[base]) > 0);
  if (first) total += each * DATA.firstOfferBonus;
  const bulk = BOON_BY_KEY.get("bulk-rites");
  const bulked = level(player, "bulk-rites") > 0 && amount >= bulk.minimum;
  if (bulked) total *= 1 + bulk.values[0];
  return { each, total: Math.floor(total), first, bulked };
}

/** Adds earned favour to the balance and lifetime, announcing ranks 5, 10, 15 and 20. */
function earn(player, favour) {
  const gained = Math.floor(Number(favour) || 0);
  if (gained <= 0) return 0;
  const before = rank(player);
  player.setAttribute(BALANCE_ATTRIBUTE, balance(player) + gained);
  player.setAttribute(LIFETIME_ATTRIBUTE, lifetime(player) + gained);
  const after = rank(player);
  if (after > before) {
    player.sendMessage(`<col=a35400>Your altar rank is now ${after}.</col>`);
    const reached = Number(player.getAttribute(RANK_REACHED_ATTRIBUTE)) || 1;
    for (const taskRank of DATA.taskRanks) {
      if (taskRank > reached && taskRank <= after) api.emitCustomEvent("sacrifice:rank", { player, rank: taskRank });
    }
    if (after > reached) player.setAttribute(RANK_REACHED_ATTRIBUTE, after);
  }
  return gained;
}

/**
 * Burns stacks: [{ id, amount }] already taken off the player. Logs each item, earns its favour and
 * returns { favour, lines: [{ id, amount, favour, first }] }. `source` names where they came from
 * for "sacrifice:offered" ("altar", "auto-offer", "tray").
 */
function burn(player, stacks, source = "altar") {
  const offered = objectAttribute(player, OFFERED_ATTRIBUTE);
  const lines = [];
  let favour = 0;
  // The same item twice in one batch counts once, so the bulk and first-offer rules see it whole.
  const merged = new Map();
  for (const { id, amount } of stacks) {
    const base = baseIdOf(id);
    if (amount > 0) merged.set(base, (merged.get(base) ?? 0) + amount);
  }
  for (const [id, amount] of merged) {
    const worth = favourFor(player, id, amount);
    offered[id] = (Number(offered[id]) || 0) + amount;
    player.setAttribute(OFFERED_ATTRIBUTE, { ...offered });
    favour += worth.total;
    lines.push({ id, amount, favour: worth.total, first: worth.first, bulked: worth.bulked });
  }
  earn(player, favour);
  if (lines.length) api.emitCustomEvent("sacrifice:offered", { player, source, favour, lines });
  return { favour, lines };
}

/** The inventory stacks the altar takes: [{ slot, id, amount, favour }]. */
function inventoryOffer(player) {
  const offer = [];
  player.getInventory().getItems().forEach((item, slot) => {
    if (!item || item.getId() < 0 || item.getAmount() <= 0 || refusal(item.getId())) return;
    offer.push({ slot, id: item.getId(), amount: item.getAmount(), favour: favourFor(player, item.getId(), item.getAmount()).total });
  });
  return offer;
}

/** Takes these inventory stacks (each only if still in its slot) and burns them at the altar. */
function offerFromInventory(player, stacks) {
  const inventory = player.getInventory();
  const taken = [];
  for (const stack of stacks) {
    const item = inventory.getItems()[stack.slot];
    if (!item || item.getId() !== stack.id || item.getAmount() < stack.amount || refusal(stack.id)) continue;
    inventory.deletedItem(new core.Item(stack.id, stack.amount), stack.slot, true);
    taken.push({ id: stack.id, amount: stack.amount });
  }
  const result = burn(player, taken, "altar");
  if (result.favour > 0) {
    const first = result.lines.some((line) => line.first) ? " (a first offering: +50%)" : "";
    player.sendMessage(`<col=a35400>The altar takes your offering: +${fmt(result.favour)} favour${first}.</col>`);
  }
  return result;
}

// ---------------------------------------------------------------- Boons

const boon = (key) => BOON_BY_KEY.get(key) ?? null;
const ownedLevels = (player) => objectAttribute(player, BOONS_ATTRIBUTE);
function level(player, key) {
  const entry = boon(key);
  if (!entry) return 0;
  if (entry.free) return rank(player) >= entry.rank ? 1 : 0;
  return Math.min(entry.levels, Math.max(0, Number(ownedLevels(player)[key]) || 0));
}
const has = (player, key) => level(player, key) > 0;
/** A boon's value at the player's level (its `values` row), or 0 without it. */
const valueOf = (player, key) => {
  const at = level(player, key);
  return at > 0 ? Number(boon(key).values?.[at - 1]) || 0 : 0;
};
const groupOpen = (player, entry) => rank(player) >= entry.rank;
/** Favour spent on a boon so far (what a refund gives back). */
const spentOn = (player, key) => boon(key).costs.slice(0, level(player, key)).reduce((sum, cost) => sum + cost, 0);

/** Buys a boon's next level; the reason it can't, or null. */
function buy(player, key) {
  const entry = boon(key);
  if (!entry) return "There's no such boon.";
  if (entry.free) return `${entry.name} opens by itself at rank ${entry.rank}.`;
  if (!groupOpen(player, entry)) return `${entry.name} opens at altar rank ${entry.rank}.`;
  const at = level(player, key);
  if (at >= entry.levels) return `You already have all of ${entry.name}.`;
  if (entry.requires && !has(player, entry.requires)) return `${entry.name} needs ${boon(entry.requires).name} first.`;
  const cost = entry.costs[at];
  const have = balance(player);
  if (have < cost) return `${entry.name} costs ${fmt(cost)} favour; you have ${fmt(have)}.`;
  player.setAttribute(BALANCE_ATTRIBUTE, have - cost);
  player.setAttribute(BOONS_ATTRIBUTE, { ...ownedLevels(player), [key]: at + 1 });
  api.emitCustomEvent("sacrifice:boon", { player, key, level: at + 1 });
  return null;
}

/** When the weekly refund can next be used (ms), 0 if now. */
function refundReadyAt(player) {
  const last = Number(player.getAttribute(REFUND_AT_ATTRIBUTE)) || 0;
  const ready = last + DATA.refundCooldownDays * DAY_MS;
  return ready > Date.now() ? ready : 0;
}

/** Refunds a whole boon for all its favour, once a week; the reason it can't, or null. */
function refund(player, key) {
  const entry = boon(key);
  if (!entry || entry.free || !has(player, key)) return "You don't have that boon.";
  const dependant = BOONS.find((other) => other.requires === key && has(player, other.key));
  if (dependant) return `Refund ${dependant.name} first: it needs ${entry.name}.`;
  const ready = refundReadyAt(player);
  if (ready) return `You can refund a boon again in ${Math.ceil((ready - Date.now()) / (60 * 60 * 1000))} hours.`;
  const back = spentOn(player, key);
  const levels = ownedLevels(player);
  delete levels[key];
  player.setAttribute(BOONS_ATTRIBUTE, levels);
  player.setAttribute(BALANCE_ATTRIBUTE, balance(player) + back);
  player.setAttribute(REFUND_AT_ATTRIBUTE, Date.now());
  api.emitCustomEvent("sacrifice:boon", { player, key, level: 0 });
  player.sendMessage(`<col=a35400>${entry.name} is refunded: +${fmt(back)} favour.</col>`);
  return null;
}

// ---------------------------------------------------------------- Auto-offer list and tray

const autoOfferList = (player) => arrayAttribute(player, AUTO_OFFER_ATTRIBUTE).map(Number).filter(Number.isInteger);
const autoOfferSlots = (player) => DATA.baseAutoOfferSlots + valueOf(player, "bigger-altar");

/** Ticks or unticks an item on the auto-offer list; the reason it can't, or null. */
function toggleAutoOffer(player, itemId) {
  const base = baseIdOf(itemId);
  const list = autoOfferList(player);
  if (list.includes(base)) {
    player.setAttribute(AUTO_OFFER_ATTRIBUTE, list.filter((id) => id !== base));
    return null;
  }
  const why = refusal(base);
  if (why) return why;
  if (list.length >= autoOfferSlots(player)) return `Your auto-offer list is full (${autoOfferSlots(player)} slots). Bigger Altar adds more.`;
  player.setAttribute(AUTO_OFFER_ATTRIBUTE, [...list, base]);
  return null;
}

const tray = (player) => arrayAttribute(player, TRAY_ATTRIBUTE).filter((entry) => Number.isInteger(entry?.id) && entry.amount > 0);

/** Swept items go into the tray, stacked with the same item swept within the same day's batch. */
function addToTray(player, stacks, now = Date.now()) {
  const list = tray(player);
  for (const { id, amount } of stacks) {
    if (!(amount > 0)) continue;
    const same = list.find((entry) => entry.id === id && now - entry.at < 60_000);
    if (same) same.amount += amount;
    else list.push({ id, amount, at: now });
  }
  player.setAttribute(TRAY_ATTRIBUTE, list);
}

/** Burns tray items that have waited 24 hours; returns the favour. */
function burnTray(player, now = Date.now()) {
  const list = tray(player);
  const due = list.filter((entry) => now - entry.at >= TRAY_MS);
  if (!due.length) return 0;
  player.setAttribute(TRAY_ATTRIBUTE, list.filter((entry) => now - entry.at < TRAY_MS));
  const { favour } = burn(player, due, "tray");
  if (favour > 0 && player.isRegistered?.()) player.sendMessage(`<col=a35400>Your altar tray burned ${due.length} swept item${due.length === 1 ? "" : "s"}: +${fmt(favour)} favour.</col>`);
  return favour;
}

/** Takes a tray entry back to the bank; the reason it can't, or null. */
function takeFromTray(player, index) {
  const list = tray(player);
  const entry = list[index];
  if (!entry) return "There's nothing there.";
  const bank = player.getBank(core.Bank.getTabForItem(player, entry.id));
  if (!bank.contains(entry.id) && bank.getFreeSlots() <= 0) return "Your bank has no room for that.";
  bank.add(new core.Item(entry.id, entry.amount), true);
  list.splice(index, 1);
  player.setAttribute(TRAY_ATTRIBUTE, list);
  player.sendMessage(`You take ${entry.amount > 1 ? `${fmt(entry.amount)} x ` : ""}${nameOf(entry.id)} back from the altar tray. It's in your bank.`);
  return null;
}

const trayLeftMs = (entry, now = Date.now()) => Math.max(0, TRAY_MS - (now - entry.at));

/**
 * Boons taken out of the altar (data/sacrifice.json `retiredBoons`: Golden Hour, replaced by Bounty
 * Hunter): a player who owned one loses it and gets every point of favour spent on it back, once.
 * The refund doesn't use up the weekly refund. Returns the favour given back.
 */
function refundRetired(player) {
  const levels = ownedLevels(player);
  let back = 0;
  for (const [key, retired] of Object.entries(DATA.retiredBoons ?? {})) {
    if (key.startsWith("$") || !(Number(levels[key]) > 0)) continue;
    const spent = (retired.costs ?? []).slice(0, Number(levels[key])).reduce((sum, cost) => sum + cost, 0);
    delete levels[key];
    back += spent;
    player.sendMessage(`<col=a35400>${retired.name} has left the altar: your ${fmt(spent)} favour for it is back. Try Bounty Hunter at rank 15.</col>`);
  }
  if (back > 0) {
    player.setAttribute(BOONS_ATTRIBUTE, levels);
    player.setAttribute(BALANCE_ATTRIBUTE, balance(player) + back);
  }
  return back;
}

function loggedIn({ player }) {
  if (!isReal(player)) return;
  refundRetired(player);
  burnTray(player);
}

function attach(pluginApi, gilded) {
  api = pluginApi;
  core = pluginApi.core;
  if (gilded) gildedBaseOf = gilded;
  pluginApi.persistAttribute(BALANCE_ATTRIBUTE, 0);
  pluginApi.persistAttribute(LIFETIME_ATTRIBUTE, 0);
  pluginApi.persistAttribute(BOONS_ATTRIBUTE, {});
  pluginApi.persistAttribute(OFFERED_ATTRIBUTE, {});
  pluginApi.persistAttribute(AUTO_OFFER_ATTRIBUTE, []);
  pluginApi.persistAttribute(TRAY_ATTRIBUTE, []);
  pluginApi.persistAttribute(REFUND_AT_ATTRIBUTE, 0);
  pluginApi.persistAttribute(RANK_REACHED_ATTRIBUTE, 1);
  pluginApi.onPlayerLogin(loggedIn);
}

module.exports = {
  attach, DATA, BOONS, boon, fmt, isReal, nameOf, baseIdOf, geValue,
  balance, lifetime, rank, rankFor, maxRank, nextRankAt,
  refusal, sweepable, favourFor, earn, burn, inventoryOffer, offerFromInventory, logSlotFilled, isGear,
  level, has, valueOf, groupOpen, spentOn, buy, refund, refundReadyAt, refundRetired,
  autoOfferList, autoOfferSlots, toggleAutoOffer, tray, addToTray, burnTray, takeFromTray, trayLeftMs,
  offeredCount: (player, itemId) => Number(objectAttribute(player, OFFERED_ATTRIBUTE)[baseIdOf(itemId)]) || 0,
  ATTRIBUTES: { BALANCE_ATTRIBUTE, LIFETIME_ATTRIBUTE, BOONS_ATTRIBUTE, OFFERED_ATTRIBUTE, AUTO_OFFER_ATTRIBUTE, TRAY_ATTRIBUTE, REFUND_AT_ATTRIBUTE },
};
