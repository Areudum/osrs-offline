/**
 * The achievement shop (custom, not OSRS): progress points (every completed achievement's, by
 * tier; kept as the done list is, so points count backwards for achievements done before the shop)
 * buy permanent perks, mystery boxes and items (data/achievement-shop.json), in the shared card
 * window: tabs Perks, Boxes and Items, green when a perk is maxed, brown when affordable, red when
 * not. Completing every achievement of a tier also raises the drop rate for good (tierDropRate).
 *
 * Perk effects, through other content's hooks:
 * - boxChance: "mystery-box:chance" (plugins/mysteryboxes) - the 1-in chance shrinks.
 * - boxRolls: "mystery-box:rolls" - sometimes a box rolls twice.
 * - tokens: "rewards:token-multiplier" - boss, PvM and skilling tokens.
 * - keyChance: "loot-chest:key-chance" (plugins/lootchest) - the 1-in chance shrinks.
 * - doubleDrop: "npc-drops:generated" - sometimes a kill's whole drop comes twice.
 * The tier drop rate answers "npc-drops:chance" like the pet perks' collection bonus.
 */
const SHOP = require("../data/achievement-shop.json");
const { fitLines } = require("../../interface/textFit");
const Tracker = require("./Tracker.Achievements");
const Points = require("./Points.Achievements");
const { createCardWindow } = require("../../interface/cardWindow");
const Caps = require("../../bonuses/Caps.Bonuses");
const IdleWorld = require("../../idleworld/IdleWorld");

const GROUP_ID = 30059;
const TABS = ["Perks", "Boxes", "Items"];
const WINDOW = createCardWindow(GROUP_ID, TABS, ["Buy", "Close"]);
const { COMPONENT, COLOR, uid } = WINDOW;
const SPENT_ATTRIBUTE = "achievements:points-spent";
const PERKS_ATTRIBUTE = "achievements:perks"; // { perk key: level }
const TAB_ATTRIBUTE = "achievements:shop-tab";
const TAB_UIDS = TABS.map((_, index) => uid(COMPONENT.TAB_START + index));
const ROW_UIDS = [COMPONENT.CARD_HIT_START, COMPONENT.CARD_NAME_START, COMPONENT.CARD_BORDER_START]
  .flatMap((start) => Array.from({ length: WINDOW.SLOTS }, (_, slot) => uid(start + slot)));
const OP = { BUY: 2 };
const ITEM_ID_BASE = 100;

let api;
let core;
const selected = new WeakMap(); // player -> card id
const isOpen = (player) => player.getInterfaceId?.() === GROUP_ID;
const fmt = (value) => Math.floor(value).toLocaleString("en-US");
const isReal = (player) => player?.isPlayer?.() === true && player.isPlayerBot?.() !== true;

// ---------------------------------------------------------------- points and perks

const spent = (player) => Math.max(0, Math.floor(Number(player.getAttribute(SPENT_ATTRIBUTE)) || 0));
const points = (player) => Math.max(0, Points.earned(player) - spent(player));

function perks(player) {
  const saved = player.getAttribute(PERKS_ATTRIBUTE);
  return saved && typeof saved === "object" ? { ...saved } : {};
}

function levelOf(player, perk) {
  return Math.min(perk.costs.length, Math.max(0, Math.floor(Number(perks(player)[perk.key]) || 0)));
}

/** The summed effect of every perk with `effect` (percent). */
function effect(player, name) {
  // Idle World: the shop is gone (its points were refunded, plugins/tasks); its perks return as relics.
  if (IdleWorld.active()) return 0;
  return SHOP.perks.filter((perk) => perk.effect === name).reduce((sum, perk) => sum + perk.per * levelOf(player, perk), 0);
}

/** Drop rate percent from completed achievement tiers. */
function tierDropRate(player) {
  if (IdleWorld.active()) return 0;
  return Tracker.completedTiers(player).reduce((sum, tier) => sum + (Tracker.DATA.tierDropRate?.[tier] ?? 0), 0);
}

