/**
 * The Sacrifice window (custom, in the style of the other custom windows): altar rank, lifetime
 * favour and balance on top, then five tabs.
 * - Altar: the item picked (used on the altar druid, or tapped in the grid of inventory items the
 *   altar takes), what it's worth, Offer / Offer all / Auto-offer. Offering plays the altar's
 *   flame burst and counts the favour up.
 * - Boons: a page per rank group (open or locked), a row per boon: Buy, Refund (once a week), and
 *   Choose for the patron boons.
 * - Auto-offer: the ticked items (idle drops of them go straight to the altar). Tap to untick.
 * - Tray: swept items and the hours before they burn. Tap to take one back.
 * - Souls: your souls per boss; tap a boss for its soul shop, tap a unique to buy it.
 */
const { FLAG_OP1, FLAG_OP2, TYPE_GRAPHIC, TYPE_RECTANGLE, TYPE_TEXT, createWidgetGroup } = require("../../interface/widgetGroup");
const Favour = require("./Favour.Sacrifice");
const Hunt = require("./Hunt.Sacrifice");
const Souls = require("./Souls.Sacrifice");

const GROUP_ID = 30043;
const MAIN_MODAL_UID = (161 << 16) | 16;
const WIDTH = 512;
const HEIGHT = 334;
const TABS = ["Altar", "Boons", "Auto-offer", "Tray", "Souls"];
const ROWS = 5;
const GRID = 28;
const COLOR = {
  panel: 0x2e2b27, back: 0x24211e, cellEdge: 0x7a6030, orange: 0xff981f, gold: 0xffd27a,
  text: 0xe6d6b0, muted: 0xb8ab94, green: 0x3c9a3c, locked: 0x5a2626,
  button: 0x5a4a2e, buttonHover: 0x6e5a36, buttonEdge: 0x8a7040, row: 0x3a332b, rowHover: 0x463d33, tabOn: 0x7a6030,
};

const C = {
  ROOT: 0, FRAME: 1, HEADER_LEFT: 2, HEADER_RIGHT: 3, STATUS: 4,
  PREV: 5, PREV_LABEL: 6, NEXT: 7, NEXT_LABEL: 8, PAGE: 9,
  TAB_START: 10, TAB_LABEL_START: 20,
  // Altar
  A_LAYER: 30, A_SLOT_EDGE: 31, A_SLOT: 32, A_ICON: 33, A_NAME: 34, A_INFO: 35, A_COUNT: 36,
  A_OFFER: 37, A_OFFER_LABEL: 38, A_ALL: 39, A_ALL_LABEL: 40, A_AUTO: 41, A_AUTO_LABEL: 42, A_GRID_BACK: 43, A_GRID_NOTE: 44,
  A_GRID_START: 50, // GRID
  // Rows (every other tab)
  R_LAYER: 100, R_BOX_START: 110, R_ICON_START: 120, R_TITLE_START: 130, R_SUB_START: 140, R_RIGHT_START: 150, R_HIT_START: 160,
};
const uid = (component) => (GROUP_ID << 16) | component;
const rgb15 = (rgb) => (((rgb >> 19) & 31) << 10) | (((rgb >> 11) & 31) << 5) | ((rgb >> 3) & 31);

const text = (x, y, width, height, overrides = {}) => ({
  type: TYPE_TEXT, rawX: x, rawY: y, rawWidth: width, rawHeight: height, width, height,
  text: "", fontId: 494, textColor: COLOR.text, textShadowed: true, ...overrides,
});
const box = (x, y, width, height, overrides = {}) => ({
  type: TYPE_RECTANGLE, rawX: x, rawY: y, rawWidth: width, rawHeight: height, width, height,
  filled: true, color: COLOR.panel, opacity: 0, ...overrides,
});
const icon = (x, y, overrides = {}) => ({ type: TYPE_GRAPHIC, rawX: x, rawY: y, rawWidth: 36, rawHeight: 32, width: 36, height: 32, itemQuantityMode: 0, ...overrides });
const screen = () => ({ rawX: 0, rawY: 0, rawWidth: WIDTH, rawHeight: HEIGHT, width: WIDTH, height: HEIGHT });

