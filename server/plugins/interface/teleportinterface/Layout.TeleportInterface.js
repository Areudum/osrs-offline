/**
 * The ::teleports widget group: tabs across the top, a searchable list of destinations on
 * the left and the selected destination's details on the right, in the talent window's August look. The list is the shared
 * custom-interface runtime's virtual list, so it scrolls, filters, switches tabs and fills
 * the details panel client-side, and sends each row's id back with its ops.
 */
const { FLAG_OP1, FLAG_OP2, FLAG_OP3, TYPE_GRAPHIC, TYPE_MODEL, TYPE_RECTANGLE, TYPE_TEXT, createWidgetGroup } = require("../widgetGroup");

const GROUP_ID = 30007;
const MAIN_MODAL_UID = (161 << 16) | 16;
// Widgets draw in component order: each backdrop needs a lower id than what sits on it.
const COMPONENT = {
  ROOT: 0, FRAME: 1, TITLE_BAR: 2, LIST_BACK: 3, PANEL: 4, SEARCH_BOX: 5, SEARCH_INPUT: 6, STATUS: 7, DATA: 8,
  LIST_VIEW: 9, LIST_SCROLLBAR: 10, PANEL_ICON: 11, PANEL_TITLE: 12, PANEL_SUBTITLE: 13, PANEL_WILDERNESS: 14,
  PANEL_KILLS: 15, PANEL_DESCRIPTION: 16, TELEPORT_BORDER: 17, TELEPORT_BUTTON: 18, TELEPORT_LABEL: 19,
  FAVOURITE_BORDER: 20, FAVOURITE_BUTTON: 21, FAVOURITE_LABEL: 22, LAYOUT: 23,
  TAB_START: 24, TAB_LABEL_START: 33, ROW_BACKGROUND_START: 42, ROW_ICON_START: 60, ROW_LABEL_START: 80,
  DATA_PART_START: 100,
  // The monster view (server-filled on Select): its model, a Drops button and the rarest drops.
  MODEL_BACK: 110, MODEL: 111, DROPS_BORDER: 112, DROPS_BUTTON: 113, DROPS_LABEL: 114, REWARDS_TITLE: 115,
  REWARD_ICON_START: 120, REWARD_RATE_START: 140,
};
const REWARD_SLOTS = 12;
const REWARD_COLUMNS = 6;
// The catalog goes out in parts, one per hidden text component (a text packet holds 64 KB).
// Training and every monster made the catalog larger, so it has room for more parts.
const DATA_PARTS = 11;
const DATA_PART_COMPONENTS = [COMPONENT.DATA, ...Array.from({ length: DATA_PARTS - 1 }, (_, index) => COMPONENT.DATA_PART_START + index)];
/** The details panel's buttons: hidden until a destination is selected. */
const BUTTON_COMPONENTS = [COMPONENT.TELEPORT_BORDER, COMPONENT.TELEPORT_BUTTON, COMPONENT.TELEPORT_LABEL,
  COMPONENT.FAVOURITE_BORDER, COMPONENT.FAVOURITE_BUTTON, COMPONENT.FAVOURITE_LABEL];
/** Shown only while a monster or boss is selected (the server shows and hides them). */
const MONSTER_COMPONENTS = [COMPONENT.MODEL_BACK, COMPONENT.MODEL, COMPONENT.DROPS_BORDER, COMPONENT.DROPS_BUTTON, COMPONENT.DROPS_LABEL,
  COMPONENT.REWARDS_TITLE,
  ...Array.from({ length: REWARD_SLOTS }, (_, i) => COMPONENT.REWARD_ICON_START + i),
  ...Array.from({ length: REWARD_SLOTS }, (_, i) => COMPONENT.REWARD_RATE_START + i)];
