/**
 * A progress window (custom widget group, in the talent window's August style): tabs along the
 * top, then rows of goals five a page (more on a phone held upright, see rowsFor), each with its name, a line about it, a progress bar
 * (green over red, "have / need" on it), up to three reward icons and an optional row button
 * (Claim, Reroll). A footer button and a summary line sit under the rows. The task board and
 * achievements share it: createProgressWindow(groupId, options) builds one window.
 *
 * options { title, tabs: [label], footer: "Check now" | null,
 *           rows(player, tab) -> [{ name, about, have, need, done, barText?, rewards: [[itemId, amount]], button }],
 *           summary(player, tab) -> string,
 *           onButton(player, tab, index) -> void, onFooter(player, tab) -> void }
 */
const { FLAG_OP1, TYPE_GRAPHIC, TYPE_RECTANGLE, TYPE_TEXT, createWidgetGroup } = require("./widgetGroup");
const { fit } = require("./textFit");

const MAIN_MODAL_UID = (161 << 16) | 16;
const WIDTH = 512;
const HEIGHT = 334;
const PER_PAGE = 5;
/** Rows the window holds; an upright phone's taller window shows up to this many (phone:modal-height). */
const MAX_ROWS = 10;
const MODAL_HEIGHT_ATTRIBUTE = "phone:modal-height";
const REWARDS = 3;
const COLOR = {
  panel: 0x2e2b27, bar: 0x352f28, row: 0x3a332b, rowDone: 0x2c3a2a, orange: 0xff981f, gold: 0xffd27a, text: 0xe6d6b0,
  muted: 0xb8ab94, red: 0x8a2a24, green: 0x2f7a35, tab: 0x3a352e, tabHover: 0x4c4438, tabActive: 0x5a4a2e,
  button: 0x5a4a2e, buttonHover: 0x6e5a36, buttonEdge: 0x8a7040,
};
const C = {
  ROOT: 0, FRAME: 1, SUMMARY: 2, FOOTER_EDGE: 3, FOOTER: 4, FOOTER_LABEL: 5,
  PREV: 6, PREV_LABEL: 7, NEXT: 8, NEXT_LABEL: 9, PAGE: 10,
  TAB_START: 20, TAB_LABEL_START: 30,
  ROW_START: 40, NAME_START: 50, ABOUT_START: 60, BAR_START: 70, GREEN_START: 80, RED_START: 90, BAR_TEXT_START: 100,
  BUTTON_EDGE_START: 110, BUTTON_START: 120, BUTTON_LABEL_START: 130, REWARD_BOX_START: 140, // boxes before icons: the client draws in id order
  REWARD_START: 160, // PER_PAGE x REWARDS
};
const ROW = { x: 14, y: 62, width: 484, height: 44, gap: 3 };
/** The footer's summary line: right of the footer button, short of Prev. */
const SUMMARY_WIDTH = ROW.width - 176 - 118 - 6;
const BAR = { x: 8, y: 29, width: 200, height: 12 };
const REWARD_BOX = { x: 268, width: 128 };
const rowY = (index) => ROW.y + index * (ROW.height + ROW.gap);
/** Space under the last row for the footer line (334 - rowY(5) at the normal height). */
const FOOTER_SPACE = HEIGHT - rowY(PER_PAGE) + ROW.gap;
/** Rows a page shows in a window this tall: 5 at the normal 334, up to MAX_ROWS upright on a phone. */
const rowsFor = (height) => Math.max(PER_PAGE, Math.min(MAX_ROWS,
  Math.floor((Math.max(HEIGHT, Number(height) || HEIGHT) - ROW.y - FOOTER_SPACE + ROW.gap) / (ROW.height + ROW.gap))));
const windows = new Set();
/** IF_SETCOLOUR takes 15-bit colour. */
const rgb15 = (rgb) => (((rgb >> 19) & 31) << 10) | (((rgb >> 11) & 31) << 5) | ((rgb >> 3) & 31);
const fmt = (value) => Math.floor(value).toLocaleString("en-US");

