/**
 * The ::teleports window in the design kit's look (designKit.js createPanel): tabs, a search box, a
 * list of destinations, and the picked destination's details: under the list on an upright phone,
 * beside it on a wide or short window. The list is the shared custom-interface runtime's virtual
 * list, so it scrolls, filters, switches tabs and fills the details client-side, and sends each
 * row's id back with its ops.
 */
const { COLOR, FONT, FRAME_PARTS, SCROLLBAR_WIDTH, componentNames, createPanel, tint } = require("../designKit");

const GROUP_ID = 30007;
const REWARD_SLOTS = 12;
const TAB_COUNT = 9;
const ROW_SLOTS = 18;
const ROW_HEIGHT = 32;
// The catalog goes out in parts, one per hidden text component (a text packet holds 64 KB).
// Training and every monster made the catalog larger, so it has room for more parts.
const DATA_PARTS = 11;
// Widgets draw in component order: each backdrop comes before what sits on it.
const COMPONENT = componentNames(FRAME_PARTS, `
  TAB_EDGE_START*${TAB_COUNT} TAB_START*${TAB_COUNT} TAB_LABEL_START*${TAB_COUNT}
  SEARCH_EDGE SEARCH_BOX SEARCH_INPUT STATUS LAYOUT DATA_PART_START*${DATA_PARTS}
  LIST_VIEW LIST_SCROLLBAR ROW_BACKGROUND_START*${ROW_SLOTS} ROW_ICON_START*${ROW_SLOTS} ROW_LABEL_START*${ROW_SLOTS}
  PANEL_EDGE PANEL WELL PANEL_ICON MODEL_BACK MODEL PANEL_TITLE PANEL_SUBTITLE PANEL_WILDERNESS PANEL_KILLS PANEL_DESCRIPTION
  REWARDS_TITLE REWARD_ICON_START*${REWARD_SLOTS} REWARD_RATE_START*${REWARD_SLOTS}
  TELEPORT_BORDER TELEPORT_BUTTON TELEPORT_LABEL FAVOURITE_BORDER FAVOURITE_BUTTON FAVOURITE_LABEL DROPS_BORDER DROPS_BUTTON DROPS_LABEL`);
const range = (start, count) => Array.from({ length: count }, (_, index) => start + index);
const DATA_PART_COMPONENTS = range(COMPONENT.DATA_PART_START, DATA_PARTS);
const TELEPORT = [COMPONENT.TELEPORT_BORDER, COMPONENT.TELEPORT_BUTTON, COMPONENT.TELEPORT_LABEL];
const FAVOURITE = [COMPONENT.FAVOURITE_BORDER, COMPONENT.FAVOURITE_BUTTON, COMPONENT.FAVOURITE_LABEL];
const DROPS = [COMPONENT.DROPS_BORDER, COMPONENT.DROPS_BUTTON, COMPONENT.DROPS_LABEL];
/** The details' buttons: hidden while there is nothing to go to. */
const BUTTON_COMPONENTS = [...TELEPORT, ...FAVOURITE];
/** Shown only while a monster or boss is selected (the server shows and hides them). */
const MONSTER_COMPONENTS = [COMPONENT.MODEL_BACK, COMPONENT.MODEL, ...DROPS, COMPONENT.REWARDS_TITLE,
  ...range(COMPONENT.REWARD_ICON_START, REWARD_SLOTS), ...range(COMPONENT.REWARD_RATE_START, REWARD_SLOTS)];
const ROW_ACTIONS = ["Select", "Teleport", "Favourite"];
const BUTTON_HEIGHT = 34;
const REWARD_CELL = 48;
const PAD = 8;