const TAB_COUNT = 9;
const WIDTH = 512;
const HEIGHT = 334;
const ROW_SLOTS = 11;
const ROW_HEIGHT = 24;
// The talent window's August look (interface/cardWindow.js): tabs, an orange title bar, a dark
// list well with brown card-coloured rows, and a stone details bar with gold-edged buttons.
const TABS = { x: 12, y: 32, width: 488, height: 22, gap: 4 };
// Left: status, search and the list. Right: the details card (text beside the model), a row of
// buttons, then the rarest drops (monsters) or the description (anywhere else).
const TITLE = { x: 12, y: 56, width: 230, height: 18 };
const LIST = { x: 14, y: 102, width: 210, height: 220 };
const PANEL = { x: 250, y: 56, width: 250, height: 104 };
const MODEL_BOX = { x: 394, y: 58, width: 104, height: 100 };
const BUTTONS = { y: 164, width: 80, gap: 5 };
const LOWER = { x: 250, y: 192, width: 250, height: 130 };
const COLOR = {
  well: 0x24211e, bar: 0x352f28, tab: 0x3a352e, tabHover: 0x4c4438, tabActive: 0x5a4a2e,
  orange: 0xff981f, gold: 0xffd27a, text: 0xe6d6b0, muted: 0xb8ab94,
  row: 0x4a3b22, rowHover: 0x6e5a36, rowSelected: 0x7a6030, button: 0x5a4a2e, buttonHover: 0x6e5a36, buttonEdge: 0x8a7040,
  search: 0x2e2b27, searchFocus: 0x3a352e,
};
const ROW_ACTIONS = ["Select", "Teleport", "Favourite"];
const uid = (component) => (GROUP_ID << 16) | component;

const text = (x, y, width, height, overrides = {}) => ({
  type: TYPE_TEXT, rawX: x, rawY: y, rawWidth: width, rawHeight: height, width, height,
  text: "", fontId: 494, textColor: COLOR.text, textShadowed: true, ...overrides,
});
const box = (x, y, width, height, overrides = {}) => ({
  type: TYPE_RECTANGLE, rawX: x, rawY: y, rawWidth: width, rawHeight: height, width, height,
  filled: true, color: COLOR.bar, opacity: 0, ...overrides,
});

function addTabs(add, root) {
  const width = Math.floor((TABS.width - (TAB_COUNT - 1) * TABS.gap) / TAB_COUNT);
  for (let index = 0; index < TAB_COUNT; index++) {
    const x = TABS.x + index * (width + TABS.gap);
    add(COMPONENT.TAB_START + index, root, box(x, TABS.y, width, TABS.height, {
      color: COLOR.tab, mouseOverColor: COLOR.tabHover, actions: ["Open"], flags: FLAG_OP1,
    }));
    add(COMPONENT.TAB_LABEL_START + index, root, text(x, TABS.y, width, TABS.height, { textColor: COLOR.muted, xTextAlignment: 1, yTextAlignment: 1 }));
  }
}

function addList(add, root) {
  add(COMPONENT.TITLE_BAR, root, box(TITLE.x, TITLE.y, TITLE.width, TITLE.height));
  add(COMPONENT.STATUS, root, text(TITLE.x, TITLE.y, TITLE.width, TITLE.height, { textColor: COLOR.orange, xTextAlignment: 1, yTextAlignment: 1 }));
  add(COMPONENT.LIST_BACK, root, box(LIST.x - 2, LIST.y - 2, LIST.width + 20, LIST.height + 4, { color: COLOR.well }));
  add(COMPONENT.SEARCH_BOX, root, box(TITLE.x, 76, LIST.width + 20, 22, { color: COLOR.search, mouseOverColor: COLOR.searchFocus, actions: ["Search"], flags: FLAG_OP1 }));
  add(COMPONENT.SEARCH_INPUT, root, text(TITLE.x + 8, 76, LIST.width + 8, 22, { yTextAlignment: 1, actions: ["Search"], flags: FLAG_OP1 }));
  for (const component of DATA_PART_COMPONENTS) add(component, root, { type: TYPE_TEXT, hidden: true, isHidden: true });
  add(COMPONENT.LAYOUT, root, { type: TYPE_TEXT, hidden: true, isHidden: true });
  const list = add(COMPONENT.LIST_VIEW, root, {
    rawX: LIST.x, rawY: LIST.y, rawWidth: LIST.width, rawHeight: LIST.height,
    width: LIST.width, height: LIST.height, scrollWidth: LIST.width, scrollHeight: LIST.height,
  });
  add(COMPONENT.LIST_SCROLLBAR, root, {
    rawX: LIST.x + LIST.width, rawY: LIST.y, rawWidth: 16, rawHeight: LIST.height, width: 16, height: LIST.height, noClickThrough: true,
  });
  for (let slot = 0; slot < ROW_SLOTS; slot++) {
    add(COMPONENT.ROW_BACKGROUND_START + slot, list, box(0, 0, LIST.width - 2, ROW_HEIGHT - 2, { color: COLOR.row, mouseOverColor: COLOR.rowHover }));
    add(COMPONENT.ROW_ICON_START + slot, list, {
      type: TYPE_GRAPHIC, rawX: 3, rawY: 0, rawWidth: 24, rawHeight: 22, width: 24, height: 22, itemQuantityMode: 0,
    });
    add(COMPONENT.ROW_LABEL_START + slot, list, text(32, 0, LIST.width - 38, ROW_HEIGHT - 2, {
      textColor: COLOR.gold, yTextAlignment: 1, actions: ROW_ACTIONS, flags: FLAG_OP1 | FLAG_OP2 | FLAG_OP3,
    }));
  }
}

