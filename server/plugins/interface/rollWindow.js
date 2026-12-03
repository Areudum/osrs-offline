/**
 * The roll window (custom): a case-opening reel shared by mystery boxes and the loot chest. A row
 * of item cells, tinted by worth, slides across under a gold marker and slows to a stop on the
 * reward (the client animates it: CustomInterfaceRuntime's `spinner`), then the result panel shows
 * the reward and anything that came with it, framed by worth, with the total. Below: the source's
 * best rewards and their odds, or a few lines of text; "Open another" and "Close".
 *
 * roll(player, {
 *   title, intro,                         // window title, the line above the reel
 *   reel: [{ itemId, amount, value }], stop,  // the reel and the cell it lands on (the reward)
 *   result: { headline, items: [{ itemId, amount, value }], total },  // items[0] is the main one
 *   strip: { title, items: [{ itemId, amount, label }] } | { title, lines: [string] },
 *   againLabel, onAgain(player), onReveal(player),
 * })
 * Rewards are the caller's to give before rolling: closing the window or logging out mid-roll
 * loses nothing. onReveal runs when the reel stops (chat lines, announcements).
 */
const { FLAG_OP1, TYPE_GRAPHIC, TYPE_LAYER, TYPE_RECTANGLE, TYPE_TEXT, createWidgetGroup } = require("./widgetGroup");

const GROUP_ID = 30058;
const MAIN_MODAL_UID = (161 << 16) | 16;
const WIDTH = 512;
const HEIGHT = 334;
const SPIN_MS = 5200;
const SPIN_TICKS = Math.ceil(SPIN_MS / 600);
const REEL = { x: 16, y: 54, width: 480, height: 72, cell: 64, slots: 9 };
const RESULT = { y: 134, height: 106, slots: 5, cell: 76 };
const STRIP = { y: 244, slots: 8, cell: 58 };
const C = {
  ROOT: 0, FRAME: 1, INTRO: 2, REEL_BACK: 3, REEL_LAYER: 4, REEL_DATA: 5,
  REEL_LINE_TOP: 6, REEL_LINE_BOTTOM: 7, MARKER: 8, MARKER_TOP: 9, MARKER_BOTTOM: 10,
  RESULT_BACK: 11, HEADLINE: 12, TOTAL: 13, STRIP_TITLE: 14, STRIP_BACK: 15,
  AGAIN_EDGE: 16, AGAIN: 17, AGAIN_LABEL: 18, CLOSE_EDGE: 19, CLOSE: 20, CLOSE_LABEL: 21,
  LINE_START: 22, SHADE_START: 26,
  CELL_BACK_START: 40, CELL_ICON_START: 50,
  RESULT_GLOW_START: 60, RESULT_INNER_START: 66, RESULT_ICON_START: 72, RESULT_VALUE_START: 78,
  STRIP_CELL_START: 84, STRIP_ICON_START: 92, STRIP_LABEL_START: 100,
};
const COLOR = {
  well: 0x1b1916, panel: 0x24211e, bar: 0x2e2a25, cell: 0x3a332b, edge: 0x8a7040, gold: 0xffd27a,
  orange: 0xff981f, text: 0xe6d6b0, muted: 0xb8ab94, button: 0x5a4a2e, buttonHover: 0x6e5a36,
};
/** Worth colours: the rarity scale (rarity.js), the same as the loot beams' value tiers. */
const Rarity = require("./rarity");
const worthOf = (value) => {
  const step = Rarity.byValue(value);
  return { color: step.dim ?? step.rgb, name: step.name };
};
const hex = (rgb) => rgb.toString(16).padStart(6, "0");
const uid = (component) => (GROUP_ID << 16) | component;
const rgb15 = (rgb) => (((rgb >> 19) & 31) << 10) | (((rgb >> 11) & 31) << 5) | ((rgb >> 3) & 31);
/** A dark tint of a worth colour for a reel cell. */
function tint(rgb, share = 0.2) {
  const mix = (shift) => Math.round(((COLOR.well >> shift) & 255) * (1 - share) + ((rgb >> shift) & 255) * share);
  return (mix(16) << 16) | (mix(8) << 8) | mix(0);
}
const fmt = (n) => Math.floor(n).toLocaleString("en-US");
function short(n) {
  if (n >= 1e9) return `${(n / 1e9).toFixed(2)}B`;
  if (n >= 1e6) return `${(n / 1e6).toFixed(1)}M`;
  if (n >= 1e3) return `${Math.round(n / 1e3)}k`;
  return fmt(n);
}

