/**
 * The forge window: the shared card window with a tab per kind (weapons, armour, accessories) and
 * a card per forgeable item, its icon the best tier you hold (green fully forged, brown ready for
 * its next tier, red not yet). The details bar shows the next tier's stat changes, costs
 * and costs; Forge upgrades the selected item.
 */
const { createCardWindow } = require("../../interface/cardWindow");
const { fitLines } = require("../../interface/textFit");
const Items = require("./Items.Forge");
const Upgrade = require("./Upgrade.Forge");
const Imbue = require("./Imbue.Forge");

const GROUP_ID = 30044;
const TABS = [...Items.DATA.tabs, "Imbue"];
const IMBUE_TAB = TABS.length - 1;
/** Imbue cards' ids: past every forge item's (the card list sends numeric ids back). */
const IMBUE_ID_BASE = 1000;
const imbueFamily = (key) => Imbue.FAMILIES[Number(key) - IMBUE_ID_BASE] ?? null;
const WINDOW = createCardWindow(GROUP_ID, TABS, ["Forge", "Close"]);
const { COMPONENT, COLOR, uid } = WINDOW;
const TAB_ATTRIBUTE = "forge:tab";
const TAB_UIDS = TABS.map((_, index) => uid(COMPONENT.TAB_START + index));
const ROW_UIDS = [COMPONENT.CARD_HIT_START, COMPONENT.CARD_NAME_START, COMPONENT.CARD_BORDER_START]
  .flatMap((start) => Array.from({ length: WINDOW.SLOTS }, (_, slot) => uid(start + slot)));
const OP = { ADD: 2 };
const STAT_NAMES = ["Stab", "Slash", "Crush", "Magic", "Ranged", "Stab def", "Slash def", "Crush def", "Magic def",
  "Ranged def", "Strength", "Ranged str", "Magic dmg", "Prayer"];

let core;
const selected = new WeakMap(); // player -> item key
const isOpen = (player) => player.getInterfaceId?.() === GROUP_ID;
const fmt = (value) => value.toLocaleString("en-US");
/** 10,000,000 -> "10M", 20,000 -> "20k": short enough to keep the costs on one line. */
const short = (value) => (value >= 1e6 && value % 1e5 === 0 ? `${value / 1e6}M` : value >= 1e4 && value % 100 === 0 ? `${value / 1e3}k` : fmt(value));
const signed = (value) => (value >= 0 ? `+${value}` : `${value}`);

/** The stats the next tier changes, "Slash +82 > +94", at most four. */
function statChanges(item, tier) {
  const now = Items.bonusesAt(item, tier);
  const next = Items.bonusesAt(item, tier + 1);
  return STAT_NAMES.map((name, i) => (next[i] !== now[i] ? `${name} ${signed(now[i])} > ${signed(next[i])}` : null))
    .filter(Boolean).slice(0, 4).join(", ");
}

function panelOf(player, item) {
  const best = Upgrade.bestTier(player, item);
  const at = Math.max(0, best);
  const maxed = best >= Items.MAX_TIER;
  const tier = maxed ? null : Items.TIERS[at];
  const info = best < 0 ? "Not owned" : best === 0 ? "Not forged" : `Tier ${Items.TIERS[best - 1].numeral} of ${Items.TIERS.at(-1).numeral}`;
  const refusal = maxed ? null : Upgrade.refusal(player, item);
  const description = maxed ? "Fully forged."
    : `<col=b8ab94>Tier ${tier.numeral}:</col> ${statChanges(item, at)}<br>`
      + `<col=b8ab94>Costs</col> ${short(Upgrade.costOf(tier).coins)} coins${Upgrade.costOf(tier).bossTokens > 0 ? `, ${short(Upgrade.costOf(tier).bossTokens)} boss tokens` : ""}`
      + Upgrade.materialsOf(item, at + 1).map(({ id, amount }) => `, ${fmt(amount)} x ${Upgrade.itemName(id)}`).join("")
      + (refusal ? `<br><col=ff7a5c>${refusal}</col>` : "");
  return {
    title: Items.nameOf(item, at),
    info,
    description,
    favourite: maxed ? "Fully forged" : `Forge ${tier.numeral}`,
    rank: best <= 0 ? "-" : Items.TIERS[best - 1].numeral,
    hit: "",
  };
}

