/**
 * The Armoury (Idle World, custom; the hub menu's "Armoury", ::armoury, ::gear). The top reads how
 * many bosses' gear you have unlocked. Three tabs:
 * - Boss gear: a row a Boss log boss with gear (GearLock.BossMastery.js "gear-locks:summary"): its
 *   first item's icon (a padlock until its first kill, a tick after), the items, and buttons
 *   Teleport (the Boss log's own, "boss-log:teleport") and Items: that boss's items a row each,
 *   locked or unlocked, with Back in the footer;
 * - Minigame gear and Outfits: every item the token stores used to sell and where it comes from
 *   now. One row an item: its icon (a tick when owned), name, where it drops and how often, the
 *   kills made of its monsters (or the outfit's pieces owned), and buttons:
 * - Teleport: the teleport window's destination for it (teleports:open "go <key>"), or for an
 *   outfit the Skilling teleports of its skill;
 * - Idle: straight to the busiest spawn of its monsters (the Slayer teleporter's landing), then
 *   the autopilot fights them ("autopilot:fight"), as idle mode does after a Slayer task moves on.
 * In the progress windows' style, and as tall as an upright phone allows (portraitFill, rowsFor).
 */
const { FLAG_OP1, TYPE_GRAPHIC, TYPE_RECTANGLE, TYPE_TEXT, createWidgetGroup } = require("../../interface/widgetGroup");
const { fit, width } = require("../../interface/textFit");
const { MODAL_HEIGHT_ATTRIBUTE } = require("../../interface/progressWindow");
const Common = require("./Common.GearUnlocks");
const Outfits = require("./Outfits.GearUnlocks");

const GROUP_ID = 30188;
const MAIN_MODAL_UID = (161 << 16) | 16;
const WIDTH = 512;
const HEIGHT = 334;
const TABS = ["Boss gear", "Minigame gear", "Outfits"];
const TAB_WIDTH = 96;
const TAB = { BOSSES: 0, COMBAT: 1, SKILLING: 2 };
const MIN_ROWS = 5;
const MAX_ROWS = 12;
const ROW = { x: 14, y: 62, width: 484, height: 44, gap: 3 };
const ICON = { x: 4, y: 6, width: 36, height: 32 };
const TICK = { x: 26, y: 24, width: 15, height: 15 };
const TEXT_X = 46;
const BUTTON = { width: 62, height: 24, gap: 6 };
/** Text stops short of the two buttons. */
const TEXT_WIDTH = ROW.width - TEXT_X - 2 * (BUTTON.width + BUTTON.gap) - 6;
const FOOTER_SPACE = HEIGHT - (ROW.y + MIN_ROWS * (ROW.height + ROW.gap)) + ROW.gap;
const SUMMARY_WIDTH = ROW.width - 176 - 6;
const BACK = { width: 54, gap: 6 };
/** The header ("Unlocked N / M bosses' gear") right of the tabs. */
const HEADER_X = ROW.x + TABS.length * (TAB_WIDTH + 3);
const HEADER_WIDTH = ROW.x + ROW.width - HEADER_X;
/** The Wilderness level the Idle button still takes you to (the Mage Arena's battle mages). */
const WILDERNESS_LIMIT = 60;
const COLOR = {
  panel: 0x2e2b27, row: 0x3a332b, rowDone: 0x2c3a2a, orange: 0xff981f, gold: 0xffd27a, text: 0xe6d6b0, muted: 0xb8ab94,
  tab: 0x3a352e, tabHover: 0x4c4438, tabActive: 0x5a4a2e, button: 0x5a4a2e, buttonHover: 0x6e5a36, buttonEdge: 0x8a7040,
};
const OWNED = "5fd391";
const rgb15 = (rgb) => (((rgb >> 19) & 31) << 10) | (((rgb >> 11) & 31) << 5) | ((rgb >> 3) & 31);

