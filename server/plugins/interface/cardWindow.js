/**
 * A card window (custom widget group) in the talent window's August style: tabs, a title bar,
 * headed rows of cards coloured per row (green done, brown open, red locked), and a details bar
 * with two buttons. `createCardWindow(groupId)` gives one window's components and builder;
 * achievements and other custom windows share it.
 */
const { FLAG_OP1, FLAG_OP2, TYPE_GRAPHIC, TYPE_MODEL, TYPE_RECTANGLE, TYPE_TEXT, createWidgetGroup } = require("./widgetGroup");

const MAIN_MODAL_UID = (161 << 16) | 16;
const SLOTS = 40;
const COMPONENT = {
  // Widgets draw in component order: the grid's backdrop (2) must come before the list (6).
  ROOT: 0, FRAME: 1, GRID_BACK: 2, SEARCH_INPUT: 3, DATA: 5, LIST_VIEW: 6, LIST_SCROLLBAR: 7,
  POINTS: 9, TITLE_BAR: 8, LAYOUT: 19,
  DETAILS: 10, PANEL_TITLE: 11, PANEL_RANK: 12, PANEL_DESCRIPTION: 14,
  ADD_BORDER: 15, ADD_BUTTON: 16, ADD_LABEL: 17, RESET_BORDER: 18, RESET_BUTTON: 20, RESET_LABEL: 21,
  MODEL_BACK: 22, MODEL: 23,
  TAB_START: 40, TAB_LABEL_START: 50, DATA_PART_START: 60,
  CARD_BORDER_START: 100, CARD_FACE_START: 100 + SLOTS, CARD_ICON_START: 100 + SLOTS * 2,
  CARD_NAME_START: 100 + SLOTS * 3, CARD_RANK_START: 100 + SLOTS * 4, CARD_HIT_START: 100 + SLOTS * 5,
};
// Rows go out as JSON text; one widget text packet holds under 64 KB, so long lists (237
// achievements with their panels) are split over DATA and these extra parts.
const DATA_PARTS = 8;
const DATA_PART_BYTES = 30000;
const DATA_PART_COMPONENTS = [COMPONENT.DATA, ...Array.from({ length: DATA_PARTS - 1 }, (_, index) => COMPONENT.DATA_PART_START + index)];
const WIDTH = 512;
const HEIGHT = 334;
const COLUMNS = 5;
// A card: icon (y 2-34), a name of up to two lines (34-58), and its rank (58-70), apart.
const CARD = { width: 90, height: 72, gap: 4 };
const CARD_TEXT = { nameY: 34, nameHeight: 24, rankY: 58, rankHeight: 12 };
const ROW_HEIGHT = CARD.height + CARD.gap;
const HEADER_HEIGHT = 24;
const GRID = { x: 12, y: 80, width: COLUMNS * CARD.width + (COLUMNS - 1) * CARD.gap, height: 184 };
const DETAILS = { x: 12, y: 270, width: 488, height: 54 };

/** August's palette: dark stone panels, orange titles, and the card colours. */
const COLOR = {
  panel: 0x2e2b27, edge: 0x4a4237, bar: 0x352f28, orange: 0xff981f, gold: 0xffd27a, text: 0xe6d6b0, muted: 0xb8ab94,
  tab: 0x3a352e, tabHover: 0x4c4438, button: 0x5a4a2e, buttonHover: 0x6e5a36, buttonEdge: 0x8a7040,
  maxed: [0x2f7a35, 0x1f4a22], open: [0x7a6030, 0x4a3b22], locked: [0x6e3030, 0x4a2323], selected: 0xffd27a,
};


const text = (x, y, width, height, overrides = {}) => ({
  type: TYPE_TEXT, rawX: x, rawY: y, rawWidth: width, rawHeight: height, width, height,
  text: "", fontId: 494, textColor: COLOR.text, textShadowed: true, ...overrides,
});
const box = (x, y, width, height, overrides = {}) => ({
  type: TYPE_RECTANGLE, rawX: x, rawY: y, rawWidth: width, rawHeight: height, width, height,
  filled: true, color: COLOR.panel, opacity: 0, ...overrides,
});