function button(add, parent, ids, x, y, width, height, caption) {
  add(ids[0], parent, box(x, y, width, height, { color: COLOR.button, mouseOverColor: COLOR.buttonHover, actions: [caption], flags: FLAG_OP1 }));
  add(ids[1], parent, text(x, y, width, height, { text: caption, textColor: COLOR.orange, xTextAlignment: 1, yTextAlignment: 1 }));
}

const ROW = { x: 16, y: 72, width: 480, height: 44, gap: 2 };
const rowY = (index) => ROW.y + index * (ROW.height + ROW.gap);
const gridX = (slot) => 220 + (slot % 7) * 40;
const gridY = (slot) => 104 + Math.floor(slot / 7) * 36;

function definition() {
  const { widgets, add } = createWidgetGroup(GROUP_ID);
  const root = add(C.ROOT, -1, { rawWidth: 0, rawHeight: 0, widthMode: 1, heightMode: 1, width: WIDTH, height: HEIGHT, xPositionMode: 1, yPositionMode: 1 });
  add(C.FRAME, root, { widthMode: 1, heightMode: 1, width: WIDTH, height: HEIGHT });
  add(C.HEADER_LEFT, root, text(16, 28, 240, 16, { fontId: 495, textColor: COLOR.orange, yTextAlignment: 1 }));
  add(C.HEADER_RIGHT, root, text(256, 28, 240, 16, { textColor: COLOR.gold, xTextAlignment: 2, yTextAlignment: 1 }));
  TABS.forEach((name, index) => {
    const x = 16 + index * 97;
    add(C.TAB_START + index, root, box(x, 48, 91, 20, { color: COLOR.button, mouseOverColor: COLOR.buttonHover, actions: [name], flags: FLAG_OP1 }));
    add(C.TAB_LABEL_START + index, root, text(x, 48, 91, 20, { text: name, textColor: COLOR.orange, xTextAlignment: 1, yTextAlignment: 1 }));
  });
  add(C.STATUS, root, text(16, 304, 300, 24, { textColor: COLOR.muted, yTextAlignment: 1 }));
  add(C.PREV, root, box(330, 304, 50, 22, { color: COLOR.button, mouseOverColor: COLOR.buttonHover, actions: ["Previous"], flags: FLAG_OP1 }));
  add(C.PREV_LABEL, root, text(330, 304, 50, 22, { text: "Prev", textColor: COLOR.orange, xTextAlignment: 1, yTextAlignment: 1 }));
  add(C.PAGE, root, text(380, 304, 66, 22, { textColor: COLOR.muted, xTextAlignment: 1, yTextAlignment: 1 }));
  add(C.NEXT, root, box(446, 304, 50, 22, { color: COLOR.button, mouseOverColor: COLOR.buttonHover, actions: ["Next"], flags: FLAG_OP1 }));
  add(C.NEXT_LABEL, root, text(446, 304, 50, 22, { text: "Next", textColor: COLOR.orange, xTextAlignment: 1, yTextAlignment: 1 }));

  const a = add(C.A_LAYER, root, screen());
  add(C.A_SLOT_EDGE, a, box(80, 76, 60, 52, { color: COLOR.cellEdge }));
  add(C.A_SLOT, a, box(81, 77, 58, 50, { color: COLOR.back }));
  add(C.A_ICON, a, icon(92, 86));
  add(C.A_COUNT, a, text(16, 132, 188, 20, { fontId: 496, textColor: COLOR.gold, xTextAlignment: 1, yTextAlignment: 1 }));
  add(C.A_NAME, a, text(16, 154, 188, 18, { fontId: 495, textColor: COLOR.orange, xTextAlignment: 1, yTextAlignment: 1 }));
  add(C.A_INFO, a, text(16, 174, 188, 60, { textColor: COLOR.text, xTextAlignment: 1 }));
  button(add, a, [C.A_OFFER, C.A_OFFER_LABEL], 16, 240, 90, 24, "Offer");
  button(add, a, [C.A_ALL, C.A_ALL_LABEL], 114, 240, 90, 24, "Offer all");
  button(add, a, [C.A_AUTO, C.A_AUTO_LABEL], 16, 270, 188, 24, "Auto-offer");
  add(C.A_GRID_NOTE, a, text(216, 74, 284, 28, { textColor: COLOR.muted, xTextAlignment: 1, yTextAlignment: 1 }));
  add(C.A_GRID_BACK, a, box(216, 102, 284, 196, { color: COLOR.back }));
  for (let slot = 0; slot < GRID; slot++) add(C.A_GRID_START + slot, a, icon(gridX(slot), gridY(slot), { actions: ["Select"], flags: FLAG_OP1 }));

  const r = add(C.R_LAYER, root, { ...screen(), hidden: true, isHidden: true });
  for (let row = 0; row < ROWS; row++) {
    const y = rowY(row);
    add(C.R_BOX_START + row, r, box(ROW.x, y, ROW.width, ROW.height, { color: COLOR.row, mouseOverColor: COLOR.rowHover }));
    add(C.R_ICON_START + row, r, icon(ROW.x + 4, y + 6));
    add(C.R_TITLE_START + row, r, text(ROW.x + 46, y + 2, 290, 16, { fontId: 495, textColor: COLOR.orange }));
    add(C.R_SUB_START + row, r, text(ROW.x + 46, y + 18, 330, 26, { textColor: COLOR.text }));
    add(C.R_RIGHT_START + row, r, text(ROW.x + ROW.width - 150, y + 2, 144, 40, { textColor: COLOR.gold, xTextAlignment: 2 }));
    add(C.R_HIT_START + row, r, text(ROW.x, y, ROW.width, ROW.height, { actions: ["Select"], flags: FLAG_OP1 | FLAG_OP2 }));
  }
  return { groupId: GROUP_ID, widgets };
}