const C = {
  ROOT: 0, FRAME: 1, SUMMARY: 2, HEADER: 3, BACK: 4, BACK_LABEL: 5, PREV: 6, PREV_LABEL: 7, NEXT: 8, NEXT_LABEL: 9, PAGE: 10,
  SUMMARY_SHORT: 11,
  TAB_START: 20, TAB_LABEL_START: 30, ROWS_START: 40,
};
/** Each row's components, in drawing order (backgrounds first). */
const PART = { ROW: 0, ICON: 1, TICK: 2, NAME: 3, ABOUT: 4, STATUS: 5, EDGE_1: 6, BUTTON_1: 7, LABEL_1: 8, EDGE_2: 9, BUTTON_2: 10, LABEL_2: 11, LOCK: 12 };
const PARTS = 13;
/** The padlock on a locked boss item's icon (cache sprite, as in the Boss log). */
const LOCK_SPRITE = 3014;
const part = (row, which) => C.ROWS_START + row * PARTS + which;
const uid = (component) => (GROUP_ID << 16) | component;

let api;
let core;
const state = new WeakMap(); // player -> { tab, page, rows, boss, bossPage }

const rowY = (index) => ROW.y + index * (ROW.height + ROW.gap);
/** Rows a page holds in a window this tall: 5 at the normal height, more on an upright phone. */
const rowsFor = (height) => Math.max(MIN_ROWS, Math.min(MAX_ROWS,
  Math.floor((Math.max(HEIGHT, Number(height) || HEIGHT) - ROW.y - FOOTER_SPACE + ROW.gap) / (ROW.height + ROW.gap))));
const perPage = (player) => rowsFor(player.getAttribute?.(MODAL_HEIGHT_ATTRIBUTE));
const isOpen = (player) => player.getInterfaceId?.() === GROUP_ID;
const stateOf = (player) => {
  if (!state.has(player)) state.set(player, { tab: 0, page: 0, rows: [], boss: null, bossPage: 0 });
  return state.get(player);
};

const text = (x, y, width, height, overrides = {}) => ({
  type: TYPE_TEXT, rawX: x, rawY: y, rawWidth: width, rawHeight: height, width, height,
  text: "", fontId: 494, textColor: COLOR.text, textShadowed: true, ...overrides,
});
const box = (x, y, width, height, overrides = {}) => ({
  type: TYPE_RECTANGLE, rawX: x, rawY: y, rawWidth: width, rawHeight: height, width, height,
  filled: true, color: COLOR.panel, opacity: 0, ...overrides,
});