function buildWith(tabLabels) {
  return (parts) => {
    tabLabels.forEach((label, index) => {
      parts.box(COMPONENT.TAB_EDGE_START + index, undefined, { color: COLOR.line });
      parts.box(COMPONENT.TAB_START + index, undefined, { color: COLOR.tab, actions: ["Open"], flags: 2 });
      parts.text(COMPONENT.TAB_LABEL_START + index, undefined, { fontId: FONT.small.id, xTextAlignment: 1 });
    });
    parts.framed([COMPONENT.SEARCH_EDGE, COMPONENT.SEARCH_BOX], undefined, "card", { actions: ["Search"], flags: 2 });
    parts.text(COMPONENT.SEARCH_INPUT, undefined, { actions: ["Search"], flags: 2 });
    parts.text(COMPONENT.STATUS, undefined, { fontId: FONT.small.id, textColor: COLOR.muted, xTextAlignment: 2 });
    for (const component of [COMPONENT.LAYOUT, ...DATA_PART_COMPONENTS]) parts.hidden(component);
    const list = parts.layer(COMPONENT.LIST_VIEW);
    parts.layer(COMPONENT.LIST_SCROLLBAR, undefined, { noClickThrough: true });
    for (let slot = 0; slot < ROW_SLOTS; slot++) {
      parts.box(COMPONENT.ROW_BACKGROUND_START + slot, list, { widthMode: 1, rawHeight: ROW_HEIGHT - 3, height: ROW_HEIGHT - 3, mouseOverColor: COLOR.on });
      parts.item(COMPONENT.ROW_ICON_START + slot, list, { rawX: 6, rawWidth: 29, rawHeight: 26, width: 29, height: 26 });
      parts.text(COMPONENT.ROW_LABEL_START + slot, list, { rawX: 40, rawWidth: 42, widthMode: 1, rawHeight: ROW_HEIGHT - 3, height: ROW_HEIGHT - 3, actions: ROW_ACTIONS, flags: 2 | 4 | 8 });
    }
    parts.framed([COMPONENT.PANEL_EDGE, COMPONENT.PANEL]);
    parts.well(COMPONENT.WELL);
    parts.item(COMPONENT.PANEL_ICON);
    parts.well(COMPONENT.MODEL_BACK, undefined, { hidden: true, isHidden: true });
    parts.model(COMPONENT.MODEL, undefined, { hidden: true, isHidden: true });
    parts.text(COMPONENT.PANEL_TITLE, undefined, { fontId: FONT.bold.id, lineHeight: FONT.bold.line, textColor: COLOR.orange, yTextAlignment: 0 });
    for (const component of [COMPONENT.PANEL_SUBTITLE, COMPONENT.PANEL_WILDERNESS, COMPONENT.PANEL_KILLS, COMPONENT.PANEL_DESCRIPTION]) parts.text(component, undefined, { textColor: component === COMPONENT.PANEL_DESCRIPTION ? COLOR.text : COLOR.muted, yTextAlignment: 0 });
    const hidden = { hidden: true, isHidden: true };
    parts.text(COMPONENT.REWARDS_TITLE, undefined, { text: "Rarest drops", fontId: FONT.bold.id, textColor: COLOR.orange, ...hidden });
    for (let slot = 0; slot < REWARD_SLOTS; slot++) {
      parts.item(COMPONENT.REWARD_ICON_START + slot, undefined, hidden);
      parts.text(COMPONENT.REWARD_RATE_START + slot, undefined, { fontId: FONT.small.id, xTextAlignment: 1, ...hidden });
    }
    parts.button(TELEPORT, undefined, "Teleport", { tone: "primary" });
    parts.button(DROPS, undefined, "Drops", { actions: ["Drops", "Simulate 100 kills", "Simulate 1,000 kills"], ...hidden });
    parts.button(FAVOURITE, undefined, "Favourite");
    return {
      search: {
        inputComponent: COMPONENT.SEARCH_INPUT, backgroundComponent: COMPONENT.SEARCH_BOX,
        dataComponent: DATA_PART_COMPONENTS[0], extraDataComponents: DATA_PART_COMPONENTS.slice(1), maxLength: 40, placeholder: tint("muted", "Search..."),
        caret: "|", textTemplate: "%s", focusColor: COLOR.on, blurColor: COLOR.card,
      },
      list: {
        viewComponent: COMPONENT.LIST_VIEW, scrollbarComponent: COMPONENT.LIST_SCROLLBAR,
        slotCount: ROW_SLOTS, columns: 1, rowHeight: ROW_HEIGHT,
        backgroundStart: COMPONENT.ROW_BACKGROUND_START, iconStart: COMPONENT.ROW_ICON_START, iconBaseY: 1,
        labelStart: COMPONENT.ROW_LABEL_START, itemLabel: `%name${tint("red", "%detail")}`,
        headerLabel: tint("orange", "%name"), clickable: true,
        headerSpan: { fontId: FONT.bold.id, color: COLOR.orange, lineColor: COLOR.face, height: ROW_HEIGHT },
        // The details are filled client-side from each row's `panel` text.
        select: {
          op: 1,
          backgroundColor: COLOR.tabOn,
          texts: {
            title: COMPONENT.PANEL_TITLE, subtitle: COMPONENT.PANEL_SUBTITLE, info: COMPONENT.PANEL_WILDERNESS,
            info2: COMPONENT.PANEL_KILLS, description: COMPONENT.PANEL_DESCRIPTION, favourite: COMPONENT.FAVOURITE_LABEL,
          },
          iconComponent: COMPONENT.PANEL_ICON,
          showComponents: BUTTON_COMPONENTS,
        },
      },
      status: { component: COMPONENT.STATUS, matches: "%total places", empty: "No places" },
      tabs: {
        components: range(COMPONENT.TAB_START, TAB_COUNT),
        labelComponents: range(COMPONENT.TAB_LABEL_START, TAB_COUNT),
        labels: tabLabels,
        activeTemplate: tint("tabOnText", "%s"), inactiveTemplate: tint("tabText", "%s"),
        activeColor: COLOR.tabOn, inactiveColor: COLOR.tab,
        layoutComponent: COMPONENT.LAYOUT, clearQuery: true,
      },
    };
  };
}