let api;
let core;
const state = new WeakMap(); // player -> { tab, page, offer: { slot, id } | null, boss: name | null, rows: [] }
const isOpen = (player) => player.getInterfaceId?.() === GROUP_ID;
const fmt = Favour.fmt;
const stateOf = (player) => {
  if (!state.has(player)) state.set(player, { tab: 0, page: 0, offer: null, boss: null, rows: [], grid: [] });
  return state.get(player);
};
const hours = (ms) => (ms >= 3_600_000 ? `${Math.ceil(ms / 3_600_000)}h` : `${Math.max(1, Math.ceil(ms / 60_000))}m`);

function header(player) {
  const sender = player.getPacketSender();
  const rank = Favour.rank(player);
  const next = Favour.nextRankAt(player);
  sender.sendString(next === null ? `Altar rank ${rank} (the highest)` : `Altar rank ${rank}  <col=b8ab94>(rank ${rank + 1} at ${fmt(next)})</col>`, uid(C.HEADER_LEFT));
  sender.sendString(`Balance ${fmt(Favour.balance(player))}  -  Lifetime ${fmt(Favour.lifetime(player))}`, uid(C.HEADER_RIGHT));
}

function setStatus(player, line) {
  player.getPacketSender().sendString(line ?? "", uid(C.STATUS));
}

function pager(player, page, pages) {
  const sender = player.getPacketSender();
  const show = pages > 1;
  for (const component of [C.PREV, C.PREV_LABEL, C.NEXT, C.NEXT_LABEL, C.PAGE]) sender.sendInterfaceDisplayState(uid(component), !show);
  sender.sendString(`${page + 1} / ${pages}`, uid(C.PAGE));
}

// ---------------------------------------------------------------- Altar tab

function currentOffer(player) {
  const offer = stateOf(player).offer;
  if (!offer) return null;
  const item = player.getInventory().getItems()[offer.slot];
  return item && item.getId() === offer.id ? { slot: offer.slot, id: offer.id, amount: item.getAmount() } : null;
}

