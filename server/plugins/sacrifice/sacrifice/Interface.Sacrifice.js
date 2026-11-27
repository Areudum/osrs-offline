/**
 * The sacrifice window: the shared card window (the talent window's look) with a tab per perk
 * category and a card per perk (green maxed, brown affordable or started, red too dear). The
 * details bar's buttons upgrade the selected perk and sacrifice the inventory. Using an item on
 * the hub's sacrifice NPC offers just that stack.
 */
const { createCardWindow } = require("../../interface/cardWindow");
const Perks = require("./Perks.Sacrifice");

const GROUP_ID = 30043;
const CATEGORIES = Perks.DATA.categories;
const WINDOW = createCardWindow(GROUP_ID, CATEGORIES, ["Upgrade", "Sacrifice items"]);
const { COMPONENT, COLOR, uid } = WINDOW;
const TAB_ATTRIBUTE = "sacrifice:tab";
const TAB_UIDS = CATEGORIES.map((_, index) => uid(COMPONENT.TAB_START + index));
const ROW_UIDS = [COMPONENT.CARD_HIT_START, COMPONENT.CARD_NAME_START, COMPONENT.CARD_BORDER_START]
  .flatMap((start) => Array.from({ length: WINDOW.SLOTS }, (_, slot) => uid(start + slot)));
const OP = { ADD: 2 };

/** Card icons per category (item pictures). */
const ICONS = {
  Bossing: 4151, Production: 2347, Gathering: 1275, Melee: 1333, Magic: 1387, Ranged: 861, Survival: 385, Slayer: 11864,
};

let api;
const selected = new WeakMap(); // player -> perk key
const isOpen = (player) => player.getInterfaceId?.() === GROUP_ID;
const fmt = (value) => value.toLocaleString("en-US");

function panelOf(player, perk) {
  const at = Perks.level(player, perk);
  const maxed = at >= perk.max;
  const cost = Perks.costOf(perk, at);
  const now = at > 0 ? `<col=b8ab94>Now:</col> ${Perks.describe(perk, at)}<br>` : "";
  const next = maxed ? "" : `<col=b8ab94>Level ${at + 1}:</col> ${Perks.describe(perk, at + 1)}`;
  return {
    title: perk.name,
    info: `Level ${at}/${perk.max}${maxed ? "" : `  -  next costs ${fmt(cost)} points`}`,
    description: `${now}${next}`,
    favourite: maxed ? "Maxed" : `Upgrade (${fmt(cost)})`,
    rank: `${at}/${perk.max}`,
    hit: "",
  };
}

function colorsOf(player, perk) {
  const at = Perks.level(player, perk);
  if (at >= perk.max) return COLOR.maxed;
  return at > 0 || Perks.points(player) >= Perks.costOf(perk, at) ? COLOR.open : COLOR.locked;
}

function rows(player) {
  return Perks.PERKS.map((perk) => ({
    id: perk.id, name: perk.name, icon: ICONS[perk.category] ?? 4151,
    terms: `${perk.category} ${perk.text}`, panel: panelOf(player, perk), colors: colorsOf(player, perk),
  }));
}

const categoryLayout = (category) => Perks.PERKS.filter((perk) => perk.category === category).map((perk) => perk.id);

function selectedTab(player) {
  const tab = Number(player.getAttribute(TAB_ATTRIBUTE));
  return Number.isInteger(tab) && tab >= 0 && tab < CATEGORIES.length ? tab : 0;
}

function titleLine(player) {
  const worth = Perks.inventoryOffer(player).reduce((total, stack) => total + stack.points, 0);
  return `Item sacrifice  -  Points: ${fmt(Perks.points(player))}  -  Inventory worth: ${fmt(worth)}`;
}

function send(player, activeTab = undefined) {
  const sender = player.getPacketSender();
  sender.sendString(JSON.stringify(rows(player)), uid(COMPONENT.DATA));
  const layout = { tabs: CATEGORIES.map(categoryLayout) };
  if (activeTab !== undefined) layout.active = activeTab;
  sender.sendString(JSON.stringify(layout), uid(COMPONENT.LAYOUT));
  sender.sendString(titleLine(player), uid(COMPONENT.POINTS));
}

function showPanel(player, perk) {
  const panel = panelOf(player, perk);
  player.getPacketSender()
    .sendString(panel.title, uid(COMPONENT.PANEL_TITLE))
    .sendString(panel.info, uid(COMPONENT.PANEL_RANK))
    .sendString(panel.description, uid(COMPONENT.PANEL_DESCRIPTION))
    .sendString(panel.favourite, uid(COMPONENT.ADD_LABEL));
}

