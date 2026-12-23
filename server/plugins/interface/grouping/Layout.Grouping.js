"use strict";

/**
 * The ::group window in the design kit's look: Group, Invites and Find tabs over a searchable list,
 * and the selected row's details with up to two actions: under the list on an upright phone, beside
 * it on a wide or short window. The list is the shared custom-interface runtime's
 * (widgets/custom/CustomInterfaceRuntime.ts): it filters, switches tabs and fills the details
 * client-side, and sends each row's id back with the click.
 */
const { COLOR, FONT, FRAME_PARTS, SCROLLBAR_WIDTH, componentNames, createPanel, tint } = require("../designKit");

const GROUP_ID = 30020;
const TAB_LABELS = ["Group", "Invites", "Find"];
const ROW_SLOTS = 24;
const ROW_HEIGHT = 30;
const COMPONENT = componentNames(FRAME_PARTS, `
  TAB_EDGE_START*3 TAB_START*3 TAB_LABEL_START*3 SEARCH_EDGE SEARCH_BOX SEARCH_INPUT STATUS DATA LAYOUT
  LIST_VIEW LIST_SCROLLBAR ROW_BACKGROUND_START*${ROW_SLOTS} ROW_LABEL_START*${ROW_SLOTS}
  PANEL_EDGE PANEL PANEL_TITLE PANEL_SUBTITLE PANEL_INFO PANEL_INFO2 PANEL_DESCRIPTION
  PRIMARY_EDGE PRIMARY_BUTTON PRIMARY_LABEL SECONDARY_EDGE SECONDARY_BUTTON SECONDARY_LABEL`);
const BUTTONS = [
  { edge: COMPONENT.PRIMARY_EDGE, button: COMPONENT.PRIMARY_BUTTON, label: COMPONENT.PRIMARY_LABEL },
  { edge: COMPONENT.SECONDARY_EDGE, button: COMPONENT.SECONDARY_BUTTON, label: COMPONENT.SECONDARY_LABEL },
];
const uid = (component) => (GROUP_ID << 16) | component;

function build(parts) {
  TAB_LABELS.forEach((_, index) => {
    parts.box(COMPONENT.TAB_EDGE_START + index, undefined, { color: COLOR.line });
    parts.box(COMPONENT.TAB_START + index, undefined, { color: COLOR.tab, actions: ["Open"], flags: 2 });
    parts.text(COMPONENT.TAB_LABEL_START + index, undefined, { xTextAlignment: 1 });
  });
  parts.framed([COMPONENT.SEARCH_EDGE, COMPONENT.SEARCH_BOX], undefined, "card", { actions: ["Search"], flags: 2 });
  parts.text(COMPONENT.SEARCH_INPUT, undefined, { actions: ["Search"], flags: 2 });
  parts.text(COMPONENT.STATUS, undefined, { fontId: FONT.small.id, textColor: COLOR.muted, xTextAlignment: 2 });
  parts.hidden(COMPONENT.DATA);
  parts.hidden(COMPONENT.LAYOUT);
  const list = parts.layer(COMPONENT.LIST_VIEW);
  parts.layer(COMPONENT.LIST_SCROLLBAR, undefined, { noClickThrough: true });
  const tall = { rawHeight: ROW_HEIGHT - 3, height: ROW_HEIGHT - 3 };
  for (let slot = 0; slot < ROW_SLOTS; slot++) {
    parts.box(COMPONENT.ROW_BACKGROUND_START + slot, list, { widthMode: 1, ...tall, mouseOverColor: COLOR.on });
    parts.text(COMPONENT.ROW_LABEL_START + slot, list, { rawX: 10, rawWidth: 14, widthMode: 1, ...tall, actions: ["Select"], flags: 2 });
  }
  parts.framed([COMPONENT.PANEL_EDGE, COMPONENT.PANEL]);
  parts.text(COMPONENT.PANEL_TITLE, undefined, { fontId: FONT.bold.id, textColor: COLOR.orange });
  for (const component of [COMPONENT.PANEL_SUBTITLE, COMPONENT.PANEL_INFO, COMPONENT.PANEL_INFO2, COMPONENT.PANEL_DESCRIPTION]) {
    parts.text(component, undefined, { textColor: component === COMPONENT.PANEL_SUBTITLE ? COLOR.muted : COLOR.text, yTextAlignment: 0 });
  }
  BUTTONS.forEach(({ edge, button, label }, index) => parts.button([edge, button, label], undefined, "", { tone: index ? "normal" : "primary", actions: ["Select"], hidden: true, isHidden: true }));
  return {
    search: {
      inputComponent: COMPONENT.SEARCH_INPUT, backgroundComponent: COMPONENT.SEARCH_BOX,
      dataComponent: COMPONENT.DATA, maxLength: 12, placeholder: tint("muted", "Search names..."),
      caret: "|", textTemplate: "%s", focusColor: COLOR.on, blurColor: COLOR.card,
    },
    list: {
      viewComponent: COMPONENT.LIST_VIEW, scrollbarComponent: COMPONENT.LIST_SCROLLBAR,
      slotCount: ROW_SLOTS, columns: 1, rowHeight: ROW_HEIGHT, textOnly: true,
      backgroundStart: COMPONENT.ROW_BACKGROUND_START, iconStart: COMPONENT.ROW_LABEL_START,
      itemLabel: `%name${tint("muted", "%detail")}`, headerLabel: tint("orange", "%name"), clickable: true,
      select: {
        op: 1, backgroundColor: COLOR.tabOn,
        texts: {
          title: COMPONENT.PANEL_TITLE, subtitle: COMPONENT.PANEL_SUBTITLE, info: COMPONENT.PANEL_INFO,
          info2: COMPONENT.PANEL_INFO2, description: COMPONENT.PANEL_DESCRIPTION,
          primary: COMPONENT.PRIMARY_LABEL, secondary: COMPONENT.SECONDARY_LABEL,
        },
        // Shown at once; the server hides a button the selected row has no action for.
        showComponents: BUTTONS.flatMap(({ edge, button, label }) => [edge, button, label]),
      },
    },
    status: { component: COMPONENT.STATUS, matches: "%total listed", empty: "None" },
    tabs: {
      components: TAB_LABELS.map((_, index) => COMPONENT.TAB_START + index),
      labelComponents: TAB_LABELS.map((_, index) => COMPONENT.TAB_LABEL_START + index),
      labels: TAB_LABELS,
      activeTemplate: tint("tabOnText", "%s"), inactiveTemplate: tint("tabText", "%s"),
      activeColor: COLOR.tabOn, inactiveColor: COLOR.tab,
      layoutComponent: COMPONENT.LAYOUT, clearQuery: true,
    },
  };
}