function colorsOf(player, item) {
  const best = Upgrade.bestTier(player, item);
  if (best >= Items.MAX_TIER) return COLOR.maxed;
  return Upgrade.refusal(player, item) ? COLOR.locked : COLOR.open;
}

function imbuePanel(player, family) {
  const refusal = Imbue.refusal(player, family);
  const scroll = player.getInventory().getAmount(Imbue.IMBUE_SCROLL) > 0;
  const owned = Imbue.ownsImbued(player, family);
  return {
    title: `${family.name} (i)`,
    info: scroll ? "Imbue scroll" : Imbue.priceText(family),
    description: `${family.effect}<br><col=b8ab94>Costs</col> ${Imbue.priceText(family)}, or one Imbue scroll (used first when carried).`
      + (owned ? "<br><col=5fd35f>You have one imbued.</col>" : refusal ? `<br><col=ff7a5c>${refusal}</col>` : ""),
    favourite: scroll ? "Imbue (scroll)" : "Imbue",
    rank: owned ? "(i)" : short(Imbue.priceOf(family).amount),
    hit: "",
  };
}

function imbueRows(player) {
  return Imbue.FAMILIES.map((family, index) => ({
    id: IMBUE_ID_BASE + index, name: family.name, icon: Imbue.iconOf(family), terms: `imbue ${family.name}`,
    panel: imbuePanel(player, family),
    colors: Imbue.ownsImbued(player, family) ? COLOR.maxed : Imbue.refusal(player, family) ? COLOR.locked : COLOR.open,
  }));
}

function rows(player) {
  return [...forgeRows(player), ...imbueRows(player)];
}

function forgeRows(player) {
  return Items.ITEMS.map((item) => {
    const best = Upgrade.bestTier(player, item);
    return {
      id: item.key, name: item.name, icon: Items.itemId(item, Math.max(0, best)),
      terms: `${item.tab} ${item.skill}`, panel: panelOf(player, item), colors: colorsOf(player, item),
    };
  });
}

const tabLayout = (tab, index) => (index === IMBUE_TAB ? Imbue.FAMILIES.map((_, i) => IMBUE_ID_BASE + i)
  : Items.ITEMS.filter((item) => item.tab === tab).map((item) => item.key));

function selectedTab(player) {
  const tab = Number(player.getAttribute(TAB_ATTRIBUTE));
  return Number.isInteger(tab) && tab >= 0 && tab < TABS.length ? tab : 0;
}

function titleLine(player) {
  const inventory = player.getInventory();
  const coins = `The forge  -  Coins: ${short(inventory.getAmount(core.ItemIdentifiers.COINS))}`;
  // The Idle World has no tokens: everything there costs coins.
  if (require("../../idleworld/IdleWorld").active()) return coins;
  return `${coins}  -  Boss tokens: ${short(Upgrade.tokenBalance(player))}  -  PvM tokens: ${short(Imbue.pvmTokens(player))}`;
}

function send(player, activeTab = undefined) {
  WINDOW.sendRows(player, rows(player));
  const layout = { tabs: TABS.map((tab, index) => tabLayout(tab, index)) };
  if (activeTab !== undefined) layout.active = activeTab;
  player.getPacketSender().sendString(JSON.stringify(layout), uid(COMPONENT.LAYOUT));
  player.getPacketSender().sendString(titleLine(player), uid(COMPONENT.POINTS));
}

function showPanel(player, item) {
  const panel = item.bases ? imbuePanel(player, item) : panelOf(player, item);
  player.getPacketSender()
    .sendString(panel.title, uid(COMPONENT.PANEL_TITLE))
    .sendString(panel.info, uid(COMPONENT.PANEL_RANK))
    .sendString(fitLines(panel.description, 358, 3), uid(COMPONENT.PANEL_DESCRIPTION))
    .sendString(panel.favourite, uid(COMPONENT.ADD_LABEL));
}