const text = (x, y, width, height, overrides = {}) => ({
  type: TYPE_TEXT, rawX: x, rawY: y, rawWidth: width, rawHeight: height, width, height,
  text: "", fontId: 494, textColor: COLOR.text, textShadowed: true, ...overrides,
});
const box = (x, y, width, height, overrides = {}) => ({
  type: TYPE_RECTANGLE, rawX: x, rawY: y, rawWidth: width, rawHeight: height, width, height,
  filled: true, color: COLOR.panel, opacity: 0, ...overrides,
});

function createProgressWindow(groupId, options) {
  const uid = (component) => (groupId << 16) | component;
  const tabs = options.tabs;
  const state = new WeakMap(); // player -> { tab, page }
  const stateOf = (player) => {
    if (!state.has(player)) state.set(player, { tab: 0, page: 0 });
    return state.get(player);
  };
  const isOpen = (player) => player.getInterfaceId?.() === groupId;
  const perPage = (player) => rowsFor(player.getAttribute?.(MODAL_HEIGHT_ATTRIBUTE));

  function definition() {
    const { widgets, add } = createWidgetGroup(groupId);
    const root = add(C.ROOT, -1, { rawWidth: 0, rawHeight: 0, widthMode: 1, heightMode: 1, width: WIDTH, height: HEIGHT, xPositionMode: 1, yPositionMode: 1 });
    add(C.FRAME, root, { widthMode: 1, heightMode: 1, width: WIDTH, height: HEIGHT });
    const tabWidth = Math.floor((ROW.width - (tabs.length - 1) * 3) / tabs.length);
    tabs.forEach((label, index) => {
      const x = ROW.x + index * (tabWidth + 3);
      add(C.TAB_START + index, root, box(x, 34, tabWidth, 22, { color: COLOR.tab, mouseOverColor: COLOR.tabHover, actions: [`Open ${label}`], flags: FLAG_OP1 }));
      add(C.TAB_LABEL_START + index, root, text(x, 34, tabWidth, 22, { text: label, fontId: tabs.length > 4 ? 494 : 495, textColor: COLOR.muted, xTextAlignment: 1, yTextAlignment: 1 }));
    });
    for (let row = 0; row < MAX_ROWS; row++) {
      const y = rowY(row);
      add(C.ROW_START + row, root, box(ROW.x, y, ROW.width, ROW.height, { color: COLOR.row }));
      add(C.NAME_START + row, root, text(ROW.x + 8, y + 1, 250, 15, { fontId: 495, textColor: COLOR.orange }));
      add(C.ABOUT_START + row, root, text(ROW.x + 8, y + 15, 250, 14, { textColor: COLOR.muted }));
      // The rewards sit in their own box on the right, clear of the text.
      add(C.REWARD_BOX_START + row, root, box(ROW.x + REWARD_BOX.x, y + 3, REWARD_BOX.width, ROW.height - 6, { color: 0x24211e }));
      const bar = add(C.BAR_START + row, root, { rawX: ROW.x + BAR.x, rawY: y + BAR.y, rawWidth: BAR.width, rawHeight: BAR.height, width: BAR.width, height: BAR.height });
      add(C.GREEN_START + row, bar, box(0, 0, BAR.width, BAR.height, { color: COLOR.green }));
      add(C.RED_START + row, bar, box(0, 0, BAR.width, BAR.height, { color: COLOR.red }));
      add(C.BAR_TEXT_START + row, root, text(ROW.x + BAR.x, y + BAR.y - 1, BAR.width, BAR.height + 2, { xTextAlignment: 1, yTextAlignment: 1 }));
      for (let reward = 0; reward < REWARDS; reward++) {
        add(C.REWARD_START + row * REWARDS + reward, root, {
          type: TYPE_GRAPHIC, rawX: ROW.x + REWARD_BOX.x + 4 + reward * 40, rawY: y + 6, rawWidth: 36, rawHeight: 32, width: 36, height: 32, itemQuantityMode: 2, // a count above 1 only
        });
      }
      const bx = ROW.x + ROW.width - 70;
      add(C.BUTTON_EDGE_START + row, root, box(bx, y + 10, 64, 24, { color: COLOR.buttonEdge }));
      add(C.BUTTON_START + row, root, box(bx + 1, y + 11, 62, 22, { color: COLOR.button, mouseOverColor: COLOR.buttonHover, actions: ["Select"], flags: FLAG_OP1 }));
      add(C.BUTTON_LABEL_START + row, root, text(bx, y + 10, 64, 24, { textColor: COLOR.orange, xTextAlignment: 1, yTextAlignment: 1 }));
    }
    // The footer line hangs from the bottom (y mode 2: parent height - height - raw y), so a
    // taller window keeps it at the bottom; at the normal height it sits at y 298.
    const fy = HEIGHT - 298 - 24;
    const bottom = { yPositionMode: 2 };
    if (options.footer) {
      add(C.FOOTER_EDGE, root, box(ROW.x, fy, 110, 24, { color: COLOR.buttonEdge, ...bottom }));
      add(C.FOOTER, root, box(ROW.x + 1, fy + 1, 108, 22, { color: COLOR.button, mouseOverColor: COLOR.buttonHover, actions: [options.footer], flags: FLAG_OP1, ...bottom }));
      add(C.FOOTER_LABEL, root, text(ROW.x, fy, 110, 24, { text: options.footer, textColor: COLOR.orange, xTextAlignment: 1, yTextAlignment: 1, ...bottom }));
    }
    add(C.SUMMARY, root, text(ROW.x + 118, fy, SUMMARY_WIDTH, 24, { textColor: COLOR.gold, yTextAlignment: 1, ...bottom }));
    add(C.PREV, root, box(ROW.x + ROW.width - 176, fy, 54, 24, { color: COLOR.button, mouseOverColor: COLOR.buttonHover, actions: ["Previous page"], flags: FLAG_OP1, ...bottom }));
    add(C.PREV_LABEL, root, text(ROW.x + ROW.width - 176, fy, 54, 24, { text: "Prev", textColor: COLOR.orange, xTextAlignment: 1, yTextAlignment: 1, ...bottom }));
    add(C.PAGE, root, text(ROW.x + ROW.width - 122, fy, 68, 24, { textColor: COLOR.muted, xTextAlignment: 1, yTextAlignment: 1, ...bottom }));
    add(C.NEXT, root, box(ROW.x + ROW.width - 54, fy, 54, 24, { color: COLOR.button, mouseOverColor: COLOR.buttonHover, actions: ["Next page"], flags: FLAG_OP1, ...bottom }));
    add(C.NEXT_LABEL, root, text(ROW.x + ROW.width - 54, fy, 54, 24, { text: "Next", textColor: COLOR.orange, xTextAlignment: 1, yTextAlignment: 1, ...bottom }));
    // portraitFill: the client may make this window taller on a phone held upright.
    return { groupId, widgets, portraitFill: true };
  }

  function draw(player) {
    if (!isOpen(player)) return;
    const sender = player.getPacketSender();
    const st = stateOf(player);
    const list = options.rows(player, st.tab);
    const rows = perPage(player);
    const pages = Math.max(1, Math.ceil(list.length / rows));
    st.page = Math.max(0, Math.min(st.page, pages - 1));
    tabs.forEach((_, index) => {
      sender.sendInterfaceColour(uid(C.TAB_START + index), rgb15(index === st.tab ? COLOR.tabActive : COLOR.tab));
      sender.sendString(index === st.tab ? `<col=ff981f>${tabs[index]}</col>` : tabs[index], uid(C.TAB_LABEL_START + index));
    });
    sender.sendString(`${st.page + 1} / ${pages}`, uid(C.PAGE));
    sender.sendString(fit(options.summary?.(player, st.tab) ?? "", SUMMARY_WIDTH * 2 - 10), uid(C.SUMMARY)); // two lines
    for (let row = 0; row < MAX_ROWS; row++) {
      const entry = row < rows ? list[st.page * rows + row] : undefined;
      const parts = [C.ROW_START, C.NAME_START, C.ABOUT_START, C.BAR_START, C.BAR_TEXT_START, C.REWARD_BOX_START];
      for (const start of parts) sender.sendInterfaceDisplayState(uid(start + row), !entry);
      // A row with no rewards draws no reward box.
      if (entry && !entry.rewards?.length) sender.sendInterfaceDisplayState(uid(C.REWARD_BOX_START + row), true);
      const hasButton = !!entry?.button;
      for (const start of [C.BUTTON_EDGE_START, C.BUTTON_START, C.BUTTON_LABEL_START]) sender.sendInterfaceDisplayState(uid(start + row), !hasButton);
      for (let reward = 0; reward < REWARDS; reward++) {
        const component = uid(C.REWARD_START + row * REWARDS + reward);
        const item = entry?.rewards?.[reward];
        if (item) sender.sendItemOnInterfaces(component, item[0], item[1]);
        else sender.clearItemOnInterface(component);
      }
      if (!entry) continue;
      const need = Math.max(1, entry.need);
      const have = Math.min(need, Math.max(0, entry.have));
      const fraction = entry.done ? 1 : have / need;
      sender.sendInterfaceColour(uid(C.ROW_START + row), rgb15(entry.done ? COLOR.rowDone : COLOR.row));
      // Name and line stop short of the reward box (or the button, on a row without rewards).
      const textWidth = entry.rewards?.length ? REWARD_BOX.x - 14 : ROW.width - 90;
      sender.sendString(fit(entry.name, textWidth, 495), uid(C.NAME_START + row));
      sender.sendString(fit(entry.about ?? "", textWidth, 494), uid(C.ABOUT_START + row));
      sender.sendInterfacePosition(uid(C.RED_START + row), Math.round(fraction * BAR.width), 0);
      sender.sendString(entry.barText ?? (entry.done ? "Complete" : `${fmt(have)} / ${fmt(need)}`), uid(C.BAR_TEXT_START + row));
      if (hasButton) sender.sendString(entry.button, uid(C.BUTTON_LABEL_START + row));
    }
  }

  function open(player, tab = null) {
    const st = stateOf(player);
    if (Number.isInteger(tab)) {
      st.tab = tab;
      st.page = 0;
    }
    player.setInterfaceId(groupId);
    player.getPacketSender().sendSubInterface(MAIN_MODAL_UID, groupId, 0, {
      postScripts: [{ scriptId: 227, args: [uid(C.FRAME), typeof options.title === "function" ? options.title(player) : options.title] }],
    });
    draw(player);
  }

  function attach(api) {
    api.registerCustomInterface(definition());
    const guard = (fn) => (event) => {
      if (!isOpen(event.player)) return false;
      fn(event);
      return true;
    };
    const tabUids = tabs.map((_, index) => uid(C.TAB_START + index));
    api.onInterfaceActionButton(tabUids, guard(({ player, buttonId }) => {
      const st = stateOf(player);
      st.tab = tabUids.indexOf(buttonId);
      st.page = 0;
      draw(player);
    }));
    const buttonUids = Array.from({ length: MAX_ROWS }, (_, row) => uid(C.BUTTON_START + row));
    api.onInterfaceActionButton(buttonUids, guard(({ player, buttonId }) => {
      const st = stateOf(player);
      options.onButton?.(player, st.tab, st.page * perPage(player) + buttonUids.indexOf(buttonId));
      draw(player);
    }));
    if (options.footer) {
      api.onInterfaceActionButton([uid(C.FOOTER)], guard(({ player }) => {
        options.onFooter?.(player, stateOf(player).tab);
        draw(player);
      }));
    }
    api.onInterfaceActionButton([uid(C.PREV)], guard(({ player }) => { stateOf(player).page -= 1; draw(player); }));
    api.onInterfaceActionButton([uid(C.NEXT)], guard(({ player }) => { stateOf(player).page += 1; draw(player); }));
  }

  const window = { open, draw, attach, stateOf, groupId, PER_PAGE, perPage, isOpen };
  windows.add(window);
  return window;
}

/**
 * The window height a player's client reports (PhoneLayout.plugin.js): an upright phone gives our
 * windows more height. Redraws an open progress window so its page fits.
 */
function setModalHeight(player, height) {
  const value = Math.max(HEIGHT, Math.min(900, Math.round(Number(height) || HEIGHT)));
  if (player.getAttribute?.(MODAL_HEIGHT_ATTRIBUTE) === value) return false;
  player.setAttribute?.(MODAL_HEIGHT_ATTRIBUTE, value);
  for (const window of windows) if (window.isOpen(player)) window.draw(player);
  return true;
}

module.exports = { setModalHeight, rowsFor, MODAL_HEIGHT_ATTRIBUTE, createProgressWindow };
