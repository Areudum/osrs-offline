/**
 * Sacrifice points and perk levels: pricing and taking items, buying levels, and applying the
 * effects (talent values through "talents:set-extra", XP in a skill, equipment bonuses).
 */
const DATA = require("../data/sacrifice.json");

const POINTS_ATTRIBUTE = "sacrifice:points";
const LEVELS_ATTRIBUTE = "sacrifice:levels";
const COINS = 995;

let api;
let core;
const PERKS = DATA.perks.map((perk, index) => ({ ...perk, id: index + 1 }));
const BY_KEY = new Map(PERKS.map((perk) => [perk.key, perk]));
const BY_ID = new Map(PERKS.map((perk) => [perk.id, perk]));

const points = (player) => Math.max(0, Number(player.getAttribute(POINTS_ATTRIBUTE)) || 0);

function levels(player) {
  const saved = player.getAttribute(LEVELS_ATTRIBUTE);
  return saved && typeof saved === "object" ? { ...saved } : {};
}

const level = (player, perk) => Math.min(perk.max, Math.max(0, Number(levels(player)[perk.key]) || 0));
const amount = (perk, at) => perk.effect.per * at;

/** Points for the next level (level 1 costs the base; each after costs `growth` times more). */
const costOf = (perk, current) => Math.round(perk.cost * DATA.growth ** current);

function describe(perk, at) {
  return perk.text.replace("{v}", String(amount(perk, Math.max(1, at))));
}

/** Points one of an item is worth: its GE value / coinsPerPoint, 0 for untradeables and coins. */
function valueOf(itemId) {
  const definitions = core.ItemDefinition;
  const base = definitions.forId(itemId).unNote();
  if (base === COINS) return 0;
  const definition = definitions.forId(base);
  if (!definition.isTradeable?.()) return 0;
  return Math.floor((Number(definition.getGrandExchangeValue()) || 0) / DATA.coinsPerPoint);
}

/** What the inventory is worth: [{ slot, id, amount, points }] for each sacrificeable stack. */
function inventoryOffer(player) {
  const offer = [];
  player.getInventory().getItems().forEach((item, slot) => {
    if (!item || item.getId() < 0 || item.getAmount() <= 0) return;
    const each = valueOf(item.getId());
    if (each > 0) offer.push({ slot, id: item.getId(), amount: item.getAmount(), points: each * item.getAmount() });
  });
  return offer;
}

function addPoints(player, gained) {
  player.setAttribute(POINTS_ATTRIBUTE, points(player) + gained);
}

/** Takes the stacks (only if each is still in its slot) and gives their points. */
function sacrifice(player, stacks) {
  const inventory = player.getInventory();
  let gained = 0;
  for (const stack of stacks) {
    const item = inventory.getItems()[stack.slot];
    if (!item || item.getId() !== stack.id || item.getAmount() < stack.amount) continue;
    inventory.deletedItem(new core.Item(stack.id, stack.amount), stack.slot, true);
    gained += stack.points;
  }
  if (gained > 0) {
    addPoints(player, gained);
    player.sendMessage(`You sacrifice your items for ${gained.toLocaleString("en-US")} points (${points(player).toLocaleString("en-US")} now).`);
  }
  return gained;
}

/** Buys the next level; returns the reason it can't, or null. */
function buy(player, perk) {
  const current = level(player, perk);
  if (current >= perk.max) return `${perk.name} is already at its highest level.`;
  const cost = costOf(perk, current);
  const have = points(player);
  if (have < cost) return `${perk.name} level ${current + 1} costs ${cost.toLocaleString("en-US")} points; you have ${have.toLocaleString("en-US")}.`;
  const saved = levels(player);
  saved[perk.key] = current + 1;
  player.setAttribute(LEVELS_ATTRIBUTE, saved);
  player.setAttribute(POINTS_ATTRIBUTE, have - cost);
  apply(player);
  return null;
}

/** Pushes talent-value perks into the talent trees' effects. */
function apply(player) {
  const extras = {};
  for (const perk of PERKS) {
    if (perk.effect.type !== "talent") continue;
    const at = level(player, perk);
    if (at > 0) extras[perk.effect.talent] = (extras[perk.effect.talent] ?? 0) + amount(perk, at);
  }
  api.emitCustomEvent("talents:set-extra", { player, extras });
}

function xpBonus(event) {
  const player = event.player;
  if (player?.isPlayer?.() !== true || player.isPlayerBot?.() === true) return;
  let bonus = 0;
  for (const perk of PERKS) {
    if (perk.effect.type === "xp" && core.Skill[perk.effect.skill] === event.skill) bonus += amount(perk, level(player, perk));
  }
  if (bonus > 0) event.multiplier *= 1 + bonus / 100;
}

function bonuses({ player, bonuses: list }) {
  if (player?.isPlayer?.() !== true) return;
  for (const perk of PERKS) {
    if (perk.effect.type !== "bonus") continue;
    const add = amount(perk, level(player, perk));
    if (add <= 0) continue;
    for (const index of [perk.effect.index].flat()) list[index] += add;
  }
}

const applyOnLogin = ({ player }) => apply(player);

function attach(pluginApi) {
  api = pluginApi;
  core = pluginApi.core;
  pluginApi.persistAttribute(POINTS_ATTRIBUTE, 0);
  pluginApi.persistAttribute(LEVELS_ATTRIBUTE, {});
  pluginApi.onPlayerLogin(applyOnLogin);
  pluginApi.onCanGainExperience(xpBonus);
  pluginApi.registerBonusProvider({ apply: bonuses });
}

module.exports = {
  attach, DATA, PERKS, points, level, costOf, describe, valueOf, inventoryOffer, sacrifice, buy, apply,
  byId: (id) => BY_ID.get(id), byKey: (key) => BY_KEY.get(key),
};
