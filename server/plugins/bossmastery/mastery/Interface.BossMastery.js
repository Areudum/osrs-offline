/**
 * The boss mastery window (::bosses): the shared card window with a tab per boss tier and a card
 * per boss, coloured by progress (green every milestone, brown started, red no kills yet). The
 * details bar shows the kill count, the next milestone, the bonuses so far and the core chance.
 */
const { createCardWindow } = require("../../interface/cardWindow");
const Data = require("./Data.BossMastery");
const Kills = require("./Kills.BossMastery");

const GROUP_ID = 30045;
const TABS = Data.TIERS.map((tier) => `Tier ${tier.numeral}`);
const WINDOW = createCardWindow(GROUP_ID, TABS, ["Summary", "Close"]);
const { COMPONENT, COLOR, uid } = WINDOW;
const TAB_ATTRIBUTE = "boss-mastery:tab";
const TAB_UIDS = TABS.map((_, index) => uid(COMPONENT.TAB_START + index));
const ROW_UIDS = [COMPONENT.CARD_HIT_START, COMPONENT.CARD_NAME_START, COMPONENT.CARD_BORDER_START]
  .flatMap((start) => Array.from({ length: WINDOW.SLOTS }, (_, slot) => uid(start + slot)));

const BOSSES = Data.TIERS.flatMap((tier) => tier.bosses.map((name) => ({ name, tier })))
  .map((boss, index) => ({ ...boss, key: index + 1 }));
const byKey = (key) => BOSSES.find((boss) => boss.key === key);
const isOpen = (player) => player.getInterfaceId?.() === GROUP_ID;
const fmt = (value) => value.toLocaleString("en-US");

function panelOf(player, boss) {
  const kills = Kills.killsOf(player, boss.name);
  const count = Data.reached(kills);
  const next = Data.nextMilestone(kills);
  const now = Data.bonuses(count);
  const after = Data.bonuses(count + 1);
  const description = [
    count > 0 ? `<col=b8ab94>Bonuses:</col> +${now.damage}% damage, +${now.dropRate}% drop rate against it` : "<col=b8ab94>Bonuses:</col> none yet",
    next === null ? "Every milestone reached."
      : `<col=b8ab94>Next:</col> ${fmt(next)} kills (${fmt(next - kills)} to go) for +${after.damage}% damage, +${after.dropRate}% drop rate`,
    `<col=b8ab94>Drops:</col> ${boss.tier.core.name}, 1 in ${boss.tier.coreChance} kills`,
  ].join("<br>");
  return {
    title: boss.name,
    info: `${fmt(kills)} kills`,
    description,
    favourite: "Summary",
    rank: `${count}/${Data.MILESTONES.length}`,
    hit: "",
  };
}

function colorsOf(player, boss) {
  const kills = Kills.killsOf(player, boss.name);
  if (Data.reached(kills) >= Data.MILESTONES.length) return COLOR.maxed;
  return kills > 0 ? COLOR.open : COLOR.locked;
}

function rows(player) {
  return BOSSES.map((boss) => ({
    id: boss.key, name: boss.name, icon: boss.tier.core.id,
    terms: `tier ${boss.tier.numeral}`, panel: panelOf(player, boss), colors: colorsOf(player, boss),
  }));
}

const tabLayout = (tier) => BOSSES.filter((boss) => boss.tier === tier).map((boss) => boss.key);

function selectedTab(player) {
  const tab = Number(player.getAttribute(TAB_ATTRIBUTE));
  return Number.isInteger(tab) && tab >= 0 && tab < TABS.length ? tab : 0;
}

/** Milestones reached across every tiered boss, and the bosses mastered (all milestones). */
function totals(player) {
  let milestones = 0;
  let mastered = 0;
  for (const boss of BOSSES) {
    const count = Data.reached(Kills.killsOf(player, boss.name));
    milestones += count;
    if (count >= Data.MILESTONES.length) mastered++;
  }
  return { milestones, mastered };
}

function titleLine(player) {
  const { milestones, mastered } = totals(player);
  return `Boss mastery  -  Milestones: ${milestones} / ${BOSSES.length * Data.MILESTONES.length}  -  Mastered: ${mastered} / ${BOSSES.length}`;
}

function send(player, activeTab = undefined) {
  WINDOW.sendRows(player, rows(player));
  const layout = { tabs: Data.TIERS.map(tabLayout) };
  if (activeTab !== undefined) layout.active = activeTab;
  player.getPacketSender().sendString(JSON.stringify(layout), uid(COMPONENT.LAYOUT));
  player.getPacketSender().sendString(titleLine(player), uid(COMPONENT.POINTS));
}

function showIntro(player) {
  const { milestones: [first, ...rest] } = Data.DATA;
  const { damage, dropRate } = Data.DATA.perMilestone;
  player.getPacketSender()
    .sendString("Boss mastery", uid(COMPONENT.PANEL_TITLE))
    .sendString("", uid(COMPONENT.PANEL_RANK))
    .sendString(`Each boss has its own milestones at ${[first, ...rest].join(", ")} kills. Every milestone adds +${damage}% damage and +${dropRate}% drop rate against that boss. Every kill can drop its tier's boss core.`,
      uid(COMPONENT.PANEL_DESCRIPTION))
    .sendString("Summary", uid(COMPONENT.ADD_LABEL))
    .sendString("Close", uid(COMPONENT.RESET_LABEL));
}

function open(player) {
  player.setInterfaceId(GROUP_ID);
  player.getPacketSender().sendSubInterface(WINDOW.MAIN_MODAL_UID, GROUP_ID, 0, {
    postScripts: [{ scriptId: 227, args: [uid(COMPONENT.FRAME), "Boss mastery"] }],
  });
  send(player, selectedTab(player));
  showIntro(player);
}

function showPanel(player, boss) {
  const panel = panelOf(player, boss);
  player.getPacketSender()
    .sendString(panel.title, uid(COMPONENT.PANEL_TITLE))
    .sendString(panel.info, uid(COMPONENT.PANEL_RANK))
    .sendString(panel.description, uid(COMPONENT.PANEL_DESCRIPTION));
}

function clickRow({ player, slot }) {
  if (!isOpen(player)) return false;
  const boss = byKey(slot);
  if (boss) showPanel(player, boss);
  return true;
}

function clickTab({ player, buttonId }) {
  if (!isOpen(player)) return false;
  const tab = TAB_UIDS.indexOf(buttonId);
  if (tab >= 0) player.setAttribute(TAB_ATTRIBUTE, tab);
  return true;
}

function clickSummary({ player }) {
  if (!isOpen(player)) return false;
  const { milestones, mastered } = totals(player);
  const started = BOSSES.filter((boss) => Kills.killsOf(player, boss.name) > 0).length;
  player.sendMessage(`Boss mastery: ${started} bosses killed, ${milestones} milestones reached, ${mastered} bosses mastered.`);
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
  pluginApi.registerCustomInterface(WINDOW.definition);
  pluginApi.persistAttribute(TAB_ATTRIBUTE, 0);
  pluginApi.registerCommand("bosses", openCommand, undefined, "Open boss mastery");
  pluginApi.onCustomEvent("boss-mastery:open", openCommand);
  pluginApi.onInterfaceActionButton(TAB_UIDS, clickTab);
  pluginApi.onInterfaceActionButton(ROW_UIDS, clickRow);
  pluginApi.onInterfaceActionButton([uid(COMPONENT.ADD_BUTTON)], clickSummary);
  pluginApi.onInterfaceActionButton([uid(COMPONENT.RESET_BUTTON)], clickClose);
}

module.exports = { attach, rows, GROUP_ID, BOSSES };