function showIntro(player) {
  player.getPacketSender()
    .sendString("Item sacrifice", uid(COMPONENT.PANEL_TITLE))
    .sendString("", uid(COMPONENT.PANEL_RANK))
    .sendString(`Every tradeable item is worth 1 point per ${fmt(Perks.DATA.coinsPerPoint)} coins of its Grand Exchange price. Sacrifice items for points, then pick a perk and press Upgrade. Perks are permanent.`,
      uid(COMPONENT.PANEL_DESCRIPTION))
    .sendString("Upgrade", uid(COMPONENT.ADD_LABEL))
    .sendString("Sacrifice items", uid(COMPONENT.RESET_LABEL));
}

function open(player) {
  player.setInterfaceId(GROUP_ID);
  player.getPacketSender().sendSubInterface(WINDOW.MAIN_MODAL_UID, GROUP_ID, 0, {
    postScripts: [{ scriptId: 227, args: [uid(COMPONENT.FRAME), "Item sacrifice"] }],
  });
  selected.delete(player);
  send(player, selectedTab(player));
  showIntro(player);
}

function upgrade(player, perk) {
  const reason = Perks.buy(player, perk);
  player.sendMessage(reason ?? `${perk.name} is now level ${Perks.level(player, perk)}.`);
  if (!isOpen(player)) return;
  send(player);
  showPanel(player, perk);
}

/** Asks before taking the stacks, naming what goes and the points it gives. */
function confirm(player, stacks, reopen) {
  const total = stacks.reduce((sum, stack) => sum + stack.points, 0);
  if (total <= 0) {
    player.sendMessage("None of that is worth anything to sacrifice (only tradeable items worth 1,000 coins or more count).");
    return;
  }
  const what = stacks.length === 1 ? "this item" : `${stacks.length} item stacks`;
  api.sendMultiChatboxPrompt(player, `Sacrifice ${what} for ${fmt(total)} points?`,
    "Yes, sacrifice them.", () => {
      Perks.sacrifice(player, stacks);
      if (reopen) open(player);
    },
    "No.", () => reopen && open(player));
}

function clickRow({ player, slot, opId }) {
  if (!isOpen(player)) return false;
  const perk = Perks.byId(slot);
  if (!perk) return true;
  selected.set(player, perk.key);
  if (opId === OP.ADD) upgrade(player, perk);
  return true;
}

function clickTab({ player, buttonId }) {
  if (!isOpen(player)) return false;
  const tab = TAB_UIDS.indexOf(buttonId);
  if (tab >= 0) player.setAttribute(TAB_ATTRIBUTE, tab);
  return true;
}

function clickUpgrade({ player }) {
  const perk = isOpen(player) ? Perks.byKey(selected.get(player)) : undefined;
  if (perk) upgrade(player, perk);
  else if (isOpen(player)) player.sendMessage("Pick a perk first.");
  return true;
}

function clickSacrifice({ player }) {
  if (!isOpen(player)) return true;
  player.getPacketSender().closeInterface(GROUP_ID);
  confirm(player, Perks.inventoryOffer(player), true);
  return true;
}

/** "sacrifice:item-on" { player, slot, itemId }: an item used on the sacrifice NPC. */
function itemOn({ player, slot, itemId }) {
  const stack = Perks.inventoryOffer(player).find((entry) => entry.slot === slot && entry.id === itemId);
  if (stack) confirm(player, [stack], false);
  else player.sendMessage("That can't be sacrificed (only tradeable items worth 1,000 coins or more count).");
}

function openCommand({ player }) {
  open(player);
  return true;
}

function attach(pluginApi) {
  api = pluginApi;
  pluginApi.registerCustomInterface(WINDOW.definition);
  pluginApi.persistAttribute(TAB_ATTRIBUTE, 0);
  pluginApi.registerCommand("sacrifice", openCommand, undefined, "Open item sacrifice");
  pluginApi.onCustomEvent("sacrifice:open", openCommand);
  pluginApi.onCustomEvent("sacrifice:item-on", itemOn);
  pluginApi.onInterfaceActionButton(TAB_UIDS, clickTab);
  pluginApi.onInterfaceActionButton(ROW_UIDS, clickRow);
  pluginApi.onInterfaceActionButton([uid(COMPONENT.ADD_BUTTON)], clickUpgrade);
  pluginApi.onInterfaceActionButton([uid(COMPONENT.RESET_BUTTON)], clickSacrifice);
}

module.exports = { attach, rows, GROUP_ID };
