/**
 * The talents widget group (custom): a tab per tree, the tree's talents by tier on the left,
 * the selected talent on the right with Add point and Reset tree. Built on the shared
 * custom-interface list runtime, like ::teleports.
 */
const { FLAG_OP1, FLAG_OP2, TYPE_GRAPHIC, TYPE_RECTANGLE, TYPE_TEXT, createWidgetGroup } = require("../../interface/widgetGroup");

const GROUP_ID = 30041;
const MAIN_MODAL_UID = (161 << 16) | 16;
const COMPONENT = {
  ROOT: 0, FRAME: 1, SEARCH_BOX: 2, SEARCH_INPUT: 3, STATUS: 4, DATA: 5, LIST_VIEW: 6, LIST_SCROLLBAR: 7,
  PANEL: 8, PANEL_TITLE: 10, PANEL_SUBTITLE: 11, PANEL_RANK: 12, PANEL_NEXT: 13, PANEL_DESCRIPTION: 14,
  ADD_BUTTON: 15, ADD_LABEL: 16, RESET_BUTTON: 17, RESET_LABEL: 18, LAYOUT: 19, POINTS: 9,
  TAB_START: 20, TAB_LABEL_START: 30, ROW_BACKGROUND_START: 40, ROW_ICON_START: 60, ROW_LABEL_START: 80,
};
const WIDTH = 512;
const HEIGHT = 334;
const TAB_COUNT = 3;
const TAB_WIDTH = 96;
const TAB_STEP = 100;
const ROW_SLOTS = 11;
const ROW_HEIGHT = 24;
const LIST = { x: 14, y: 104, width: 282, height: 216 };
const PANEL = { x: 318, y: 62, width: 180, height: 258 };
const uid = (component) => (GROUP_ID << 16) | component;

const text = (x, y, width, height, overrides = {}) => ({
  type: TYPE_TEXT, rawX: x, rawY: y, rawWidth: width, rawHeight: height, width, height,
  text: "", fontId: 494, textColor: 0xeee3cf, textShadowed: true, ...overrides,
});
const box = (x, y, width, height, overrides = {}) => ({
  type: TYPE_RECTANGLE, rawX: x, rawY: y, rawWidth: width, rawHeight: height, width, height,
  filled: true, color: 0x17120e, opacity: 24, ...overrides,
});

function addTabs(add, root) {
  for (let index = 0; index < TAB_COUNT; index++) {
    const x = 14 + index * TAB_STEP;
    add(COMPONENT.TAB_START + index, root, box(x, 34, TAB_WIDTH, 22, {
      color: 0x2e2519, opacity: 0, mouseOverColor: 0x4a3b26, actions: ["Open"], flags: FLAG_OP1,
    }));
    add(COMPONENT.TAB_LABEL_START + index, root, text(x, 34, TAB_WIDTH, 22, { textColor: 0xffd27f, xTextAlignment: 1, yTextAlignment: 1 }));
  }
  add(COMPONENT.POINTS, root, text(318, 34, 180, 22, { textColor: 0xffd27f, xTextAlignment: 2, yTextAlignment: 1 }));
}

function addList(add, root) {
  add(COMPONENT.SEARCH_BOX, root, box(14, 62, 298, 22, { color: 0x2a2218, opacity: 0, mouseOverColor: 0x3d3224, actions: ["Search"], flags: FLAG_OP1 }));
  add(COMPONENT.SEARCH_INPUT, root, text(22, 62, 286, 22, { yTextAlignment: 1, actions: ["Search"], flags: FLAG_OP1 }));
  add(COMPONENT.STATUS, root, text(14, 86, 298, 16, { textColor: 0xb8ab94, yTextAlignment: 1 }));
  add(COMPONENT.DATA, root, { type: TYPE_TEXT, hidden: true, isHidden: true });
  add(COMPONENT.LAYOUT, root, { type: TYPE_TEXT, hidden: true, isHidden: true });
  const list = add(COMPONENT.LIST_VIEW, root, {
    rawX: LIST.x, rawY: LIST.y, rawWidth: LIST.width, rawHeight: LIST.height,
    width: LIST.width, height: LIST.height, scrollWidth: LIST.width, scrollHeight: LIST.height,
  });
  add(COMPONENT.LIST_SCROLLBAR, root, {
    rawX: LIST.x + LIST.width, rawY: LIST.y, rawWidth: 16, rawHeight: LIST.height, width: 16, height: LIST.height, noClickThrough: true,
  });
  for (let slot = 0; slot < ROW_SLOTS; slot++) {
    add(COMPONENT.ROW_BACKGROUND_START + slot, list, box(0, 0, LIST.width - 2, ROW_HEIGHT - 2, { color: 0x221b14, mouseOverColor: 0x46392a }));
    add(COMPONENT.ROW_ICON_START + slot, list, {
      type: TYPE_GRAPHIC, rawX: 0, rawY: 0, rawWidth: 1, rawHeight: 1, width: 1, height: 1, itemQuantityMode: 0,
    });
    add(COMPONENT.ROW_LABEL_START + slot, list, text(8, 0, LIST.width - 14, ROW_HEIGHT - 2, {
      yTextAlignment: 1, actions: ["Select", "Add point"], flags: FLAG_OP1 | FLAG_OP2,
    }));
  }
}