function place(put, { width, height, x, y, inner, bottom }) {
  const stacked = width < 600 && height >= 500;
  const tab = (inner - 8) / 3;
  TAB_LABELS.forEach((_, index) => {
    const at = [Math.round(x + index * (tab + 4)), y, Math.round(tab), 30];
    put.framed([COMPONENT.TAB_EDGE_START + index, COMPONENT.TAB_START + index], ...at);
    put(COMPONENT.TAB_LABEL_START + index, ...at);
  });
  const top = y + 38;
  const listWidth = stacked ? inner : Math.floor(inner * 0.54);
  const panel = stacked ? { x, y: bottom - 168, width: inner, height: 168 } : { x: x + listWidth + 8, y: top, width: inner - listWidth - 8, height: bottom - top };
  const listBottom = stacked ? panel.y - 6 : bottom;
  put.framed([COMPONENT.SEARCH_EDGE, COMPONENT.SEARCH_BOX], x, top, listWidth, 30);
  put(COMPONENT.SEARCH_INPUT, x + 10, top, listWidth - 80, 30);
  put(COMPONENT.STATUS, x + listWidth - 72, top, 64, 30);
  put(COMPONENT.LIST_VIEW, x, top + 36, listWidth - SCROLLBAR_WIDTH - 2, listBottom - top - 36);
  put(COMPONENT.LIST_SCROLLBAR, x + listWidth - SCROLLBAR_WIDTH + 2, top + 36, SCROLLBAR_WIDTH, listBottom - top - 36);
  put.framed([COMPONENT.PANEL_EDGE, COMPONENT.PANEL], panel.x, panel.y, panel.width, panel.height);
  const left = panel.x + 10, wide = panel.width - 20;
  put(COMPONENT.PANEL_TITLE, left, panel.y + 8, wide, 18);
  put(COMPONENT.PANEL_SUBTITLE, left, panel.y + 28, wide, 15);
  put(COMPONENT.PANEL_INFO, left, panel.y + 46, wide, 15);
  put(COMPONENT.PANEL_INFO2, left, panel.y + 62, wide, 15);
  put(COMPONENT.PANEL_DESCRIPTION, left, panel.y + (stacked ? 46 : 80), wide, stacked ? 70 : panel.height - 130);
  const half = (wide - 6) / 2;
  BUTTONS.forEach(({ edge, button, label }, index) => put.button([edge, button, label], left + index * (half + 6), panel.y + panel.height - 44, half, 34));
}

const PANEL = createPanel({ groupId: GROUP_ID, title: "Grouping", components: COMPONENT, desktop: { maxWidth: 640, maxHeight: 520 }, tall: ({ height }) => Math.min(height, 520), build, place });

module.exports = { GROUP_ID, COMPONENT, TAB_LABELS, ROW_SLOTS, BUTTONS, PANEL, uid };
