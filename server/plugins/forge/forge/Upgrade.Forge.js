/**
 * Forging one tier: the item (base or forged) must be in the inventory, and it costs that tier's
 * coins, boss tokens and materials (boss
 * cores from tier III), all from the inventory. The item is replaced in its slot by the next tier.
 */
const Items = require("./Items.Forge");
const IdleWorld = require("../../idleworld/IdleWorld");
const Values = require("../../economy/Values");
const TradeForge = require("../../tradegoods/tradegoods/Forge.TradeGoods");

const ECHO_GEAR = require("../../echogate/data/echo-gear.json");

const BOSS_TOKEN = 50014; // custom item: Boss token (data/definitions/custom-items.json)
const HAMMER_ANIMATION = 898; // smithing at an anvil

let api;
let core;

const fmt = (value) => value.toLocaleString("en-US");
const skillOf = (item) => core.Skill[item.skill];
const skillName = (item) => skillOf(item).getName();
const itemName = (id) => core.ItemDefinition.forId(id)?.getName?.() ?? `item ${id}`;
/** What tier `number` of `item` takes besides coins and tokens: the tier's materials, the caravans' (Idle World) and the item's own, per tier. */
const materialsOf = (item, number) => [
  ...(Items.TIERS[number - 1].materials ?? []),
  ...(IdleWorld.active() ? TradeForge.materials(item, number) : []),
  ...(item.materialsPerTier ?? []).map(({ id, amount }) => ({ id, amount: amount * number })),
];

/** Prestige count in the item's skill. */
function prestigeOf(player, item) {
  const request = { player, ranks: null };
  api.emitCustomEvent("prestige:ranks", request);
  return Math.max(0, Number(request.ranks?.[skillName(item)]) || 0);
}

/** Coins the item to forge is worth: its own `worth` (nothing sells it), the Echo gear's price, else its Exchange price. */
const ECHO_PRICES = new Map(ECHO_GEAR.items.map(({ id, price }) => [id, price]));
const worthOf = (item) => item.worth ?? ECHO_PRICES.get(item.id) ?? Values.unitValue(item.id) ?? 0;

/**
 * How many times a tier's coins this item takes in the Idle World (data/forge.json `valuePricing`):
 * the square root of its worth over `from`, between 1 and `max`, so four times the worth is twice the coins.
 */
function worthShare(item) {
  const { from, max } = Items.DATA.valuePricing;
  return Math.min(max, Math.max(1, Math.sqrt(worthOf(item) / from)));
}

/**
 * A tier's coins and boss tokens for `item`. The Idle World has no tokens: there the tokens' worth in coins
 * (plugins/economy's boss token value) is added to the coins instead, the whole grows with the item's worth
 * (rounded to `roundTo`), and the Forgemaster's contract takes some off.
 */
function costOf(tier, player, item) {
  if (!IdleWorld.active()) return { coins: tier.coins, bossTokens: tier.bossTokens };
  const { roundTo } = Items.DATA.valuePricing;
  const coins = Math.round(((tier.coins + Values.valueOf(BOSS_TOKEN, tier.bossTokens)) * worthShare(item)) / roundTo) * roundTo;
  return { coins: Math.ceil(coins * TradeForge.coinShare(player)), bossTokens: 0 };
}

/** Every id this player holds of the item's family, as [{ container, slot, tier }]. */
function holdings(player, item) {
  const found = [];
  const scan = (container, where) => container?.getItems?.().forEach((stack, slot) => {
    const info = stack && stack.getAmount() > 0 ? Items.tierOf(stack.getId()) : null;
    if (info && info.item === item) found.push({ where, container, slot, tier: info.tier });
  });
  scan(player.getInventory(), "inventory");
  scan(player.getEquipment(), "equipment");
  for (const bank of player.getBanks?.() ?? []) scan(bank, "bank");
  return found;
}

/** The highest tier held anywhere, or -1 when the player has none of the item. */
function bestTier(player, item) {
  return holdings(player, item).reduce((best, held) => Math.max(best, held.tier), -1);
}

/** The inventory stack to forge: the highest tier carried below the top. */
function forgeable(player, item) {
  return holdings(player, item)
    .filter((held) => held.where === "inventory" && held.tier < Items.MAX_TIER)
    .sort((a, b) => b.tier - a.tier)[0] ?? null;
}

/** Why the next tier can't be forged now, or null. */
/** Boss tokens are a balance (plugins/rewards), not an item. */
function tokenBalance(player) {
  const request = { player, kind: "boss", balance: 0 };
  api.emitCustomEvent("rewards:token-balance", request);
  return request.balance;
}

function refusal(player, item) {
  const held = forgeable(player, item);
  if (!held) {
    const best = bestTier(player, item);
    if (best >= Items.MAX_TIER) return `Your ${item.name} is fully forged.`;
    return best >= 0 ? `Carry your ${Items.nameOf(item, best)} in your inventory to forge it.` : `You need a ${item.name} to forge.`;
  }
  const next = held.tier + 1;
  const tier = Items.TIERS[next - 1];
  const cost = costOf(tier, player, item);
  const inventory = player.getInventory();
  if (inventory.getAmount(core.ItemIdentifiers.COINS) < cost.coins) return `Tier ${tier.numeral} costs ${fmt(cost.coins)} coins; carry them in your inventory.`;
  if (tokenBalance(player) < cost.bossTokens) return `Tier ${tier.numeral} costs ${fmt(cost.bossTokens)} boss tokens; you have ${fmt(tokenBalance(player))}.`;
  for (const { id, amount } of materialsOf(item, next)) {
    if (inventory.getAmount(id) < amount) return `Tier ${tier.numeral} needs ${fmt(amount)} x ${itemName(id)}; carry them in your inventory.`;
  }
  return null;
}

/** Forges the next tier of `item`; returns the message to show. */
function forge(player, item) {
  const reason = refusal(player, item);
  if (reason) return reason;
  const held = forgeable(player, item);
  const next = held.tier + 1;
  const cost = costOf(Items.TIERS[next - 1], player, item);
  const inventory = player.getInventory();
  inventory.delete(core.ItemIdentifiers.COINS, cost.coins);
  if (cost.bossTokens > 0) api.emitCustomEvent("rewards:spend-tokens", { player, kind: "boss", amount: cost.bossTokens });
  for (const { id, amount } of materialsOf(item, next)) inventory.delete(id, amount);
  // Its enchantments stay on it (Item meta; plugins/tradegoods).
  inventory.setItem(held.slot, new core.Item(Items.itemId(item, next), 1, IdleWorld.active() ? inventory.getItems()[held.slot].getMeta() : null));
  inventory.refreshItems();
  player.performAnimation(new core.Animation(HAMMER_ANIMATION));
  api.emitCustomEvent("forge:forged", { player, itemId: item.id, tier: next });
  return `You forge your ${item.name} into ${Items.nameOf(item, next)}.`;
}

function attach(pluginApi) {
  api = pluginApi;
  core = pluginApi.core;
}

module.exports = { attach, forge, refusal, bestTier, forgeable, prestigeOf, skillName, itemName, materialsOf, costOf, worthOf, worthShare, BOSS_TOKEN, tokenBalance };
