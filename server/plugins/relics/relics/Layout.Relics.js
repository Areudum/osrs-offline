/**
 * The Relics window's widget group (custom): our own build that looks like the Leagues relic window
 * (league_relics, 655) from its sprites in the cache: the steel frame and title (script 227, as the
 * real window's 228 draws it), its stone backdrops (sprites 897 and 1040, tiled), the tier list on
 * the left with the tier marks (5335 open, 5362 shut), the tier's relics as their pentagon icons
 * with the gold pentagon (6301) glowing behind the ones you own, and the details panel with Unlock.
 * Unlike OSRS any number of relics a tier can be owned, so every relic has its own icon widgets,
 * shown when its tier is. The window is the usual 512 x 334 modal, which a phone scales to its width;
 * on a phone held upright it may be taller (portraitFill): the details panel grows down with it.
 */
const { FLAG_OP1, TYPE_GRAPHIC, TYPE_RECTANGLE, TYPE_TEXT, createWidgetGroup } = require("../../interface/widgetGroup");
const { TIERS, RELICS } = require("./Common.Relics");

const GROUP_ID = 30091;
const MAIN_MODAL_UID = (161 << 16) | 16;
const uid = (component) => (GROUP_ID << 16) | component;

const SPRITE = { stoneDark: 897, stoneLight: 1040, tierOpen: 5335, tierShut: 5362, glow: 6301, divider: 5447 };
const COLOR = {
  orange: 0xff981f, gold: 0xffd27a, text: 0xe6d6b0, muted: 0xb8ab94, green: 0x46c846, red: 0xd04040,
  row: 0x2b2620, rowOpen: 0x3a3226, rowSelected: 0x6e5a36, edge: 0x4a4237, panel: 0x231f1a,
  button: 0x5a4a2e, buttonHover: 0x6e5a36, buttonEdge: 0x8a7040, buttonOff: 0x3a352e, shade: 0x000000,
};
const SLOTS = Math.max(...TIERS.map((tier) => tier.relics.length));
const LIST = { x: 10, y: 62, width: 168, rowHeight: 21 };
const RIGHT = { x: 186, y: 62, width: 316 };
const SLOT_WIDTH = Math.floor(RIGHT.width / SLOTS);
const ICON = { size: 52, y: 97, glow: 64 };
/** Relic names: up to two lines under the icon, inset so neighbours never touch. */
const NAME = { inset: 4, y: ICON.y + ICON.size + 2, height: 26 };
const DETAILS = { x: RIGHT.x, y: 178, width: RIGHT.width, height: 148 };
/** The gold box round the selected relic: below the tier's state line, above the details. */
const SELECT = { y: RIGHT.y + 31, height: DETAILS.y - RIGHT.y - 32 };
const HEIGHT = 334;
const HEADER_WIDTH = 488;
/** Hangs a widget from the window's bottom (y mode 2), so it stays there in a taller window. */
const fromBottom = (top, height) => ({ rawY: HEIGHT - top - height, yPositionMode: 2 });
/** Grows a widget with the window: height mode 1 is the parent's height minus the raw height. */
const grows = (top, height) => ({ rawHeight: HEIGHT - height, heightMode: 1, rawY: top });

const C = {
  ROOT: 0, FRAME: 1, BACK_LEFT: 2, BACK_RIGHT: 3, HEADER: 4, HEADER_RIGHT: 5, SUBHEADER: 6, DIVIDER: 7,
  DETAILS_BACK: 10, DETAIL_NAME: 11, DETAIL_STATUS: 12, DETAIL_TEXT: 13,
  UNLOCK_BORDER: 14, UNLOCK_BUTTON: 15, UNLOCK_LABEL: 16, CHOOSE_BORDER: 17, CHOOSE_BUTTON: 18, CHOOSE_LABEL: 19,
  DETAIL_PRICE: 20,
  TIER_BG_START: 40, TIER_OPEN_START: 60, TIER_SHUT_START: 80, TIER_TEXT_START: 100, TIER_COUNT_START: 120, TIER_HIT_START: 140,
  SLOT_SELECT_START: 160,
  RELIC_GLOW_START: 200, RELIC_ICON_START: 260, RELIC_SHADE_START: 320, RELIC_NAME_START: 380, RELIC_HIT_START: 440,
  // Past the relics, so the tier's title and state draw over an owned relic's glow.
  TIER_TITLE: 500, TIER_STATE: 501,
};