function addPanel(add, root) {
  const { x, y, width, height } = PANEL;
  add(COMPONENT.PANEL, root, box(x, y, width, height));
  add(COMPONENT.PANEL_TITLE, root, text(x + 6, y + 4, width - 12, 20, { fontId: 496, textColor: 0xff981f, yTextAlignment: 1 }));
  add(COMPONENT.PANEL_SUBTITLE, root, text(x + 6, y + 24, width - 12, 16, { textColor: 0xb8ab94, yTextAlignment: 1 }));
  add(COMPONENT.PANEL_RANK, root, text(x + 6, y + 42, width - 12, 16, { textColor: 0xffffff }));
  add(COMPONENT.PANEL_NEXT, root, text(x + 6, y + 58, width - 12, 30, { textColor: 0xff7f7f }));
  add(COMPONENT.PANEL_DESCRIPTION, root, text(x + 6, y + 90, width - 12, height - 128));
  const buttonWidth = (width - 18) / 2;
  const buttonY = y + height - 30;
  add(COMPONENT.ADD_BUTTON, root, box(x + 6, buttonY, buttonWidth, 24, {
    color: 0x5a4320, opacity: 0, mouseOverColor: 0x7a5c2c, actions: ["Add point"], flags: FLAG_OP1,
  }));
  add(COMPONENT.ADD_LABEL, root, text(x + 6, buttonY, buttonWidth, 24, { text: "Add point", textColor: 0xffffff, xTextAlignment: 1, yTextAlignment: 1 }));
  add(COMPONENT.RESET_BUTTON, root, box(x + 12 + buttonWidth, buttonY, buttonWidth, 24, {
    color: 0x2e2519, opacity: 0, mouseOverColor: 0x4a3b26, actions: ["Reset tree"], flags: FLAG_OP1,
  }));
  add(COMPONENT.RESET_LABEL, root, text(x + 12 + buttonWidth, buttonY, buttonWidth, 24, { text: "Reset tree", textColor: 0xffd27f, xTextAlignment: 1, yTextAlignment: 1 }));
}

function buildInterface(tabLabels) {
  const { widgets, add } = createWidgetGroup(GROUP_ID);
  const root = add(COMPONENT.ROOT, -1, {
    rawWidth: 18, rawHeight: 18, widthMode: 1, heightMode: 1,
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
      dataComponent: COMPONENT.DATA, maxLength: 30, placeholder: "<col=8f7f66>Search talents...</col>",
      caret: "|", textTemplate: "%s", focusColor: 0x3a3125, blurColor: 0x2b241b,
    },
    list: {
      viewComponent: COMPONENT.LIST_VIEW, scrollbarComponent: COMPONENT.LIST_SCROLLBAR,
      slotCount: ROW_SLOTS, columns: 1, rowHeight: ROW_HEIGHT,
      backgroundStart: COMPONENT.ROW_BACKGROUND_START, iconStart: COMPONENT.ROW_ICON_START, iconBaseY: 1,
      labelStart: COMPONENT.ROW_LABEL_START, itemLabel: "%name<col=ffd27f>%detail</col>",
      headerLabel: "<col=ff981f>%name</col>", clickable: true,
      select: {
        op: 1,
        texts: {
          title: COMPONENT.PANEL_TITLE, subtitle: COMPONENT.PANEL_SUBTITLE, info: COMPONENT.PANEL_RANK,
          info2: COMPONENT.PANEL_NEXT, description: COMPONENT.PANEL_DESCRIPTION, favourite: COMPONENT.ADD_LABEL,
        },
        showComponents: [COMPONENT.ADD_BUTTON, COMPONENT.ADD_LABEL],
      },
    },
    status: { component: COMPONENT.STATUS, matches: "Talents: %total", empty: "No talents match." },
    tabs: {
      components: tabLabels.map((_, index) => COMPONENT.TAB_START + index),
      labelComponents: tabLabels.map((_, index) => COMPONENT.TAB_LABEL_START + index),
      labels: tabLabels,
      activeTemplate: "<col=ffffff>%s</col>", inactiveTemplate: "<col=ffd27f>%s</col>",
      layoutComponent: COMPONENT.LAYOUT, clearQuery: true,
    },
  };
}

module.exports = { GROUP_ID, MAIN_MODAL_UID, COMPONENT, ROW_SLOTS, TAB_COUNT, uid, buildInterface };