// ---------------------------------------------------------------- buying

/** Buys a perk's next level or an item; returns the message. */
function buy(player, card) {
  const have = points(player);
  if (card.perk) {
    const perk = card.perk;
    const level = levelOf(player, perk);
    if (level >= perk.costs.length) return `${perk.name} is at its highest level.`;
    const cost = perk.costs[level];
    if (have < cost) return `${perk.name} ${level + 1} costs ${fmt(cost)} progress points; you have ${fmt(have)}.`;
    player.setAttribute(SPENT_ATTRIBUTE, spent(player) + cost);
    player.setAttribute(PERKS_ATTRIBUTE, { ...perks(player), [perk.key]: level + 1 });
    return `<col=ffd27a>${perk.name} is now level ${level + 1}: ${describe(perk, level + 1)}</col>`;
  }
  const item = card.item;
  if (have < item.cost) return `${item.name} costs ${fmt(item.cost)} progress points; you have ${fmt(have)}.`;
  const inventory = player.getInventory();
  const stack = new core.Item(item.id, 1);
  if ((inventory.getAddableAmount?.(stack) ?? 0) < 1) return "Make room in your inventory first.";
  player.setAttribute(SPENT_ATTRIBUTE, spent(player) + item.cost);
  inventory.adds(item.id, 1);
  return `<col=ffd27a>You buy a ${item.name} for ${fmt(item.cost)} progress points.</col>`;
}

const describe = (perk, level) => perk.describe.replace("{total}", String(perk.per * level));

// ---------------------------------------------------------------- the window

/** Every card: perks (id 1..), then items (ITEM_ID_BASE..). */
const CARDS = [
  ...SHOP.perks.map((perk, index) => ({ id: index + 1, tab: "Perks", perk })),
  ...SHOP.items.map((item, index) => ({ id: ITEM_ID_BASE + index, tab: item.tab, item })),
];
const cardOf = (id) => CARDS.find((card) => card.id === Number(id)) ?? null;

function panelOf(player, card) {
  const have = points(player);
  if (card.perk) {
    const perk = card.perk;
    const level = levelOf(player, perk);
    const maxed = level >= perk.costs.length;
    const now = level > 0 ? describe(perk, level) : "Not bought yet.";
    const next = maxed ? "" : `<br><col=b8ab94>Level ${level + 1}:</col> ${describe(perk, level + 1)}`;
    return {
      title: `${perk.name}  ${level}/${perk.costs.length}`,
      info: maxed ? "Maxed" : `${fmt(perk.costs[level])} points`,
      description: `<col=b8ab94>Now:</col> ${now}${next}` + (!maxed && have < perk.costs[level] ? `<br><col=ff7a5c>You have ${fmt(have)} points.</col>` : ""),
      favourite: maxed ? "Maxed" : `Buy level ${level + 1}`,
      rank: `${level}/${perk.costs.length}`,
      hit: "",
    };
  }
  const item = card.item;
  const examine = core.ItemDefinition.forId(item.id)?.getExamine?.() ?? "";
  return {
    title: item.name,
    info: `${fmt(item.cost)} points`,
    description: `${examine}` + (have < item.cost ? `<br><col=ff7a5c>You have ${fmt(have)} points.</col>` : ""),
    favourite: "Buy",
    rank: `${fmt(item.cost)}`,
    hit: "",
  };
}

function colorsOf(player, card) {
  if (card.perk) {
    const level = levelOf(player, card.perk);
    if (level >= card.perk.costs.length) return COLOR.maxed;
    return points(player) >= card.perk.costs[level] ? COLOR.open : COLOR.locked;
  }
  return points(player) >= card.item.cost ? COLOR.open : COLOR.locked;
}