function addTabs(add, root, count) {
  const width = Math.floor((DETAILS.width - (count - 1) * 4) / count);
  for (let index = 0; index < count; index++) {
    const x = GRID.x + index * (width + 4);
    add(COMPONENT.TAB_START + index, root, box(x, 32, width, 22, {
      color: COLOR.tab, mouseOverColor: COLOR.tabHover, actions: ["Open"], flags: FLAG_OP1,
    }));
    add(COMPONENT.TAB_LABEL_START + index, root, text(x, 32, width, 22, { fontId: count > 4 ? 494 : 495, textColor: COLOR.muted, xTextAlignment: 1, yTextAlignment: 1 }));
  }
  add(COMPONENT.TITLE_BAR, root, box(GRID.x, 56, DETAILS.width, 20, { color: COLOR.bar }));
  add(COMPONENT.POINTS, root, text(GRID.x, 56, DETAILS.width, 20, { textColor: COLOR.orange, xTextAlignment: 1, yTextAlignment: 1 }));
}

/** `cardAction`: the cards' second option (long-press / right-click), the window's main button's action; null for none. */
function addGrid(add, root, cardAction) {
  add(COMPONENT.SEARCH_INPUT, root, text(0, 0, 1, 1, { hidden: true, isHidden: true }));
  for (const component of DATA_PART_COMPONENTS) add(component, root, { type: TYPE_TEXT, hidden: true, isHidden: true });
  add(COMPONENT.LAYOUT, root, { type: TYPE_TEXT, hidden: true, isHidden: true });
  // The grid takes whatever height the window has (height mode 1: parent minus raw height), so
  // a taller window (a phone held upright) shows more cards; 184 at the normal 334.
  const stretch = (height) => ({ heightMode: 1, rawHeight: HEIGHT - height });
  add(COMPONENT.GRID_BACK, root, box(GRID.x - 2, GRID.y - 2, DETAILS.width, GRID.height + 4, { color: 0x24211e, ...stretch(GRID.height + 4) }));
  const list = add(COMPONENT.LIST_VIEW, root, {
    rawX: GRID.x, rawY: GRID.y, rawWidth: GRID.width, ...stretch(GRID.height),
    width: GRID.width, height: GRID.height, scrollWidth: GRID.width, scrollHeight: GRID.height,
  });
  add(COMPONENT.LIST_SCROLLBAR, root, {
    rawX: GRID.x + GRID.width + 4, rawY: GRID.y, rawWidth: 16, ...stretch(GRID.height),
    width: 16, height: GRID.height, noClickThrough: true,
  });
  for (let slot = 0; slot < SLOTS; slot++) {
    const x = (slot % COLUMNS) * (CARD.width + CARD.gap);
    add(COMPONENT.CARD_BORDER_START + slot, list, box(x, 0, CARD.width, CARD.height, { color: COLOR.open[0] }));
    add(COMPONENT.CARD_FACE_START + slot, list, box(x + 1, 1, CARD.width - 2, CARD.height - 2, { color: COLOR.open[1] }));
    add(COMPONENT.CARD_ICON_START + slot, list, {
      type: TYPE_GRAPHIC, rawX: x + (CARD.width - 36) / 2, rawY: 0, rawWidth: 36, rawHeight: 32, width: 36, height: 32,
      itemQuantityMode: 0,
    });
    add(COMPONENT.CARD_NAME_START + slot, list, text(x + 2, 0, CARD.width - 4, CARD_TEXT.nameHeight, {
      textColor: COLOR.orange, xTextAlignment: 1, yTextAlignment: 1,
    }));
    add(COMPONENT.CARD_RANK_START + slot, list, text(x + 2, 0, CARD.width - 4, CARD_TEXT.rankHeight, {
      textColor: COLOR.gold, xTextAlignment: 1, yTextAlignment: 1,
    }));
    add(COMPONENT.CARD_HIT_START + slot, list, text(x, 0, CARD.width, CARD.height, {
      ...(cardAction ? { actions: ["Select", cardAction], flags: FLAG_OP1 | FLAG_OP2 } : { actions: ["Select"], flags: FLAG_OP1 }),
    }));
  }
}

