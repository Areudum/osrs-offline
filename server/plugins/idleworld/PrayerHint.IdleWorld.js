"use strict";

/**
 * The Boss trial's attack hint (Idle World, custom): a large prayer icon in the middle of the game
 * view, the prayer book's own Protect from Magic/Missiles/Melee sprite with its name under it,
 * shown for a moment as the boss starts an attack. It sits in the game view's atmosphere layer
 * (toplevel overlay_atmosphere), lets clicks through, and steps aside when something else (a
 * fade) is using that layer.
 */
const { TYPE_GRAPHIC, TYPE_RECTANGLE, TYPE_TEXT, createWidgetGroup } = require("../interface/widgetGroup");

const GROUP_ID = 30077;
const HOST_UID = (161 << 16) | 1; // toplevel_osrs_stretch:overlay_atmosphere
const SHOW_TICKS = 2;
const STYLES = ["magic", "ranged", "melee"];
// The prayer book's icons: "prayeron,12" (Protect from Magic), 13 (Missiles), 14 (Melee).
const SPRITE_NAMES = { magic: "prayeron,12", ranged: "prayeron,13", melee: "prayeron,14" };
const PRAYER_NAMES = { melee: "Protect from Melee", ranged: "Protect from Missiles", magic: "Protect from Magic" };
const C = { ROOT: 0, BACK: 1, NAME: 2, ICON_START: 3 };
const ICON = 64;
// Wide enough for the longest name ("Protect from Missiles", about 140px in the bold font 496) with a margin.
const BOX_WIDTH = 168;
const uid = (component) => (GROUP_ID << 16) | component;

let api;
let core;
const shown = new WeakMap(); // player -> the hint showing ({ style })

const spriteOf = (style) => core?.CacheDefinitions?.getSpriteId?.(SPRITE_NAMES[style]) ?? -1;

function definition() {
  const { widgets, add } = createWidgetGroup(GROUP_ID);
  // The whole game view (size mode 1: parent minus raw), drawn but never taking clicks.
  const root = add(C.ROOT, -1, { widthMode: 1, heightMode: 1, rawWidth: 0, rawHeight: 0, width: 512, height: 334 });
  // Centred, a little above the middle (position mode 1 centres; the raw y moves it up).
  const centred = (width, height, dy) => ({ rawX: 0, rawY: dy, rawWidth: width, rawHeight: height, width, height, xPositionMode: 1, yPositionMode: 1 });
  add(C.BACK, root, { type: TYPE_RECTANGLE, filled: true, color: 0x000000, opacity: 140, ...centred(BOX_WIDTH, ICON + 34, -60) });
  add(C.NAME, root, {
    type: TYPE_TEXT, text: "", fontId: 496, textColor: 0xffd27a, textShadowed: true, xTextAlignment: 1, yTextAlignment: 1,
    ...centred(BOX_WIDTH - 8, 16, -60 + (ICON + 34) / 2 - 10),
  });
  STYLES.forEach((style, index) => {
    add(C.ICON_START + index, root, { type: TYPE_GRAPHIC, spriteId: spriteOf(style), hidden: true, isHidden: true, ...centred(ICON, ICON, -66) });
  });
  return { groupId: GROUP_ID, widgets, overlay: true };
}


/** Whether another interface holds the atmosphere layer (a fade): the hint then waits its turn. */
function layerBusy(sender) {
  const mounts = sender.subInterfaceTargets;
  if (!(mounts instanceof Map)) return false;
  for (const [groupId, mount] of mounts) if (groupId !== GROUP_ID && mount?.targetUid === HOST_UID) return true;
  return false;
}

/** Shows the prayer for `style` ("melee" | "ranged" | "magic") for a moment. Returns whether it showed. */
function show(player, style) {
  if (!SPRITE_NAMES[style]) return false;
  const sender = player.getPacketSender();
  if (!sender.isSubInterfaceOpen(GROUP_ID)) {
    if (layerBusy(sender)) return false;
    sender.sendSubInterface(HOST_UID, GROUP_ID, 1);
  }
  STYLES.forEach((each, index) => sender.sendInterfaceDisplayState(uid(C.ICON_START + index), each !== style));
  sender.sendString(PRAYER_NAMES[style], uid(C.NAME));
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

function hide(player) {
  shown.delete(player);
  const sender = player.getPacketSender();
  if (sender.isSubInterfaceOpen(GROUP_ID)) sender.closeSubInterface(HOST_UID);
}

function attach(pluginApi) {
  api = pluginApi;
  core = pluginApi.core;
  api.registerCustomInterface(definition());
  api.onPlayerLogout(({ player }) => shown.delete(player));
}

module.exports = { attach, show, hide, definition, GROUP_ID, HOST_UID, SPRITE_NAMES, BOX_WIDTH, _test: { shown, spriteOf } };
