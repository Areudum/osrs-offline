/**
 * Mystery boxes (custom, not OSRS): five rarities of the OSRS mystery box (common, uncommon, rare,
 * epic, legendary; data/mystery-boxes.json). "Open" rolls the box's loot once and shows a reveal
 * window: the reward in a frame coloured by its worth, and the box's eight best rewards with their
 * odds. Monsters drop boxes (1 in a band's chance per kill, better boxes from stronger monsters and
 * bosses) and achievements pay them. The boxes trade on the Grand Exchange at their expected value.
 *
 * Hooks for content (the achievement shop's perks):
 * - "mystery-box:chance" { player, npc, chance }: lower `chance` (1 in chance per kill) to drop more.
 * - "mystery-box:rolls" { player, box, rolls }: raise `rolls` to roll a box's loot more than once.
 * Emits "mystery-box:opened" { player, box, rewards: [{ itemId, amount, value }] }.
 */
const DATA = require("./data/mystery-boxes.json");
const Values = require("../economy/Values");
const REWARDS = require("../rewards/data/rewards.json");
const { FLAG_OP1, TYPE_GRAPHIC, TYPE_RECTANGLE, TYPE_TEXT, createWidgetGroup } = require("../interface/widgetGroup");

const GROUP_ID = 30058;
const MAIN_MODAL_UID = (161 << 16) | 16;
const WIDTH = 512;
const HEIGHT = 334;
const TOP_SLOTS = 8;
const C = {
  ROOT: 0, FRAME: 1, PANEL: 2, BOX_ICON: 3, FOUND: 4, GLOW: 5, GLOW_INNER: 6, REWARD_ICON: 7, REWARD_NAME: 8, REWARD_VALUE: 9,
  TOP_TITLE: 10, TOP_BACK: 11, OPEN_BORDER: 12, OPEN_BUTTON: 13, OPEN_LABEL: 14, CLOSE_BORDER: 15, CLOSE_BUTTON: 16, CLOSE_LABEL: 17,
  EXTRA: 18, TOP_CELL_START: 30, TOP_ICON_START: 40, TOP_ODDS_START: 50,
};
const COLOR = {
  panel: 0x2e2b27, bar: 0x352f28, well: 0x24211e, text: 0xe6d6b0, muted: 0xb8ab94, orange: 0xff981f, gold: 0xffd27a,
  button: 0x5a4a2e, buttonHover: 0x6e5a36, buttonEdge: 0x8a7040, cell: 0x3a332b,
};
/** A reward's frame and name colour by its worth, the loot beams' steps (client grounditems TIERED). */
const WORTH = [
  { min: 10_000_000, color: 0xff981f, hex: "ff981f" },
  { min: 1_000_000, color: 0xb45cff, hex: "b45cff" },
  { min: 100_000, color: 0x3c8cff, hex: "3c8cff" },
  { min: 10_000, color: 0x3fd63f, hex: "3fd63f" },
  { min: 0, color: 0xc8c8c8, hex: "c8c8c8" },
];
const BOX_BY_ITEM = new Map(DATA.boxes.map((box) => [box.itemId, box]));
const BOX_BY_KEY = new Map(DATA.boxes.map((box) => [box.key, box]));
const uid = (component) => (GROUP_ID << 16) | component;
const fmt = (n) => Math.floor(n).toLocaleString("en-US");
/** The widget colour packet takes 15-bit RGB, as OSRS's does. */
const rgb15 = (rgb) => (((rgb >> 19) & 31) << 10) | (((rgb >> 11) & 31) << 5) | ((rgb >> 3) & 31);

let api;
let core;
const lastBox = new WeakMap(); // player -> box key the reveal window shows

function short(n) {
  if (n >= 1e9) return `${(n / 1e9).toFixed(2)}B`;
  if (n >= 1e6) return `${(n / 1e6).toFixed(1)}M`;
  if (n >= 1e3) return `${Math.round(n / 1e3)}k`;
  return fmt(n);
}
const worthOf = (value) => WORTH.find((step) => value >= step.min);

