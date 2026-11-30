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

/** Today's promotion items: `count` of the pool, picked by the date so everyone sees the same. */
function promotions(now = new Date()) {
  const { pool = [], count = 0 } = DATA.promotion ?? {};
  let seed = now.getFullYear() * 10000 + (now.getMonth() + 1) * 100 + now.getDate();
  const random = () => {
    seed = (seed * 1103515245 + 12345) % 2147483648;
    return seed / 2147483648;
  };
  const left = [...pool];
  const picked = [];
  while (picked.length < count && left.length > 0) picked.push(left.splice(Math.floor(random() * left.length), 1)[0]);
  return picked;
}

const isPromoted = (itemId) => promotions().includes(core.ItemDefinition.forId(itemId).unNote());
const promotionMultiplier = () => DATA.promotion?.multiplier ?? 1;

/** Points one of an item is worth before promotion: its GE value / coinsPerPoint, 0 for untradeables and coins. */
function baseValueOf(itemId) {
  const definitions = core.ItemDefinition;
  const base = definitions.forId(itemId).unNote();
  if (base === COINS) return 0;
  const definition = definitions.forId(base);
  if (!definition.isTradeable?.()) return 0;
  return Math.floor((Number(definition.getGrandExchangeValue()) || 0) / DATA.coinsPerPoint);
}

/** Points one of an item is worth, today's promotion included. */
function valueOf(itemId) {
  const base = baseValueOf(itemId);
  return isPromoted(itemId) ? base * promotionMultiplier() : base;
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
    if (perk.effect.type === "xp" && (perk.effect.skill === "ALL" || core.Skill[perk.effect.skill] === event.skill)) bonus += amount(perk, level(player, perk));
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

const isReal = (player) => player?.isPlayer?.() === true && player.isPlayerBot?.() !== true;

/** The summed amount of every perk of `type` (filtered by `matches`) the player has. */
function total(player, type, matches = () => true) {
  let sum = 0;
  for (const perk of PERKS) if (perk.effect.type === type && matches(perk.effect)) sum += amount(perk, level(player, perk));
  return sum;
}

/** "drops:chance" { player, source, rules }: raid uniques (and any other named source). */
function sourceChance({ player, source, rules }) {
  if (!isReal(player) || !Array.isArray(rules)) return;
  const percent = total(player, "drops", (effect) => effect.source === source);
  if (percent > 0) rules.push({ pattern: /./, multiplier: 1 + percent / 100, bonus: "Sacrifice perks" });
}

/** "npc-drops:chance": every drop a little likelier. */
function dropChance({ player, rules }) {
  if (!isReal(player) || !Array.isArray(rules)) return;
  const percent = total(player, "droprate");
  if (percent > 0) rules.push({ pattern: /./, multiplier: 1 + percent / 100, bonus: "Sacrifice perks" });
}

let petPattern = null;
/** One pattern over every pet's item name ("pets:definitions"), built once. */
function pets() {
  if (petPattern) return petPattern;
  const request = { pets: [] };
  api.emitCustomEvent("pets:definitions", request);
  const names = (request.pets ?? []).map((pet) => core.ItemDefinition.forId(pet.itemId)?.getName?.()).filter(Boolean);
  const escape = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  petPattern = names.length ? new RegExp(`^(${[...new Set(names)].map(escape).join("|")})$`, "i") : /^$/;
  return petPattern;
}

/** "npc-drops:tertiary-chance": clue scrolls and boss pets. */
function tertiaryChance({ player, rules }) {
  if (!isReal(player) || !Array.isArray(rules)) return;
  for (const perk of PERKS) {
    const at = level(player, perk);
    if (at <= 0) continue;
    const multiplier = 1 + amount(perk, at) / 100;
    if (perk.effect.type === "tertiary") rules.push({ pattern: new RegExp(perk.effect.pattern, "i"), multiplier });
    if (perk.effect.type === "pets") rules.push({ pattern: pets(), multiplier });
  }
}

function attach(pluginApi) {
  api = pluginApi;
  core = pluginApi.core;
  pluginApi.persistAttribute(POINTS_ATTRIBUTE, 0);
  pluginApi.persistAttribute(LEVELS_ATTRIBUTE, {});
  pluginApi.onPlayerLogin(applyOnLogin);
  pluginApi.onCanGainExperience(xpBonus);
  // "xp:preview" { player, skill, multiplier }: the same bonus, with no XP gained (the XP lamp shows its real amount).
  pluginApi.onCustomEvent("xp:preview", xpBonus);
  pluginApi.registerBonusProvider({ apply: bonuses });
  pluginApi.onCustomEvent("drops:chance", sourceChance);
  pluginApi.onCustomEvent("npc-drops:chance", dropChance);
  pluginApi.onCustomEvent("npc-drops:tertiary-chance", tertiaryChance);
}

module.exports = {
  attach, DATA, PERKS, points, level, costOf, describe, valueOf, baseValueOf, promotions, isPromoted, promotionMultiplier, inventoryOffer, sacrifice, buy, apply,
  _test: { sourceChance, dropChance, tertiaryChance, pets },
  byId: (id) => BY_ID.get(id), byKey: (key) => BY_KEY.get(key),
};