const text = (x, y, width, height, overrides = {}) => ({
  type: TYPE_TEXT, rawX: x, rawY: y, rawWidth: width, rawHeight: height, width, height,
  text: "", fontId: 494, textColor: COLOR.text, textShadowed: true, ...overrides,
});
const box = (x, y, width, height, overrides = {}) => ({
  type: TYPE_RECTANGLE, rawX: x, rawY: y, rawWidth: width, rawHeight: height, width, height,
  filled: true, color: COLOR.panel, opacity: 0, ...overrides,
});
const graphic = (x, y, width, height, spriteId, overrides = {}) => ({
  type: TYPE_GRAPHIC, rawX: x, rawY: y, rawWidth: width, rawHeight: height, width, height, spriteId, ...overrides,
});
const hidden = { hidden: true, isHidden: true };

/** Where slot `slot` (0-3) of the shown tier draws its icon. */
function slotX(slot, count) {
  const left = RIGHT.x + Math.floor((RIGHT.width - count * SLOT_WIDTH) / 2);
  return left + slot * SLOT_WIDTH;
}

function addButton(add, root, [border, button, label], x, y, width, height, caption, anchor, extra = {}) {
  add(border, root, box(x, y, width, height, { color: COLOR.buttonEdge, ...anchor(y, height), ...extra }));
  add(button, root, box(x + 1, y + 1, width - 2, height - 2, {
    color: COLOR.button, mouseOverColor: COLOR.buttonHover, actions: [caption], flags: FLAG_OP1, ...anchor(y + 1, height - 2), ...extra,
  }));
  add(label, root, text(x, y, width, height, { text: caption, fontId: 495, textColor: COLOR.orange, xTextAlignment: 1, yTextAlignment: 1, ...anchor(y, height), ...extra }));
}