const text = (x, y, width, height, extra = {}) => ({
  type: TYPE_TEXT, rawX: x, rawY: y, rawWidth: width, rawHeight: height, width, height, text: "", fontId: 494, textColor: COLOR.text, textShadowed: true, ...extra,
});
const rect = (x, y, width, height, extra = {}) => ({
  type: TYPE_RECTANGLE, rawX: x, rawY: y, rawWidth: width, rawHeight: height, width, height, filled: true, color: COLOR.panel, opacity: 0, ...extra,
});
const icon = (x, y) => ({ type: TYPE_GRAPHIC, rawX: x, rawY: y, rawWidth: 36, rawHeight: 32, width: 36, height: 32, itemQuantityMode: 2 });

function button(add, root, border, face, label, x, y, width, caption) {
  add(border, root, rect(x, y, width, 24, { color: COLOR.buttonEdge }));
  add(face, root, rect(x + 1, y + 1, width - 2, 22, { color: COLOR.button, mouseOverColor: COLOR.buttonHover, actions: [caption], flags: FLAG_OP1 }));
  add(label, root, text(x, y, width, 24, { text: caption, textColor: COLOR.orange, xTextAlignment: 1, yTextAlignment: 1 }));
}

function definition() {
  const { widgets, add } = createWidgetGroup(GROUP_ID);
  const root = add(C.ROOT, -1, { rawWidth: 0, rawHeight: 0, widthMode: 1, heightMode: 1, width: WIDTH, height: HEIGHT, xPositionMode: 1, yPositionMode: 1 });
  add(C.FRAME, root, { widthMode: 1, heightMode: 1, width: WIDTH, height: HEIGHT });
  add(C.PANEL, root, rect(12, 34, WIDTH - 24, 170, { color: COLOR.well }));
  add(C.BOX_ICON, root, icon(30, 52));
  add(C.FOUND, root, text(74, 52, WIDTH - 100, 32, { textColor: COLOR.muted, yTextAlignment: 1 }));
  // The reward: a frame in its worth's colour round the icon, its name and worth below.
  add(C.GLOW, root, rect(WIDTH / 2 - 30, 92, 60, 54, { color: WORTH[4].color }));
  add(C.GLOW_INNER, root, rect(WIDTH / 2 - 27, 95, 54, 48, { color: COLOR.cell }));
  add(C.REWARD_ICON, root, icon(WIDTH / 2 - 18, 103));
  add(C.REWARD_NAME, root, text(20, 150, WIDTH - 40, 20, { fontId: 496, xTextAlignment: 1, yTextAlignment: 1 }));
  add(C.REWARD_VALUE, root, text(20, 170, WIDTH - 40, 16, { textColor: COLOR.muted, xTextAlignment: 1, yTextAlignment: 1 }));
  add(C.EXTRA, root, text(20, 186, WIDTH - 40, 14, { textColor: COLOR.gold, xTextAlignment: 1, yTextAlignment: 1 }));
  // The box's best rewards, so every box shows what it can give.
  add(C.TOP_TITLE, root, text(12, 208, WIDTH - 24, 16, { textColor: COLOR.orange, xTextAlignment: 1, yTextAlignment: 1 }));
  add(C.TOP_BACK, root, rect(12, 224, WIDTH - 24, 60, { color: COLOR.bar }));
  const cell = Math.floor((WIDTH - 40) / TOP_SLOTS);
  for (let slot = 0; slot < TOP_SLOTS; slot++) {
    const x = 20 + slot * cell;
    add(C.TOP_CELL_START + slot, root, rect(x + 2, 228, cell - 4, 52, { color: COLOR.cell }));
    add(C.TOP_ICON_START + slot, root, icon(x + (cell - 36) / 2, 230));
    add(C.TOP_ODDS_START + slot, root, text(x, 264, cell, 14, { textColor: COLOR.muted, xTextAlignment: 1, yTextAlignment: 1 }));
  }
  button(add, root, C.OPEN_BORDER, C.OPEN_BUTTON, C.OPEN_LABEL, WIDTH / 2 - 128, 294, 120, "Open another");
  button(add, root, C.CLOSE_BORDER, C.CLOSE_BUTTON, C.CLOSE_LABEL, WIDTH / 2 + 8, 294, 120, "Close");
  return { groupId: GROUP_ID, widgets };
}

const totalWeight = (box) => box.loot.reduce((sum, row) => sum + row.weight, 0);

