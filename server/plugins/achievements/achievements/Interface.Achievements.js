/**
 * The achievements window: the shared card window (the talent window's look) with a tab per
 * tier, the tier's achievements headed by category, green when done, brown with progress while
 * open. A card's panel shows the goal, progress and rewards. ::achievements opens it.
 */
const { createCardWindow } = require("../../interface/cardWindow");
const CUSTOM_ITEMS = require("../../../data/definitions/custom-items.json");
const Tracker = require("./Tracker.Achievements");

const GROUP_ID = 30042;
const TIERS = Tracker.DATA.tiers;
const WINDOW = createCardWindow(GROUP_ID, TIERS, ["Check now", "Close"]);
const { COMPONENT, COLOR, uid } = WINDOW;
const TAB_ATTRIBUTE = "achievements:tab";
const TAB_UIDS = TIERS.map((_, index) => uid(COMPONENT.TAB_START + index));
const ROW_UIDS = [COMPONENT.CARD_HIT_START, COMPONENT.CARD_NAME_START, COMPONENT.CARD_BORDER_START]
  .flatMap((start) => Array.from({ length: WINDOW.SLOTS }, (_, slot) => uid(start + slot)));

const ITEM_NAMES = new Map(CUSTOM_ITEMS.map((item) => [item.id, item.objType?.name]));
ITEM_NAMES.set(995, "Coins");

/** Card icons per category (item pictures). */
const ICONS = {
  "Total level": 9813, Skills: 2528, Talents: 50002, Slaying: 1333, Slayer: 11864, Clues: 2714,
  Chests: 989, Prestige: 9813, Idle: 50005, Bosses: 4151,
};

const isOpen = (player) => player.getInterfaceId?.() === GROUP_ID;
const fmt = (value) => value.toLocaleString("en-US");

function rewardText(entry) {
  return Tracker.rewardsOf(entry)
    .map(([itemId, amount]) => `${fmt(amount)} x ${ITEM_NAMES.get(itemId) ?? `item ${itemId}`}`).join(", ");
}

function panelOf(player, entry, finished, saved) {
  const [have, need] = Tracker.progress(player, entry, saved);
  const complete = finished.has(entry.key);
  return {
    title: entry.name,
    info: complete ? "<col=7fff7f>Complete</col>" : `Progress: ${fmt(Math.min(have, need))} / ${fmt(need)}`,
    description: `${entry.description}<br><col=b8ab94>Rewards:</col> ${rewardText(entry)}`,
    favourite: "Check now",
    rank: complete ? "Done" : `${fmt(Math.min(have, need))}/${fmt(need)}`,
    hit: "",
  };
}

function rows(player) {
  const finished = Tracker.done(player);
  const saved = player.getAttribute("achievements:counters") ?? { bosses: {} };
  saved.bosses ??= {};
  return Tracker.ALL.map((entry) => ({
    id: entry.id, name: entry.name, icon: ICONS[entry.category] ?? 2528,
    terms: `${entry.category} ${entry.description}`, panel: panelOf(player, entry, finished, saved),
    colors: finished.has(entry.key) ? COLOR.maxed : COLOR.open,
  }));
}

function tierLayout(tier) {
  const layout = [];
  let category = null;
  for (const entry of Tracker.ALL.filter((item) => item.tier === tier)) {
    if (entry.category !== category) {
      category = entry.category;
      layout.push({ header: category });
    }
    layout.push(entry.id);
  }
  return layout;
}

function selectedTab(player) {
  const tab = Number(player.getAttribute(TAB_ATTRIBUTE));
  return Number.isInteger(tab) && tab >= 0 && tab < TIERS.length ? tab : 0;
}

function titleLine(player, tier) {
  const finished = Tracker.done(player);
  const inTier = Tracker.ALL.filter((entry) => entry.tier === tier);
  const doneHere = inTier.filter((entry) => finished.has(entry.key)).length;
  return `${TIERS[tier]} achievements  -  ${doneHere}/${inTier.length}  -  Total: ${finished.size}/${Tracker.ALL.length}`;
}

function send(player, activeTab = undefined) {
  const sender = player.getPacketSender();
  sender.sendString(JSON.stringify(rows(player)), uid(COMPONENT.DATA));
  const layout = { tabs: TIERS.map((_, tier) => tierLayout(tier)) };
  if (activeTab !== undefined) layout.active = activeTab;
  sender.sendString(JSON.stringify(layout), uid(COMPONENT.LAYOUT));
  sender.sendString(titleLine(player, activeTab ?? selectedTab(player)), uid(COMPONENT.POINTS));
}

function showIntro(player) {
  player.getPacketSender()
    .sendString("Achievements", uid(COMPONENT.PANEL_TITLE))
    .sendString("", uid(COMPONENT.PANEL_RANK))
    .sendString("Seven tiers, from Starter to Heroic. Finished achievements pay out straight away: talent point orbs, XP lamps, coins and tokens. Click a card for its goal and rewards.",
      uid(COMPONENT.PANEL_DESCRIPTION))
    .sendString("Check now", uid(COMPONENT.ADD_LABEL))
    .sendString("Close", uid(COMPONENT.RESET_LABEL));
}

function open(player) {
  Tracker.check(player);
  player.setInterfaceId(GROUP_ID);
  player.getPacketSender().sendSubInterface(WINDOW.MAIN_MODAL_UID, GROUP_ID, 0, {
    postScripts: [{ scriptId: 227, args: [uid(COMPONENT.FRAME), "Achievements"] }],
  });
  send(player, selectedTab(player));
  showIntro(player);
}

function clickTab({ player, buttonId }) {
  if (!isOpen(player)) return false;
  const tier = TAB_UIDS.indexOf(buttonId);
  if (tier < 0) return true;
  player.setAttribute(TAB_ATTRIBUTE, tier);
  player.getPacketSender().sendString(titleLine(player, tier), uid(COMPONENT.POINTS));
  return true;
}

function clickCheck({ player }) {
  if (!isOpen(player)) return true;
  const before = Tracker.done(player).size;
  Tracker.check(player);
  if (Tracker.done(player).size === before) player.sendMessage("No new achievements yet.");
  send(player);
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

const clickCard = ({ player }) => isOpen(player);

function attach(api) {
  api.registerCustomInterface(WINDOW.definition);
  api.persistAttribute(TAB_ATTRIBUTE, 0);
  api.registerCommand("achievements", openCommand, undefined, "Open your achievements");
  api.onCustomEvent("achievements:open", openCommand);
  api.onInterfaceActionButton(TAB_UIDS, clickTab);
  // Card clicks only select: the runtime shows the panel from the row data.
  api.onInterfaceActionButton(ROW_UIDS, clickCard);
  api.onInterfaceActionButton([uid(COMPONENT.ADD_BUTTON)], clickCheck);
  api.onInterfaceActionButton([uid(COMPONENT.RESET_BUTTON)], clickClose);
}

module.exports = { attach, rows, tierLayout, titleLine, GROUP_ID };