function build() {
  const { widgets, add } = createWidgetGroup(GROUP_ID);
  const root = add(C.ROOT, -1, {
    rawWidth: 0, rawHeight: 0, widthMode: 1, heightMode: 1, width: 512, height: 334, xPositionMode: 1, yPositionMode: 1,
  });
  add(C.FRAME, root, { widthMode: 1, heightMode: 1, width: 512, height: 334 });
  add(C.BACK_LEFT, root, graphic(6, 28, LIST.width + 10, 300, SPRITE.stoneLight, { spriteTiling: true, ...grows(28, 300) }));
  add(C.BACK_RIGHT, root, graphic(LIST.width + 16, 28, 490 - LIST.width, 300, SPRITE.stoneDark, { spriteTiling: true, ...grows(28, 300) }));
  add(C.HEADER, root, text(12, 30, HEADER_WIDTH, 16, { fontId: 495, textColor: COLOR.orange, yTextAlignment: 1 }));
  add(C.HEADER_RIGHT, root, text(12 + HEADER_WIDTH - 200, 30, 200, 16, { fontId: 495, textColor: COLOR.gold, xTextAlignment: 2, yTextAlignment: 1 }));
  add(C.SUBHEADER, root, text(12, 46, HEADER_WIDTH, 14, { textColor: COLOR.muted, yTextAlignment: 1 }));
  add(C.DIVIDER, root, box(LIST.x + LIST.width + 3, LIST.y, 1, TIERS.length * LIST.rowHeight, { color: COLOR.edge }));
  TIERS.forEach((tier, index) => {
    const y = LIST.y + index * LIST.rowHeight;
    add(C.TIER_BG_START + index, root, box(LIST.x, y, LIST.width, LIST.rowHeight - 1, { color: COLOR.row, opacity: 40 }));
    add(C.TIER_OPEN_START + index, root, graphic(LIST.x + 2, y + 1, 18, 18, SPRITE.tierOpen));
    add(C.TIER_SHUT_START + index, root, graphic(LIST.x + 2, y + 1, 18, 18, SPRITE.tierShut, hidden));
    add(C.TIER_TEXT_START + index, root, text(LIST.x + 24, y, LIST.width - 56, LIST.rowHeight - 1, { yTextAlignment: 1, textColor: COLOR.text }));
    add(C.TIER_COUNT_START + index, root, text(LIST.x + LIST.width - 34, y, 30, LIST.rowHeight - 1, { xTextAlignment: 2, yTextAlignment: 1, textColor: COLOR.muted }));
    add(C.TIER_HIT_START + index, root, text(LIST.x, y, LIST.width, LIST.rowHeight - 1, { actions: ["View"], flags: FLAG_OP1 }));
  });
  add(C.TIER_TITLE, root, text(RIGHT.x, RIGHT.y, RIGHT.width, 18, { fontId: 496, textColor: COLOR.orange, xTextAlignment: 1, yTextAlignment: 1 }));
  add(C.TIER_STATE, root, text(RIGHT.x, RIGHT.y + 16, RIGHT.width, 14, { textColor: COLOR.muted, xTextAlignment: 1, yTextAlignment: 1 }));
  for (let slot = 0; slot < SLOTS; slot++) {
    add(C.SLOT_SELECT_START + slot, root, box(0, SELECT.y, SLOT_WIDTH - 2, SELECT.height, { color: COLOR.gold, filled: false, ...hidden }));
  }
  for (const [index, relic] of RELICS.entries()) {
    const count = TIERS[relic.tier - 1].relics.length;
    const x = slotX(relic.slot, count);
    const centre = x + Math.floor(SLOT_WIDTH / 2);
    add(C.RELIC_GLOW_START + index, root, graphic(centre - ICON.glow / 2, ICON.y - (ICON.glow - ICON.size) / 2 - 2, ICON.glow, ICON.glow, SPRITE.glow, hidden));
    add(C.RELIC_ICON_START + index, root, graphic(centre - ICON.size / 2, ICON.y, ICON.size, ICON.size, relic.sprite, hidden));
    // A shut tier's relics: the same icon, faded, in place of the bright one.
    add(C.RELIC_SHADE_START + index, root, graphic(centre - ICON.size / 2, ICON.y, ICON.size, ICON.size, relic.sprite, { opacity: 130, ...hidden }));
    add(C.RELIC_NAME_START + index, root, text(x + NAME.inset, NAME.y, SLOT_WIDTH - NAME.inset * 2, NAME.height, {
      textColor: COLOR.orange, xTextAlignment: 1, yTextAlignment: 0, ...hidden,
    }));
    add(C.RELIC_HIT_START + index, root, text(x, ICON.y - 6, SLOT_WIDTH, ICON.size + 34, { actions: ["View"], flags: FLAG_OP1, ...hidden }));
  }
  const { x, y, width, height } = DETAILS;
  add(C.DETAILS_BACK, root, box(x, y, width, height, { color: COLOR.panel, opacity: 60, ...grows(y, height) }));
  add(C.DETAIL_NAME, root, text(x + 6, y + 4, width - 110, 18, { fontId: 496, textColor: COLOR.orange, yTextAlignment: 1 }));
  add(C.DETAIL_PRICE, root, text(x + width - 106, y + 4, 100, 18, { textColor: COLOR.gold, xTextAlignment: 2, yTextAlignment: 1 }));
  add(C.DETAIL_STATUS, root, text(x + 6, y + 22, width - 12, 16, { textColor: COLOR.gold, yTextAlignment: 1 }));
  add(C.DETAIL_TEXT, root, text(x + 6, y + 40, width - 12, height - 76, { fontId: 495, textColor: COLOR.text, yTextAlignment: 0, ...grows(y + 40, height - 76) }));
  addButton(add, root, [C.UNLOCK_BORDER, C.UNLOCK_BUTTON, C.UNLOCK_LABEL], x + width - 104, y + height - 32, 98, 26, "Unlock", fromBottom);
  addButton(add, root, [C.CHOOSE_BORDER, C.CHOOSE_BUTTON, C.CHOOSE_LABEL], x + 6, y + height - 32, 130, 26, "Choose activity", fromBottom, hidden);
  return {
    groupId: GROUP_ID, widgets,
    // Taps and the close button behave as in the other windows; no list runtime: the server draws it.
    lifecycle: { persistOnWorldInteraction: false },
    // A phone held upright may make it taller: the backdrops and details panel grow.
    portraitFill: true,
  };
}

module.exports = { GROUP_ID, MAIN_MODAL_UID, C, COLOR, SPRITE, SLOTS, SELECT, NAME, HEIGHT, HEADER_WIDTH, uid, build, slotX, SLOT_WIDTH };