/** One roll of a box's loot: { itemId, amount }. `random` is Math.random or a test's. */
function rollLoot(box, random = Math.random) {
  let roll = random() * totalWeight(box);
  for (const row of box.loot) {
    if ((roll -= row.weight) < 0) return { itemId: row.id, amount: row.min + Math.floor(random() * (row.max - row.min + 1)) };
  }
  const last = box.loot.at(-1);
  return { itemId: last.id, amount: last.min };
}

/** The box's expected value at today's guide prices. */
function expectedValue(box) {
  const total = totalWeight(box);
  return box.loot.reduce((sum, row) => sum + (row.weight / total) * Values.valueOf(row.id, (row.min + row.max) / 2), 0);
}

/** The box's most valuable rewards, best first: [{ id, amount, odds }]. */
function topRewards(box, count = TOP_SLOTS) {
  const total = totalWeight(box);
  return box.loot.map((row) => ({ id: row.id, amount: row.max, value: Values.valueOf(row.id, row.max), odds: Math.max(1, Math.round(total / row.weight)) }))
    .sort((a, b) => b.value - a.value).slice(0, count);
}

/** Gives an item: noted when it's many of a non-stackable, to the inventory or else the bank. */
function give(player, itemId, amount) {
  const definition = core.ItemDefinition.forId(itemId);
  const noted = amount > 1 && !definition?.isStackable?.() && definition?.getNoteId?.() > 0 ? definition.getNoteId() : itemId;
  const item = new core.Item(noted, amount);
  const inventory = player.getInventory();
  if ((inventory.getAddableAmount?.(item) ?? 0) >= amount) inventory.adds(noted, amount);
  else player.getBank(core.Bank.getTabForItem(player, noted)).add(item, true);
}

const itemName = (id) => core.ItemDefinition.forId(id)?.getName?.() ?? `item ${id}`;

/** Opens one box from the inventory: rolls, gives, tells. Returns the rewards or null. */
function openBox(player, box) {
  const inventory = player.getInventory();
  if (inventory.getAmount(box.itemId) < 1) return null;
  inventory.delete(box.itemId, 1);
  const request = { player, box: box.key, rolls: 1 };
  api.emitCustomEvent("mystery-box:rolls", request);
  const rolls = Math.max(1, Math.min(3, Math.floor(request.rolls) || 1));
  const rewards = [];
  for (let roll = 0; roll < rolls; roll++) {
    const { itemId, amount } = rollLoot(box);
    give(player, itemId, amount);
    rewards.push({ itemId, amount, value: Values.valueOf(itemId, amount) });
  }
  for (const reward of rewards) {
    const worth = worthOf(reward.value);
    const count = reward.amount > 1 ? `${fmt(reward.amount)} x ` : "";
    player.sendMessage(`<col=${box.color}>${box.name} mystery box:</col> <col=${worth.hex}>${count}${itemName(reward.itemId)}</col> (${short(reward.value)}).`);
  }
  api.emitCustomEvent("mystery-box:opened", { player, box: box.key, rewards });
  return rewards;
}

function showReveal(player, box, rewards) {
  const best = rewards.reduce((a, b) => (b.value > a.value ? b : a));
  const worth = worthOf(best.value);
  lastBox.set(player, box.key);
  player.setInterfaceId(GROUP_ID);
  const sender = player.getPacketSender();
  sender.sendSubInterface(MAIN_MODAL_UID, GROUP_ID, 0, { postScripts: [{ scriptId: 227, args: [uid(C.FRAME), `${box.name} mystery box`] }] });
  sender.sendItemOnInterfaces(uid(C.BOX_ICON), box.itemId, 1);
  const left = player.getInventory().getAmount(box.itemId);
  sender.sendString(`You open the <col=${box.color}>${box.name.toLowerCase()} mystery box</col> and find...<br>${left > 0 ? `${fmt(left)} more in your pack.` : "That was your last one."}`, uid(C.FOUND));
  sender.sendInterfaceColour(uid(C.GLOW), rgb15(worth.color));
  sender.sendItemOnInterfaces(uid(C.REWARD_ICON), best.itemId, best.amount);
  const count = best.amount > 1 ? `${fmt(best.amount)} x ` : "";
  sender.sendString(`<col=${worth.hex}>${count}${itemName(best.itemId)}</col>`, uid(C.REWARD_NAME));
  sender.sendString(`Worth ${short(best.value)}${best.amount > 1 ? ` (${short(best.value / best.amount)} each)` : ""}`, uid(C.REWARD_VALUE));
  const others = rewards.filter((reward) => reward !== best);
  sender.sendString(others.length ? `Lucky roll! Also: ${others.map((r) => `${r.amount > 1 ? `${fmt(r.amount)} x ` : ""}${itemName(r.itemId)}`).join(", ")}` : "", uid(C.EXTRA));
  const article = /^[aeiou]/i.test(box.name) ? "an" : "a";
  sender.sendString(`Best rewards in ${article} ${box.name.toLowerCase()} box  -  worth about ${short(expectedValue(box))} on average`, uid(C.TOP_TITLE));
  topRewards(box).forEach((top, slot) => {
    sender.sendItemOnInterfaces(uid(C.TOP_ICON_START + slot), top.id, top.amount);
    sender.sendString(`1/${fmt(top.odds)}`, uid(C.TOP_ODDS_START + slot));
  });
}