function definition() {
  const { widgets, add } = createWidgetGroup(GROUP_ID);
  const root = add(C.ROOT, -1, { rawWidth: 0, rawHeight: 0, widthMode: 1, heightMode: 1, width: WIDTH, height: HEIGHT, xPositionMode: 1, yPositionMode: 1 });
  add(C.FRAME, root, { widthMode: 1, heightMode: 1, width: WIDTH, height: HEIGHT });
  TABS.forEach((label, index) => {
    const x = ROW.x + index * (TAB_WIDTH + 3);
    add(C.TAB_START + index, root, box(x, 34, TAB_WIDTH, 22, { color: COLOR.tab, mouseOverColor: COLOR.tabHover, actions: [`Open ${label}`], flags: FLAG_OP1 }));
    add(C.TAB_LABEL_START + index, root, text(x, 34, TAB_WIDTH, 22, { text: label, fontId: 495, textColor: COLOR.muted, xTextAlignment: 1, yTextAlignment: 1 }));
  });
  add(C.HEADER, root, text(HEADER_X, 34, HEADER_WIDTH, 22, { fontId: 495, textColor: COLOR.gold, xTextAlignment: 2, yTextAlignment: 1 }));
  const tick = core.CacheDefinitions.getSpriteId?.("tick") ?? -1;
  for (let row = 0; row < MAX_ROWS; row++) {
    const y = rowY(row);
    add(part(row, PART.ROW), root, box(ROW.x, y, ROW.width, ROW.height, { color: COLOR.row }));
    add(part(row, PART.ICON), root, {
      type: TYPE_GRAPHIC, rawX: ROW.x + ICON.x, rawY: y + ICON.y, rawWidth: ICON.width, rawHeight: ICON.height, width: ICON.width, height: ICON.height, itemQuantityMode: 2,
    });
    add(part(row, PART.TICK), root, {
      type: TYPE_GRAPHIC, rawX: ROW.x + TICK.x, rawY: y + TICK.y, rawWidth: TICK.width, rawHeight: TICK.height, width: TICK.width, height: TICK.height, spriteId: tick,
    });
    add(part(row, PART.LOCK), root, {
      type: TYPE_GRAPHIC, rawX: ROW.x + TICK.x, rawY: y + TICK.y - 2, rawWidth: 13, rawHeight: 17, width: 13, height: 17, spriteId: LOCK_SPRITE,
    });
    add(part(row, PART.NAME), root, text(ROW.x + TEXT_X, y + 1, TEXT_WIDTH, 15, { fontId: 495, textColor: COLOR.orange }));
    add(part(row, PART.ABOUT), root, text(ROW.x + TEXT_X, y + 15, TEXT_WIDTH, 14, { textColor: COLOR.muted }));
    add(part(row, PART.STATUS), root, text(ROW.x + TEXT_X, y + 28, TEXT_WIDTH, 14, { textColor: COLOR.gold }));
    [[PART.EDGE_1, PART.BUTTON_1, PART.LABEL_1], [PART.EDGE_2, PART.BUTTON_2, PART.LABEL_2]].forEach(([edge, button, label], index) => {
      const bx = ROW.x + ROW.width - (2 - index) * (BUTTON.width + BUTTON.gap);
      const by = y + Math.floor((ROW.height - BUTTON.height) / 2);
      add(part(row, edge), root, box(bx, by, BUTTON.width, BUTTON.height, { color: COLOR.buttonEdge }));
      add(part(row, button), root, box(bx + 1, by + 1, BUTTON.width - 2, BUTTON.height - 2, { color: COLOR.button, mouseOverColor: COLOR.buttonHover, actions: ["Select"], flags: FLAG_OP1 }));
      add(part(row, label), root, text(bx, by, BUTTON.width, BUTTON.height, { textColor: COLOR.orange, xTextAlignment: 1, yTextAlignment: 1 }));
    });
  }
  // The footer hangs from the bottom (y mode 2), so a taller window keeps it there.
  const fy = HEIGHT - 298 - 24;
  const bottom = { yPositionMode: 2 };
  add(C.SUMMARY, root, text(ROW.x, fy, SUMMARY_WIDTH, 24, { textColor: COLOR.gold, yTextAlignment: 1, ...bottom }));
  // A boss's items: Back, then the summary beside it.
  add(C.BACK, root, box(ROW.x, fy, BACK.width, 24, { color: COLOR.button, mouseOverColor: COLOR.buttonHover, actions: ["Back"], flags: FLAG_OP1, ...bottom }));
  add(C.BACK_LABEL, root, text(ROW.x, fy, BACK.width, 24, { text: "Back", textColor: COLOR.orange, xTextAlignment: 1, yTextAlignment: 1, ...bottom }));
  add(C.SUMMARY_SHORT, root, text(ROW.x + BACK.width + BACK.gap, fy, SUMMARY_WIDTH - BACK.width - BACK.gap, 24, { textColor: COLOR.gold, yTextAlignment: 1, ...bottom }));
  add(C.PREV, root, box(ROW.x + ROW.width - 176, fy, 54, 24, { color: COLOR.button, mouseOverColor: COLOR.buttonHover, actions: ["Previous page"], flags: FLAG_OP1, ...bottom }));
  add(C.PREV_LABEL, root, text(ROW.x + ROW.width - 176, fy, 54, 24, { text: "Prev", textColor: COLOR.orange, xTextAlignment: 1, yTextAlignment: 1, ...bottom }));
  add(C.PAGE, root, text(ROW.x + ROW.width - 122, fy, 68, 24, { textColor: COLOR.muted, xTextAlignment: 1, yTextAlignment: 1, ...bottom }));
  add(C.NEXT, root, box(ROW.x + ROW.width - 54, fy, 54, 24, { color: COLOR.button, mouseOverColor: COLOR.buttonHover, actions: ["Next page"], flags: FLAG_OP1, ...bottom }));
  add(C.NEXT_LABEL, root, text(ROW.x + ROW.width - 54, fy, 54, 24, { text: "Next", textColor: COLOR.orange, xTextAlignment: 1, yTextAlignment: 1, ...bottom }));
  // portraitFill: the client may make this window taller on a phone held upright.
  return { groupId: GROUP_ID, widgets, portraitFill: true };
}

// ---------------------------------------------------------------- rows

const article = (name) => (/^[aeiou]/i.test(name) ? "an" : "a");

