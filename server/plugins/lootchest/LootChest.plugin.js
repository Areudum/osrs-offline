/**
 * The hub's loot chest (custom, not OSRS; data/loot-chest.json). A bronze, silver or gold key
 * opens it: the key sets the odds of five tiers, the tier gives one reward, each tier ~4x rarer
 * and ~4x more valuable than the last (values from plugins/economy). Every `pity` keys without a
 * Rare or better makes the next one Rare at least. Opening shows a window that spins through
 * rewards and lands on yours, coloured by tier; Epic and Legendary finds are announced. Bronze
 * keys drop from tier I bosses, silver from tier II, gold (the only Legendary key) from tier III.
 */
const DATA = require("./data/loot-chest.json");
const Values = require("../economy/Values");
const { FLAG_OP1, TYPE_GRAPHIC, TYPE_RECTANGLE, TYPE_TEXT, createWidgetGroup } = require("../interface/widgetGroup");

const CHEST_ID = 36582; // Elven Crystal Chest's look; Prifddinas keeps its own (outside the hub)
const HUB_BOX = { minX: 4352, maxX: 4415, minY: 4992, maxY: 5055 };
const PITY_ATTRIBUTE = "loot-chest:since-rare";
const LOG_ATTRIBUTE = "loot-chest:log"; // { opened, common, uncommon, rare, epic, legendary }
const TIER_ORDER = DATA.tiers.map((tier) => tier.key);
const RARE_INDEX = TIER_ORDER.indexOf("rare");
const OPEN_ANIMATION = 536;
const SPIN_TICKS = 8;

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
  const rewards = tierOf(tierKey).rewards;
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