function itemAction(event) {
  if (event.handled) return;
  const box = BOX_BY_ITEM.get(event.itemId);
  if (!box || !(event.option ? event.option === "Open" : event.clickType === 1)) return;
  event.handled = true;
  const rewards = openBox(event.player, box);
  if (rewards) showReveal(event.player, box, rewards);
}

function openAnother({ player }) {
  if (player.getInterfaceId?.() !== GROUP_ID) return false;
  const box = BOX_BY_KEY.get(lastBox.get(player));
  if (!box) return true;
  const rewards = openBox(player, box);
  if (rewards) showReveal(player, box, rewards);
  else player.sendMessage(`You have no more ${box.name.toLowerCase()} mystery boxes.`);
  return true;
}

function close({ player }) {
  if (player.getInterfaceId?.() === GROUP_ID) player.getPacketSender().closeInterface(GROUP_ID);
  return true;
}

// ---------------------------------------------------------------- drops

function isBoss(npc) {
  const request = { npc, tier: 0 };
  api.emitCustomEvent("boss-mastery:npc-tier", request);
  return request.tier > 0 || (npc.getMaxHitpoints?.() ?? 0) >= REWARDS.bossHitpoints;
}

/** The band a monster drops boxes from: { chance, weights } or null. */
function bandOf(npc) {
  const level = npc?.getDefinition?.()?.getCombatLevel?.() ?? 0;
  if (level < DATA.drops.minimumLevel) return null;
  if (isBoss(npc)) return DATA.drops.boss;
  return [...DATA.drops.bands].reverse().find((band) => level >= band.minLevel) ?? null;
}

function pickBox(weights, random = Math.random) {
  let roll = random() * weights.reduce((a, b) => a + b, 0);
  for (let index = 0; index < weights.length; index++) if ((roll -= weights[index]) < 0) return DATA.boxes[index];
  return DATA.boxes[0];
}

/** "npc-drops:add": sometimes a mystery box joins the kill's loot. */
function addDrop(event) {
  const { player, npc, drops } = event;
  if (!player?.isPlayer?.() || player.isPlayerBot?.() === true || !Array.isArray(drops)) return;
  const band = bandOf(npc);
  if (!band) return;
  const request = { player, npc, chance: band.chance };
  api.emitCustomEvent("mystery-box:chance", request);
  if (Math.random() * Math.max(1, request.chance) >= 1) return;
  const box = pickBox(band.weights);
  drops.push({ itemId: box.itemId, amount: 1 });
  player.sendMessage(`<col=${box.color}>A ${box.name.toLowerCase()} mystery box drops!</col>`);
}

module.exports = {
  name: "MysteryBoxes",
  description: "Mystery boxes in five rarities: open for a random reward, dropped by monsters and paid by achievements.",
  DATA, GROUP_ID,
  _test: { rollLoot, expectedValue, topRewards, openBox, bandOf, pickBox, addDrop },
  register(pluginApi) {
    api = pluginApi;
    core = pluginApi.core;
    pluginApi.registerCustomInterface(definition());
    pluginApi.onItemAction(itemAction);
    pluginApi.onCustomEvent("npc-drops:add", addDrop);
    pluginApi.onInterfaceActionButton([uid(C.OPEN_BUTTON)], openAnother);
    pluginApi.onInterfaceActionButton([uid(C.CLOSE_BUTTON)], close);
  },
};
