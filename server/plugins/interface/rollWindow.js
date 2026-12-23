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
const { COLOR, FONT, FRAME_PARTS, componentNames, createPanel, fmt, tint: words } = require("./designKit");

const GROUP_ID = 30058;
const SPIN_MS = 5200;
const SPIN_TICKS = Math.ceil(SPIN_MS / 600);
const REEL = { width: 410, height: 84, cell: 64, slots: 9 };
const RESULT = { slots: 5, cell: 80, box: 58 };
const STRIP = { slots: 8, height: 60 };
// Widgets draw in component order.
const C = componentNames(FRAME_PARTS, `INTRO REEL_EDGE REEL_BACK REEL_LAYER REEL_DATA SHADE_START*6 MARKER MARKER_TOP MARKER_BOTTOM
  RESULT_EDGE RESULT_BACK HEADLINE TOTAL STRIP_TITLE STRIP_EDGE STRIP_BACK
  AGAIN_EDGE AGAIN AGAIN_LABEL DONE_EDGE DONE DONE_LABEL LINE_START*3
  CELL_BACK_START*${REEL.slots} CELL_ICON_START*${REEL.slots}
  RESULT_GLOW_START*${RESULT.slots} RESULT_INNER_START*${RESULT.slots} RESULT_ICON_START*${RESULT.slots} RESULT_VALUE_START*${RESULT.slots}
  STRIP_CELL_START*${STRIP.slots} STRIP_ICON_START*${STRIP.slots} STRIP_LABEL_START*${STRIP.slots}`);
const AGAIN = [C.AGAIN_EDGE, C.AGAIN, C.AGAIN_LABEL];
const DONE = [C.DONE_EDGE, C.DONE, C.DONE_LABEL];
/** Worth colours: the rarity scale (rarity.js), the same as the loot beams' value tiers. */
const Rarity = require("./rarity");
const worthOf = (value) => {
  const step = Rarity.byValue(value);
  return { color: step.dim ?? step.rgb, name: step.name };
};
const hex = (rgb) => rgb.toString(16).padStart(6, "0");
const uid = (component) => (GROUP_ID << 16) | component;
const WELL = COLOR.wellBottom;
/** A dark tint of a worth colour for a reel cell. */
function tint(rgb, share = 0.2) {
  const mix = (shift) => Math.round(((WELL >> shift) & 255) * (1 - share) + ((rgb >> shift) & 255) * share);
  return (mix(16) << 16) | (mix(8) << 8) | mix(0);
}
function short(n) {
  if (n >= 1e9) return `${(n / 1e9).toFixed(2)}B`;
  if (n >= 1e6) return `${(n / 1e6).toFixed(1)}M`;
  if (n >= 1e3) return `${Math.round(n / 1e3)}k`;
  return fmt(n);
}

