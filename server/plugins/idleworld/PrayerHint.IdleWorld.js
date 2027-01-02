"use strict";

/**
 * The fight hint line (Idle World, custom): one slim line at the top of the game view, under the
 * boss's health bar, with the prayer book's small Protect from Magic/Missiles/Melee icon and a
 * couple of words ("Magic next", "Auto: Missiles"), tinted by the attack style. It shows for a
 * moment as the boss starts an attack; the prayer's head icon over the boss does the rest
 * (Trial.IdleWorld.js). No box in the middle of the screen: on an upright phone the game view is
 * narrow and the fight has to stay visible.
 *
 * The same line also carries a fight's status between hints (`setStatus`): "Boss trial (Normal):
 * not timed for medals" for a whole trial attempt, or a normal kill's medal target at its start.
 * A hint takes its place for its moment and the status comes back after.
 *
 * It sits in the HUD overlay layer (toplevel overlay_hud; the atmosphere layer is not drawn on the
 * phone gameframe), lets clicks through, and steps aside when another overlay (a minigame's) is
 * using that layer.
 */
const { TYPE_GRAPHIC, TYPE_RECTANGLE, TYPE_TEXT, createWidgetGroup } = require("../interface/widgetGroup");
const { COLOR, fit } = require("../interface/designKit");

const GROUP_ID = 30077;
const HOST_UID = (161 << 16) | 8; // toplevel_osrs_stretch:overlay_hud (601:14 on the phone gameframe)
const SHOW_TICKS = 3;
const STYLES = ["magic", "ranged", "melee"];
// The prayer book's icons: "prayeron,12" (Protect from Magic), 13 (Missiles), 14 (Melee).
const SPRITE_NAMES = { magic: "prayeron,12", ranged: "prayeron,13", melee: "prayeron,14" };
const PRAYER_NAMES = { melee: "Protect from Melee", ranged: "Protect from Missiles", magic: "Protect from Magic" };
const SHORT = { melee: "Melee", ranged: "Missiles", magic: "Magic" };
const TINT = { melee: 0xff7a66, ranged: 0x8fdc6a, magic: 0x7cc4ff };
const C = { ROOT: 0, BACK: 1, TEXT: 2, ICON_START: 3, STATUS_BACK: 6, STATUS_TEXT: 7 };
/** The line: slim, centred, just under the boss health bar (hpbar_hud, which ends about 97 px down). */
const LINE = { y: 100, width: 132, height: 20, icon: 16 };
/** The status line: the same place, wider (it fits an upright phone's game view). */
const STATUS = { width: 250, pad: 6 };
const STATUS_COLOUR = COLOR.tabOnText;
const uid = (component) => (GROUP_ID << 16) | component;

let api;
let core;
const shown = new WeakMap(); // player -> the hint showing ({ style })
const statuses = new WeakMap(); // player -> the status line ({ text })

const spriteOf = (style) => core?.CacheDefinitions?.getSpriteId?.(SPRITE_NAMES[style]) ?? -1;

function definition() {
  const { widgets, add } = createWidgetGroup(GROUP_ID);
  // The whole game view (size mode 1: parent minus raw), drawn but never taking clicks.
  const root = add(C.ROOT, -1, { widthMode: 1, heightMode: 1, rawWidth: 0, rawHeight: 0, width: 512, height: 334 });
  // Centred across (x mode 1), a fixed distance from the top.
  const top = (dx, dy, width, height) => ({ rawX: dx, rawY: LINE.y + dy, rawWidth: width, rawHeight: height, width, height, xPositionMode: 1 });
  add(C.BACK, root, { type: TYPE_RECTANGLE, filled: true, color: COLOR.face, opacity: 45, ...top(0, 0, LINE.width, LINE.height) });
  add(C.TEXT, root, {
    type: TYPE_TEXT, text: "", fontId: 494, textColor: STATUS_COLOUR, textShadowed: true, xTextAlignment: 1, yTextAlignment: 1,
    ...top(LINE.icon / 2 + 2, 0, LINE.width - LINE.icon - 10, LINE.height),
  });
  STYLES.forEach((style, index) => {
    add(C.ICON_START + index, root, {
      type: TYPE_GRAPHIC, spriteId: spriteOf(style), hidden: true, isHidden: true,
      ...top(-(LINE.width / 2) + LINE.icon / 2 + 4, (LINE.height - LINE.icon) / 2, LINE.icon, LINE.icon),
    });
  });
  add(C.STATUS_BACK, root, { type: TYPE_RECTANGLE, filled: true, color: COLOR.face, opacity: 45, hidden: true, isHidden: true, ...top(0, 0, STATUS.width, LINE.height) });
  add(C.STATUS_TEXT, root, {
    type: TYPE_TEXT, text: "", fontId: 494, textColor: STATUS_COLOUR, textShadowed: true, xTextAlignment: 1, yTextAlignment: 1,
    hidden: true, isHidden: true, ...top(0, 0, STATUS.width - STATUS.pad * 2, LINE.height),
  });
  // portraitBelowChat: on a phone held upright the chat runs across the top, with the boss health
  // bar just under it; the client moves the overlay down so the line sits under both. Its top
  // (above the line, less the health bar's 30 px) is empty and may stay behind the chat.
  return { groupId: GROUP_ID, widgets, overlay: true, portraitBelowChat: LINE.y - 30 };
}

