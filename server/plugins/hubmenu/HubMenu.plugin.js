/**
 * The hub menu (custom): one window (design kit) with a card per system, by section. One click on a
 * card opens that system. The Hub Guide opens it ("hub-menu:open"), and so does ::menu. Cards:
 * data/hub-menu.json.
 */
const { createKitWindow } = require("../interface/designKit");
const { sections: SECTIONS, panels: PANELS } = require("./data/hub-menu.json");

const GROUP_ID = 30047;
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
    // Tasks' task points (plugins/tasks); the progress shop and the task board are gone there.
    const request = { player, points: null };
    api.emitCustomEvent("tasks:points-earned", request);
    if (Number.isFinite(request.points)) parts.push(`${request.points.toLocaleString("en-US")} task points earned`);
    // Relics (plugins/relics): what is left to spend.
    const left = { player, points: null };
    api.emitCustomEvent("relics:unspent", left);
    if (Number.isFinite(left.points) && left.points > 0) parts.push(`${left.points.toLocaleString("en-US")} perk point${left.points === 1 ? "" : "s"} to spend`);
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

/**
 * A panel with a `statusEvent` may change for the player: the event is asked { player, panel } and
 * may answer `name`, `text`, `note`, `event` and `alert` (Sacrifice's "Ghost Raid ready").
 */
function panelFor(player, panel) {
  if (!player || !panel.statusEvent) return panel;
  const request = { player, panel, name: null, text: null, note: null, event: null, alert: false };
  api.emitCustomEvent(panel.statusEvent, request);
  return { ...panel, name: request.name ?? panel.name, text: request.text ?? panel.text, note: request.note ?? panel.note, event: request.event ?? panel.event, alert: request.alert === true };
}

/** The cards as the player sees them: { id, name, icon, section, note, alert, panel: { description } }. */
function rows(player = null) {
  return ITEMS.map((item) => panelFor(player, item)).map((panel) => ({
    id: panel.key, name: panel.name, icon: panel.icon, section: SECTIONS.includes(panel.section) ? panel.section : SECTIONS[0], note: panel.note, alert: panel.alert === true,
    panel: { title: panel.name, description: panel.text },
  }));
}

const CARD_HEIGHT = 52;
function drawCard(cell, player, row) {
  cell.panel(0, 0, cell.width, cell.height, row.alert ? "on" : "card");
  cell.item(row.icon, 6, 10);
  cell.text(row.name, 48, 4, cell.width - 52, row.note ? 30 : 44, { font: "bold", color: "orange", lines: 2 });
  cell.text(row.note, 48, 34, cell.width - 52, 14, { font: "small", color: row.alert ? "yellow" : "muted" });
  cell.hit(0, 0, cell.width, cell.height, () => choose(player, row.id));
}

const WINDOW = createKitWindow({
  groupId: GROUP_ID,
  title: "Edgeville hub",
  desktop: { maxWidth: 700, maxHeight: 700 },
  pools: { view: { card: 80, item: 40, text: 100, hit: 40, box: 0, well: 0, model: 0, shade: 0, sprite: 0, over: 0, go: 0 }, fixed: { item: 0, sprite: 0 } },
  draw(pen, { player }) {
    const cards = rows(player);
    for (const section of SECTIONS) {
      const list = cards.filter((row) => row.section === section);
      if (!list.length) continue;
      pen.heading(section, null, { gap: 2 });
      pen.grid(list, { minWidth: 150, height: CARD_HEIGHT, gap: 5 }, (cell, row) => drawCard(cell, player, row));
    }
  },
  footHeight: 32,
  foot(pen, { player }) {
    // The Hub Guide's old chat menu, for those who prefer it.
    pen.button("Text menu", 0, 0, 100, 32, () => { WINDOW.close(player); api.emitCustomEvent("hub:guide-menu", { player }); });
    pen.text(statusLine(player), 110, 0, pen.width - 110, 32, { color: "muted", align: "right", lines: 2 });
  },
});

/** One click opens the card's system (its window replaces this one). */
function choose(player, key) {
  const item = ITEMS.find((entry) => entry.key === key);
  if (!item) return;
  const panel = panelFor(player, item);
  WINDOW.close(player);
  api.emitCustomEvent(panel.event, { ...(panel.args ?? {}), player });
}

const open = ({ player }) => WINDOW.open(player);

module.exports = {
  name: "HubMenu",
  description: "One window with a panel for every hub system (the Hub Guide, ::menu).",
  rows,
  statusLine,
  WINDOW,
  register(pluginApi) {
    api = pluginApi;
    WINDOW.attach(pluginApi);
    pluginApi.registerCommand("menu", open, undefined, "Open the hub menu");
    pluginApi.onCustomEvent("hub-menu:open", open);
  },
};