function combatRows(player) {
  const tally = Common.kills(player);
  return Common.combatEntries().map((entry) => {
    const from = Common.source(entry.source);
    const owned = Common.owns(player, entry.item);
    const locked = entry.requires && !Common.owns(player, entry.requires);
    const status = [];
    if (owned) status.push(`<col=${OWNED}>Owned</col>`);
    else if (locked) status.push(`Drops once you own ${article(entry.requires)} ${entry.requires}`);
    if (!from?.native) status.push(`Kills: ${Common.fmt(tally[entry.source])}`);
    return {
      itemId: entry.id, owned,
      name: entry.item,
      about: `Drops from ${from?.short ?? from?.label ?? "monsters"} (1/${Common.fmt(entry.chance)})`,
      status: status.join("  -  "),
      buttons: [
        entry.teleport ? { label: "Teleport", act: (who) => teleportTo(who, entry.teleport) } : null,
        from?.spot ? { label: "Idle", act: (who) => idleAt(who, from) } : null,
      ],
    };
  });
}

function skillingRows(player) {
  const rows = [];
  for (const outfit of Common.outfitEntries()) {
    const [have, total] = Outfits.progress(player, outfit);
    const next = Outfits.nextPiece(player, outfit);
    for (const piece of outfit.pieces) {
      const owned = Common.owns(player, piece.name);
      const status = [`${outfit.name}: ${have} / ${total} pieces`];
      if (owned) status.unshift(`<col=${OWNED}>Owned</col>`);
      else if (next === piece) status.push("found next");
      rows.push({
        itemId: piece.id, owned,
        name: piece.name,
        about: `${outfit.skill}: about one piece every 2-3 hours`,
        status: status.join("  -  "),
        buttons: [{ label: "Teleport", act: (who) => skillTeleports(who, outfit.skill) }, null],
      });
    }
  }
  return rows;
}

const ask = (name, request) => {
  api.emitCustomEvent(name, request);
  return request;
};
const itemName = (id) => core.ItemDefinition.forId(Number(id))?.getName?.() ?? `item ${id}`;
const plural = (count, word) => `${count} ${word}${count === 1 ? "" : "s"}`;
/** Every Boss log boss with gear: [{ boss, display, items, beaten }], beaten, total. */
const bossSummary = (player) => ask("gear-locks:summary", { player, bosses: [], beaten: 0, total: 0 });

/** Names in a line as wide as the row's text, then "and N more". */
function nameList(names, maxWidth) {
  for (let shown = names.length; shown > 0; shown--) {
    const rest = names.length - shown;
    const line = names.slice(0, shown).join(", ") + (rest ? ` and ${rest} more` : "");
    if (width(line) <= maxWidth) return line;
  }
  return plural(names.length, "item");
}

function bossRows(player) {
  return bossSummary(player).bosses.map(({ boss, display, items, beaten }) => ({
    itemId: items[0], owned: beaten, locked: !beaten,
    name: display,
    about: nameList(items.map(itemName), TEXT_WIDTH),
    status: beaten
      ? `<col=${OWNED}>Unlocked</col>  -  ${plural(items.length, "item")}`
      : `Locked until your first kill  -  ${plural(items.length, "item")}`,
    buttons: [
      { label: "Teleport", act: (who) => bossTeleport(who, boss) },
      { label: "Items", act: (who) => showBoss(who, boss) },
    ],
  }));
}

/** One boss's items, a row each: locked until any boss that unlocks it is beaten. */
function itemRows(player, boss) {
  const { items = [], display = boss } = ask("gear-locks:boss", { player, boss, items: [] });
  return items.map((itemId) => {
    const name = itemName(itemId);
    const lock = ask("gear-locks:is-locked", { player, itemId, locked: false, boss: null });
    const owned = Common.owns(player, name);
    return {
      itemId, owned: !lock.locked, locked: lock.locked,
      name,
      about: lock.locked ? `Locked until you defeat ${display} once` : "Unlocked: yours to wear",
      status: [lock.locked ? "Locked" : `<col=${OWNED}>Unlocked</col>`, owned ? "Owned" : "Not owned"].join("  -  "),
      buttons: [{ label: "Teleport", act: (who) => bossTeleport(who, boss) }, null],
    };
  });
}

function rowsOf(player, st) {
  if (st.tab === TAB.BOSSES) return st.boss ? itemRows(player, st.boss) : bossRows(player);
  return st.tab === TAB.COMBAT ? combatRows(player) : skillingRows(player);
}