function drawAltar(player) {
  const sender = player.getPacketSender();
  const st = stateOf(player);
  const offer = currentOffer(player);
  const stacks = Favour.inventoryOffer(player);
  st.grid = stacks.slice(0, GRID);
  for (let slot = 0; slot < GRID; slot++) {
    const stack = st.grid[slot];
    if (stack) sender.sendItemOnInterfaces(uid(C.A_GRID_START + slot), stack.id, stack.amount);
    else sender.clearItemOnInterface(uid(C.A_GRID_START + slot));
  }
  sender.sendString(stacks.length ? "Items the altar takes. Tap one to pick it." : "Nothing in your inventory is fit for the altar.", uid(C.A_GRID_NOTE));
  if (offer) {
    const why = Favour.refusal(offer.id);
    sender.sendItemOnInterfaces(uid(C.A_ICON), offer.id, offer.amount);
    sender.sendString(Favour.nameOf(offer.id), uid(C.A_NAME));
    if (why) sender.sendString(why, uid(C.A_INFO));
    else {
      const worth = Favour.favourFor(player, offer.id, offer.amount);
      const notes = [worth.first ? "First offering: +50%" : `Offered before: ${fmt(Favour.offeredCount(player, offer.id))}`];
      if (worth.bulked) notes.push("Bulk Rites: +20%");
      const ticked = Favour.autoOfferList(player).includes(Favour.baseIdOf(offer.id));
      sender.sendString(`x${fmt(offer.amount)} for <col=ffd27a>${fmt(worth.total)} favour</col><br>${notes.join("<br>")}${ticked ? "<br>On your auto-offer list" : ""}`, uid(C.A_INFO));
    }
  } else {
    sender.clearItemOnInterface(uid(C.A_ICON));
    sender.sendString("Pick an item", uid(C.A_NAME));
    sender.sendString("Gear and unique drops worth 50k or more. 1 favour per 1,000 coins.", uid(C.A_INFO));
  }
  const total = stacks.reduce((sum, stack) => sum + stack.favour, 0);
  setStatus(player, total > 0 ? `Offer all: ${fmt(total)} favour for ${stacks.length} item${stacks.length === 1 ? "" : "s"}.` : "Use an item on the altar druid, or tap one here.");
  pager(player, 0, 1);
}

/** The flame burst and the favour counting up, a tick at a time. */
function celebrate(player, gained) {
  const sender = player.getPacketSender();
  const seq = core.CacheDefinitions.getSeqId?.("human_bone_sacrifice");
  const flame = core.CacheDefinitions.getSpotanimId?.("poh_bone_sacrifice");
  if (Number.isInteger(seq)) player.performAnimation(new core.Animation(seq));
  if (Number.isInteger(flame)) player.performGraphic(new core.Graphic(flame));
  const steps = 6;
  let step = 0;
  const task = new core.Task(1, player.getIndex(), false);
  task.execute = () => {
    step += 1;
    if (!isOpen(player) || step > steps) {
      task.stop();
      return;
    }
    sender.sendString(`+${fmt((gained * step) / steps)} favour`, uid(C.A_COUNT));
    if (step === steps) header(player);
  };
  api.getTaskManager().submit(task);
}

function offer(player, stacks) {
  if (!stacks.length) {
    player.sendMessage("There's nothing the altar would take.");
    return;
  }
  const result = Favour.offerFromInventory(player, stacks);
  stateOf(player).offer = null;
  draw(player);
  if (result.favour > 0) celebrate(player, result.favour);
}

function clickOffer(player) {
  const picked = currentOffer(player);
  if (!picked) {
    player.sendMessage("Pick an item first: tap one, or use it on the altar druid.");
    return;
  }
  const why = Favour.refusal(picked.id);
  if (why) {
    player.sendMessage(why);
    return;
  }
  offer(player, Favour.inventoryOffer(player).filter((stack) => stack.slot === picked.slot));
}