/**
 * The details bar hangs from the window's bottom (y mode 2: parent height - height - raw y), so it
 * stays there in a taller window. `top` is its place in the normal 334-high window.
 */
const fromBottom = (top, height) => ({ rawY: HEIGHT - top - height, yPositionMode: 2 });

function addButton(add, root, border, button, label, x, y, width, height, caption) {
  add(border, root, box(x, y, width, height, { color: COLOR.buttonEdge, ...fromBottom(y, height) }));
  add(button, root, box(x + 1, y + 1, width - 2, height - 2, {
    color: COLOR.button, mouseOverColor: COLOR.buttonHover, actions: [caption], flags: FLAG_OP1, ...fromBottom(y + 1, height - 2),
  }));
  add(label, root, text(x, y, width, height, { text: caption, textColor: COLOR.orange, xTextAlignment: 1, yTextAlignment: 1, ...fromBottom(y, height) }));
}

// With `model`, the details bar shows the selected card's NPC model left of its buttons.
const MODEL_WIDTH = 60;

function addDetails(add, root, captions, model) {
  const { x, y, width, height } = DETAILS;
  const textWidth = width - 130 - (model ? MODEL_WIDTH + 4 : 0);
  add(COMPONENT.DETAILS, root, box(x, y, width, height, { color: COLOR.bar, ...fromBottom(y, height) }));
  add(COMPONENT.PANEL_TITLE, root, text(x + 6, y + 2, 260, 16, { fontId: 496, textColor: COLOR.orange, yTextAlignment: 1, ...fromBottom(y + 2, 16) }));
  add(COMPONENT.PANEL_RANK, root, text(x + 6, y + 2, textWidth, 16, { textColor: COLOR.gold, xTextAlignment: 2, yTextAlignment: 1, ...fromBottom(y + 2, 16) }));
  add(COMPONENT.PANEL_DESCRIPTION, root, text(x + 6, y + 18, textWidth, height - 20, { ...fromBottom(y + 18, height - 20) }));
  const buttonX = x + width - 112;
  if (model) {
    const modelX = buttonX - MODEL_WIDTH - 4;
    add(COMPONENT.MODEL_BACK, root, box(modelX, y + 2, MODEL_WIDTH, height - 4, { color: COLOR.panel, ...fromBottom(y + 2, height - 4) }));
    add(COMPONENT.MODEL, root, {
      type: TYPE_MODEL, rawX: modelX, rawWidth: MODEL_WIDTH, rawHeight: height - 4, width: MODEL_WIDTH, height: height - 4,
      modelId: -1, npcFullBody: true, rotationX: 160, rotationY: 256, ...fromBottom(y + 2, height - 4),
    });
  }
  addButton(add, root, COMPONENT.ADD_BORDER, COMPONENT.ADD_BUTTON, COMPONENT.ADD_LABEL, buttonX, y + 3, 106, 24, captions[0]);
  addButton(add, root, COMPONENT.RESET_BORDER, COMPONENT.RESET_BUTTON, COMPONENT.RESET_LABEL, buttonX, y + 30, 106, 21, captions[1]);
}