function summary(player, st, rows) {
  const owned = rows.filter((row) => row.owned).length;
  if (st.tab === TAB.BOSSES) {
    if (st.boss) return `${ask("gear-locks:boss", { player, boss: st.boss }).display ?? st.boss}: ${owned} of ${plural(rows.length, "item")} unlocked`;
    return "Defeat a boss once to wear its gear";
  }
  return st.tab === TAB.COMBAT
    ? `${owned} of ${rows.length} owned  -  rare drops from the monsters listed`
    : `${owned} of ${rows.length} pieces  -  found while you train, away too`;
}

const header = (player) => {
  const { beaten, total } = bossSummary(player);
  return `Unlocked ${beaten} / ${total} bosses' gear`;
};

// ---------------------------------------------------------------- drawing

function draw(player) {
  if (!isOpen(player)) return;
  const sender = player.getPacketSender();
  const st = stateOf(player);
  const list = rowsOf(player, st);
  const rows = perPage(player);
  const pages = Math.max(1, Math.ceil(list.length / rows));
  st.page = Math.max(0, Math.min(st.page, pages - 1));
  st.rows = list.slice(st.page * rows, st.page * rows + rows);
  TABS.forEach((label, index) => {
    sender.sendInterfaceColour(uid(C.TAB_START + index), rgb15(index === st.tab ? COLOR.tabActive : COLOR.tab));
    sender.sendString(index === st.tab ? `<col=ff981f>${label}</col>` : label, uid(C.TAB_LABEL_START + index));
  });
  sender.sendString(`${st.page + 1} / ${pages}`, uid(C.PAGE));
  const inBoss = st.tab === TAB.BOSSES && Boolean(st.boss);
  for (const which of [C.BACK, C.BACK_LABEL, C.SUMMARY_SHORT]) sender.sendInterfaceDisplayState(uid(which), !inBoss);
  sender.sendInterfaceDisplayState(uid(C.SUMMARY), inBoss);
  const line = summary(player, st, list);
  if (inBoss) sender.sendString(fit(line, SUMMARY_WIDTH - BACK.width - BACK.gap), uid(C.SUMMARY_SHORT));
  else sender.sendString(fit(line, SUMMARY_WIDTH), uid(C.SUMMARY));
  sender.sendString(fit(header(player), HEADER_WIDTH, 495), uid(C.HEADER));
  for (let row = 0; row < MAX_ROWS; row++) {
    const entry = st.rows[row];
    for (const which of [PART.ROW, PART.ICON, PART.NAME, PART.ABOUT, PART.STATUS]) sender.sendInterfaceDisplayState(uid(part(row, which)), !entry);
    sender.sendInterfaceDisplayState(uid(part(row, PART.TICK)), !entry?.owned);
    sender.sendInterfaceDisplayState(uid(part(row, PART.LOCK)), !entry?.locked);
    [[PART.EDGE_1, PART.BUTTON_1, PART.LABEL_1], [PART.EDGE_2, PART.BUTTON_2, PART.LABEL_2]].forEach(([edge, button, label], index) => {
      const shown = entry?.buttons?.[index];
      for (const which of [edge, button, label]) sender.sendInterfaceDisplayState(uid(part(row, which)), !shown);
      if (shown) sender.sendString(shown.label, uid(part(row, label)));
    });
    if (!entry) {
      sender.clearItemOnInterface(uid(part(row, PART.ICON)));
      continue;
    }
    if (Number.isInteger(entry.itemId)) sender.sendItemOnInterfaces(uid(part(row, PART.ICON)), entry.itemId, 1);
    else sender.clearItemOnInterface(uid(part(row, PART.ICON)));
    sender.sendInterfaceColour(uid(part(row, PART.ROW)), rgb15(entry.owned ? COLOR.rowDone : COLOR.row));
    sender.sendString(fit(entry.name, TEXT_WIDTH, 495), uid(part(row, PART.NAME)));
    sender.sendString(fit(entry.about, TEXT_WIDTH, 494), uid(part(row, PART.ABOUT)));
    sender.sendString(fit(entry.status, TEXT_WIDTH, 494), uid(part(row, PART.STATUS)));
  }
}