function addButton(add, root, border, button, label, x, y, width, caption, actions = [caption], flags = FLAG_OP1) {
  add(border, root, box(x, y, width, 24, { color: COLOR.buttonEdge }));
  add(button, root, box(x + 1, y + 1, width - 2, 22, {
    color: COLOR.button, mouseOverColor: COLOR.buttonHover, actions, flags,
  }));
  add(label, root, text(x, y, width, 24, { text: caption, textColor: COLOR.orange, xTextAlignment: 1, yTextAlignment: 1 }));
}

function addPanel(add, root) {
  const { x, y, width, height } = PANEL;
  const textWidth = MODEL_BOX.x - x - 8; // the text column beside the model
  add(COMPONENT.PANEL, root, box(x, y, width, height));
  add(COMPONENT.MODEL_BACK, root, box(MODEL_BOX.x, MODEL_BOX.y, MODEL_BOX.width, MODEL_BOX.height, { color: COLOR.well, hidden: true, isHidden: true }));
  add(COMPONENT.MODEL, root, { type: TYPE_MODEL, rawX: MODEL_BOX.x, rawY: MODEL_BOX.y, rawWidth: MODEL_BOX.width, rawHeight: MODEL_BOX.height,
    width: MODEL_BOX.width, height: MODEL_BOX.height, modelId: -1, npcFullBody: true, rotationX: 160, rotationY: 256, hidden: true, isHidden: true });
  add(COMPONENT.PANEL_ICON, root, { type: TYPE_GRAPHIC, rawX: x + 4, rawY: y + 4, rawWidth: 28, rawHeight: 26, width: 28, height: 26, itemQuantityMode: 0 });
  add(COMPONENT.PANEL_TITLE, root, text(x + 34, y + 2, textWidth - 30, 30, { fontId: 496, textColor: COLOR.orange, yTextAlignment: 1 }));
  add(COMPONENT.PANEL_SUBTITLE, root, text(x + 6, y + 34, textWidth, 16, { textColor: COLOR.text }));
  add(COMPONENT.PANEL_WILDERNESS, root, text(x + 6, y + 52, textWidth, 16));
  add(COMPONENT.PANEL_KILLS, root, text(x + 6, y + 68, textWidth, 36, { textColor: COLOR.gold, fontId: 494 }));
  add(COMPONENT.PANEL_DESCRIPTION, root, text(LOWER.x + 4, LOWER.y, LOWER.width - 8, LOWER.height));
  const button = (index) => x + index * (BUTTONS.width + BUTTONS.gap);
  addButton(add, root, COMPONENT.TELEPORT_BORDER, COMPONENT.TELEPORT_BUTTON, COMPONENT.TELEPORT_LABEL, button(0), BUTTONS.y, BUTTONS.width, "Teleport");
  addButton(add, root, COMPONENT.DROPS_BORDER, COMPONENT.DROPS_BUTTON, COMPONENT.DROPS_LABEL, button(1), BUTTONS.y, BUTTONS.width, "Drops",
    ["Drops", "Simulate 100 kills", "Simulate 1,000 kills"], FLAG_OP1 | FLAG_OP2 | FLAG_OP3);
  addButton(add, root, COMPONENT.FAVOURITE_BORDER, COMPONENT.FAVOURITE_BUTTON, COMPONENT.FAVOURITE_LABEL, button(2), BUTTONS.y, BUTTONS.width, "Favourite");
  add(COMPONENT.REWARDS_TITLE, root, text(LOWER.x + 4, LOWER.y, LOWER.width - 8, 16, { text: "Rarest drops", fontId: 496, textColor: COLOR.orange, hidden: true, isHidden: true }));
  const cell = Math.floor(LOWER.width / REWARD_COLUMNS);
  for (let slot = 0; slot < REWARD_SLOTS; slot++) {
    const cx = LOWER.x + (slot % REWARD_COLUMNS) * cell;
    const cy = LOWER.y + 20 + Math.floor(slot / REWARD_COLUMNS) * 54;
    add(COMPONENT.REWARD_ICON_START + slot, root, { type: TYPE_GRAPHIC, rawX: cx + (cell - 36) / 2, rawY: cy, rawWidth: 36, rawHeight: 32,
      width: 36, height: 32, itemQuantityMode: 0, hidden: true, isHidden: true });
    add(COMPONENT.REWARD_RATE_START + slot, root, text(cx, cy + 32, cell, 16, { fontId: 494, textColor: COLOR.text, xTextAlignment: 1, hidden: true, isHidden: true }));
  }
}

