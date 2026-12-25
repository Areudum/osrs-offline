/**
 * The hub's loot chest (custom, not OSRS; data/loot-chest.json). A bronze, silver or gold key
 * opens it: the key sets the odds of five tiers, the tier gives one reward, each tier ~4x rarer
 * and ~4x more valuable than the last (values from plugins/economy). Every `pity` keys without a
 * Rare or better makes the next one Rare at least. Opening spins the roll window's reel
 * (interface/rollWindow.js) through rewards and stops on yours; Epic and Legendary finds are announced. Bronze
 * keys drop from tier I bosses, silver from tier II, gold (the only Legendary key) from tier III.
 */
const DATA = require("./data/loot-chest.json");
const Values = require("../economy/Values");
const RollWindow = require("../interface/rollWindow");
const Caps = require("../bonuses/Caps.Bonuses");
const IdleWorld = require("../idleworld/IdleWorld");

const CHEST_ID = 36582; // Elven Crystal Chest's look; Prifddinas keeps its own (outside the hub)
const HUB_BOX = { minX: 4352, maxX: 4415, minY: 4992, maxY: 5055 };
const PITY_ATTRIBUTE = "loot-chest:since-rare";
const LOG_ATTRIBUTE = "loot-chest:log"; // { opened, common, uncommon, rare, epic, legendary }
const TIER_ORDER = DATA.tiers.map((tier) => tier.key);
const RARE_INDEX = TIER_ORDER.indexOf("rare");
const OPEN_ANIMATION = 536;
const REEL_LENGTH = 48;
const REEL_STOP = 41;

let api;
let core;

const isReal = (player) => player?.isPlayer?.() === true && player.isPlayerBot?.() !== true;
const inHub = ({ x, y } = {}) => x >= HUB_BOX.minX && x <= HUB_BOX.maxX && y >= HUB_BOX.minY && y <= HUB_BOX.maxY;
const fmt = (value) => Math.round(value).toLocaleString("en-US");
const short = (value) => (value >= 1e9 ? `${(value / 1e9).toFixed(2)}B` : value >= 1e6 ? `${(value / 1e6).toFixed(1)}M` : value >= 1e3 ? `${Math.round(value / 1e3)}k` : String(value));
const tierOf = (key) => DATA.tiers.find((tier) => tier.key === key);
const keyById = (id) => DATA.keys.find((key) => key.id === id);
const itemName = (id) => core.ItemDefinition.forId(id)?.getName?.() ?? `item ${id}`;

// ---------------------------------------------------------------- rolling

/** The tier a key rolls; `atLeastRare` (pity) re-weights to Rare and above. */
function rollTier(key, atLeastRare = false, random = Math.random, odds = key.odds) {
  const entries = TIER_ORDER.map((tier, index) => [tier, index]).filter(([tier, index]) => odds[tier] > 0 && (!atLeastRare || index >= RARE_INDEX));
  const total = entries.reduce((sum, [tier]) => sum + odds[tier], 0);
  let pick = random() * total;
  for (const [tier] of entries) if ((pick -= odds[tier]) < 0) return tier;
  return entries[entries.length - 1][0];
}

function rollReward(tierKey, random = Math.random) {
  // The Idle World has no tokens: its chest never rolls (or shows on the reel) a token reward.
  const rewards = tierOf(tierKey).rewards.filter((entry) => IdleWorld.tokenAmount(entry.id, 1) > 0);
  const reward = rewards[Math.floor(random() * rewards.length)];
  const [min, max] = reward.amount;
  return { tier: tierKey, reward, amount: min + Math.floor(random() * (max - min + 1)) };
}

/** Keys until a guaranteed Rare: DATA.pity, which content may shorten ("loot-chest:pity" { player, pity }). */
function pityOf(player) {
  const request = { player, pity: DATA.pity };
  api?.emitCustomEvent?.("loot-chest:pity", request);
  return Math.max(1, Math.floor(request.pity));
}

/**
 * Opens with `key`: takes it, rolls (pity included), pays, logs. Returns the result, or null.
 * With { defer: true } the reward is not paid yet: result.deliver(player) pays it (at the reveal).
 */