function build(parts) {
  const hidden = { hidden: true, isHidden: true };
  parts.text(C.INTRO, undefined, { textColor: COLOR.muted, xTextAlignment: 1 });
  // The reel: a dark well, a clipping layer the cells slide in, its ends fading into the well.
  parts.box(C.REEL_EDGE, undefined, { color: COLOR.line });
  parts.box(C.REEL_BACK, undefined, { color: WELL });
  const layer = parts.layer(C.REEL_LAYER);
  for (let slot = 0; slot < REEL.slots; slot++) {
    parts.box(C.CELL_BACK_START + slot, layer, { rawX: slot * REEL.cell + 3, rawY: 6, rawWidth: REEL.cell - 6, rawHeight: REEL.height - 14, width: REEL.cell - 6, height: REEL.height - 14, ...hidden });
    parts.item(C.CELL_ICON_START + slot, layer, { rawX: slot * REEL.cell + 14, rawY: 25, rawWidth: 36, rawHeight: 32, width: 36, height: 32, itemQuantityMode: 2, ...hidden });
  }
  parts.hidden(C.REEL_DATA);
  [205, 150, 70, 205, 150, 70].forEach((shown, index) => parts.box(C.SHADE_START + index, undefined, { color: WELL, opacity: 255 - shown }));
  for (const component of [C.MARKER, C.MARKER_TOP, C.MARKER_BOTTOM]) parts.box(component, undefined, { color: COLOR.onLine });
  // The result: what the reel landed on and what came with it.
  parts.framed([C.RESULT_EDGE, C.RESULT_BACK]);
  parts.text(C.HEADLINE, undefined, { fontId: FONT.bold.id, xTextAlignment: 1 });
  for (let slot = 0; slot < RESULT.slots; slot++) {
    parts.box(C.RESULT_GLOW_START + slot, undefined, hidden);
    parts.box(C.RESULT_INNER_START + slot, undefined, { color: COLOR.slot, ...hidden });
    parts.item(C.RESULT_ICON_START + slot, undefined, { itemQuantityMode: 2, ...hidden });
    parts.text(C.RESULT_VALUE_START + slot, undefined, { fontId: FONT.small.id, xTextAlignment: 1, ...hidden });
  }
  parts.text(C.TOTAL, undefined, { textColor: COLOR.yellow, xTextAlignment: 1 });
  // The strip: the source's best rewards with their odds, or a few lines of text.
  parts.text(C.STRIP_TITLE, undefined, { fontId: FONT.bold.id, textColor: COLOR.orange });
  parts.framed([C.STRIP_EDGE, C.STRIP_BACK]);
  for (let slot = 0; slot < STRIP.slots; slot++) {
    parts.box(C.STRIP_CELL_START + slot, undefined, { color: COLOR.slot });
    parts.item(C.STRIP_ICON_START + slot, undefined, { itemQuantityMode: 2 });
    parts.text(C.STRIP_LABEL_START + slot, undefined, { fontId: FONT.small.id, textColor: COLOR.muted, xTextAlignment: 1 });
  }
  for (let line = 0; line < 3; line++) parts.text(C.LINE_START + line, undefined, { fontId: FONT.small.id, yTextAlignment: 0, ...hidden });
  parts.button(AGAIN, undefined, "Open another", { tone: "primary" });
  parts.button(DONE, undefined, "Close");
  return {
    spinner: {
      dataComponent: C.REEL_DATA, iconStart: C.CELL_ICON_START, backgroundStart: C.CELL_BACK_START,
      slotCount: REEL.slots, cellWidth: REEL.cell, viewWidth: REEL.width, iconX: 14, backgroundX: 3,
    },
  };
}

