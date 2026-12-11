/**
 * The hub menu (custom): one window with a panel per system (teleports, talents, achievements,
 * sacrifice, prestige, the forge, the task board, boss mastery, collection log, AFK zone, shops,
 * XP rate). One click on a panel opens that system. The Hub Guide opens it ("hub-menu:open"),
 * and so does ::menu. Panels: data/hub-menu.json.
 */
const { createCardWindow } = require("../interface/cardWindow");
const { panels: PANELS } = require("./data/hub-menu.json");

const GROUP_ID = 30047;
const WINDOW = createCardWindow(GROUP_ID, ["Hub"], ["Text menu", "Close"], null);
const { COMPONENT, COLOR, uid } = WINDOW;
const ROW_UIDS = [COMPONENT.CARD_HIT_START, COMPONENT.CARD_NAME_START, COMPONENT.CARD_BORDER_START]
  .flatMap((start) => Array.from({ length: WINDOW.SLOTS }, (_, slot) => uid(start + slot)));
const IdleWorld = require("../idleworld/IdleWorld");
const HIDDEN = new Set(IdleWorld.setting("hiddenHubPanels", []));
const ITEMS = PANELS.filter((panel) => !HIDDEN.has(panel.event) && (!panel.idleWorldOnly || IdleWorld.active())).map((panel, index) => ({
  ...panel, key: index + 1, text: IdleWorld.active() && panel.idleWorldText ? panel.idleWorldText : panel.text,
}));

let api;
// Read on open for the status line (their own plugins keep them).
const Points = () => require("../achievements/achievements/Points.Achievements");
const XP_RATE_ATTRIBUTE = "hub:xp-rate";

/** "20x XP  -  1,375 progress points  -  3/6 tasks done today": where you stand, at a glance. */
function statusLine(player) {
  const parts = [];
  const rate = Number(player.getAttribute(XP_RATE_ATTRIBUTE));
  const combat = Number(player.getAttribute("hub:combat-xp-rate"));
  if (IdleWorld.active()) {
    // The Idle World is always 1x (a rate saved by the normal game doesn't apply).
    parts.push("1x XP");
    // A title (plugins/relics: "the Legend") leads the line.
    const titled = { player, title: null };
    api.emitCustomEvent("relics:title", titled);
    if (titled.title) parts.unshift(`<col=ffd700>${titled.title}</col>`);
    // Tasks' relic points (plugins/tasks); the progress shop and the task board are gone there.
    const request = { player, points: null };
    api.emitCustomEvent("tasks:points-earned", request);
    if (Number.isFinite(request.points)) parts.push(`${request.points.toLocaleString("en-US")} relic points earned`);
    // Relics (plugins/relics): what is left to spend.
    const left = { player, points: null };
    api.emitCustomEvent("relics:unspent", left);
    if (Number.isFinite(left.points) && left.points > 0) parts.push(`${left.points.toLocaleString("en-US")} to spend`);
    return parts.join("  -  ") || "Pick a panel";
  }
  if (rate > 0) parts.push(combat > 0 ? `${rate}x XP (${combat}x combat)` : `${rate}x XP`);
  try {
    parts.push(`${Points().earned(player).toLocaleString("en-US")} progress points earned`);
  } catch {
    // achievements not loaded
  }
  const board = player.getAttribute("task-board:state");
  const tasks = ["daily", "weekly"].flatMap((period) => board?.[period]?.tasks ?? []);
  if (tasks.length) parts.push(`${tasks.filter((task) => task.done).length}/${tasks.length} tasks done`);
  return parts.join("  -  ") || "Pick a panel";
}

const isOpen = (player) => player.getInterfaceId?.() === GROUP_ID;

/**
 * A panel with a `statusEvent` may change for the player: the event is asked { player, panel } and
 * may answer `name`, `text` and `event` (Sacrifice's "Ghost Raid ready").
 */
function panelFor(player, panel) {
  if (!player || !panel.statusEvent) return panel;
  const request = { player, panel, name: null, text: null, event: null };
  api.emitCustomEvent(panel.statusEvent, request);
  return { ...panel, name: request.name ?? panel.name, text: request.text ?? panel.text, event: request.event ?? panel.event };
}

function rows(player = null) {
  return ITEMS.map((item) => panelFor(player, item)).map((panel) => ({
    id: panel.key, name: panel.name, icon: panel.icon, terms: panel.name.toLowerCase(),
    panel: { title: panel.name, info: "", description: panel.text, favourite: "Text menu", rank: "", hit: "" },
    colors: COLOR.open,
  }));
}

function open({ player }) {
  player.setInterfaceId(GROUP_ID);
  player.getPacketSender().sendSubInterface(WINDOW.MAIN_MODAL_UID, GROUP_ID, 0, {
    postScripts: [{ scriptId: 227, args: [uid(COMPONENT.FRAME), "Edgeville hub"] }],
  });
  WINDOW.sendRows(player, rows(player));
  player.getPacketSender()
    .sendString(JSON.stringify({ tabs: [ITEMS.map((panel) => panel.key)], active: 0 }), uid(COMPONENT.LAYOUT))
    .sendString(statusLine(player), uid(COMPONENT.POINTS))
    .sendString("Welcome back", uid(COMPONENT.PANEL_TITLE))
    .sendString("", uid(COMPONENT.PANEL_RANK))
    .sendString("Click a panel to open it. ::commands lists every command; ::menu opens this window anywhere.", uid(COMPONENT.PANEL_DESCRIPTION))
    .sendString("Text menu", uid(COMPONENT.ADD_LABEL))
    .sendString("Close", uid(COMPONENT.RESET_LABEL));
  return true;
}

/** One click opens the panel's system (its window replaces this one). */
function clickRow({ player, slot }) {
  if (!isOpen(player)) return false;
  const item = ITEMS.find((entry) => entry.key === slot);
  if (!item) return true;
  const panel = panelFor(player, item);
  player.getPacketSender().closeInterface(GROUP_ID);
  api.emitCustomEvent(panel.event, { ...(panel.args ?? {}), player });
  return true;
}

function close({ player }) {
  if (isOpen(player)) player.getPacketSender().closeInterface(GROUP_ID);
  return true;
}

/** The Hub Guide's old chat menu, for those who prefer it. */
function textMenu({ player }) {
  if (!isOpen(player)) return false;
  player.getPacketSender().closeInterface(GROUP_ID);
  api.emitCustomEvent("hub:guide-menu", { player });
  return true;
}

module.exports = {
  name: "HubMenu",
  description: "One window with a panel for every hub system (the Hub Guide, ::menu).",
  rows,
  statusLine,
  register(pluginApi) {
    api = pluginApi;
    pluginApi.registerCustomInterface(WINDOW.definition);
    pluginApi.registerCommand("menu", open, undefined, "Open the hub menu");
    pluginApi.onCustomEvent("hub-menu:open", open);
    pluginApi.onInterfaceActionButton(ROW_UIDS, clickRow);
    pluginApi.onInterfaceActionButton([uid(COMPONENT.ADD_BUTTON)], textMenu);
    pluginApi.onInterfaceActionButton([uid(COMPONENT.RESET_BUTTON)], close);
  },
};