function openWith(player, key, random = Math.random, { defer = false } = {}) {
  const inventory = player.getInventory();
  if (inventory.getAmount(key.id) < 1) return null;
  inventory.delete(key.id, 1);
  const since = Math.max(0, Number(player.getAttribute(PITY_ATTRIBUTE)) || 0);
  const pity = since + 1 >= pityOf(player);
  // "loot-chest:odds" { player, key, odds }: content may weight the tiers (a feat's Legendary odds).
  const oddsRequest = { player, key, odds: { ...key.odds } };
  api?.emitCustomEvent?.("loot-chest:odds", oddsRequest);
  const result = rollReward(rollTier(key, pity, random, oddsRequest.odds), random);
  const index = TIER_ORDER.indexOf(result.tier);
  player.setAttribute(PITY_ATTRIBUTE, index >= RARE_INDEX ? 0 : since + 1);
  const log = { opened: 0, ...(player.getAttribute(LOG_ATTRIBUTE) ?? {}) };
  log.opened += 1;
  log[result.tier] = (Number(log[result.tier]) || 0) + 1;
  player.setAttribute(LOG_ATTRIBUTE, log);
  const deliver = (who) => {
    give(who, result.reward, result.amount);
    api?.emitCustomEvent?.("loot-chest:opened", { player: who, key: key.id, tier: result.tier });
  };
  if (!defer) deliver(player);
  return { ...result, pity, value: Values.valueOf(result.reward.id, result.amount), deliver: defer ? deliver : undefined };
}

/** Into the inventory (noted where the table says), or the bank when it won't fit. */
function give(player, reward, amount) {
  const token = { player, itemId: reward.id, amount, handled: false };
  api.emitCustomEvent("rewards:give-token", token);
  if (token.handled) return;
  const definition = core.ItemDefinition.forId(reward.id);
  const noteId = definition?.getNoteId?.();
  const id = reward.noted && noteId > 0 ? noteId : reward.id;
  const inventory = player.getInventory();
  if ((inventory.getAddableAmount?.(new core.Item(id, amount)) ?? 0) >= amount) inventory.adds(id, amount);
  else player.getBank(core.Bank.getTabForItem(player, reward.id)).add(new core.Item(reward.id, amount), true);
}

// ---------------------------------------------------------------- window

const lastKey = new WeakMap(); // player -> key last used
const KEY_COLOURS = { Bronze: "d08a4a", Silver: "d6d6d6", Gold: "ffd27a" };
const keyColour = (key) => KEY_COLOURS[key.name.split(" ")[0]] ?? "ffd27a";

function oddsLine(key) {
  return `${key.name}: ` + TIER_ORDER.filter((tier) => key.odds[tier] > 0)
    .map((tier) => `<col=${tierOf(tier).colour}>${tierOf(tier).name} ${key.odds[tier]}%</col>`).join("  ");
}

/** The roll window's text lines: the key's odds, the pity count and the player's opening log. */
function footerLines(player, key) {
  const since = Math.max(0, Number(player.getAttribute(PITY_ATTRIBUTE)) || 0);
  const log = player.getAttribute(LOG_ATTRIBUTE) ?? {};
  const keysLeft = Math.max(1, pityOf(player) - since);
  return [
    oddsLine(key),
    `<col=ffd27a>A Rare or better is guaranteed within ${keysLeft} more key${keysLeft === 1 ? "" : "s"}.</col>`,
    `Opened ${fmt(log.opened ?? 0)}  -  ` + TIER_ORDER.map((tier) => `<col=${tierOf(tier).colour}>${tierOf(tier).name}: ${log[tier] ?? 0}</col>`).join("  "),
  ];
}

/** A reel of the key's rewards, stopping (at REEL_STOP) on the real one. */
function buildReel(key, result) {
  const reel = Array.from({ length: REEL_LENGTH }, () => {
    const fake = rollReward(rollTier(key));
    return { itemId: fake.reward.id, amount: fake.amount };
  });
  reel[REEL_STOP] = { itemId: result.reward.id, amount: result.amount };
  return reel.map((item) => ({ ...item, value: Values.valueOf(item.itemId, item.amount) }));
}

/** The best key the player holds (gold, then silver, then bronze). */
const bestKey = (player) => [...DATA.keys].reverse().find((key) => player.getInventory().getAmount(key.id) > 0) ?? null;

