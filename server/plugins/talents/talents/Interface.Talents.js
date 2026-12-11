/**
 * Opening the talents interface and its clicks: the rows (with their panel text) and each tree's
 * layout go out as JSON; buying or resetting sends them again so labels and points stay current.
 */
const T = require("./Common.Talents");
const IdleWorld = require("../../idleworld/IdleWorld");

let api = null;
const { fitLines } = require("../../interface/textFit");
const Layout = require("./Layout.Talents");

const { GROUP_ID, MAIN_MODAL_UID, COMPONENT, uid } = Layout;
const TREES = T.DATA.trees;
const TAB_ATTRIBUTE = "talents:tab";
const OP = { SELECT: 1, ADD: 2 };
const TAB_UIDS = TREES.map((_, index) => uid(COMPONENT.TAB_START + index));
const ROW_UIDS = [COMPONENT.CARD_HIT_START, COMPONENT.CARD_NAME_START, COMPONENT.CARD_BORDER_START]
  .flatMap((start) => Array.from({ length: Layout.SLOTS }, (_, slot) => uid(start + slot)));
const INTERFACE_DEFINITION = Layout.buildInterface(TREES.map((tree) => tree.label));

const selected = new WeakMap(); // player -> talent key
const isOpen = (player) => player.getInterfaceId?.() === GROUP_ID;

/** Card icons: an item that pictures each kind of talent. */
const ICONS = {
  magic: 1387, melee: 1333, ranged: 861, sword: 1305, shield: 1201, heart: 6685, xp: 2528, bones: 526,
  fire: 590, poison: 2446, prayer: 2434, ore: 1275, bank: 11941, hammer: 2347, food: 385, potion: 2436,
  seed: 5295, slayer: 11864, rune: 7936, coins: 995, ring: 1641, pet: 3695,
};

function tierLabel(tree, tier) {
  const data = T.TIERS.get(`${tree}:${tier}`);
  const name = data.label ?? `Tier ${tier}`;
  const cost = `${data.cost} point${data.cost === 1 ? "" : "s"} per rank`;
  return data.needs > 0 ? `${name}  -  needs ${data.needs} points spent  -  ${cost}` : `${name}  -  ${cost}`;
}

function panelOf(player, talent) {
  const taken = T.rank(player, talent.key);
  const reason = taken < talent.max ? T.blocker(player, talent) : null;
  const shown = T.describe(talent, taken >= talent.max ? taken : taken + 1);
  const lead = taken >= talent.max ? "" : taken > 0 ? "<col=b8ab94>Next rank:</col> " : "";
  return {
    title: talent.name,
    info: `Rank ${taken}/${talent.max}  -  ${T.costOf(talent)} pt${T.costOf(talent) === 1 ? "" : "s"}/rank`,
    description: `${lead}${shown}${reason ? `<br><col=ff7f7f>${reason}</col>` : ""}`,
    favourite: taken >= talent.max ? "Maxed" : reason ? "Locked" : `Add point (${T.costOf(talent)})`,
    rank: `${taken}/${talent.max}`,
    hit: "",
  };
}

/** August's card colours: green when maxed, brown while a point can still go in, red when locked. */
function colorsOf(player, talent) {
  const taken = T.rank(player, talent.key);
  if (taken >= talent.max) return Layout.COLOR.maxed;
  const reason = T.blocker(player, talent);
  // Only short of points: still open, as August shows a tier you have unlocked.
  const open = reason === null || reason.startsWith("Needs ") && reason.includes("point(s); you have");
  return open ? Layout.COLOR.open : Layout.COLOR.locked;
}

function rows(player) {
  return T.TALENTS.map((talent) => ({
    id: talent.id, name: talent.name, icon: ICONS[talent.icon] ?? ICONS.sword,
    terms: `${talent.text} ${talent.tree}`, panel: panelOf(player, talent), colors: colorsOf(player, talent),
  }));
}

function treeLayout(tree) {
  const layout = [];
  let tier = null;
  for (const talent of T.TALENTS.filter((entry) => entry.tree === tree.key)) {
    if (talent.tier !== tier) {
      tier = talent.tier;
      layout.push({ header: tierLabel(tree.key, tier) });
    }
    layout.push(talent.id);
  }
  return layout;
}

/** The title bar, as August's: the tree, the points spent in it, and what is left to spend. */
function titleLine(player, treeKey) {
  const tree = TREES.find((entry) => entry.key === treeKey) ?? TREES[0];
  const spare = T.spare(player, tree.key);
  return `${tree.label} Talent Tree  -  Points spent: ${T.spent(player, tree.key)}  -  Free: ${T.available(player, tree.key)}${spare > 0 ? `  -  ${spare} spare: progress points` : ""}`;
}

function selectedTab(player) {
  const tab = player.getAttribute(TAB_ATTRIBUTE);
  return TREES.some((tree) => tree.key === tab) ? tab : TREES[0].key;
}