const TALL = 440;
function place(put, { width, height, x, y, inner, bottom }, player) {
  const items = (state.get(player)?.shown ?? []).slice(0, RESULT.slots);
  const short = height < TALL; // a phone on its side
  const reel = { x: Math.round((width - REEL.width) / 2), y: y + (short ? 12 : 26) };
  put(C.INTRO, x, short ? y - 6 : y, inner, 16);
  put(C.REEL_EDGE, Math.max(x, reel.x) - 1, reel.y - 1, Math.min(inner, REEL.width) + 2, REEL.height + 2);
  put(C.REEL_BACK, Math.max(x, reel.x), reel.y, Math.min(inner, REEL.width), REEL.height);
  put(C.REEL_LAYER, reel.x, reel.y, REEL.width, REEL.height);
  for (let index = 0; index < 3; index++) {
    put(C.SHADE_START + index, Math.max(x, reel.x) + index * 14, reel.y, 14, REEL.height);
    put(C.SHADE_START + 3 + index, Math.min(x + inner, reel.x + REEL.width) - 14 * (index + 1), reel.y, 14, REEL.height);
  }
  const mid = reel.x + REEL.width / 2;
  put(C.MARKER, mid - 1, reel.y - 5, 2, REEL.height + 10);
  put(C.MARKER_TOP, mid - 6, reel.y - 7, 12, 3);
  put(C.MARKER_BOTTOM, mid - 6, reel.y + REEL.height + 4, 12, 3);

  const result = { y: reel.y + REEL.height + 14, height: short ? 118 : 126 };
  put.framed([C.RESULT_EDGE, C.RESULT_BACK], x, result.y, inner, result.height);
  put(C.HEADLINE, x + 6, result.y + 6, inner - 12, 18);
  const left = x + (inner - items.length * RESULT.cell) / 2;
  for (let slot = 0; slot < items.length; slot++) { // the others are hidden
    const at = left + slot * RESULT.cell + (RESULT.cell - RESULT.box) / 2;
    const top = result.y + 28;
    const color = worthOf(items[slot].value).color;
    put(C.RESULT_GLOW_START + slot, at, top, RESULT.box, 52, slot === 0 ? color : tint(color, 0.6));
    put(C.RESULT_INNER_START + slot, at + 2, top + 2, RESULT.box - 4, 48);
    put(C.RESULT_ICON_START + slot, at + (RESULT.box - 36) / 2, top + 10, 36, 32);
    put(C.RESULT_VALUE_START + slot, at - 10, top + 53, RESULT.box + 20, 13);
  }
  put(C.TOTAL, x + 6, result.y + result.height - 23, inner - 12, 16);

  const strip = result.y + result.height + (short ? 200 : 8); // no room for it on its side
  put(C.STRIP_TITLE, x, strip, inner, short ? 0 : 18);
  const shown = short ? 0 : STRIP.height;
  put.framed([C.STRIP_EDGE, C.STRIP_BACK], x, strip + 22, inner, shown);
  const cell = (inner - 8) / STRIP.slots;
  for (let slot = 0; slot < STRIP.slots; slot++) {
    const at = x + 4 + slot * cell;
    put(C.STRIP_CELL_START + slot, at + 2, strip + 26, cell - 4, shown && 52);
    put(C.STRIP_ICON_START + slot, at + (cell - 36) / 2, strip + 28, 36, shown && 32);
    put(C.STRIP_LABEL_START + slot, at, strip + 62, cell, shown && 14);
  }
  for (let line = 0; line < 3; line++) put(C.LINE_START + line, x + 10, strip + 30 + line * 16, inner - 20, shown && 14);
  const half = (inner - 6) / 2;
  put.button(AGAIN, x, bottom - 38, half, 38);
  put.button(DONE, x + half + 6, bottom - 38, half, 38);
}

const state = new WeakMap(); // player -> { onAgain, rolling, againLabel, shown (the revealed items) }
const PANEL = createPanel({ groupId: GROUP_ID, title: "", components: C, desktop: { maxWidth: 560, maxHeight: TALL }, tall: () => TALL, build, place });

let api;
let core;
let attached = false;
let sequence = 0;

const { isOpen } = PANEL;

function hide(sender, component, hidden) {
  sender.sendInterfaceDisplayState(uid(component), hidden);
}

/** The result panel: hidden while the reel runs, then filled. */
function showResult(player, result, revealed) {
  const sender = player.getPacketSender();
  const items = revealed ? result.items.slice(0, RESULT.slots) : [];
  sender.sendString(revealed ? result.headline : words("muted", "Rolling..."), uid(C.HEADLINE));
  sender.sendString(revealed && result.total ? result.total : "", uid(C.TOTAL));
  const entry = state.get(player);
  if (entry) entry.shown = items;
  PANEL.layOut(player);
  for (let slot = 0; slot < RESULT.slots; slot++) {
    const item = items[slot];
    for (const start of [C.RESULT_GLOW_START, C.RESULT_INNER_START, C.RESULT_ICON_START, C.RESULT_VALUE_START]) hide(sender, start + slot, !item);
    if (!item) continue;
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
    PANEL.open(player);
  }
  sender.sendString(options.title ?? "", uid(C.TITLE));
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
  PANEL.attach(pluginApi);
  pluginApi.onInterfaceActionButton([uid(C.AGAIN)], clickAgain);
  pluginApi.onInterfaceActionButton([uid(C.DONE)], clickClose);
  // Logging out mid-spin: pay before the logout's save (its tasks, the reveal among them, are cancelled).
  pluginApi.onPlayerLogout(({ player }) => {
    const entry = state.get(player);
    if (entry?.rolling) deliverOnce(entry, player);
  });
}

module.exports = { attach, roll, PANEL, setAgainLabel, worthOf, short, hex, GROUP_ID, SPIN_TICKS, isRolling: (player) => state.get(player)?.rolling === true };