function open(player, key = bestKey(player)) {
  if (RollWindow.isRolling(player)) return;
  if (!key || player.getInventory().getAmount(key.id) < 1) {
    player.sendMessage("The chest is locked. Loot keys drop from bosses (bronze from tier I, silver from tier II, gold from tier III); the Boss Token Store sells bronze and silver.");
    return;
  }
  // Paid when the reel stops (the roll window's deliver), so the inventory keeps the prize a surprise;
  // closing the window or logging out mid-roll still pays it.
  const result = openWith(player, key, Math.random, { defer: true });
  lastKey.set(player, key);
  player.performAnimation?.(new core.Animation(OPEN_ANIMATION));
  const tier = tierOf(result.tier);
  const left = player.getInventory().getAmount(key.id);
  RollWindow.roll(player, {
    title: "Loot chest",
    intro: `You open the loot chest with a <col=${keyColour(key)}>${key.name.toLowerCase()}</col>...`,
    reel: buildReel(key, result),
    stop: REEL_STOP,
    result: {
      headline: `<col=${tier.colour}>${tier.name}${result.pity ? " (guaranteed)" : ""}!</col>  ${fmt(result.amount)} x ${itemName(result.reward.id)}`,
      items: [{ itemId: result.reward.id, amount: result.amount, value: result.value }],
      total: `Worth about ${short(result.value)}`,
    },
    strip: { title: "Loot chest odds", lines: footerLines(player, key) },
    againLabel: left > 0 ? `Open another (${left})` : "No keys left",
    onAgain: (who) => {
      const last = lastKey.get(who);
      open(who, last && who.getInventory().getAmount(last.id) > 0 ? last : bestKey(who));
    },
    deliver: result.deliver,
    onReveal: (who) => announce(who, result),
  });
}

function announce(player, result) {
  const tier = tierOf(result.tier);
  const what = `${fmt(result.amount)} x ${itemName(result.reward.id)}`;
  player.sendMessage(`<col=${tier.colour}>Loot chest (${tier.name}${result.pity ? ", guaranteed" : ""}): ${what}!</col>`);
  if (TIER_ORDER.indexOf(result.tier) < TIER_ORDER.indexOf("epic")) return;
  for (const other of api.getWorld().getPlayers()) {
    if (isReal(other) && other !== player) other.sendMessage(`<col=${tier.colour}>Loot chest: ${player.getUsername()} found ${what} (${tier.name})!</col>`);
  }
}

function check(player) {
  for (const key of DATA.keys) player.sendMessage(oddsLine(key));
  player.sendMessage(`Every ${DATA.pity} keys without a Rare or better, the next is at least Rare.`);
}

function interaction(event) {
  if (event.objectId !== CHEST_ID || !inHub(event.location)) return;
  event.handled = true;
  if (event.clickType === 1 || event.option === "Open") open(event.player);
  else check(event.player);
}

/** "combat-achievements:kill-added": a tiered boss kill may drop that tier's key. */
function bossKill({ player, monster, previous, total }) {
  if (!isReal(player)) return;
  const request = { boss: monster, tier: 0 };
  api.emitCustomEvent("boss-mastery:tier-of", request);
  const usual = (IdleWorld.active() ? DATA.idleKeyChance : DATA.keyChance)[request.tier - 1];
  // "loot-chest:key-chance" { player, tier, chance }: 1 in `chance` per kill; content may lower it.
  const keyRequest = { player, tier: request.tier, chance: usual };
  if (keyRequest.chance) api.emitCustomEvent("loot-chest:key-chance", keyRequest);
  const chance = Caps.chanceAfter(usual, keyRequest, Caps.CAPS.keyChance);
  const key = DATA.keys[request.tier - 1];
  if (!chance || !key) return;
  for (let kill = previous; kill < total; kill++) {
    if (Math.random() * chance >= 1) continue;
    give(player, { id: key.id }, 1);
    player.sendMessage(`<col=ef1020>You find a ${key.name}! Open the loot chest in the hub with it.</col>`);
  }
}

module.exports = {
  name: "LootChest",
  description: "The hub's loot chest: bronze, silver and gold keys from bosses open it for a tiered reward, spun on the roll window's reel, with a pity counter.",
  _test: { rollTier, rollReward, openWith, bossKill, keyById, PITY_ATTRIBUTE },
  register(pluginApi) {
    api = pluginApi;
    core = pluginApi.core;
    pluginApi.persistAttribute(PITY_ATTRIBUTE, 0);
    pluginApi.persistAttribute(LOG_ATTRIBUTE, {});
    RollWindow.attach(pluginApi);
    pluginApi.onBeforeObjectInteraction(interaction);
    pluginApi.onCustomEvent("combat-achievements:kill-added", bossKill);
  },
};