function send(player, activeTab = undefined) {
  const sender = player.getPacketSender();
  Layout.sendRows(player, rows(player));
  const layout = { tabs: TREES.map(treeLayout) };
  if (activeTab !== undefined) layout.active = TREES.findIndex((tree) => tree.key === activeTab);
  sender.sendString(JSON.stringify(layout), uid(COMPONENT.LAYOUT));
  sender.sendString(titleLine(player, activeTab ?? selectedTab(player)), uid(COMPONENT.POINTS));
}

/** Fills the panel for a talent straight away (after a purchase, before the player clicks again). */
function showPanel(player, talent) {
  const panel = panelOf(player, talent);
  player.getPacketSender()
    .sendString(panel.title, uid(COMPONENT.PANEL_TITLE))
    .sendString(panel.info, uid(COMPONENT.PANEL_RANK))
    .sendString(fitLines(panel.description, 358, 3), uid(COMPONENT.PANEL_DESCRIPTION))
    .sendString(panel.favourite, uid(COMPONENT.ADD_LABEL));
}

function showIntro(player) {
  player.getPacketSender()
    .sendString("Talents", uid(COMPONENT.PANEL_TITLE))
    .sendString("", uid(COMPONENT.PANEL_RANK))
    .sendString(fitLines(require("../../idleworld/IdleWorld").active()
      ? "Click a card to see it. Every level pays points, higher levels more: PvM from combat skills, Skilling from the rest, Utility from all. Each tree is full by about 96 in its skills; boss milestones (PvM) and quest points (Utility) add more. Resetting is free."
      : "Click a card to see it. PvM: a point every 20 combat levels and every boss mastery milestone. Skilling and Utility: every 40 levels. Prestige and orbs add more. Resetting a tree is free.", 358, 3),
      uid(COMPONENT.PANEL_DESCRIPTION))
    .sendString("Add point", uid(COMPONENT.ADD_LABEL));
}

function open(player) {
  player.setInterfaceId(GROUP_ID);
  player.getPacketSender().sendSubInterface(MAIN_MODAL_UID, GROUP_ID, 0, {
    postScripts: [{ scriptId: 227, args: [uid(COMPONENT.FRAME), "Talents"] }],
  });
  selected.delete(player);
  if (T.tidy(player)) player.sendMessage("The talent trees changed: your points have been refunded to spend again.");
  const tab = selectedTab(player);
  send(player, tab);
  showIntro(player);
}

function addPoint(player, talent) {
  const reason = T.buy(player, talent);
  if (reason) {
    player.sendMessage(reason);
    return;
  }
  player.sendMessage(`${talent.name} is now rank ${T.rank(player, talent.key)}.`);
  send(player);
  showPanel(player, talent);
}

function clickRow({ player, slot, opId }) {
  if (!isOpen(player)) return false;
  const talent = T.byId(slot);
  if (!talent) return true;
  selected.set(player, talent.key);
  if (opId === OP.ADD) addPoint(player, talent);
  return true;
}

function clickTab({ player, buttonId }) {
  if (!isOpen(player)) return false;
  const tree = TREES[TAB_UIDS.indexOf(buttonId)]?.key;
  if (!tree) return true;
  player.setAttribute(TAB_ATTRIBUTE, tree);
  player.getPacketSender().sendString(titleLine(player, tree), uid(COMPONENT.POINTS));
  return true;
}

function clickAdd({ player }) {
  const talent = isOpen(player) ? T.byKey(selected.get(player)) : undefined;
  if (talent) addPoint(player, talent);
  return true;
}

function clickReset({ player }) {
  if (!isOpen(player)) return true;
  const tree = T.byKey(selected.get(player))?.tree ?? selectedTab(player);
  const label = TREES.find((entry) => entry.key === tree)?.label ?? tree;
  T.resetTree(player, tree);
  player.sendMessage(`Your ${label} talents have been reset; the points are free to spend again.`);
  send(player);
  const talent = T.byKey(selected.get(player));
  if (talent) showPanel(player, talent);
}

function openCommand({ player }) {
  if (IdleWorld.active()) {
    // Relics replaced talents here (plugins/relics): the points spent were refunded as relic points.
    player.sendMessage("Talents are gone from this world: relics took their place. Your talent points were refunded as relic points.");
    api.emitCustomEvent("relics:open", { player });
    return true;
  }
  open(player);
  return true;
}

module.exports = function attachInterface(pluginApi) {
  api = pluginApi;
  api.registerCustomInterface(INTERFACE_DEFINITION);
  api.persistAttribute(TAB_ATTRIBUTE, TREES[0].key);
  api.registerCommand("talents", openCommand, undefined, "Open your talent trees");
  api.onCustomEvent("talents:open", openCommand);
  api.onInterfaceActionButton(TAB_UIDS, clickTab);
  api.onInterfaceActionButton(ROW_UIDS, clickRow);
  api.onInterfaceActionButton([uid(COMPONENT.ADD_BUTTON)], clickAdd);
  api.onInterfaceActionButton([uid(COMPONENT.RESET_BUTTON)], clickReset);
};

Object.assign(module.exports, { rows, treeLayout, panelOf, TAB_UIDS, ROW_UIDS, OP });
