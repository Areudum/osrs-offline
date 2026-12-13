/**
 * Imbuing at the forge (custom): the forge window's Imbue tab turns a ring, black mask, slayer
 * helmet or salve amulet into its imbued form, OSRS's own pairs (cache enum 815, the Nightmare
 * Zone's list), for PvM tokens (combat imbues, combat currency) or one Imbue scroll. Prices are
 * about 1.25 to 3 hours of slayer at ~28,000 PvM tokens an hour (plugins/rewards). The Imbue scroll
 * (custom item 51000) trades on the Grand Exchange; achievements' points shop sells it too. The
 * Nightmare Zone's own imbue shop still works. The Idle World has no tokens: there an imbue costs
 * the price's worth in coins (plugins/economy's PvM token value) instead.
 */
const IdleWorld = require("../../idleworld/IdleWorld");
const Values = require("../../economy/Values");

const IMBUE_SCROLL = 51000;
const PVM_TOKEN = 50015; // custom item: PvM token (data/definitions/custom-items.json)
const IMBUE_ENUM = 815;

/** One card per family: every base item it takes (charges, recolours) and its price in PvM tokens. */
const FAMILIES = [
  { name: "Berserker ring", bases: [6737], price: 45000, effect: "Doubles the ring's Strength bonus." },
  { name: "Archers ring", bases: [6733], price: 45000, effect: "Doubles the ring's Ranged bonus." },
  { name: "Seers ring", bases: [6731], price: 45000, effect: "Doubles the ring's Magic bonus." },
  { name: "Warrior ring", bases: [6735], price: 45000, effect: "Doubles the ring's Crush bonus." },
  { name: "Ring of the gods", bases: [12601], price: 45000, effect: "Doubles the ring's Prayer bonus." },
  { name: "Tyrannical ring", bases: [12603], price: 45000, effect: "Doubles the ring's Crush bonus." },
  { name: "Treasonous ring", bases: [12605], price: 45000, effect: "Doubles the ring's Stab bonus." },
  { name: "Granite ring", bases: [21739], price: 35000, effect: "Doubles the ring's bonuses." },
  { name: "Ring of suffering", bases: [19550, 20655], price: 50000, effect: "Doubles the ring's defensive bonuses." },
  { name: "Salve amulet", bases: [4081], price: 60000, effect: "Its undead bonus works for Ranged and Magic too." },
  { name: "Salve amulet (e)", bases: [10588], price: 60000, effect: "Its undead bonus works for Ranged and Magic too." },
  { name: "Black mask", bases: [8921, 8901, 8903, 8905, 8907, 8909, 8911, 8913, 8915, 8917, 8919], price: 80000, effect: "Its Slayer bonus works for Ranged and Magic too." },
  { name: "Slayer helmet", bases: [11864, 19639, 19643, 19647, 21264, 21888, 23073, 24370, 25898, 25904, 25910, 29816, 33066, 33338, 33340], price: 80000, effect: "Its Slayer bonus works for Ranged and Magic too (any recolour)." },
];

let api;
let core;
let imbues = new Map(); // base id -> imbued id

const fmt = (value) => value.toLocaleString("en-US");
const short = (value) => (value >= 1e3 ? `${value / 1e3}k` : fmt(value));
const itemName = (id) => core.ItemDefinition.forId(id)?.getName?.() ?? `item ${id}`;

function pvmTokens(player) {
  const request = { player, kind: "pvm", balance: 0 };
  api.emitCustomEvent("rewards:token-balance", request);
  return request.balance;
}

/** What an imbue costs without a scroll: { amount, coins } (coins in the Idle World, else PvM tokens). */
function priceOf(family) {
  return IdleWorld.active() ? { amount: Values.valueOf(PVM_TOKEN, family.price), coins: true } : { amount: family.price, coins: false };
}
const priceText = (family) => (priceOf(family).coins ? `${short(priceOf(family).amount)} coins` : `${short(family.price)} PvM tokens`);

/** The first base item of the family in the inventory: { slot, id } or null. */
function heldBase(player, family) {
  const items = player.getInventory().getItems();
  for (let slot = 0; slot < items.length; slot++) {
    const id = items[slot]?.getId?.();
    if (family.bases.includes(id) && imbues.has(id)) return { slot, id };
  }
  return null;
}

/** Whether the player has an imbued item of the family (inventory or worn). */
function ownsImbued(player, family) {
  const imbued = family.bases.map((id) => imbues.get(id)).filter(Boolean);
  const worn = player.getEquipment?.()?.getItems?.() ?? [];
  return imbued.some((id) => player.getInventory().getAmount(id) > 0 || worn.some((item) => item?.getId?.() === id));
}

/** Why it can't be imbued now, or null. Pays with a scroll when one is carried. */
function refusal(player, family) {
  if (!heldBase(player, family)) return `Carry a ${family.name} in your inventory to imbue it.`;
  if (player.getInventory().getAmount(IMBUE_SCROLL) > 0) return null;
  const price = priceOf(family);
  if (price.coins) {
    const coins = player.getInventory().getAmount(core.ItemIdentifiers.COINS);
    return coins < price.amount ? `Imbuing costs ${fmt(price.amount)} coins in your inventory (you have ${fmt(coins)}) or an Imbue scroll.` : null;
  }
  const have = pvmTokens(player);
  if (have < family.price) return `Imbuing costs ${fmt(family.price)} PvM tokens (you have ${fmt(have)}) or an Imbue scroll.`;
  return null;
}

/** Imbues the family's item in the inventory; returns the message. */
function imbue(player, family) {
  const reason = refusal(player, family);
  if (reason) return reason;
  const held = heldBase(player, family);
  const inventory = player.getInventory();
  let paid;
  if (inventory.getAmount(IMBUE_SCROLL) > 0) {
    inventory.delete(IMBUE_SCROLL, 1);
    paid = "an Imbue scroll";
  } else if (priceOf(family).coins) {
    inventory.delete(core.ItemIdentifiers.COINS, priceOf(family).amount);
    paid = `${fmt(priceOf(family).amount)} coins`;
  } else {
    const spend = { player, kind: "pvm", amount: family.price, spent: false };
    api.emitCustomEvent("rewards:spend-tokens", spend);
    if (!spend.spent) return "Your PvM tokens couldn't be spent.";
    paid = `${fmt(family.price)} PvM tokens`;
  }
  const item = inventory.getItems()[held.slot];
  const meta = item?.getMeta?.();
  inventory.setItem(held.slot, new core.Item(imbues.get(held.id), 1, meta ? { ...meta } : null));
  inventory.refreshItems();
  api.emitCustomEvent("forge:imbued", { player, baseItemId: held.id, imbuedItemId: imbues.get(held.id) });
  return `<col=b45cff>The forge imbues your ${itemName(held.id)} (${paid}).</col>`;
}

function iconOf(family) {
  return imbues.get(family.bases[0]) ?? family.bases[0];
}

function attach(pluginApi) {
  api = pluginApi;
  core = pluginApi.core;
  pluginApi.onServerStartup?.(() => {
    imbues = new Map(core.CacheDefinitions.getEnumValues(IMBUE_ENUM) ?? []);
  });
}

/** Loads the pairs now (tests, or before server startup). */
function load() {
  if (!imbues.size) imbues = new Map(core.CacheDefinitions.getEnumValues(IMBUE_ENUM) ?? []);
}

module.exports = { attach, load, FAMILIES, IMBUE_SCROLL, refusal, imbue, heldBase, ownsImbued, iconOf, pvmTokens, priceOf, priceText, short };