function clickOfferAll(player) {
  const stacks = Favour.inventoryOffer(player);
  const total = stacks.reduce((sum, stack) => sum + stack.favour, 0);
  if (!stacks.length) {
    player.sendMessage("Nothing in your inventory is fit for the altar.");
    return;
  }
  api.sendMultiChatboxPrompt(player, `Offer ${stacks.length} item${stacks.length === 1 ? "" : "s"} for ${fmt(total)} favour?`,
    "Yes, offer them.", () => { open(player, 0); offer(player, Favour.inventoryOffer(player)); },
    "No.", () => open(player, 0));
}

function clickAutoOffer(player) {
  const picked = currentOffer(player);
  if (!picked) {
    stateOf(player).tab = 2;
    draw(player);
    return;
  }
  const why = Favour.toggleAutoOffer(player, picked.id);
  player.sendMessage(why ?? (Favour.autoOfferList(player).includes(Favour.baseIdOf(picked.id))
    ? `${Favour.nameOf(picked.id)} is on your auto-offer list: idle drops of it go straight to the altar.`
    : `${Favour.nameOf(picked.id)} is off your auto-offer list.`));
  draw(player);
}

// ---------------------------------------------------------------- Row tabs

const GROUPS = Favour.DATA.groups;

function boonRows(player, page) {
  const group = GROUPS[page];
  const open = Favour.rank(player) >= group.rank;
  const rows = [{
    title: `Rank ${group.rank}: ${group.name}`, sub: open ? "Open: buy these in any order." : `Locked: opens at altar rank ${group.rank} (${group.about}).`,
    right: open ? "<col=3c9a3c>Open</col>" : "<col=ff5050>Locked</col>", icon: 22124, color: open ? COLOR.green : COLOR.locked,
  }];
  for (const boon of Favour.BOONS.filter((entry) => entry.rank === group.rank)) {
    const at = Favour.level(player, boon.key);
    const max = boon.levels;
    let right;
    if (boon.free) right = at > 0 ? "<col=3c9a3c>Open</col>" : "Free at rank 15";
    else if (at >= max) right = `<col=3c9a3c>Owned${max > 1 ? ` ${at}/${max}` : ""}</col>`;
    else right = `${fmt(boon.costs[at])} favour${max > 1 ? `<br><col=b8ab94>level ${at + 1}/${max}</col>` : ""}`;
    let sub = boon.short;
    if (boon.key === "patron-boss" || boon.key === "second-patron") {
      const slot = boon.key === "patron-boss" ? 0 : 1;
      const chosen = Hunt.patrons(player)[slot];
      if (at > 0) sub = chosen ? `Patron: ${chosen}. Tap Choose to change.` : "No patron yet: tap Choose.";
    }
    if (boon.key === "golden-hour" && at > 0) sub = Hunt.goldenActive(player) ? `Running: ${hours(Hunt.goldenLeftMs(player))} of play left today.` : "Used up today. Back tomorrow.";
    if (boon.key === "ghost-raid" && at > 0) sub = GhostRaid()?.readyLine?.(player) ?? sub;
    const actions = [];
    if (!boon.free && at < max) actions.push("Buy");
    if (!boon.free && at > 0) actions.push("Refund");
    if ((boon.key === "patron-boss" || boon.key === "second-patron") && at > 0) actions.unshift("Choose");
    if (boon.key === "ghost-raid" && at > 0) actions.unshift("Start");
    rows.push({ title: boon.name, sub, right, icon: boon.icon, color: at > 0 ? COLOR.green : null, actions, boon: boon.key });
  }
  return rows;
}

function autoRows(player) {
  const list = Favour.autoOfferList(player);
  const rows = list.map((id) => ({ title: Favour.nameOf(id), sub: `${fmt(Favour.geValue(id) / Favour.DATA.coinsPerFavour)} favour each`, right: "", icon: id, actions: ["Remove"], itemId: id }));
  return { rows, note: `${list.length} / ${Favour.autoOfferSlots(player)} slots. Pick an item on the Altar tab, then Auto-offer.` };
}