function showIntro(player) {
  player.getPacketSender()
    .sendString("The forge", uid(COMPONENT.PANEL_TITLE))
    .sendString("", uid(COMPONENT.PANEL_RANK))
    .sendString(fitLines((require("../../idleworld/IdleWorld").active()
      ? "Push key gear through tiers I to V for stronger stats and a brighter glow. Carry the item and coins; cores from tier III. Imbue rings and helmets on the Imbue tab."
      : "Push key gear through tiers I to V for stronger stats and a brighter glow. Carry the item and coins; boss tokens come from your balance, cores from tier III. Imbue rings and helmets on the Imbue tab."), 358, 3),
      uid(COMPONENT.PANEL_DESCRIPTION))
    .sendString("Forge", uid(COMPONENT.ADD_LABEL))
    .sendString("Close", uid(COMPONENT.RESET_LABEL));
}

function open(player) {
  player.setInterfaceId(GROUP_ID);
  player.getPacketSender().sendSubInterface(WINDOW.MAIN_MODAL_UID, GROUP_ID, 0, {
    postScripts: [{ scriptId: 227, args: [uid(COMPONENT.FRAME), "The forge"] }],
  });
  selected.delete(player);
  send(player, selectedTab(player));
  showIntro(player);
}

function forgeSelected(player, item) {
  player.sendMessage(Upgrade.forge(player, item));
  if (!isOpen(player)) return;
  send(player);
  showPanel(player, item);
}

function imbueSelected(player, family) {
  player.sendMessage(Imbue.imbue(player, family));
  if (!isOpen(player)) return;
  send(player);
  showPanel(player, family);
}

function clickRow({ player, slot, opId }) {
  if (!isOpen(player)) return false;
  const family = imbueFamily(slot);
  if (family) {
    selected.set(player, Number(slot));
    if (opId === OP.ADD) imbueSelected(player, family);
    return true;
  }
  const item = Items.byKey(slot);
  if (!item) return true;
  selected.set(player, item.key);
  if (opId === OP.ADD) forgeSelected(player, item);
  return true;
}

function clickTab({ player, buttonId }) {
  if (!isOpen(player)) return false;
  const tab = TAB_UIDS.indexOf(buttonId);
  if (tab >= 0) player.setAttribute(TAB_ATTRIBUTE, tab);
  return true;
}

function clickForge({ player }) {
  const family = isOpen(player) ? imbueFamily(selected.get(player)) : null;
  if (family) {
    imbueSelected(player, family);
    return true;
  }
  const item = isOpen(player) ? Items.byKey(selected.get(player)) : undefined;
  if (item) forgeSelected(player, item);
  else if (isOpen(player)) player.sendMessage("Pick an item first.");
  return true;
}

function clickClose({ player }) {
  if (isOpen(player)) player.getPacketSender().closeInterface(GROUP_ID);
  return true;
}

function openCommand({ player }) {
  open(player);
  return true;
}

function attach(pluginApi) {
  core = pluginApi.core;
  Imbue.attach(pluginApi);
  pluginApi.registerCustomInterface(WINDOW.definition);
  pluginApi.persistAttribute(TAB_ATTRIBUTE, 0);
  pluginApi.registerCommand("forge", openCommand, undefined, "Open the forge");
  pluginApi.onCustomEvent("forge:open", openCommand);
  pluginApi.onInterfaceActionButton(TAB_UIDS, clickTab);
  pluginApi.onInterfaceActionButton(ROW_UIDS, clickRow);
  pluginApi.onInterfaceActionButton([uid(COMPONENT.ADD_BUTTON)], clickForge);
  pluginApi.onInterfaceActionButton([uid(COMPONENT.RESET_BUTTON)], clickClose);
}

module.exports = { attach, rows, GROUP_ID, IMBUE_ID_BASE };