/** Buttons across the bottom, then the drops (or the description), the model and its facts on top. */
function placeDetails(put, x, y, width, height, stacked) {
  put.framed([COMPONENT.PANEL_EDGE, COMPONENT.PANEL], x, y, width, height);
  const left = x + PAD, inner = width - PAD * 2;
  const buttonsY = y + height - PAD - BUTTON_HEIGHT;
  const third = Math.floor((inner - 12) / 3);
  put.button(TELEPORT, left, buttonsY, third, BUTTON_HEIGHT);
  put.button(FAVOURITE, left + third + 6, buttonsY, third, BUTTON_HEIGHT);
  put.button(DROPS, left + (third + 6) * 2, buttonsY, inner - (third + 6) * 2, BUTTON_HEIGHT);

  // One line of rewards under the list, two beside it when there is room.
  const columns = stacked ? REWARD_SLOTS : REWARD_SLOTS / 2;
  const rows = stacked || height < 330 ? 1 : 2;
  const cell = inner / columns;
  const lowerY = buttonsY - 6 - rows * REWARD_CELL - 18;
  put(COMPONENT.REWARDS_TITLE, left, lowerY, inner, 16);
  for (let slot = 0; slot < REWARD_SLOTS; slot++) {
    const at = [left + (slot % columns) * cell, lowerY + 18 + Math.floor(slot / columns) * REWARD_CELL];
    const shown = slot < columns * rows;
    put(COMPONENT.REWARD_ICON_START + slot, at[0] + (cell - 36) / 2, at[1], shown ? 36 : 0, shown ? 32 : 0);
    put(COMPONENT.REWARD_RATE_START + slot, at[0], at[1] + 32, shown ? cell : 0, shown ? 14 : 0);
  }

  const topY = y + PAD, topHeight = lowerY - 6 - topY;
  const above = !stacked && topHeight >= 210; // the model over its facts
  const well = above ? { width: inner, height: topHeight - (inner < 240 ? 134 : 118) } : { width: Math.min(150, Math.floor(inner * 0.4)), height: topHeight };
  for (const component of [COMPONENT.WELL, COMPONENT.MODEL_BACK, COMPONENT.MODEL]) put(component, left, topY, well.width, well.height);
  put(COMPONENT.PANEL_ICON, left + (well.width - 72) / 2, topY + (well.height - 64) / 2, 72, 64);
  const text = above ? { x: left, y: topY + well.height + 6, width: inner } : { x: left + well.width + 10, y: topY, width: inner - well.width - 10 };
  put(COMPONENT.PANEL_TITLE, text.x, text.y, text.width, 18);
  put(COMPONENT.PANEL_SUBTITLE, text.x, text.y + 20, text.width, 15);
  put(COMPONENT.PANEL_WILDERNESS, text.x, text.y + 36, text.width, 15);
  put(COMPONENT.PANEL_KILLS, text.x, text.y + 52, text.width, Math.max(15, topY + topHeight - text.y - 52));
  put(COMPONENT.PANEL_DESCRIPTION, left, lowerY, inner, rows * REWARD_CELL + 18);
}