function trayRows(player) {
  const now = Date.now();
  const rows = Favour.tray(player).map((entry, index) => ({
    title: `${entry.amount > 1 ? `${fmt(entry.amount)} x ` : ""}${Favour.nameOf(entry.id)}`,
    sub: `Burns in ${hours(Favour.trayLeftMs(entry, now))} for ${fmt(Favour.favourFor(player, entry.id, entry.amount).total)} favour`,
    right: "", icon: entry.id, amount: entry.amount, actions: ["Take back"], trayIndex: index,
  }));
  const note = Favour.has(player, "sweep") ? "Swept items wait here 24 hours, then burn. Tap one to take it back." : "Sweep (rank 1) puts cheap gear drops here.";
  return { rows, note };
}

function soulRows(player) {
  const st = stateOf(player);
  const souls = Souls.souls(player);
  if (st.boss && souls[st.boss]) {
    const entry = souls[st.boss];
    const rows = [{ title: `${st.boss}: ${fmt(entry.count)} souls`, sub: "Each unique costs 3x its drop rate in souls.", right: "Back", icon: 22118, actions: ["Back"], back: true }];
    for (const item of Souls.shopOf(entry.npcId)) {
      rows.push({ title: item.name, sub: `1/${fmt(item.outOf)} drop`, right: `${fmt(item.price)} souls`, icon: item.itemId, actions: ["Buy"], buy: item.itemId, color: entry.count >= item.price ? COLOR.green : null });
    }
    return { rows, note: "Bought items go to your bank." };
  }
  const rows = Object.entries(souls).map(([name, entry]) => ({ title: name, sub: `${fmt(entry.count)} souls`, right: "Shop", icon: 22118, actions: ["Shop"], boss: name }));
  const note = Favour.has(player, "soul-harvest") ? (rows.length ? "Tap a boss for its soul shop." : "Kill a boss to harvest its souls.") : "Soul Harvest (rank 20) gives souls for boss kills.";
  return { rows, note };
}

function drawRows(player) {
  const sender = player.getPacketSender();
  const st = stateOf(player);
  let all;
  let note = "";
  let pages;
  if (st.tab === 1) {
    pages = GROUPS.length;
    st.page = Math.max(0, Math.min(st.page, pages - 1));
    all = boonRows(player, st.page);
    const ready = Favour.refundReadyAt(player);
    note = ready ? `Weekly refund: in ${hours(ready - Date.now())}.` : "Weekly refund: ready.";
    st.rows = all;
  } else {
    const { rows, note: line } = st.tab === 2 ? autoRows(player) : st.tab === 3 ? trayRows(player) : soulRows(player);
    note = line;
    pages = Math.max(1, Math.ceil(rows.length / ROWS));
    st.page = Math.max(0, Math.min(st.page, pages - 1));
    st.rows = rows.slice(st.page * ROWS, st.page * ROWS + ROWS);
    all = st.rows;
  }
  for (let row = 0; row < ROWS; row++) {
    const entry = all[row];
    for (const start of [C.R_BOX_START, C.R_ICON_START, C.R_TITLE_START, C.R_SUB_START, C.R_RIGHT_START, C.R_HIT_START]) {
      sender.sendInterfaceDisplayState(uid(start + row), !entry);
    }
    if (!entry) continue;
    sender.sendItemOnInterfaces(uid(C.R_ICON_START + row), entry.icon, entry.amount ?? 1);
    sender.sendString(entry.title, uid(C.R_TITLE_START + row));
    sender.sendString(entry.sub ?? "", uid(C.R_SUB_START + row));
    sender.sendString(entry.right ?? "", uid(C.R_RIGHT_START + row));
    sender.sendInterfaceColour(uid(C.R_BOX_START + row), rgb15(entry.color === COLOR.locked ? 0x4a2a26 : entry.color === COLOR.green ? 0x34402c : COLOR.row));
    sender.sendInterfaceActions(uid(C.R_HIT_START + row), entry.actions ?? []);
  }
  setStatus(player, note);
  pager(player, st.page, pages);
}