const text = (x, y, width, height, extra = {}) => ({
  type: TYPE_TEXT, rawX: x, rawY: y, rawWidth: width, rawHeight: height, width, height, text: "", fontId: 494,
  textColor: COLOR.text, textShadowed: true, xTextAlignment: 1, yTextAlignment: 1, ...extra,
});
const rect = (x, y, width, height, color, extra = {}) => ({
  type: TYPE_RECTANGLE, rawX: x, rawY: y, rawWidth: width, rawHeight: height, width, height, filled: true, color, opacity: 0, ...extra,
});
const icon = (x, y, extra = {}) => ({ type: TYPE_GRAPHIC, rawX: x, rawY: y, rawWidth: 36, rawHeight: 32, width: 36, height: 32, itemQuantityMode: 2, ...extra });

function button(add, root, edge, face, label, x, y, width, caption) {
  add(edge, root, rect(x, y, width, 24, COLOR.edge));
  add(face, root, rect(x + 1, y + 1, width - 2, 22, COLOR.button, { mouseOverColor: COLOR.buttonHover, actions: [caption], flags: FLAG_OP1 }));
  add(label, root, text(x, y, width, 24, { text: caption, textColor: COLOR.orange, fontId: 495 }));
}

function definition() {
  const { widgets, add } = createWidgetGroup(GROUP_ID);
  const root = add(C.ROOT, -1, { rawWidth: 0, rawHeight: 0, widthMode: 1, heightMode: 1, width: WIDTH, height: HEIGHT, xPositionMode: 1, yPositionMode: 1 });
  add(C.FRAME, root, { widthMode: 1, heightMode: 1, width: WIDTH, height: HEIGHT });
  add(C.INTRO, root, text(16, 32, WIDTH - 32, 20, { textColor: COLOR.muted }));
  // The reel: a dark well, a clipping layer the cells slide in, gold lines above and below.
  add(C.REEL_BACK, root, rect(REEL.x, REEL.y, REEL.width, REEL.height, COLOR.well));
  const layer = add(C.REEL_LAYER, root, { type: TYPE_LAYER, rawX: REEL.x, rawY: REEL.y, rawWidth: REEL.width, rawHeight: REEL.height, width: REEL.width, height: REEL.height });
  for (let slot = 0; slot < REEL.slots; slot++) {
    add(C.CELL_BACK_START + slot, layer, rect(slot * REEL.cell + 3, 5, REEL.cell - 6, REEL.height - 10, COLOR.cell, { hidden: true }));
    add(C.CELL_ICON_START + slot, layer, icon(slot * REEL.cell + 14, 20, { hidden: true }));
  }
  add(C.REEL_DATA, root, text(0, 0, 1, 1, { hidden: true }));
  // Fade the reel's ends into the well.
  [[0, 205], [14, 150], [28, 70]].forEach(([dx, opacity], index) => {
    add(C.SHADE_START + index, root, rect(REEL.x + dx, REEL.y, 14, REEL.height, COLOR.well, { opacity: 255 - opacity }));
    add(C.SHADE_START + 3 + index, root, rect(REEL.x + REEL.width - 14 - dx, REEL.y, 14, REEL.height, COLOR.well, { opacity: 255 - opacity }));
  });
  add(C.REEL_LINE_TOP, root, rect(REEL.x, REEL.y - 1, REEL.width, 1, COLOR.edge));
  add(C.REEL_LINE_BOTTOM, root, rect(REEL.x, REEL.y + REEL.height, REEL.width, 1, COLOR.edge));
  const mid = REEL.x + REEL.width / 2;
  add(C.MARKER, root, rect(mid - 1, REEL.y - 5, 2, REEL.height + 10, COLOR.gold));
  add(C.MARKER_TOP, root, rect(mid - 6, REEL.y - 6, 12, 3, COLOR.gold));
  add(C.MARKER_BOTTOM, root, rect(mid - 6, REEL.y + REEL.height + 3, 12, 3, COLOR.gold));
  // The result: what the reel landed on and what came with it.
  add(C.RESULT_BACK, root, rect(16, RESULT.y, WIDTH - 32, RESULT.height, COLOR.panel));
  add(C.HEADLINE, root, text(16, RESULT.y + 3, WIDTH - 32, 18, { fontId: 496 }));
  for (let slot = 0; slot < RESULT.slots; slot++) {
    const x = 16 + slot * RESULT.cell;
    add(C.RESULT_GLOW_START + slot, root, rect(x, RESULT.y + 24, 56, 52, COLOR.cell, { hidden: true }));
    add(C.RESULT_INNER_START + slot, root, rect(x + 3, RESULT.y + 27, 50, 46, COLOR.bar, { hidden: true }));
    add(C.RESULT_ICON_START + slot, root, icon(x + 10, RESULT.y + 34, { hidden: true }));
    add(C.RESULT_VALUE_START + slot, root, text(x - 10, RESULT.y + 77, 76, 12, { textColor: COLOR.muted, hidden: true }));
  }
  add(C.TOTAL, root, text(16, RESULT.y + 90, WIDTH - 32, 14, { textColor: COLOR.gold }));
  // The strip: the source's best rewards with their odds, or a few lines of text.
  add(C.STRIP_TITLE, root, text(16, STRIP.y, WIDTH - 32, 14, { textColor: COLOR.orange }));
  add(C.STRIP_BACK, root, rect(16, STRIP.y + 15, WIDTH - 32, 40, COLOR.bar));
  const stripLeft = 16 + (WIDTH - 32 - STRIP.slots * STRIP.cell) / 2;
  for (let slot = 0; slot < STRIP.slots; slot++) {
    const x = stripLeft + slot * STRIP.cell;
    add(C.STRIP_CELL_START + slot, root, rect(x + 2, STRIP.y + 17, STRIP.cell - 4, 36, COLOR.cell));
    add(C.STRIP_ICON_START + slot, root, icon(x + (STRIP.cell - 36) / 2, STRIP.y + 16));
    add(C.STRIP_LABEL_START + slot, root, text(x, STRIP.y + 41, STRIP.cell, 12, { textColor: COLOR.muted }));
  }
  for (let line = 0; line < 3; line++) add(C.LINE_START + line, root, text(20, STRIP.y + 16 + line * 13, WIDTH - 40, 13, { textColor: COLOR.muted, hidden: true }));
  button(add, root, C.AGAIN_EDGE, C.AGAIN, C.AGAIN_LABEL, WIDTH / 2 - 134, 302, 128, "Open another");
  button(add, root, C.CLOSE_EDGE, C.CLOSE, C.CLOSE_LABEL, WIDTH / 2 + 6, 302, 128, "Close");
  return {
    groupId: GROUP_ID, widgets,
    spinner: {
      dataComponent: C.REEL_DATA, iconStart: C.CELL_ICON_START, backgroundStart: C.CELL_BACK_START,
      slotCount: REEL.slots, cellWidth: REEL.cell, viewWidth: REEL.width, iconX: 14, backgroundX: 3,
    },
  };
}