function buildInterface(GROUP_ID, tabLabels, captions, cardAction, options) {
  const { widgets, add } = createWidgetGroup(GROUP_ID);
  const root = add(COMPONENT.ROOT, -1, {
    // Size mode 1 is "parent minus raw": 0 fills the 512x334 modal the layout is drawn for.
    rawWidth: 0, rawHeight: 0, widthMode: 1, heightMode: 1,
    width: WIDTH, height: HEIGHT, xPositionMode: 1, yPositionMode: 1,
  });
  add(COMPONENT.FRAME, root, { widthMode: 1, heightMode: 1, width: WIDTH, height: HEIGHT });
  addTabs(add, root, tabLabels.length);
  addGrid(add, root, cardAction);
  addDetails(add, root, captions, options.model);
  return {
    groupId: GROUP_ID, widgets,
    // The client may make this window taller on a phone held upright (the grid stretches).
    portraitFill: true,
    search: {
      inputComponent: COMPONENT.SEARCH_INPUT, dataComponent: COMPONENT.DATA,
      extraDataComponents: DATA_PART_COMPONENTS.slice(1), maxLength: 1,
    },
    list: {
      viewComponent: COMPONENT.LIST_VIEW, scrollbarComponent: COMPONENT.LIST_SCROLLBAR,
      slotCount: SLOTS, columns: COLUMNS, rowHeight: ROW_HEIGHT,
      backgroundStart: COMPONENT.CARD_BORDER_START, iconStart: COMPONENT.CARD_ICON_START, iconBaseY: 2,
      labelStart: COMPONENT.CARD_NAME_START, labelBaseY: CARD_TEXT.nameY, itemLabel: "%name",
      rowParts: [COMPONENT.CARD_FACE_START],
      textColumns: [
        { start: COMPONENT.CARD_RANK_START, field: "rank", baseY: CARD_TEXT.rankY },
        { start: COMPONENT.CARD_HIT_START, field: "hit", baseY: 0 },
      ],
      headerLabel: "%name",
      headerSpan: { fontId: 496, color: COLOR.orange, lineColor: COLOR.edge, height: HEADER_HEIGHT },
      clickable: true,
      select: {
        op: 1,
        backgroundColor: COLOR.selected,
        texts: {
          title: COMPONENT.PANEL_TITLE, info: COMPONENT.PANEL_RANK,
          description: COMPONENT.PANEL_DESCRIPTION, favourite: COMPONENT.ADD_LABEL,
        },
      },
    },
    tabs: {
      components: tabLabels.map((_, index) => COMPONENT.TAB_START + index),
      labelComponents: tabLabels.map((_, index) => COMPONENT.TAB_LABEL_START + index),
      labels: tabLabels,
      activeTemplate: "<col=ff981f>%s</col>", inactiveTemplate: "<col=b8ab94>%s</col>",
      activeColor: COLOR.button, inactiveColor: COLOR.tab,
      layoutComponent: COMPONENT.LAYOUT, clearQuery: true,
    },
  };
}

/** Rows in order, in parts that each fit a widget text packet with room to spare. */
function splitRows(rows) {
  const parts = [[]];
  let bytes = 2;
  for (const row of rows) {
    const size = Buffer.byteLength(JSON.stringify(row), "latin1") + 1;
    if (bytes + size > DATA_PART_BYTES && parts.at(-1).length > 0) {
      parts.push([]);
      bytes = 2;
    }
    parts.at(-1).push(row);
    bytes += size;
  }
  if (parts.length > DATA_PARTS) throw new Error(`A card window's ${rows.length} rows need ${parts.length} data parts; it has ${DATA_PARTS}`);
  return parts;
}

/** Sends every row (the catalog the tabs draw from), clearing parts a shorter list leaves over. */
function sendRows(groupId, player, rows) {
  const sender = player.getPacketSender();
  const parts = splitRows(rows);
  DATA_PART_COMPONENTS.forEach((component, index) => sender.sendString(JSON.stringify(parts[index] ?? []), (groupId << 16) | component));
}

/**
 * One card window: its components, uid helper, row sender and interface definition. `options.model`
 * adds an NPC model to the details bar (COMPONENT.MODEL); the text column is then DESCRIPTION_WIDTH.
 */
function createCardWindow(groupId, tabLabels, captions = ["Select", "Close"], cardAction = captions[0], options = {}) {
  if (tabLabels.length > 8) throw new Error("A card window has at most 8 tabs");
  return {
    GROUP_ID: groupId, MAIN_MODAL_UID, COMPONENT, SLOTS, COLOR,
    DESCRIPTION_WIDTH: DETAILS.width - 130 - (options.model ? MODEL_WIDTH + 4 : 0),
    uid: (component) => (groupId << 16) | component,
    sendRows: (player, rows) => sendRows(groupId, player, rows),
    definition: buildInterface(groupId, tabLabels, captions, cardAction, options),
  };
}

module.exports = { createCardWindow, sendRows, COMPONENT, SLOTS, COLOR, MAIN_MODAL_UID };