/** `tabLabels` in tab order; the client draws them and switches between the tabs itself. */
function buildInterface(tabLabels) {
  const { widgets, add } = createWidgetGroup(GROUP_ID);
  const root = add(COMPONENT.ROOT, -1, {
    // Size mode 1 is "parent minus raw": 0 fills the 512x334 modal the tabs and list are laid out for.
    rawWidth: 0, rawHeight: 0, widthMode: 1, heightMode: 1,
    width: WIDTH, height: HEIGHT, xPositionMode: 1, yPositionMode: 1,
  });
  add(COMPONENT.FRAME, root, { widthMode: 1, heightMode: 1, width: WIDTH, height: HEIGHT });
  addTabs(add, root);
  addList(add, root);
  addPanel(add, root);
  return {
    groupId: GROUP_ID, widgets,
    search: {
      inputComponent: COMPONENT.SEARCH_INPUT, backgroundComponent: COMPONENT.SEARCH_BOX,
      dataComponent: COMPONENT.DATA, extraDataComponents: DATA_PART_COMPONENTS.slice(1), maxLength: 40, placeholder: "<col=8f7f66>Search any monster, boss or place...</col>",
      caret: "|", textTemplate: "%s", focusColor: COLOR.searchFocus, blurColor: COLOR.search,
    },
    list: {
      viewComponent: COMPONENT.LIST_VIEW, scrollbarComponent: COMPONENT.LIST_SCROLLBAR,
      slotCount: ROW_SLOTS, columns: 1, rowHeight: ROW_HEIGHT,
      backgroundStart: COMPONENT.ROW_BACKGROUND_START, iconStart: COMPONENT.ROW_ICON_START, iconBaseY: 1,
      labelStart: COMPONENT.ROW_LABEL_START, itemLabel: "%name<col=ff5f5f>%detail</col>",
      headerLabel: "<col=ff981f>%name</col>", clickable: true,
      headerSpan: { fontId: 496, color: COLOR.orange, lineColor: 0x4a4237, height: ROW_HEIGHT },
      // The details panel is filled client-side from each row's `panel` text.
      select: {
        op: 1,
        backgroundColor: COLOR.rowSelected,
        texts: {
          title: COMPONENT.PANEL_TITLE, subtitle: COMPONENT.PANEL_SUBTITLE, info: COMPONENT.PANEL_WILDERNESS,
          info2: COMPONENT.PANEL_KILLS, description: COMPONENT.PANEL_DESCRIPTION, favourite: COMPONENT.FAVOURITE_LABEL,
        },
        iconComponent: COMPONENT.PANEL_ICON,
        showComponents: BUTTON_COMPONENTS,
      },
    },
    status: { component: COMPONENT.STATUS, matches: "Destinations: %total", empty: "No destinations." },
    tabs: {
      components: tabLabels.map((_, index) => COMPONENT.TAB_START + index),
      labelComponents: tabLabels.map((_, index) => COMPONENT.TAB_LABEL_START + index),
      labels: tabLabels,
      activeTemplate: "<col=ff981f>%s</col>", inactiveTemplate: "<col=b8ab94>%s</col>",
      activeColor: COLOR.tabActive, inactiveColor: COLOR.tab,
      layoutComponent: COMPONENT.LAYOUT, clearQuery: true,
    },
  };
}

module.exports = { GROUP_ID, MAIN_MODAL_UID, COMPONENT, DATA_PART_COMPONENTS, BUTTON_COMPONENTS, MONSTER_COMPONENTS, REWARD_SLOTS, TAB_COUNT, ROW_SLOTS, uid, buildInterface };