function draw(player) {
  const sender = player.getPacketSender();
  const st = stateOf(player);
  header(player);
  TABS.forEach((_, index) => sender.sendInterfaceColour(uid(C.TAB_START + index), rgb15(index === st.tab ? COLOR.tabOn : COLOR.button)));
  sender.sendInterfaceDisplayState(uid(C.A_LAYER), st.tab !== 0);
  sender.sendInterfaceDisplayState(uid(C.R_LAYER), st.tab === 0);
  if (st.tab === 0) {
    sender.sendString("", uid(C.A_COUNT));
    drawAltar(player);
  } else drawRows(player);
}

function open(player, tab = null) {
  const st = stateOf(player);
  if (tab !== null) {
    st.tab = tab;
    st.page = 0;
  }
  Favour.burnTray(player);
  player.setInterfaceId(GROUP_ID);
  player.getPacketSender().sendSubInterface(MAIN_MODAL_UID, GROUP_ID, 0, {
    postScripts: [{ scriptId: 227, args: [uid(C.FRAME), "Sacrifice"] }],
  });
  draw(player);
}

// ---------------------------------------------------------------- Patron choice

/** The bosses (and raids) of the collection log, to pick a patron from. */
function bossNames() {
  const request = { categories: [] };
  api.emitCustomEvent("collection-log:all-categories", request);
  return (request.categories ?? []).filter((category) => category.tab === "Bosses" || category.tab === "Raids").map((category) => category.name);
}

function choosePatron(player, slot, page = 0) {
  const names = bossNames();
  const per = 4;
  const pages = Math.max(1, Math.ceil(names.length / per));
  const shown = names.slice(page * per, page * per + per);
  const options = [];
  for (const name of shown) {
    options.push(name, () => {
      const why = Hunt.setPatron(player, slot, name);
      player.sendMessage(why ?? `<col=ff981f>${name} is now your patron boss.</col>`);
      open(player, 1);
      stateOf(player).page = GROUPS.findIndex((group) => group.rank === Favour.boon(slot === 0 ? "patron-boss" : "second-patron").rank);
      draw(player);
    });
  }
  options.push(pages > 1 ? "More..." : "Cancel", () => (pages > 1 ? choosePatron(player, slot, (page + 1) % pages) : open(player)));
  const current = Hunt.patrons(player)[slot];
  const ready = Hunt.patronReadyAt(player);
  const title = current ? `Change patron (${fmt(Favour.boon("patron-boss").switchCost)} coins${ready ? `, in ${hours(ready - Date.now())}` : ""})` : "Choose your patron boss";
  api.sendMultiChatboxPrompt(player, title, ...options);
}

// ---------------------------------------------------------------- Clicks

let ghostRaid = null;
const GhostRaid = () => ghostRaid;

function clickRow(player, row, option) {
  const st = stateOf(player);
  const entry = st.rows[row];
  if (!entry) return;
  const action = option ?? entry.actions?.[0];
  if (st.tab === 1 && entry.boon) {
    if (action === "Refund") {
      const name = Favour.boon(entry.boon).name;
      api.sendMultiChatboxPrompt(player, `Refund ${name} for ${fmt(Favour.spentOn(player, entry.boon))} favour? (once a week)`,
        "Yes, refund it.", () => { const why = Favour.refund(player, entry.boon); if (why) player.sendMessage(why); open(player); },
        "No.", () => open(player));
      return;
    }
    if (action === "Choose") return choosePatron(player, entry.boon === "patron-boss" ? 0 : 1);
    if (action === "Start") {
      player.getPacketSender().closeInterface(GROUP_ID);
      api.emitCustomEvent("sacrifice:ghost-raid", { player });
      return;
    }
    if (action === "Buy") {
      const why = Favour.buy(player, entry.boon);
      player.sendMessage(why ?? `<col=ff981f>You gain the boon ${Favour.boon(entry.boon).name}${Favour.boon(entry.boon).levels > 1 ? ` (level ${Favour.level(player, entry.boon)})` : ""}.</col>`);
    } else player.sendMessage(Favour.boon(entry.boon).text);
  } else if (st.tab === 2 && entry.itemId) {
    Favour.toggleAutoOffer(player, entry.itemId);
  } else if (st.tab === 3 && Number.isInteger(entry.trayIndex)) {
    const why = Favour.takeFromTray(player, entry.trayIndex);
    if (why) player.sendMessage(why);
  } else if (st.tab === 4) {
    if (entry.back) st.boss = null;
    else if (entry.boss) { st.boss = entry.boss; st.page = 0; }
    else if (entry.buy) {
      const why = Souls.buy(player, st.boss, entry.buy);
      if (why) player.sendMessage(why);
    }
  }
  draw(player);
}