function open({ player, tab = null }) {
  if (!player) return;
  const st = stateOf(player);
  if (Number.isInteger(tab)) {
    st.tab = tab;
    st.page = 0;
    st.boss = null;
  }
  player.setInterfaceId(GROUP_ID);
  player.getPacketSender().sendSubInterface(MAIN_MODAL_UID, GROUP_ID, 0, {
    postScripts: [{ scriptId: 227, args: [uid(C.FRAME), "Armoury"] }],
  });
  draw(player);
}

// ---------------------------------------------------------------- buttons

function close(player) {
  player.getPacketSender().closeInterface?.(GROUP_ID);
}

/** The teleport window's own teleport to that destination. */
function teleportTo(player, key) {
  close(player);
  api.emitCustomEvent("teleports:open", { player, parts: ["teleports", "go", key] });
}

/** The Boss log's teleport to that boss (a readied trial is dropped). */
function bossTeleport(player, boss) {
  close(player);
  ask("boss-log:teleport", { player, boss, found: false });
}

/** A boss's items, a row each; Back returns to the bosses on the page you were on. */
function showBoss(player, boss) {
  const st = stateOf(player);
  st.bossPage = st.page;
  st.boss = boss;
  st.page = 0;
  draw(player);
}

function clickBack({ player }) {
  if (!isOpen(player)) return false;
  const st = stateOf(player);
  if (st.boss) {
    st.boss = null;
    st.page = st.bossPage;
    draw(player);
  }
  return true;
}

/** The teleport window's Skilling tab, that skill's spots. */
function skillTeleports(player, skill) {
  close(player);
  api.emitCustomEvent("teleports:open", { player, tab: "skilling", skill });
}

/** Lands by the busiest spawn of the source's monsters, then the autopilot fights them. */
function idleAt(player, from) {
  const { spot } = from;
  const Teleporter = require("../../slayerteleporter/SlayerTeleporter.plugin")._test;
  const destination = Teleporter.landingTile(new core.Location(spot.x, spot.y, spot.z));
  close(player);
  if (!core.TeleportHandler.checkReqs(player, destination, WILDERNESS_LIMIT)) return;
  const fight = () => {
    api.emitCustomEvent("autopilot:fight", { player, npcId: spot.npcId });
    player.sendMessage(`<col=2f8f2f>Armoury: fighting ${from.short ?? from.label}.</col>`);
  };
  core.TeleportHandler.confirm(player, destination, () => core.TeleportHandler.teleport(player, destination, core.TeleportType.NORMAL, false, fight), WILDERNESS_LIMIT);
}

function clickTab({ player, buttonId }) {
  if (!isOpen(player)) return false;
  const st = stateOf(player);
  st.tab = TABS.findIndex((_, index) => uid(C.TAB_START + index) === buttonId);
  st.page = 0;
  st.boss = null;
  draw(player);
  return true;
}

function clickPage(step) {
  return ({ player }) => {
    if (!isOpen(player)) return false;
    stateOf(player).page += step;
    draw(player);
    return true;
  };
}

const BUTTON_UIDS = Array.from({ length: MAX_ROWS }, (_, row) => [uid(part(row, PART.BUTTON_1)), uid(part(row, PART.BUTTON_2))]);

function clickButton({ player, buttonId }) {
  if (!isOpen(player)) return false;
  const row = BUTTON_UIDS.findIndex((pair) => pair.includes(buttonId));
  const index = BUTTON_UIDS[row]?.indexOf(buttonId) ?? -1;
  const button = stateOf(player).rows[row]?.buttons?.[index];
  if (button) button.act(player);
  return true;
}

function attach(pluginApi) {
  api = pluginApi;
  core = pluginApi.core;
  pluginApi.registerCustomInterface(definition());
  pluginApi.onInterfaceActionButton(TABS.map((_, index) => uid(C.TAB_START + index)), clickTab);
  pluginApi.onInterfaceActionButton([uid(C.PREV)], clickPage(-1));
  pluginApi.onInterfaceActionButton([uid(C.BACK)], clickBack);
  pluginApi.onInterfaceActionButton([uid(C.NEXT)], clickPage(1));
  pluginApi.onInterfaceActionButton(BUTTON_UIDS.flat(), clickButton);
}

module.exports = {
  attach, open, draw, combatRows, skillingRows, bossRows, itemRows, header, rowsFor, idleAt, teleportTo, GROUP_ID, TEXT_WIDTH, TABS, TAB_WIDTH, HEADER_WIDTH,
  _test: { definition, showBoss, clickBack, stateOf },
};