let api;
let core;
let attached = false;
let sequence = 0;
const state = new WeakMap(); // player -> { onAgain, rolling, againLabel }

const isOpen = (player) => player.getInterfaceId?.() === GROUP_ID;

function hide(sender, component, hidden) {
  sender.sendInterfaceDisplayState(uid(component), hidden);
}

/** The result panel: hidden while the reel runs, then filled. */
function showResult(player, result, revealed) {
  const sender = player.getPacketSender();
  const items = revealed ? result.items.slice(0, RESULT.slots) : [];
  sender.sendString(revealed ? result.headline : "<col=b8ab94>Rolling...</col>", uid(C.HEADLINE));
  sender.sendString(revealed && result.total ? result.total : "", uid(C.TOTAL));
  const left = 16 + (WIDTH - 32 - items.length * RESULT.cell + (RESULT.cell - 56)) / 2;
  for (let slot = 0; slot < RESULT.slots; slot++) {
    const item = items[slot];
    for (const start of [C.RESULT_GLOW_START, C.RESULT_INNER_START, C.RESULT_ICON_START, C.RESULT_VALUE_START]) hide(sender, start + slot, !item);
    if (!item) continue;
    const x = Math.round(left + slot * RESULT.cell);
    sender.sendInterfacePosition(uid(C.RESULT_GLOW_START + slot), x, RESULT.y + 24);
    sender.sendInterfacePosition(uid(C.RESULT_INNER_START + slot), x + 3, RESULT.y + 27);
    sender.sendInterfacePosition(uid(C.RESULT_ICON_START + slot), x + 10, RESULT.y + 34);
    sender.sendInterfacePosition(uid(C.RESULT_VALUE_START + slot), x - 10, RESULT.y + 77);
    sender.sendInterfaceColour(uid(C.RESULT_GLOW_START + slot), rgb15(slot === 0 ? worthOf(item.value).color : tint(worthOf(item.value).color, 0.6)));
    sender.sendItemOnInterfaces(uid(C.RESULT_ICON_START + slot), item.itemId, item.amount);
    sender.sendString(`<col=${hex(worthOf(item.value).color)}>${short(item.value)}</col>`, uid(C.RESULT_VALUE_START + slot));
  }
}