/** "sacrifice:item-on" { player, slot, itemId }: an item used on the altar druid is picked. */
function itemOn({ player, slot, itemId }) {
  const item = player.getInventory().getItems()[slot];
  stateOf(player).offer = item && item.getId() === itemId ? { slot, id: itemId } : null;
  open(player, 0);
}

function openCommand({ player }) {
  stateOf(player).offer = null;
  open(player);
  return true;
}

function attach(pluginApi, ghost) {
  api = pluginApi;
  core = pluginApi.core;
  ghostRaid = ghost ?? null;
  pluginApi.registerCustomInterface(definition());
  pluginApi.registerCommand("sacrifice", openCommand, undefined, "Open the Sacrifice window");
  pluginApi.onCustomEvent("sacrifice:open", openCommand);
  pluginApi.onCustomEvent("sacrifice:item-on", itemOn);
  const guard = (fn) => (event) => {
    if (!isOpen(event.player)) return false;
    fn(event);
    return true;
  };
  const tabUids = TABS.map((_, index) => uid(C.TAB_START + index));
  pluginApi.onInterfaceActionButton(tabUids, guard(({ player, buttonId }) => {
    const st = stateOf(player);
    st.tab = tabUids.indexOf(buttonId);
    st.page = 0;
    st.boss = null;
    draw(player);
  }));
  pluginApi.onInterfaceActionButton([uid(C.PREV)], guard(({ player }) => { const st = stateOf(player); st.page = Math.max(0, st.page - 1); draw(player); }));
  pluginApi.onInterfaceActionButton([uid(C.NEXT)], guard(({ player }) => { stateOf(player).page += 1; draw(player); }));
  pluginApi.onInterfaceActionButton([uid(C.A_OFFER)], guard(({ player }) => clickOffer(player)));
  pluginApi.onInterfaceActionButton([uid(C.A_ALL)], guard(({ player }) => clickOfferAll(player)));
  pluginApi.onInterfaceActionButton([uid(C.A_AUTO)], guard(({ player }) => clickAutoOffer(player)));
  const gridUids = Array.from({ length: GRID }, (_, slot) => uid(C.A_GRID_START + slot));
  pluginApi.onInterfaceActionButton(gridUids, guard(({ player, buttonId }) => {
    const st = stateOf(player);
    const stack = st.grid[gridUids.indexOf(buttonId)];
    st.offer = stack ? { slot: stack.slot, id: stack.id } : null;
    draw(player);
  }));
  const rowUids = Array.from({ length: ROWS }, (_, row) => uid(C.R_HIT_START + row));
  pluginApi.onInterfaceActionButton(rowUids, guard(({ player, buttonId, option, opId }) => {
    const entry = stateOf(player).rows[rowUids.indexOf(buttonId)];
    const picked = option && entry?.actions?.includes(option) ? option : entry?.actions?.[(Number(opId) || 1) - 1];
    clickRow(player, rowUids.indexOf(buttonId), picked);
  }));
}

module.exports = { attach, GROUP_ID, open, _test: { stateOf, boonRows, autoRows, trayRows, soulRows, clickRow, bossNames } };