/** Opens with `key`: takes it, rolls (pity included), pays, logs. Returns the result, or null. */
function openWith(player, key, random = Math.random) {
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
  give(player, result.reward, result.amount);
  api?.emitCustomEvent?.("loot-chest:opened", { player, key: key.id, tier: result.tier });
  return { ...result, pity, value: Values.valueOf(result.reward.id, result.amount) };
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

const GROUP_ID = 30051;
const MAIN_MODAL_UID = (161 << 16) | 16;
const C = {
  ROOT: 0, FRAME: 1, PANEL: 2, GLOW: 3, ICON: 4, NAME: 5, TIER: 6, VALUE: 7, PITY: 8, LOG: 9,
  AGAIN_EDGE: 10, AGAIN: 11, AGAIN_LABEL: 12, ODDS: 13,
};
const uid = (component) => (GROUP_ID << 16) | component;
const rgb15 = (rgb) => (((rgb >> 19) & 31) << 10) | (((rgb >> 11) & 31) << 5) | ((rgb >> 3) & 31);
const text = (x, y, width, height, overrides = {}) => ({
  type: TYPE_TEXT, rawX: x, rawY: y, rawWidth: width, rawHeight: height, width, height,
  text: "", fontId: 494, textColor: 0xe6d6b0, textShadowed: true, xTextAlignment: 1, yTextAlignment: 1, ...overrides,
});
const box = (x, y, width, height, color, overrides = {}) => ({
  type: TYPE_RECTANGLE, rawX: x, rawY: y, rawWidth: width, rawHeight: height, width, height, filled: true, color, opacity: 0, ...overrides,
});

function definition() {
  const { widgets, add } = createWidgetGroup(GROUP_ID);
  const root = add(C.ROOT, -1, { rawWidth: 0, rawHeight: 0, widthMode: 1, heightMode: 1, width: 512, height: 334, xPositionMode: 1, yPositionMode: 1 });
  add(C.FRAME, root, { widthMode: 1, heightMode: 1, width: 512, height: 334 });
  add(C.PANEL, root, box(126, 44, 260, 150, 0x24211e));
  add(C.GLOW, root, box(216, 58, 80, 72, 0x3a332b));
  add(C.ICON, root, { type: TYPE_GRAPHIC, rawX: 238, rawY: 76, rawWidth: 36, rawHeight: 32, width: 36, height: 32, itemQuantityMode: 0 });
  add(C.NAME, root, text(126, 136, 260, 20, { fontId: 496, textColor: 0xff981f }));
  add(C.TIER, root, text(126, 156, 260, 18, { fontId: 495 }));
  add(C.VALUE, root, text(126, 174, 260, 16, { textColor: 0xb8ab94 }));
  add(C.ODDS, root, text(20, 202, 472, 32, { textColor: 0xb8ab94 }));
  add(C.PITY, root, text(20, 236, 472, 18, { textColor: 0xffd27a }));
  add(C.LOG, root, text(20, 254, 472, 18, { textColor: 0xb8ab94 }));
  add(C.AGAIN_EDGE, root, box(181, 282, 150, 28, 0x8a7040));
  add(C.AGAIN, root, box(182, 283, 148, 26, 0x5a4a2e, { mouseOverColor: 0x6e5a36, actions: ["Open another"], flags: FLAG_OP1 }));
  add(C.AGAIN_LABEL, root, text(181, 282, 150, 28, { fontId: 495, textColor: 0xff981f, text: "Open another" }));
  return { groupId: GROUP_ID, widgets };
}

const lastKey = new WeakMap(); // player -> key last used
const spinning = new WeakSet();

function oddsLine(key) {
  return `${key.name}: ` + TIER_ORDER.filter((tier) => key.odds[tier] > 0)
    .map((tier) => `<col=${tierOf(tier).colour}>${tierOf(tier).name} ${key.odds[tier]}%</col>`).join("  ");
}

function footer(player, key) {
  const sender = player.getPacketSender();
  const since = Math.max(0, Number(player.getAttribute(PITY_ATTRIBUTE)) || 0);
  const log = player.getAttribute(LOG_ATTRIBUTE) ?? {};
  sender.sendString(oddsLine(key), uid(C.ODDS));
  const keysLeft = Math.max(1, pityOf(player) - since);
  sender.sendString(`A Rare or better is guaranteed within ${keysLeft} more key${keysLeft === 1 ? "" : "s"}.`, uid(C.PITY));
  sender.sendString(`Opened ${fmt(log.opened ?? 0)}  -  ` + TIER_ORDER.map((tier) => `<col=${tierOf(tier).colour}>${tierOf(tier).name}: ${log[tier] ?? 0}</col>`).join("  "), uid(C.LOG));
  const left = player.getInventory().getAmount(key.id);
  sender.sendString(left > 0 ? `Open another (${left})` : "No keys left", uid(C.AGAIN_LABEL));
}

function show(player, reward, amount, tier, final) {
  const sender = player.getPacketSender();
  sender.sendItemOnInterfaces(uid(C.ICON), reward.id, amount);
  sender.sendString(`${fmt(amount)} x ${itemName(reward.id)}`, uid(C.NAME));
  sender.sendString(final ? `<col=${tierOf(tier).colour}>${tierOf(tier).name}</col>` : "...", uid(C.TIER));
  sender.sendString(final ? `Worth about ${short(Values.valueOf(reward.id, amount))}` : "", uid(C.VALUE));
  sender.sendInterfaceColour(uid(C.GLOW), rgb15(final ? parseInt(tierOf(tier).colour, 16) : 0x3a332b));
}

function openWindow(player) {
  player.setInterfaceId(GROUP_ID);
  player.getPacketSender().sendSubInterface(MAIN_MODAL_UID, GROUP_ID, 0, {
    postScripts: [{ scriptId: 227, args: [uid(C.FRAME), "Loot chest"] }],
  });
}

/** The best key the player holds (gold, then silver, then bronze). */
const bestKey = (player) => [...DATA.keys].reverse().find((key) => player.getInventory().getAmount(key.id) > 0) ?? null;

function open(player, key = bestKey(player)) {
  if (spinning.has(player)) return;
  if (!key || player.getInventory().getAmount(key.id) < 1) {
    player.sendMessage("The chest is locked. Loot keys drop from bosses (bronze from tier I, silver from tier II, gold from tier III); the Boss Token Store sells bronze and silver.");
    return;
  }
  const result = openWith(player, key);
  lastKey.set(player, key);
  player.performAnimation?.(new core.Animation(OPEN_ANIMATION));
  openWindow(player);
  footer(player, key);
  spinning.add(player);
  // The spin: random rewards, slowing down, then the real one. It's paid already, so closing
  // the window or logging out mid-spin loses nothing.
  let tick = 0;
  const task = new core.Task(1);
  task.execute = () => {
    tick += 1;
    if (player.getInterfaceId?.() === GROUP_ID && tick < SPIN_TICKS) {
      const fake = rollReward(rollTier(key));
      show(player, fake.reward, fake.amount, fake.tier, false);
      return;
    }
    task.stop();
    spinning.delete(player);
    if (player.getInterfaceId?.() === GROUP_ID) {
      show(player, result.reward, result.amount, result.tier, true);
      footer(player, key);
    }
    announce(player, result);
  };
  api.getTaskManager().submit(task);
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
  // "loot-chest:key-chance" { player, tier, chance }: 1 in `chance` per kill; content may lower it.
  const keyRequest = { player, tier: request.tier, chance: DATA.keyChance[request.tier - 1] };
  if (keyRequest.chance) api.emitCustomEvent("loot-chest:key-chance", keyRequest);
  const chance = keyRequest.chance;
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
  description: "The hub's loot chest: bronze, silver and gold keys from bosses open it for a tiered reward, with a spin window and a pity counter.",
  _test: { rollTier, rollReward, openWith, bossKill, keyById, PITY_ATTRIBUTE },
  register(pluginApi) {
    api = pluginApi;
    core = pluginApi.core;
    pluginApi.persistAttribute(PITY_ATTRIBUTE, 0);
    pluginApi.persistAttribute(LOG_ATTRIBUTE, {});
    pluginApi.registerCustomInterface(definition());
    pluginApi.onBeforeObjectInteraction(interaction);
    pluginApi.onInterfaceActionButton([uid(C.AGAIN)], ({ player }) => {
      if (player.getInterfaceId?.() !== GROUP_ID) return false;
      const last = lastKey.get(player);
      open(player, last && player.getInventory().getAmount(last.id) > 0 ? last : bestKey(player));
      return true;
    });
    pluginApi.onCustomEvent("combat-achievements:kill-added", bossKill);
  },
};
