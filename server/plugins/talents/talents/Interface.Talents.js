/**
 * Opening the talents interface and its clicks: the rows (with their panel text) and each tree's
 * layout go out as JSON; buying or resetting sends them again so labels and points stay current.
 */
const T = require("./Common.Talents");
const Layout = require("./Layout.Talents");

const { GROUP_ID, MAIN_MODAL_UID, COMPONENT, uid } = Layout;
const TREES = T.DATA.trees;
const TAB_ATTRIBUTE = "talents:tab";
const OP = { SELECT: 1, ADD: 2 };
const TAB_UIDS = TREES.map((_, index) => uid(COMPONENT.TAB_START + index));
const ROW_UIDS = Array.from({ length: Layout.ROW_SLOTS }, (_, slot) => uid(COMPONENT.ROW_LABEL_START + slot));
const INTERFACE_DEFINITION = Layout.buildInterface(TREES.map((tree) => tree.label));

const selected = new WeakMap(); // player -> talent key
const isOpen = (player) => player.getInterfaceId?.() === GROUP_ID;

function tierLabel(tier) {
  const data = T.TIERS.get(tier);
  const name = data.label ?? `Tier ${tier}`;
  return data.needs > 0 ? `${name} - opens at ${data.needs} points, ${data.cost} per rank` : `${name} - ${data.cost} point per rank`;
}

function panelOf(player, talent) {
  const taken = T.rank(player, talent.key);
  const reason = T.blocker(player, talent);
  const now = taken > 0 ? `Now: ${T.describe(talent, taken)}` : "";
  const next = taken < talent.max ? `${taken > 0 ? "<br><br>" : ""}Next rank: ${T.describe(talent, taken + 1)}` : "";
  const treeLabel = TREES.find((tree) => tree.key === talent.tree)?.label;
  return {
    title: talent.name,
    subtitle: `${treeLabel}, ${(T.TIERS.get(talent.tier).label ?? `tier ${talent.tier}`).toLowerCase()}, ${T.costOf(talent)} pt/rank`,
    info: `Rank ${taken}/${talent.max}`,
    info2: reason && taken < talent.max ? reason : "",
    description: `${now}${next}`,
    favourite: taken >= talent.max ? "Maxed" : reason ? "Locked" : `Add point (${T.costOf(talent)})`,
  };
}

function rows(player) {
  return T.TALENTS.map((talent) => {
    const taken = T.rank(player, talent.key);
    const locked = taken < talent.max && T.blocker(player, talent) !== null;
    return {
      // Row names are drawn as plain text (tags would show), so a locked talent is marked in words.
      id: talent.id, name: locked && taken === 0 ? `${talent.name} (locked)` : talent.name, icon: -1,
      detail: ` ${taken}/${talent.max}`, terms: `${talent.text} ${talent.tree}`, panel: panelOf(player, talent),
    };
  });
}

function treeLayout(tree) {
  const layout = [];
  let tier = null;
  for (const talent of T.TALENTS.filter((entry) => entry.tree === tree.key)) {
    if (talent.tier !== tier) {
      tier = talent.tier;
      layout.push({ header: tierLabel(tier) });
    }
    layout.push(talent.id);
  }
  return layout;
}

function pointsLine(player) {
  return TREES.map((tree) => `${tree.label} ${T.available(player, tree.key)}`).join("  ");
}

function selectedTab(player) {
  const tab = player.getAttribute(TAB_ATTRIBUTE);
  return TREES.some((tree) => tree.key === tab) ? tab : TREES[0].key;
}

function send(player, activeTab = undefined) {
  const sender = player.getPacketSender();
  sender.sendString(JSON.stringify(rows(player)), uid(COMPONENT.DATA));
  const layout = { tabs: TREES.map(treeLayout) };
  if (activeTab !== undefined) layout.active = TREES.findIndex((tree) => tree.key === activeTab);
  sender.sendString(JSON.stringify(layout), uid(COMPONENT.LAYOUT));
  sender.sendString(`<col=b8ab94>Free points:</col> ${pointsLine(player)}`, uid(COMPONENT.POINTS));
}

/** Fills the panel for a talent straight away (after a purchase, before the player clicks again). */
function showPanel(player, talent) {
  const panel = panelOf(player, talent);
  player.getPacketSender()
    .sendString(panel.title, uid(COMPONENT.PANEL_TITLE))
    .sendString(panel.subtitle, uid(COMPONENT.PANEL_SUBTITLE))
    .sendString(panel.info, uid(COMPONENT.PANEL_RANK))
    .sendString(panel.info2, uid(COMPONENT.PANEL_NEXT))
    .sendString(panel.description, uid(COMPONENT.PANEL_DESCRIPTION))
    .sendString(panel.favourite, uid(COMPONENT.ADD_LABEL));
}

function showIntro(player) {
  const sender = player.getPacketSender();
  sender.sendInterfaceDisplayState(uid(COMPONENT.ADD_BUTTON), true);
  sender.sendInterfaceDisplayState(uid(COMPONENT.ADD_LABEL), true);
  sender.sendString("Talents", uid(COMPONENT.PANEL_TITLE))
    .sendString("Pick a talent to see it", uid(COMPONENT.PANEL_SUBTITLE))
    .sendString("", uid(COMPONENT.PANEL_RANK))
    .sendString("", uid(COMPONENT.PANEL_NEXT))
    .sendString("PvM points come from combat levels, Skilling points from other skill levels, Utility points from every 20 total levels.<br><br>Spend points in a tree to open its next tier. Reset tree gives that tree's points back for free.",
      uid(COMPONENT.PANEL_DESCRIPTION));
}

function open(player) {
  player.setInterfaceId(GROUP_ID);
  player.getPacketSender().sendSubInterface(MAIN_MODAL_UID, GROUP_ID, 0, {
    postScripts: [{ scriptId: 227, args: [uid(COMPONENT.FRAME), "Talents"] }],
  });
  selected.delete(player);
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
  player.setAttribute(TAB_ATTRIBUTE, TREES[TAB_UIDS.indexOf(buttonId)]?.key);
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
  open(player);
  return true;
}

module.exports = function attachInterface(api) {
  api.registerCustomInterface(INTERFACE_DEFINITION);
  api.persistAttribute(TAB_ATTRIBUTE, TREES[0].key);
  api.registerCommand("talents", openCommand, undefined, "Open your talent trees");
  api.onCustomEvent("talents:open", openCommand);
  api.onInterfaceActionButton(TAB_UIDS, clickTab);
  api.onInterfaceActionButton(ROW_UIDS, clickRow);
  api.onInterfaceActionButton([uid(COMPONENT.ADD_BUTTON), uid(COMPONENT.ADD_LABEL)], clickAdd);
  api.onInterfaceActionButton([uid(COMPONENT.RESET_BUTTON), uid(COMPONENT.RESET_LABEL)], clickReset);
};

Object.assign(module.exports, { rows, treeLayout, panelOf, TAB_UIDS, ROW_UIDS, OP });