/** Whether another interface holds the HUD overlay layer (a minigame's): the hint then waits its turn. */
function layerBusy(sender) {
  const mounts = sender.subInterfaceTargets;
  if (!(mounts instanceof Map)) return false;
  for (const [groupId, mount] of mounts) if (groupId !== GROUP_ID && mount?.targetUid === HOST_UID) return true;
  return false;
}

/** The line's words: "Magic next", or "Auto: Magic" when auto-prayer switched it. */
const lineText = (style, auto = false) => (auto ? `Auto: ${SHORT[style]}` : `${SHORT[style]} next`);

/**
 * Shows the line for `style` ("melee" | "ranged" | "magic") for a moment; `auto` when auto-prayer
 * switched to it. Returns whether it showed.
 */
function show(player, style, { auto = false } = {}) {
  if (!SPRITE_NAMES[style]) return false;
  const sender = player.getPacketSender();
  if (!sender.isSubInterfaceOpen(GROUP_ID)) {
    if (layerBusy(sender)) return false;
    sender.sendSubInterface(HOST_UID, GROUP_ID, 1);
  }
  setParts(sender, true);
  STYLES.forEach((each, index) => sender.sendInterfaceDisplayState(uid(C.ICON_START + index), each !== style));
  sender.sendString(`<col=${TINT[style].toString(16).padStart(6, "0")}>${lineText(style, auto)}</col>`, uid(C.TEXT));
  // The newest hint hides it: an older hint's timer finding a newer one leaves it be.
  const token = { style };
  shown.set(player, token);
  const task = new core.Task(SHOW_TICKS, `prayer-hint-${player.getIndex()}`, false);
  task.execute = () => {
    task.stop();
    if (shown.get(player) === token) hide(player);
  };
  api.getTaskManager().submit(task);
  return true;
}

/** The hint's parts or the status's: `hint` true shows the hint's (its icon is picked by `show`). */
function setParts(sender, hint) {
  sender.sendInterfaceDisplayState(uid(C.BACK), !hint);
  sender.sendInterfaceDisplayState(uid(C.TEXT), !hint);
  if (!hint) STYLES.forEach((_, index) => sender.sendInterfaceDisplayState(uid(C.ICON_START + index), true));
  sender.sendInterfaceDisplayState(uid(C.STATUS_BACK), hint);
  sender.sendInterfaceDisplayState(uid(C.STATUS_TEXT), hint);
}

/** The hint goes: the status line comes back when there is one, else the line closes. */
function hide(player) {
  shown.delete(player);
  const sender = player.getPacketSender();
  if (statuses.has(player)) return drawStatus(player);
  if (sender.isSubInterfaceOpen(GROUP_ID)) sender.closeSubInterface(HOST_UID);
}

function drawStatus(player) {
  const status = statuses.get(player);
  if (!status) return false;
  const sender = player.getPacketSender();
  if (!sender.isSubInterfaceOpen(GROUP_ID)) {
    if (layerBusy(sender)) return false;
    sender.sendSubInterface(HOST_UID, GROUP_ID, 1);
  }
  sender.sendString(status.text, uid(C.STATUS_TEXT));
  setParts(sender, false);
  return true;
}

/**
 * Shows `text` on the line until `clearStatus` (or for `ticks` game ticks): cut to fit one line.
 * A hint showing now keeps the line until its moment is over. Returns whether it showed.
 */
function setStatus(player, text, { ticks = null } = {}) {
  const token = { text: fit(String(text ?? ""), STATUS.width - STATUS.pad * 2) };
  statuses.set(player, token);
  if (Number.isInteger(ticks) && ticks > 0) {
    const task = new core.Task(ticks, `fight-status-${player.getIndex()}`, false);
    task.execute = () => {
      task.stop();
      if (statuses.get(player) === token) clearStatus(player);
    };
    api.getTaskManager().submit(task);
  }
  if (shown.has(player)) return true;
  return drawStatus(player);
}

/** The status line goes (the line closes unless a hint is showing). */
function clearStatus(player) {
  if (!statuses.has(player)) return;
  statuses.delete(player);
  if (shown.has(player)) return;
  const sender = player.getPacketSender();
  if (sender.isSubInterfaceOpen(GROUP_ID)) sender.closeSubInterface(HOST_UID);
}

const statusOf = (player) => statuses.get(player)?.text ?? null;

function attach(pluginApi) {
  if (api) return;
  api = pluginApi;
  core = pluginApi.core;
  api.registerCustomInterface(definition());
  api.onPlayerLogout(({ player }) => { shown.delete(player); statuses.delete(player); });
}

const NO_PRAYER = new Set(require("./data/boss-trial.json").noPrayer);
/** Whether a protection prayer does anything against this NPC's attacks. */
const helpsAgainst = (npc) => !NO_PRAYER.has(npc?.getId?.());
/**
 * Whether the boss's script says every attack's prayer itself ("boss-trial:attack-style"), so its hits
 * say nothing: the Nightmare's curse changes which prayer stops a style, and a hit made as it lands
 * would name the style's usual one.
 */
const tellsStyle = (npc) => npc?.hasFlag?.("boss-trial:tells-style") === true;

module.exports = {
  helpsAgainst, tellsStyle,
  attach, show, hide, setStatus, clearStatus, statusOf, definition, lineText, GROUP_ID, HOST_UID, SPRITE_NAMES, PRAYER_NAMES, LINE, STATUS,
  _test: { shown, statuses, spriteOf, C },
};