function place(put, { width, height, wide, x, y, inner, bottom }) {
  // A phone upright has the tabs in two rows and the details under the list.
  const stacked = !wide && height >= 620;
  const columns = stacked ? 5 : TAB_COUNT;
  const tabHeight = wide || stacked ? 30 : 24;
  for (let index = 0; index < TAB_COUNT; index++) {
    const row = Math.floor(index / columns);
    const across = Math.min(columns, TAB_COUNT - row * columns);
    const tabWidth = (inner - (across - 1) * 4) / across;
    const at = [Math.round(x + (index % columns) * (tabWidth + 4)), y + row * (tabHeight + 4), Math.round(tabWidth), tabHeight];
    put.framed([COMPONENT.TAB_EDGE_START + index, COMPONENT.TAB_START + index], ...at);
    put(COMPONENT.TAB_LABEL_START + index, ...at);
  }
  const top = y + Math.ceil(TAB_COUNT / columns) * (tabHeight + 4) + 2;
  const listWidth = stacked ? inner : Math.floor(inner * (wide ? 0.5 : 0.54));
  put.framed([COMPONENT.SEARCH_EDGE, COMPONENT.SEARCH_BOX], x, top, listWidth, 30);
  put(COMPONENT.SEARCH_INPUT, x + 10, top, listWidth - 80, 30);
  put(COMPONENT.STATUS, x + listWidth - 76, top, 68, 30);
  // Long names fit a narrow list in the small font.
  for (let slot = 0; slot < ROW_SLOTS; slot++) put.look(COMPONENT.ROW_LABEL_START + slot, COLOR.text, listWidth < 300 ? FONT.small.id : FONT.body.id);
  const details = stacked ? { x, y: bottom - 246, width: inner, height: 246 }
    : { x: x + listWidth + 8, y: top, width: inner - listWidth - 8, height: bottom - top };
  const listY = top + 36;
  const listBottom = stacked ? details.y - 6 : bottom;
  put(COMPONENT.LIST_VIEW, x, listY, listWidth - SCROLLBAR_WIDTH - 2, listBottom - listY);
  put(COMPONENT.LIST_SCROLLBAR, x + listWidth - SCROLLBAR_WIDTH + 2, listY, SCROLLBAR_WIDTH, listBottom - listY);
  placeDetails(put, details.x, details.y, details.width, details.height, stacked);
}

/** `tabLabels` in tab order; the client draws them and switches between the tabs itself. */
const createWindow = (tabLabels) => createPanel({
  groupId: GROUP_ID, title: "Teleports", components: COMPONENT, desktop: { maxWidth: 700, maxHeight: 600 }, build: buildWith(tabLabels), place,
});
const uid = (component) => (GROUP_ID << 16) | component;

module.exports = { GROUP_ID, COMPONENT, DATA_PART_COMPONENTS, BUTTON_COMPONENTS, MONSTER_COMPONENTS, REWARD_SLOTS, TAB_COUNT, ROW_SLOTS, uid, createWindow };