function rows(player) {
  return CARDS.map((card) => ({
    id: card.id, name: card.perk ? card.perk.name : card.item.name, icon: card.perk ? card.perk.icon : card.item.id,
    terms: card.perk ? `${card.perk.name} perk` : card.item.name, panel: panelOf(player, card), colors: colorsOf(player, card),
  }));
}

function selectedTab(player) {
  const tab = Number(player.getAttribute(TAB_ATTRIBUTE));
  return Number.isInteger(tab) && tab >= 0 && tab < TABS.length ? tab : 0;
}

function titleLine(player) {
  return `Progress shop  -  Points: ${fmt(points(player))}  -  Drop rate from completed tiers: +${tierDropRate(player)}%`;
}

function send(player, activeTab = undefined) {
  WINDOW.sendRows(player, rows(player));
  const layout = { tabs: TABS.map((tab) => CARDS.filter((card) => card.tab === tab).map((card) => card.id)) };
  if (activeTab !== undefined) layout.active = activeTab;
  player.getPacketSender().sendString(JSON.stringify(layout), uid(COMPONENT.LAYOUT));
  player.getPacketSender().sendString(titleLine(player), uid(COMPONENT.POINTS));
}

function showPanel(player, card) {
  const panel = panelOf(player, card);
  player.getPacketSender()
    .sendString(panel.title, uid(COMPONENT.PANEL_TITLE))
    .sendString(panel.info, uid(COMPONENT.PANEL_RANK))
    .sendString(fitLines(panel.description, 358, 3), uid(COMPONENT.PANEL_DESCRIPTION))
    .sendString(panel.favourite, uid(COMPONENT.ADD_LABEL));
}

function showIntro(player) {
  player.getPacketSender()
    .sendString("Progress shop", uid(COMPONENT.PANEL_TITLE))
    .sendString("", uid(COMPONENT.PANEL_RANK))
    .sendString(fitLines("Achievements, feat steps and task board tasks pay progress points. Spend them on permanent perks, mystery boxes, "
      + "Imbue scrolls and boss cores. Finishing a whole achievement tier also raises your drop rate for good.", 358, 3), uid(COMPONENT.PANEL_DESCRIPTION))
    .sendString("Buy", uid(COMPONENT.ADD_LABEL))
    .sendString("Close", uid(COMPONENT.RESET_LABEL));
}

function open(player) {
  if (IdleWorld.active()) {
    api.emitCustomEvent("tasks:open", { player });
    return;
  }
  player.setInterfaceId(GROUP_ID);
  player.getPacketSender().sendSubInterface(WINDOW.MAIN_MODAL_UID, GROUP_ID, 0, {
    postScripts: [{ scriptId: 227, args: [uid(COMPONENT.FRAME), "Progress shop"] }],
  });
  selected.delete(player);
  send(player, selectedTab(player));
  showIntro(player);
}

function buySelected(player, card) {
  player.sendMessage(buy(player, card));
  if (!isOpen(player)) return;
  send(player);
  showPanel(player, card);
}

function clickRow({ player, slot, opId }) {
  if (!isOpen(player)) return false;
  const card = cardOf(slot);
  if (!card) return true;
  selected.set(player, card.id);
  if (opId === OP.BUY) buySelected(player, card);
  return true;
}

function clickTab({ player, buttonId }) {
  if (!isOpen(player)) return false;
  const tab = TAB_UIDS.indexOf(buttonId);
  if (tab >= 0) player.setAttribute(TAB_ATTRIBUTE, tab);
  return true;
}

function clickBuy({ player }) {
  if (!isOpen(player)) return false;
  const card = cardOf(selected.get(player));
  if (card) buySelected(player, card);
  else player.sendMessage("Pick a perk or an item first.");
  return true;
}

function clickClose({ player }) {
  if (isOpen(player)) player.getPacketSender().closeInterface(GROUP_ID);
  return true;
}

// ---------------------------------------------------------------- perk effects