function showStrip(player, strip) {
  const sender = player.getPacketSender();
  sender.sendString(strip?.title ?? "", uid(C.STRIP_TITLE));
  const items = strip?.items ?? [];
  const lines = strip?.lines ?? [];
  for (let slot = 0; slot < STRIP.slots; slot++) {
    const item = items[slot];
    for (const start of [C.STRIP_CELL_START, C.STRIP_ICON_START, C.STRIP_LABEL_START]) hide(sender, start + slot, !item);
    if (!item) continue;
    sender.sendItemOnInterfaces(uid(C.STRIP_ICON_START + slot), item.itemId, item.amount ?? 1);
    sender.sendString(item.label ?? "", uid(C.STRIP_LABEL_START + slot));
  }
  for (let line = 0; line < 3; line++) {
    hide(sender, C.LINE_START + line, !lines[line]);
    sender.sendString(lines[line] ?? "", uid(C.LINE_START + line));
  }
}

/**
 * Pays a roll's rewards once: when the reel stops, or at logout if the player leaves mid-spin
 * (the logout hook runs before the final save), so the rewards never show before the reveal and
 * are never lost.
 */
function deliverOnce(entry, player) {
  if (!entry?.deliver || entry.delivered) return;
  entry.delivered = true;
  try {
    entry.deliver(player);
  } catch (error) {
    console.error("[roll-window] paying a roll failed", error);
  }
}

/**
 * Rolls the reel and reveals the result when it stops. options.deliver(player), if given, pays the
 * rewards at the reveal (deliverOnce) rather than before the spin.
 */
function roll(player, options) {
  const sender = player.getPacketSender();
  const previous = state.get(player);
  if (previous?.rolling && isOpen(player)) {
    options.deliver?.(player); // no spin to wait for: pay at once
    return false;
  }
  const entry = { onAgain: options.onAgain, rolling: true, againLabel: options.againLabel ?? "Open another", deliver: options.deliver };
  state.set(player, entry);
  if (!isOpen(player)) {
    player.setInterfaceId(GROUP_ID);
    sender.sendSubInterface(MAIN_MODAL_UID, GROUP_ID, 0, { postScripts: [{ scriptId: 227, args: [uid(C.FRAME), options.title] }] });
  }
  sender.sendString(options.intro ?? "", uid(C.INTRO));
  showResult(player, options.result, false);
  showStrip(player, options.strip);
  sender.sendString("Rolling...", uid(C.AGAIN_LABEL));
  const reel = options.reel.map((item) => ({ id: item.itemId, amount: item.amount ?? 1, color: tint(worthOf(item.value ?? 0).color) }));
  const offset = Math.round((Math.random() - 0.5) * REEL.cell * 0.6);
  sender.sendString(JSON.stringify({ seq: ++sequence, items: reel, stop: options.stop, duration: SPIN_MS, offset }), uid(C.REEL_DATA));
  api.getTaskManager().submit(new core.CountdownTask(player, SPIN_TICKS, () => {
    deliverOnce(entry, player);
    entry.rolling = false;
    if (player.isRegistered?.() === false) return;
    if (isOpen(player) && state.get(player) === entry) {
      showResult(player, options.result, true);
      sender.sendString(entry.againLabel, uid(C.AGAIN_LABEL));
    }
    options.onReveal?.(player);
  }));
  return true;
}

/** Changes the "Open another" label once the reel has stopped (the count left, "No keys left"). */
function setAgainLabel(player, label) {
  const entry = state.get(player);
  if (entry) entry.againLabel = label;
  if (isOpen(player) && !entry?.rolling) player.getPacketSender().sendString(label, uid(C.AGAIN_LABEL));
}

function clickAgain({ player }) {
  if (!isOpen(player)) return false;
  const entry = state.get(player);
  if (entry && !entry.rolling) entry.onAgain?.(player);
  return true;
}

function clickClose({ player }) {
  if (isOpen(player)) player.getPacketSender().closeInterface(GROUP_ID);
  return true;
}

function attach(pluginApi) {
  if (attached) return;
  attached = true;
  api = pluginApi;
  core = pluginApi.core;
  pluginApi.registerCustomInterface(definition());
  pluginApi.onInterfaceActionButton([uid(C.AGAIN)], clickAgain);
  pluginApi.onInterfaceActionButton([uid(C.CLOSE)], clickClose);
  // Logging out mid-spin: pay before the logout's save (its tasks, the reveal among them, are cancelled).
  pluginApi.onPlayerLogout(({ player }) => {
    const entry = state.get(player);
    if (entry?.rolling) deliverOnce(entry, player);
  });
}

module.exports = { attach, roll, setAgainLabel, worthOf, short, hex, GROUP_ID, SPIN_TICKS, isRolling: (player) => state.get(player)?.rolling === true };