function boxChance(request) {
  if (!isReal(request.player)) return;
  const percent = effect(request.player, "boxChance");
  if (percent > 0) {
    request.chance = request.chance / (1 + percent / 100);
    (request.bonuses ??= []).push({ name: "Treasure Hunter", multiplier: 1 + percent / 100 });
  }
}

function boxRolls(request) {
  if (!isReal(request.player)) return;
  const percent = effect(request.player, "boxRolls");
  if (percent > 0 && Math.random() * 100 < percent) request.rolls = (request.rolls ?? 1) + 1;
}

/** A bonus to a token request: its multiplier, recorded by name for the cap (plugins/bonuses). */
function addBonus(request, name, multiplier) {
  request.multiplier = (request.multiplier ?? 1) * multiplier;
  (request.bonuses ??= []).push({ name, multiplier });
}

function tokenMultiplier(request) {
  if (!isReal(request.player) || !["boss", "pvm", "skilling"].includes(request.kind)) return;
  const percent = effect(request.player, "tokens");
  if (percent > 0) addBonus(request, "Token Surge", 1 + percent / 100);
}

function keyChance(request) {
  if (!isReal(request.player) || !(request.chance > 0)) return;
  const percent = effect(request.player, "keyChance");
  if (percent > 0) {
    request.chance = request.chance / (1 + percent / 100);
    (request.bonuses ??= []).push({ name: "Key Finder", multiplier: 1 + percent / 100 });
  }
}

function doubleDrop(event) {
  const { player, drops } = event;
  if (!isReal(player) || !Array.isArray(drops) || !drops.length) return;
  const percent = Math.min(Caps.CAPS.doubleDrop, effect(player, "doubleDrop"));
  if (!(percent > 0) || Math.random() * 100 >= percent) return;
  drops.push(...drops.map((drop) => ({ ...drop })));
  player.sendMessage("<col=ff981f>Double Drop! This kill's loot comes twice.</col>");
}

function dropChance(request) {
  if (!isReal(request.player) || !Array.isArray(request.rules)) return;
  const percent = tierDropRate(request.player);
  if (percent > 0) request.rules.push({ pattern: /./, multiplier: 1 + percent / 100, bonus: "Achievement tiers" });
}

function attach(pluginApi) {
  api = pluginApi;
  core = pluginApi.core;
  pluginApi.registerCustomInterface(WINDOW.definition);
  pluginApi.persistAttribute(SPENT_ATTRIBUTE, 0);
  pluginApi.persistAttribute(PERKS_ATTRIBUTE, {});
  pluginApi.persistAttribute(TAB_ATTRIBUTE, 0);
  pluginApi.registerCommand("achshop", ({ player }) => { open(player); return true; }, undefined, "Open the progress shop");
  pluginApi.onCustomEvent("achievement-shop:open", ({ player }) => open(player));
  pluginApi.onInterfaceActionButton(TAB_UIDS, clickTab);
  pluginApi.onInterfaceActionButton(ROW_UIDS, clickRow);
  pluginApi.onInterfaceActionButton([uid(COMPONENT.ADD_BUTTON)], clickBuy);
  pluginApi.onInterfaceActionButton([uid(COMPONENT.RESET_BUTTON)], clickClose);
  pluginApi.onCustomEvent("mystery-box:chance", boxChance);
  pluginApi.onCustomEvent("mystery-box:rolls", boxRolls);
  pluginApi.onCustomEvent("rewards:token-multiplier", tokenMultiplier);
  pluginApi.onCustomEvent("loot-chest:key-chance", keyChance);
  pluginApi.onCustomEvent("npc-drops:generated", doubleDrop);
  pluginApi.onCustomEvent("npc-drops:chance", dropChance);
}

module.exports = { attach, open, buy, points, levelOf, effect, tierDropRate, rows, cardOf, CARDS, GROUP_ID, SHOP };
