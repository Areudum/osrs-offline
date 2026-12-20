/**
 * The Boss log (Idle World, custom; the hub menu's "Boss log", ::bosslog): a grid of small boss
 * cards in tabs by tier (raids and waves on their own), and a boss's details under it.
 *
 * The window sizes itself to the screen. The client grows it (upright on a phone: portraitFill and
 * portraitCover; on the resizable desktop frame: desktopFill) and reports the size it got
 * (reportSize, "custom-interface:size" through PhoneLayout.plugin.js); `layoutFor` lays the window
 * out for that size and the client places the parts from one text (geometryComponent): four cards
 * a row on a phone, six to eight on a desktop. A tall window has two or three rows with the details
 * under them; a shorter one (a phone upright, a small laptop) fills with cards, and a picked boss's
 * details take their place until Back or a tab.
 *
 * - Header: how many bosses you can idle, a (?) for how the log works (stars, momentum, drop rates)
 *   and the attack hints toggle (a card's second option toggles them too: hold or right-click it).
 * - Tabs with each tier's unlocked count; arrows at the grid's sides turn its pages; the bottom bar
 *   has Trial, Teleport and Idle on the left (a prompt before a boss is picked) and the page.
 * - A card: the boss's model (dimmed, with a padlock, while locked), its name, four stars and its
 *   kills; gold-edged when picked, green with every star, its momentum on the model.
 * - Details, in a panel that scrolls: Status (its trial, kills, stars, momentum when you have some,
 *   and its kill-time medals: Medals.IdleWorld.js bronze, silver and gold, the earned ones lit, your
 *   best and the next target), Idling (what idling it is worth from your gear now:
 *   BossAway.IdleWorld.js kills an hour at the medal's idle speed (Barrows: full sets of the six
 *   brothers on their mounds an hour), supplies an hour, the gear switches from your inventory it
 *   fights with (GearSwitch.IdleWorld.js: "Switch: Trident of the swamp for the Olm's right claw"), how long your
 *   bank lasts and what runs out first, the next star at that rate), Unlocks gear (the gear its
 *   first kill lets you wear, GearLock.BossMastery.js: a padlock on each until then, a tick after;
 *   gear that is one of its uniques is marked there instead), its uniques (Loot.BossMastery.js: its collection log
 *   page with drop rates and how many of each you have) and its other notable drops.
 *   No loot per hour: you judge that yourself.
 * - Trial readies the boss's trial (a locked boss's trial starts by attacking it), and reads Cancel
 *   while one is readied (Teleport and Idle cancel it too: the next fight is a normal, timed kill);
 *   Teleport goes there; Idle (an unlocked boss you can idle now) goes there, starts the autopilot on it and makes
 *   it safe to log out at once.
 */
const { FLAG_OP1, FLAG_OP2, TYPE_GRAPHIC, TYPE_MODEL, TYPE_RECTANGLE, TYPE_TEXT, createWidgetGroup } = require("../../interface/widgetGroup");
const { fit, fitLines, wrap, width: textWidth } = require("../../interface/textFit");
const Data = require("./Data.BossMastery");
const Kills = require("./Kills.BossMastery");
const Loot = require("./Loot.BossMastery");

const GROUP_ID = 30076;
const MAIN_MODAL_UID = (161 << 16) | 16;
/** The cache's main modal: the size before the client reports one, and the smallest. */
const WIDTH = 512;
const HEIGHT = 334;
/** The narrowest the client makes it: a phone in landscape, left of the side panel. */
const MIN_WIDTH = 440;
const TAB_NAMES = [...Data.TIERS.map((tier) => `Tier ${tier.numeral}`), "Raids"];
const RAIDS_TAB = TAB_NAMES.length - 1;
const HOUR = 3_600_000;
/** Cards the window holds at most (eight a row, three rows), uniques and other drops it lists. */
const CARD_SLOTS = 24;
const UNIQUE_SLOTS = 24;
const OTHER_SLOTS = Loot.OTHER_LIMIT;
const STARS = 4;

// Widgets draw in component order: a panel's back before what's on it. A card, a unique and an
// other drop are each a layer of their own, placed as one; their parts sit in it.
const C = {
  ROOT: 0, FRAME: 1, COUNT: 2, HELP_EDGE: 3, HELP: 4, HELP_LABEL: 5, HINTS_EDGE: 6, HINTS: 7, HINTS_LABEL: 8,
  PREV: 9, PREV_ICON: 10, NEXT: 11, NEXT_ICON: 12, PAGE: 13,
  DETAILS: 14, TITLE: 15, DIVIDER: 16, VIEW: 17, BAR: 18, CONTENT_HEIGHT: 19, GEOMETRY: 20,
  TRIAL_EDGE: 21, TRIAL: 22, TRIAL_LABEL: 23, TELEPORT_EDGE: 24, TELEPORT: 25, TELEPORT_LABEL: 26,
  IDLE_EDGE: 27, IDLE: 28, IDLE_LABEL: 29,
  TAB_START: 30, TAB_LABEL_START: 36,
  // In the details view.
  STATUS_BACK: 50, STATUS_HEAD: 51, STATUS_TEXT: 52, MEDALS: 53, IDLING_BACK: 54, IDLING_HEAD: 55, IDLING_TEXT: 56,
  UNIQUE_HEAD: 57, UNIQUE_COUNT: 58, OTHER_HEAD: 59, NOTE: 60,
  // Back to the cards (a short window shows the details in their place), and the bottom bar's prompt.
  BACK_EDGE: 61, BACK: 62, BACK_LABEL: 63, PROMPT: 64,
  // The gear the boss unlocks (GearLock.BossMastery.js), under Status and Idling.
  GEAR_HEAD: 65, GEAR_STATUS: 66,
  CARD_START: 100,
  UNIQUE_START: 600,
  OTHER_START: 760,
  GEAR_START: 820,
  // A unique that is also gear the boss unlocks: a padlock (or tick) in its corner.
  UNIQUE_MARK_START: 950,
};
const CARD_PARTS = {
  BOX: 0, EDGE: 1, FACE: 2, WELL: 3, MODEL: 4, DIM: 5, LOCK: 6, MOMENTUM: 7, NAME: 8, KILLS: 9,
  STAR_EMPTY: 10, STAR_FULL: 14, HIT: 18,
};
const PARTS_PER_CARD = 20;
const part = (slot, name, index = 0) => C.CARD_START + slot * PARTS_PER_CARD + CARD_PARTS[name] + index;
const UNIQUE_PARTS = { BOX: 0, BACK: 1, ICON: 2, NAME: 3, INFO: 4 };
const uniquePart = (slot, name) => C.UNIQUE_START + slot * 5 + UNIQUE_PARTS[name];
const OTHER_PARTS = { BOX: 0, BACK: 1, ICON: 2, RATE: 3, NAME: 4 };
const otherPart = (slot, name) => C.OTHER_START + slot * 5 + OTHER_PARTS[name];
const GEAR_PARTS = { BOX: 0, BACK: 1, ICON: 2, LOCK: 3, TICK: 4 };
const uniqueMark = (slot, tick) => C.UNIQUE_MARK_START + slot * 2 + (tick ? 1 : 0);
const gearPart = (slot, name) => C.GEAR_START + slot * 5 + GEAR_PARTS[name];
/** The cache's tick sprite (an unlocked item's mark). */
const tickSprite = () => api?.core?.CacheDefinitions?.getSpriteId?.("tick") ?? -1;
/** Gear icons the "Unlocks gear" block shows at most (Barrows has 24). */
const GEAR_SLOTS = 24;

/** The window's frame (script 227) leaves its title bar above HEADER.y and a border around. */
const MARGIN = 10;
const HEADER = { y: 30, height: 18 };
const TABS = { y: 52, height: 20, gap: 4 };
const GRID = { y: 78, gap: 4, arrow: 18, arrowGap: 4 };
/**
 * A card: its model on top, then a name of up to two lines and a row of stars and kills, hung from
 * its bottom (`foot` px under the model), so a card can be shorter on a short window.
 */
const CARD = { height: 100, stackedHeight: 108, minHeight: 90, minWidth: 88, maxColumns: 8, phoneColumns: 4, maxRows: 3, stackedRows: 4 };
const CARD_TEXT = { nameHeight: 24, nameBottom: 18, rowHeight: 13, rowBottom: 4, star: 13, starPitch: 12, foot: 46 };
/** The details panel's least height beside the cards; a window with less shows them in the cards' place. */
const DETAILS_MIN = 200;
const BACK_WIDTH = 56;
/** The bottom bar: Trial, Teleport and Idle on the left, the page on the right. */
const BAR = { height: 24, bottom: 8 };
const HINTS_WIDTH = 116;
const LINE = 14;
const BLOCK = { head: 20, pad: 6, gap: 6, minWidth: 200 };
/** Unique rows: an icon, the name and a line for its rate and your count; as many columns as fit (narrower on a wide view). */
const UNIQUE = { height: 36, gap: 4, minWidth: 190, wideMinWidth: 150, wideView: 600, textX: 42 };
/** A unique in the grid a long list uses: its icon over its rate. */
const UNIQUE_CELL = { width: 56, height: 46 };
/** A gear icon in "Unlocks gear": the item, a padlock (or tick) in its corner. */
const GEAR_CELL = { width: 40, height: 34, mark: 13 };
/** Other drops: a strip of icons with their rates, or rows like the uniques' when the view has room. */
const OTHER = { height: 46 };
const HEAD_HEIGHT = 18;
const SECTION_GAP = 8;
/** Sprites (cache): gold and silver stars, a padlock, and the beige arrows. */
const SPRITE = { starFull: 2588, starEmpty: 2587, lock: 3014, left: 6861, right: 6859 };

const COLOR = {
  panel: 0x2e2b27, well: 0x1e1b18, edge: 0x4a4237, bar: 0x352f28, row: 0x2b2722, orange: 0xff981f, gold: 0xffd27a, text: 0xe6d6b0,
  muted: 0xb8ab94, locked: 0x2a2620, red: 0xef1020, green: 0x46c846, tab: 0x3a352e, tabHover: 0x4c4438, tabOn: 0x7a6030,
  button: 0x5a4a2e, buttonHover: 0x6e5a36, buttonEdge: 0x8a7040, face: 0x3b3127, dim: 0x000000,
  // A card's edge: picked, every star, and the rest.
  selected: 0xffd27a, maxed: 0x46a04e, open: 0x6a5634,
  // A unique you have, in the grid.
  have: 0x2f4a2a,
};
const uid = (component) => (GROUP_ID << 16) | component;
const rgb15 = (rgb) => (((rgb >> 19) & 31) << 10) | (((rgb >> 11) & 31) << 5) | ((rgb >> 3) & 31);
const hex = (rgb) => rgb.toString(16).padStart(6, "0");
const colour = (rgb, text) => `<col=${hex(rgb)}>${text}</col>`;
const label = (text) => colour(COLOR.muted, text);

// ---------------------------------------------------------------- the widgets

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
const layer = (overrides = {}) => ({ rawWidth: 0, rawHeight: 0, width: 0, height: 0, ...overrides });
const hidden = { hidden: true, isHidden: true };
/** As wide (or tall) as the parent less `less` px (mode 1). */
const wide = (less = 0) => ({ rawWidth: less, widthMode: 1 });
const tall = (less = 0) => ({ rawHeight: less, heightMode: 1 });
/** From the parent's right edge (x mode 2) or bottom (y mode 2). */
const fromRight = (gap) => ({ rawX: gap, xPositionMode: 2 });
const fromBottom = (gap) => ({ rawY: gap, yPositionMode: 2 });

function button(add, root, [edge, face, caption], x, width, words, extra = {}) {
  const { height, bottom } = BAR;
  const at = { ...fromBottom(bottom), ...extra };
  add(edge, root, box(x, 0, width, height, { color: COLOR.buttonEdge, ...at }));
  add(face, root, box(x + 1, 0, width - 2, height - 2, { color: COLOR.button, mouseOverColor: COLOR.buttonHover, actions: [words], flags: FLAG_OP1, ...at, rawY: bottom + 1 }));
  add(caption, root, text(x, 0, width, height, { text: words, textColor: COLOR.orange, xTextAlignment: 1, yTextAlignment: 1, ...at }));
}

/** A small button in the header, hung from the right edge `right` px in. */
function headerButton(add, root, [edge, face, caption], right, width, words, action) {
  const { y, height } = HEADER;
  add(edge, root, box(0, y, width, height, { color: COLOR.buttonEdge, ...fromRight(right) }));
  add(face, root, box(0, y + 1, width - 2, height - 2, { color: COLOR.button, mouseOverColor: COLOR.buttonHover, actions: [action], flags: FLAG_OP1, ...fromRight(right + 1) }));
  add(caption, root, text(0, y, width, height, { text: words, textColor: COLOR.orange, xTextAlignment: 1, yTextAlignment: 1, ...fromRight(right) }));
}

function addCards(add, root) {
  for (let slot = 0; slot < CARD_SLOTS; slot++) {
    const card = add(part(slot, "BOX"), root, layer({ ...hidden }));
    const inCard = (name, widget, index = 0) => add(part(slot, name, index), card, widget);
    inCard("EDGE", box(0, 0, 0, 0, { color: COLOR.open, ...wide(), ...tall() }));
    inCard("FACE", box(1, 1, 0, 0, { color: COLOR.face, ...wide(2), ...tall(2) }));
    const well = { ...wide(6), ...tall(CARD_TEXT.foot) };
    inCard("WELL", box(3, 3, 0, 0, { color: COLOR.well, ...well }));
    inCard("MODEL", { type: TYPE_MODEL, rawX: 3, rawY: 3, ...well, modelId: -1, npcFullBody: true, rotationX: 160, rotationY: 256 });
    // A locked boss: its model dimmed, and a padlock in the corner.
    inCard("DIM", box(3, 3, 0, 0, { color: COLOR.dim, opacity: 120, ...well, ...hidden }));
    inCard("LOCK", graphic(0, 2, 24, 24, SPRITE.lock, { ...fromRight(2), ...hidden }));
    inCard("MOMENTUM", text(6, 4, 60, 12, { textColor: COLOR.green, ...hidden }));
    inCard("NAME", text(3, 0, 0, CARD_TEXT.nameHeight, { textColor: COLOR.orange, xTextAlignment: 1, yTextAlignment: 1, ...wide(6), ...fromBottom(CARD_TEXT.nameBottom) }));
    const row = fromBottom(CARD_TEXT.rowBottom);
    for (let star = 0; star < STARS; star++) {
      const x = 5 + star * CARD_TEXT.starPitch;
      inCard("STAR_EMPTY", graphic(x, 0, CARD_TEXT.star, CARD_TEXT.star, SPRITE.starEmpty, { transparency: 150, ...row }), star);
      inCard("STAR_FULL", graphic(x, 0, CARD_TEXT.star, CARD_TEXT.star, SPRITE.starFull, { ...row, ...hidden }), star);
    }
    inCard("KILLS", text(0, 0, 60, CARD_TEXT.rowHeight, { textColor: COLOR.text, xTextAlignment: 2, yTextAlignment: 1, ...fromRight(5), ...row }));
    inCard("HIT", text(0, 0, 0, 0, { actions: ["Select", "Attack hints"], flags: FLAG_OP1 | FLAG_OP2, ...wide(), ...tall() }));
  }
}

/** A medals line takes at most this many lines (the medals, then the best and target, on a narrow block). */
const MEDAL_LINES = 2;

/** The details: title row, then a view that scrolls the blocks and the loot (placed by `layoutView`). */
function addDetails(add, root) {
  add(C.DETAILS, root, box(0, 0, 0, 0, { color: COLOR.bar }));
  add(C.TITLE, root, text(0, 0, 0, 0, { fontId: 496, textColor: COLOR.orange, yTextAlignment: 1 }));
  add(C.DIVIDER, root, box(0, 0, 0, 1, { color: COLOR.edge }));
  const view = add(C.VIEW, root, layer());
  add(C.BAR, root, layer({ noClickThrough: true }));
  add(C.STATUS_BACK, view, box(0, 0, 0, 0, { color: COLOR.row, ...hidden }));
  add(C.STATUS_HEAD, view, text(0, 0, 0, 0, { text: "Status", fontId: 496, textColor: COLOR.orange, yTextAlignment: 1, ...hidden }));
  add(C.STATUS_TEXT, view, text(0, 0, 0, 0, { lineHeight: LINE, ...hidden }));
  // Kill-time medals (bronze, silver, gold), under the Status lines: `medalsLine`.
  add(C.MEDALS, view, text(0, 0, 0, 0, { textColor: COLOR.text, lineHeight: LINE, ...hidden }));
  add(C.IDLING_BACK, view, box(0, 0, 0, 0, { color: COLOR.row, ...hidden }));
  add(C.IDLING_HEAD, view, text(0, 0, 0, 0, { text: "Idling", fontId: 496, textColor: COLOR.orange, yTextAlignment: 1, ...hidden }));
  add(C.IDLING_TEXT, view, text(0, 0, 0, 0, { lineHeight: LINE, ...hidden }));
  add(C.GEAR_HEAD, view, text(0, 0, 0, 0, { text: "Unlocks gear", fontId: 496, textColor: COLOR.orange, yTextAlignment: 1, ...hidden }));
  add(C.GEAR_STATUS, view, text(0, 0, 0, 0, { textColor: COLOR.muted, xTextAlignment: 2, yTextAlignment: 1, ...hidden }));
  for (let slot = 0; slot < GEAR_SLOTS; slot++) {
    const cell = add(gearPart(slot, "BOX"), view, layer({ ...hidden }));
    add(gearPart(slot, "BACK"), cell, box(0, 0, 0, 0, { color: COLOR.row, ...wide(), ...tall() }));
    add(gearPart(slot, "ICON"), cell, { type: TYPE_GRAPHIC, rawX: 1, rawY: 1, rawWidth: 36, rawHeight: 32, width: 36, height: 32, itemQuantityMode: 0 });
    add(gearPart(slot, "LOCK"), cell, graphic(0, 1, GEAR_CELL.mark, GEAR_CELL.mark, SPRITE.lock, { ...fromRight(1) }));
    add(gearPart(slot, "TICK"), cell, graphic(0, 1, GEAR_CELL.mark, GEAR_CELL.mark, tickSprite(), { ...fromRight(1), ...hidden }));
  }
  add(C.UNIQUE_HEAD, view, text(0, 0, 0, 0, { fontId: 496, textColor: COLOR.orange, yTextAlignment: 1, ...hidden }));
  add(C.UNIQUE_COUNT, view, text(0, 0, 0, 0, { textColor: COLOR.muted, xTextAlignment: 2, yTextAlignment: 1, ...hidden }));
  for (let slot = 0; slot < UNIQUE_SLOTS; slot++) {
    const row = add(uniquePart(slot, "BOX"), view, layer({ ...hidden }));
    add(uniquePart(slot, "BACK"), row, box(0, 0, 0, 0, { color: COLOR.row, ...wide(), ...tall() }));
    add(uniquePart(slot, "ICON"), row, { type: TYPE_GRAPHIC, rawX: 3, rawY: 2, rawWidth: 36, rawHeight: 32, width: 36, height: 32, itemQuantityMode: 0 });
    add(uniquePart(slot, "NAME"), row, text(UNIQUE.textX, 3, 0, 15, { yTextAlignment: 1, ...wide(UNIQUE.textX + 4) }));
    add(uniquePart(slot, "INFO"), row, text(UNIQUE.textX, 18, 0, 15, { textColor: COLOR.muted, yTextAlignment: 1, ...wide(UNIQUE.textX + 4) }));
    add(uniqueMark(slot, false), row, graphic(0, 1, GEAR_CELL.mark, GEAR_CELL.mark, SPRITE.lock, { ...fromRight(1), ...hidden }));
    add(uniqueMark(slot, true), row, graphic(0, 1, GEAR_CELL.mark, GEAR_CELL.mark, tickSprite(), { ...fromRight(1), ...hidden }));
  }
  add(C.OTHER_HEAD, view, text(0, 0, 0, 0, { text: "Other notable drops", fontId: 496, textColor: COLOR.orange, yTextAlignment: 1, ...hidden }));
  for (let slot = 0; slot < OTHER_SLOTS; slot++) {
    // Placed by `layoutView`: a cell of the strip (icon over its rate) or a row (icon, name and rate).
    const cell = add(otherPart(slot, "BOX"), view, layer({ ...hidden }));
    add(otherPart(slot, "BACK"), cell, box(0, 0, 0, 0, { color: COLOR.row }));
    add(otherPart(slot, "ICON"), cell, { type: TYPE_GRAPHIC, rawX: 0, rawY: 0, rawWidth: 36, rawHeight: 32, width: 36, height: 32, itemQuantityMode: 0 });
    add(otherPart(slot, "RATE"), cell, text(0, 0, 0, 0, { xTextAlignment: 1, yTextAlignment: 1 }));
    add(otherPart(slot, "NAME"), cell, text(0, 0, 0, 0, { lineHeight: 15, yTextAlignment: 1 }));
  }
  // The prompt with nothing picked, and the (?) help.
  add(C.NOTE, view, text(0, 0, 0, 0, { lineHeight: LINE, ...hidden }));
  // Back to the cards, on a window that shows the details in their place (placed by the geometry).
  add(C.BACK_EDGE, root, box(0, 0, 0, 0, { color: COLOR.buttonEdge, ...hidden }));
  add(C.BACK, root, box(0, 0, 0, 0, { color: COLOR.button, mouseOverColor: COLOR.buttonHover, actions: ["Back"], flags: FLAG_OP1, ...hidden }));
  add(C.BACK_LABEL, root, text(0, 0, 0, 0, { text: "Back", textColor: COLOR.orange, xTextAlignment: 1, yTextAlignment: 1, ...hidden }));
  // The view's content height (its scrollbar) and the layout for this size (CustomInterfaceRuntime).
  add(C.CONTENT_HEIGHT, root, { type: TYPE_TEXT, ...hidden });
  add(C.GEOMETRY, root, { type: TYPE_TEXT, ...hidden });
}

function addHeader(add, root) {
  add(C.COUNT, root, text(MARGIN, HEADER.y, 0, HEADER.height, { yTextAlignment: 1, ...wide(MARGIN * 2 + HINTS_WIDTH + 26) }));
  headerButton(add, root, [C.HINTS_EDGE, C.HINTS, C.HINTS_LABEL], MARGIN, HINTS_WIDTH, "", "Toggle attack hints");
  headerButton(add, root, [C.HELP_EDGE, C.HELP, C.HELP_LABEL], MARGIN + HINTS_WIDTH + 4, 20, "?", "How it works");
  TAB_NAMES.forEach((name, index) => {
    // No hover colour: on a touch screen it stays on the tab last touched and hides which is open.
    add(C.TAB_START + index, root, box(0, TABS.y, 0, TABS.height, { color: COLOR.tab, actions: ["Open"], flags: FLAG_OP1 }));
    add(C.TAB_LABEL_START + index, root, text(0, TABS.y, 0, TABS.height, { text: name, textColor: COLOR.orange, xTextAlignment: 1, yTextAlignment: 1 }));
  });
  for (const [back, icon, words, sprite] of [[C.PREV, C.PREV_ICON, "Previous page", SPRITE.left], [C.NEXT, C.NEXT_ICON, "Next page", SPRITE.right]]) {
    add(back, root, box(0, 0, 0, 0, { color: COLOR.tab, mouseOverColor: COLOR.tabHover, actions: [words], flags: FLAG_OP1, ...hidden }));
    add(icon, root, graphic(0, 0, 12, 12, sprite, hidden));
  }
}

function addBottomBar(add, root) {
  button(add, root, [C.TRIAL_EDGE, C.TRIAL, C.TRIAL_LABEL], MARGIN, 64, "Trial");
  button(add, root, [C.TELEPORT_EDGE, C.TELEPORT, C.TELEPORT_LABEL], MARGIN + 68, 76, "Teleport");
  button(add, root, [C.IDLE_EDGE, C.IDLE, C.IDLE_LABEL], MARGIN + 148, 56, "Idle", hidden);
  add(C.PROMPT, root, text(MARGIN + 2, 0, 0, BAR.height, { textColor: COLOR.muted, yTextAlignment: 1, ...wide(MARGIN * 2 + 130), ...fromBottom(BAR.bottom), ...hidden }));
  add(C.PAGE, root, text(0, 0, 120, BAR.height, { textColor: COLOR.muted, xTextAlignment: 2, yTextAlignment: 1, ...fromRight(MARGIN + 4), ...fromBottom(BAR.bottom) }));
}

const HIT_COMPONENTS = Array.from({ length: CARD_SLOTS }, (_, slot) => part(slot, "HIT"));

function definition() {
  const { widgets, add } = createWidgetGroup(GROUP_ID);
  const root = add(C.ROOT, -1, { rawWidth: 0, rawHeight: 0, widthMode: 1, heightMode: 1, width: WIDTH, height: HEIGHT, xPositionMode: 1, yPositionMode: 1 });
  add(C.FRAME, root, { widthMode: 1, heightMode: 1, width: WIDTH, height: HEIGHT });
  addHeader(add, root);
  addCards(add, root);
  addDetails(add, root);
  addBottomBar(add, root);
  return {
    groupId: GROUP_ID, widgets,
    // Upright on a phone: taller, over the chat too; on a desktop: wider and taller, over the chat.
    portraitFill: true,
    portraitCover: true,
    desktopFill: { maxWidth: 800, maxHeight: 720 },
    // The client says what size it gave the window; the server lays it out for that size.
    reportSize: true,
    geometryComponent: C.GEOMETRY,
    scroll: [{
      viewComponent: C.VIEW, scrollbarComponent: C.BAR, contentHeightComponent: C.CONTENT_HEIGHT, contentHeight: 0,
      // A new boss or tab starts its details at the top.
      resetOnComponents: [...HIT_COMPONENTS, ...TAB_NAMES.map((_, index) => C.TAB_START + index), C.HELP, C.BACK],
    }],
  };
}

// ---------------------------------------------------------------- the layout for a size

const clamp = (value, low, high) => Math.max(low, Math.min(high, value));

/**
 * Where everything goes in a window this size: { columns, rows, perPage, cards, tabs, arrows,
 * details, view, bar, stacked }, in the window's coordinates (the view's own content is
 * `layoutView`'s). Four columns on a narrow (phone) window, as many as fit (up to eight) on a wider
 * one. A window tall enough has up to three rows of cards with the details under them; a shorter one
 * (a phone upright, under its HUD) is `stacked`: as many rows as fit, and a picked boss's details
 * take the cards' place until Back.
 */
function layoutFor(width = WIDTH, height = HEIGHT) {
  const W = Math.max(MIN_WIDTH, Math.round(width));
  const H = Math.max(HEIGHT, Math.round(height));
  const tabWidth = Math.floor((W - MARGIN * 2 - (TAB_NAMES.length - 1) * TABS.gap) / TAB_NAMES.length);
  const tabs = TAB_NAMES.map((_, index) => ({ x: MARGIN + index * (tabWidth + TABS.gap), y: TABS.y, width: tabWidth, height: TABS.height }));
  const side = GRID.arrow + GRID.arrowGap;
  const gridWidth = W - MARGIN * 2 - side * 2;
  const columns = W < 600 ? CARD.phoneColumns
    : clamp(Math.floor((gridWidth + GRID.gap) / (CARD.minWidth + GRID.gap)), CARD.phoneColumns, CARD.maxColumns);
  const cardWidth = Math.floor((gridWidth - (columns - 1) * GRID.gap) / columns);
  const barY = H - BAR.bottom - BAR.height;
  const lower = barY - 6 - GRID.y;
  const stacked = lower < 2 * CARD.height + GRID.gap + 6 + DETAILS_MIN;
  const most = Math.floor(CARD_SLOTS / columns);
  const rows = Math.min(most, stacked
    ? clamp(Math.floor((lower + GRID.gap) / (CARD.minHeight + GRID.gap)), 1, CARD.stackedRows)
    : clamp(Math.floor((lower - 6 - DETAILS_MIN + GRID.gap) / (CARD.height + GRID.gap)), 2, CARD.maxRows));
  const cardHeight = stacked ? Math.min(CARD.stackedHeight, Math.floor((lower - (rows - 1) * GRID.gap) / rows)) : CARD.height;
  const gridHeight = rows * cardHeight + (rows - 1) * GRID.gap;
  const gridX = MARGIN + side + Math.floor((gridWidth - (columns * cardWidth + (columns - 1) * GRID.gap)) / 2);
  const cards = Array.from({ length: rows * columns }, (_, index) => ({
    x: gridX + (index % columns) * (cardWidth + GRID.gap),
    y: GRID.y + Math.floor(index / columns) * (cardHeight + GRID.gap),
    width: cardWidth, height: cardHeight,
  }));
  const arrows = {
    prev: { x: MARGIN, y: GRID.y, width: GRID.arrow, height: gridHeight },
    next: { x: W - MARGIN - GRID.arrow, y: GRID.y, width: GRID.arrow, height: gridHeight },
  };
  const top = stacked ? GRID.y : GRID.y + gridHeight + 6;
  const details = { x: MARGIN, y: top, width: W - MARGIN * 2, height: barY - 6 - top };
  const view = { x: details.x + 6, y: details.y + 28, width: details.width - 6 - 22, height: Math.max(20, details.height - 32) };
  const bar = { x: view.x + view.width + 2, y: view.y, width: 16, height: view.height };
  const back = { x: details.x + details.width - 6 - BACK_WIDTH, y: details.y + 3, width: BACK_WIDTH, height: 18 };
  return { width: W, height: H, columns, rows, perPage: rows * columns, cards, tabs, arrows, details, view, bar, back, stacked };
}

/** One geometry entry: `component,x,y,width,height`. */
const place = (component, { x, y, width, height }) => `${component},${Math.round(x)},${Math.round(y)},${Math.round(width)},${Math.round(height)}`;

/** The window's own parts for this layout (the view's content comes from `layoutView`). */
function frameGeometry(layout) {
  const entries = [];
  layout.tabs.forEach((tab, index) => {
    entries.push(place(C.TAB_START + index, tab), place(C.TAB_LABEL_START + index, tab));
  });
  for (const [back, icon, at] of [[C.PREV, C.PREV_ICON, layout.arrows.prev], [C.NEXT, C.NEXT_ICON, layout.arrows.next]]) {
    entries.push(place(back, at), place(icon, { x: at.x + (at.width - 12) / 2, y: at.y + (at.height - 12) / 2, width: 12, height: 12 }));
  }
  layout.cards.forEach((card, slot) => entries.push(place(part(slot, "BOX"), card)));
  const { details, view, bar, back } = layout;
  entries.push(
    place(C.BACK_EDGE, back),
    place(C.BACK, { x: back.x + 1, y: back.y + 1, width: back.width - 2, height: back.height - 2 }),
    place(C.BACK_LABEL, back),
    place(C.DETAILS, details),
    place(C.TITLE, { x: details.x + 8, y: details.y + 4, width: details.width - 16 - (layout.stacked ? BACK_WIDTH + 4 : 0), height: 18 }),
    place(C.DIVIDER, { x: details.x + 6, y: details.y + 23, width: details.width - 12, height: 1 }),
    place(C.VIEW, view),
    place(C.BAR, bar),
  );
  return entries;
}

// ---------------------------------------------------------------- the bosses

const BOSSES = Data.TIERS.flatMap((tier) => tier.bosses.map((name) => ({ name, tier, tab: Data.isRaid(name) ? RAIDS_TAB : tier.index })))
  .map((boss, index) => ({ ...boss, key: index + 1 }));
const byKey = (key) => BOSSES.find((boss) => boss.key === key);
const onTab = (tab) => BOSSES.filter((boss) => boss.tab === tab);
const state = new WeakMap(); // player -> { tab, page, selected: boss key | null, help, size: { width, height } }
let api;

const fmt = (value) => Math.round(value).toLocaleString("en-US");
const plural = (count, word) => `${fmt(count)} ${word}${count === 1 ? "" : "s"}`;
const isOpen = (player) => player.getInterfaceId?.() === GROUP_ID;
/** Whether the details show: always beside the cards; in a stacked window, once a boss or the help is picked. */
const detailsShown = (layout, st) => !layout.stacked || st.selected !== null || st.help;
const stateOf = (player) => {
  if (!state.has(player)) state.set(player, { tab: 0, page: 0, selected: null, help: false, size: { width: WIDTH, height: HEIGHT } });
  return state.get(player);
};
const layoutOf = (player) => layoutFor(stateOf(player).size.width, stateOf(player).size.height);
/** Cards a page holds at the player's window size. */
const perPage = (player) => layoutOf(player).perPage;
const pagesOf = (player, tab) => Math.max(1, Math.ceil(onTab(tab).length / perPage(player)));
const hoursText = (ms) => {
  const minutes = Math.round(ms / 60_000);
  return minutes >= 60 ? `${Math.floor(minutes / 60)}h ${minutes % 60}m` : `${minutes}m`;
};

function ask(name, request) {
  api.emitCustomEvent(name, request);
  return request;
}

/** Momentum stored for the boss (ms), 0 outside the Idle World. */
const momentumOf = (player, boss) => Number(ask("idleworld:momentum", { player, boss, ms: 0 }).ms) || 0;
const trialOf = (player, boss) => ask("boss-trial:status", { player, boss, unlocked: true, hasTrial: false, wins: {}, sticky: 0, hints: true, readied: false, readyDifficulty: null });
/** Kill-time medals (Idle World): Medals.IdleWorld.js, or null when it can't load. */
const Medals = () => {
  try {
    return require("../../idleworld/Medals.IdleWorld");
  } catch {
    return null;
  }
};
const hintsOn = (player) => trialOf(player, BOSSES[0].name).hints !== false;
/** The boss's NPC: the monster its name stands for (the Dagannoth Kings), else its teleport's. */
const npcOf = (boss) => (Data.DATA.npcs?.[boss] ? ask("teleports:boss-npc", { boss: Data.DATA.npcs[boss], byName: true, npcId: null }).npcId : null)
  ?? ask("teleports:boss-npc", { boss: Data.teleportName(boss), npcId: null }).npcId
  ?? ask("teleports:boss-npc", { boss, npcId: null }).npcId;

/** The monster whose model a card shows: the boss's own, else a stand-in (`models`) for a raid, wave or chest. */
function modelOf(boss) {
  const own = npcOf(boss);
  if (Number.isInteger(own)) return own;
  const stand = Data.DATA.models?.[boss];
  if (Number.isInteger(stand)) return stand;
  return stand ? ask("teleports:boss-npc", { boss: stand, byName: true, npcId: null }).npcId : null;
}
const shortName = (boss) => boss.replace(/^(.*), The$/, "The $1");
const itemName = (itemId) => api.core.ItemDefinition.forId(itemId)?.getName?.() ?? `Item ${itemId}`;

/**
 * The NPC an idle run of the boss fights: its own, else a set boss's first member (Barrows: the
 * brothers on their mounds, BossAway.IdleWorld.js `setOf`, Idle World only); null when it has none.
 */
function idleNpcOf(boss) {
  const own = npcOf(boss);
  if (Number.isInteger(own)) return own;
  try {
    return require("../../idleworld/BossAway.IdleWorld").setOf(boss)?.npcId ?? null;
  } catch {
    return null;
  }
}

/** A switch line's room: one line of the Idling block on a phone upright (its blocks side by side). */
const SWITCH_WIDTH = 205;

/**
 * The inventory switches an idle plan's fight uses (GearSwitch.IdleWorld.js), each on one line: as
 * many of the fights it's for as fit ("Trident of the Swamp for the Olm's right claw (+2 more)"); [] when none.
 */
function switchTextsOf(fight) {
  let GearSwitch;
  try {
    GearSwitch = require("../../idleworld/GearSwitch.IdleWorld");
  } catch {
    return [];
  }
  return GearSwitch.switchEntries(fight).map((entry) => {
    const more = entry.names.length > 1 ? ` +${entry.names.length - 1}` : "";
    const first = String(entry.names[0]).replace(/^the /, "");
    // Short of room: the weapon's name before "of" ("Trident" for the Trident of the Swamp).
    const short = entry.label.split(" of ")[0];
    const forms = entry.all ? [entry.label] : [
      GearSwitch.entryText(entry, 2), GearSwitch.entryText(entry, 1), `${entry.label}: ${first}${more}`,
      ...(short !== entry.label ? [`${short}: ${first}${more}`] : []), `${entry.label} (${entry.names.length} fights)`,
    ];
    return forms.find((text) => textWidth(`Switch: ${text}`) <= SWITCH_WIDTH) ?? fit(entry.label, SWITCH_WIDTH - textWidth("Switch: "));
  });
}

/** What idling the boss is worth now (BossAway.IdleWorld.js), or null when there's no NPC to work it out on. */
function planOf(player, boss) {
  const npcId = idleNpcOf(boss);
  if (!Number.isInteger(npcId)) return null;
  try {
    return require("../../idleworld/BossAway.IdleWorld").plan(player, npcId);
  } catch {
    return null;
  }
}

/** The supplies an hour, short, in the unit each pool counts. */
function suppliesLine(plan) {
  if (!plan?.perHour?.length) return "none";
  return plan.perHour.map((entry) => {
    if (entry.label === "food") return `${fmt(entry.perHour)} HP of food`;
    if (/restore|Prayer potion/.test(entry.label)) return `${fmt(entry.perHour)} prayer points`;
    // A weapon's charges (a trident's, a tome's), short: the switch line already names the weapon.
    if (/ charges$/.test(entry.label)) return `${fmt(entry.perHour)} charges`;
    return `${fmt(entry.perHour)} ${entry.label}`;
  }).join(", ");
}

function trialLine(trial, unlocked) {
  if (trial.readied) return colour(COLOR.orange, `ready (${trial.readyDifficulty ?? "Normal"}), next fight is a trial`);
  if (!trial.hasTrial) return unlocked ? "unlocked by kill count" : (trial.unlockText ? `unlock: ${trial.unlockText}` : `no trial yet: unlocks at ${plural(trial.unlockKills, "kill")}`);
  const won = ["master", "hard", "normal"].find((difficulty) => trial.wins?.[difficulty]);
  if (won) return `won${won === "normal" ? "" : ` (${won === "hard" ? "Hard" : "Master"})`}`;
  if (unlocked) return "unlocked (killed before trials)";
  return `${colour(COLOR.red, "locked")}: win its trial to idle it${trial.sticky > 0 ? ` (it's ${fmt(trial.sticky)} HP down)` : ""}`;
}

/** The star rewards, short: what stars 2, 3 and 4 give in the Idle World (the (?) help). */
function rewardsLine() {
  const hard = Data.STARS.variantStars?.Hard ?? 2;
  return `${hard} stars: its Hard variant and fewer supplies. ${Data.STARS.trophy?.star ?? 3}: its Elite variant and trophy. `
    + `${Data.STARS.shinyStar ?? 4}: a shiny pet (a Shiny pet dye for a boss with no pet).`;
}

/**
 * The kill-time medals line for the Status block: "Bronze Silver Gold  Best 1:58, silver at 1:45",
 * the earned medals lit; null for a boss with no medals (and outside the Idle World).
 */
function medalsLine(player, boss) {
  return Medals()?.boardLine(player, boss) ?? null;
}

/**
 * Each line wrapped to `width`, at most `most` lines a paragraph. A few px are kept spare: the
 * client's text is a touch wider than textFit's widths for some lines, and would wrap them again.
 */
function wrapped(lines, width, most = 3) {
  return lines.flatMap((line) => {
    const parts = wrap(line, width - 6);
    if (parts.length <= most) return parts;
    return [...parts.slice(0, most - 1), fit(parts.slice(most - 1).join(" "), width - 6)];
  });
}

/**
 * A boss's details: its title, the Status and Idling blocks' lines (unwrapped), the idle plan the
 * Idle button goes by, and `description` (every line, for the tests and anything that wants text).
 */
function panelOf(player, boss, withPlan = true) {
  const kills = Kills.killsOf(player, boss.name);
  const line = Data.milestonesOf(boss.name);
  const stars = Data.reached(kills, boss.name);
  const veteran = Data.veteranMark(kills, boss.name);
  const trial = trialOf(player, boss.name);
  const unlocked = trial.unlocked !== false;
  const next = Data.nextMilestone(kills, boss.name);
  const momentum = momentumOf(player, boss.name);
  const status = [
    `${label("Trial:")} ${trialLine(trial, unlocked)}`,
    `${label("Kills:")} ${fmt(kills)}${veteran ? `  ${colour(COLOR.green, `Veteran's Mark +${veteran}% drops`)}` : ""}`,
    `${label("Stars:")} ${stars} of ${line.length}${next === null ? ", all reached" : `, next at ${fmt(next)} kills`}`,
  ];
  if (momentum > 0) status.push(`${label("Momentum:")} ${colour(COLOR.green, hoursText(momentum))} of +25% idle kill speed`);
  const plan = withPlan && unlocked ? planOf(player, boss.name) : null;
  const idling = [];
  // The kill-time medal's share of the idle speed (Medals.IdleWorld.js), null for a boss with no medals.
  const speed = unlocked ? Medals()?.speedOf(player, boss.name) ?? null : null;
  if (!unlocked) {
    idling.push(trial.hasTrial === false
      ? `To unlock idling: ${trial.unlockText ?? `get ${plural(trial.unlockKills, "kill")}`}.`
      : "Win its trial first: attack it yourself to start it. You can't lose, and its damage stays for 30 minutes.");
  } else if (plan && !plan.canIdle) {
    idling.push(`${colour(COLOR.red, "Idle locked:")} ${plan.reason}`);
    if (speed) idling.push(`${label("Idle speed:")} ${speed.text}`);
  } else if (plan) {
    const rate = plan.fight.killsPerHour;
    if (speed) idling.push(`${label("Idle speed:")} ${speed.text}`);
    idling.push(`${label(plan.fight.set ? "Sets an hour:" : "Kills an hour:")} ${rate.toFixed(1)}${momentum > 0 ? ` (${(rate * 1.25).toFixed(1)} with momentum)` : ""}`);
    idling.push(`${label("Supplies an hour:")} ${suppliesLine(plan)}`);
    // Gear switches from the inventory the idle maths fight with (GearSwitch.IdleWorld.js).
    for (const text of switchTextsOf(plan.fight)) idling.push(`${label("Switch:")} ${text}`);
    idling.push(`${label("Bank lasts:")} ${plan.lastsMs === null ? "for good" : `${hoursText(plan.lastsMs)}${plan.runsOut ? ` (${/ charges$/.test(plan.runsOut) ? "charges" : plan.runsOut} first)` : ""}`}`);
    if (next !== null && rate > 0) idling.push(`${label("Next star:")} in ${hoursText(((next - kills) / rate) * HOUR)}`);
  } else if (withPlan) {
    idling.push("Can't be idled here.");
  }
  // Lines other content adds to a boss's details (a raid run's best tier and time, its purple chances).
  ask("boss-log:details", { player, boss: boss.name, status, idling, unlocked });
  const medals = medalsLine(player, boss.name);
  return {
    title: fit(shortName(boss.name), 300, 495),
    status, idling, medals,
    description: [...status, ...(medals ? [medals] : []), ...idling].join("<br>"),
    plan,
    unlocked,
  };
}

/** A card's look: its edge colour, name, stars, kills, lock and momentum. */
function cardOf(player, boss) {
  const kills = Kills.killsOf(player, boss.name);
  const line = Data.milestonesOf(boss.name);
  const stars = Data.reached(kills, boss.name);
  const trial = trialOf(player, boss.name);
  const locked = trial.unlocked === false;
  const momentum = locked ? 0 : momentumOf(player, boss.name);
  return {
    edge: stars >= line.length ? COLOR.maxed : COLOR.open,
    name: shortName(boss.name),
    stars, starsOf: line.length, kills, locked, momentum,
    npcId: modelOf(boss.name),
  };
}

/** The bosses on the player's current page. */
function pageOf(player) {
  const st = stateOf(player);
  const size = perPage(player);
  return onTab(st.tab).slice(st.page * size, (st.page + 1) * size);
}

/** All the cards in the log (for the tests and anything that wants the whole list). */
function rows(player) {
  return BOSSES.map((boss) => ({ id: boss.key, tab: boss.tab, ...cardOf(player, boss) }));
}

const unlockedOn = (player, bosses) => bosses.filter((boss) => trialOf(player, boss.name).unlocked !== false).length;

// ---------------------------------------------------------------- drawing

/** A card's kills: "160 kc" when that fits beside the stars, else the number. */
function killsText(kills, cardWidth) {
  const room = cardWidth - 10 - STARS * CARD_TEXT.starPitch - 2;
  const long = `${fmt(kills)} kc`;
  return textWidth(long) <= room ? long : fit(fmt(kills), room);
}

function drawCards(player, layout = layoutOf(player)) {
  const sender = player.getPacketSender();
  const st = stateOf(player);
  const grid = !(layout.stacked && detailsShown(layout, st));
  const bosses = grid ? pageOf(player) : [];
  for (let slot = 0; slot < CARD_SLOTS; slot++) {
    const boss = slot < layout.perPage ? bosses[slot] : null;
    sender.sendInterfaceDisplayState(uid(part(slot, "BOX")), !boss);
    if (!boss) continue;
    const card = cardOf(player, boss);
    const cardWidth = layout.cards[slot].width;
    sender.sendInterfaceColour(uid(part(slot, "EDGE")), rgb15(boss.key === st.selected ? COLOR.selected : card.edge));
    sender.sendString(fitLines(card.name, cardWidth - 8, 2), uid(part(slot, "NAME")));
    sender.sendString(killsText(card.kills, cardWidth), uid(part(slot, "KILLS")));
    for (let star = 0; star < STARS; star++) sender.sendInterfaceDisplayState(uid(part(slot, "STAR_FULL", star)), star >= card.stars);
    sender.sendInterfaceDisplayState(uid(part(slot, "DIM")), !card.locked);
    sender.sendInterfaceDisplayState(uid(part(slot, "LOCK")), !card.locked);
    sender.sendInterfaceDisplayState(uid(part(slot, "MOMENTUM")), !(card.momentum > 0));
    if (card.momentum > 0) sender.sendString(`+${Math.ceil(card.momentum / HOUR)}h`, uid(part(slot, "MOMENTUM")));
    const model = uid(part(slot, "MODEL"));
    if (Number.isInteger(card.npcId)) {
      sender.sendInterfaceDisplayState(model, false);
      sender.sendNpcHeadOnInterface(card.npcId, model);
      sender.sendInterfaceAnimation(model, api.core?.CacheDefinitions?.getNpc(card.npcId)?.idleSeqId ?? -1);
    } else sender.sendInterfaceDisplayState(model, true);
  }
  TAB_NAMES.forEach((name, index) => {
    const bosses = onTab(index);
    sender.sendInterfaceColour(uid(C.TAB_START + index), rgb15(index === st.tab ? COLOR.tabOn : COLOR.tab));
    const title = index === st.tab ? colour(0xffffff, name) : name;
    sender.sendString(fit(`${title}  ${colour(COLOR.gold, `${unlockedOn(player, bosses)}/${bosses.length}`)}`, layout.tabs[index].width - 4), uid(C.TAB_LABEL_START + index));
  });
  const pages = pagesOf(player, st.tab);
  for (const component of [C.PREV, C.PREV_ICON, C.NEXT, C.NEXT_ICON]) sender.sendInterfaceDisplayState(uid(component), !grid || pages <= 1);
  sender.sendString(grid && pages > 1 ? `Page ${st.page + 1} of ${pages}` : "", uid(C.PAGE));
}

/** Only the cards' edges: a new pick. */
function drawEdges(player) {
  const sender = player.getPacketSender();
  const st = stateOf(player);
  pageOf(player).forEach((boss, slot) => {
    sender.sendInterfaceColour(uid(part(slot, "EDGE")), rgb15(boss.key === st.selected ? COLOR.selected : cardOf(player, boss).edge));
  });
}

function drawHeader(player) {
  const unlocked = unlockedOn(player, BOSSES);
  const hints = hintsOn(player);
  player.getPacketSender()
    .sendString(`${colour(COLOR.gold, `${unlocked} of ${BOSSES.length}`)} bosses unlocked for idling`, uid(C.COUNT))
    .sendString(`Attack hints: ${hints ? colour(COLOR.green, "on") : colour(COLOR.red, "off")}`, uid(C.HINTS_LABEL));
}

function obtained(player, itemId) {
  return ask("collection-log:obtained", { player, itemId, count: 0 }).count || 0;
}

/**
 * The details view's content for its width: the Status and Idling blocks (side by side when both
 * fit), then the uniques' header and rows and the other drops, each placed under the last; or the
 * note alone (`note`: the prompt or the help). Sends the strings and the content height; returns
 * the geometry entries.
 */
function layoutView(player, view, { panel = null, loot = null, note = null, gear = null } = {}) {
  const sender = player.getPacketSender();
  const show = (component, shown) => sender.sendInterfaceDisplayState(uid(component), !shown);
  const entries = [];
  const at = (component, x, y, width, height) => entries.push(place(component, { x, y, width, height }));
  let y = 0;
  // The prompt or the help.
  show(C.NOTE, !!note);
  if (note) {
    // Paragraphs a blank half-line apart: each paragraph's lines, then a short gap line.
    const lines = note.flatMap((paragraph, index) => [...(index ? [""] : []), ...wrapped([paragraph], view.width - 4, 6)]);
    sender.sendString(lines.join("<br>"), uid(C.NOTE));
    at(C.NOTE, 0, 0, view.width, lines.length * LINE + 4);
    y = lines.length * LINE + 4;
  }
  // Status and Idling.
  const blocks = panel ? [[C.STATUS_BACK, C.STATUS_HEAD, C.STATUS_TEXT, panel.status], [C.IDLING_BACK, C.IDLING_HEAD, C.IDLING_TEXT, panel.idling]] : [];
  for (const [back, head, body] of [[C.STATUS_BACK, C.STATUS_HEAD, C.STATUS_TEXT], [C.IDLING_BACK, C.IDLING_HEAD, C.IDLING_TEXT]]) {
    for (const component of [back, head, body]) show(component, !!panel);
  }
  show(C.MEDALS, !!panel?.medals);
  if (panel) {
    const side = view.width >= BLOCK.minWidth * 2 + BLOCK.gap;
    const blockWidth = side ? Math.floor((view.width - BLOCK.gap) / 2) : view.width;
    const inner = blockWidth - BLOCK.pad * 2;
    const texts = blocks.map(([, , , lines]) => wrapped(lines, inner));
    // The medals and the best on one line when it fits, else the best and target on a line of their own.
    const medalLines = !panel.medals ? []
      : textWidth(panel.medals) <= inner - 6 ? [panel.medals]
        : panel.medals.split("  ").slice(0, MEDAL_LINES).map((part) => fit(part, inner - 6));
    const medalRows = medalLines.length;
    const heights = texts.map((lines, index) => BLOCK.head + (lines.length + (index === 0 ? medalRows : 0)) * LINE + BLOCK.pad);
    const tallest = Math.max(...heights);
    blocks.forEach(([back, head, body], index) => {
      const x = side ? index * (blockWidth + BLOCK.gap) : 0;
      const top = side ? y : y + heights.slice(0, index).reduce((sum, h) => sum + h + BLOCK.gap, 0);
      const height = side ? tallest : heights[index];
      sender.sendString(texts[index].join("<br>"), uid(body));
      at(back, x, top, blockWidth, height);
      at(head, x + BLOCK.pad, top + 2, inner, 16);
      at(body, x + BLOCK.pad, top + BLOCK.head, inner, texts[index].length * LINE);
      if (index === 0 && medalRows) {
        sender.sendString(medalLines.join("<br>"), uid(C.MEDALS));
        at(C.MEDALS, x + BLOCK.pad, top + BLOCK.head + texts[index].length * LINE, inner, medalRows * LINE);
      }
    });
    y += (side ? tallest : heights.reduce((sum, h) => sum + h + BLOCK.gap, 0) - BLOCK.gap) + SECTION_GAP;
  }
  // Uniques: the chase items first, as many columns as fit.
  const uniques = loot?.uniques.slice(0, UNIQUE_SLOTS) ?? [];
  // Gear among the uniques is marked there; the gear block shows the rest (what's made from them).
  const gearIds = new Set(gear?.items ?? []);
  y = layoutGear(player, view, gear, y, at, new Set(uniques.map((drop) => drop.itemId).filter((id) => gearIds.has(id))));
  const others = loot?.others.slice(0, OTHER_SLOTS) ?? [];
  show(C.UNIQUE_HEAD, !!loot);
  show(C.UNIQUE_COUNT, !!loot && loot.items.length > 0);
  if (loot) {
    const have = loot.items.filter((itemId) => obtained(player, itemId) > 0).length;
    sender.sendString(uniques.length ? "Uniques" : "Uniques: none known", uid(C.UNIQUE_HEAD));
    sender.sendString(fit(`${have} / ${loot.items.length} in your collection log`, view.width - 120), uid(C.UNIQUE_COUNT));
    at(C.UNIQUE_HEAD, 0, y, 120, HEAD_HEIGHT);
    at(C.UNIQUE_COUNT, 120, y, view.width - 122, HEAD_HEIGHT);
    y += HEAD_HEIGHT + 2;
  }
  const least = view.width >= UNIQUE.wideView ? UNIQUE.wideMinWidth : UNIQUE.minWidth;
  const columns = Math.max(1, Math.floor((view.width + UNIQUE.gap) / (least + UNIQUE.gap)));
  const rowWidth = Math.floor((view.width - (columns - 1) * UNIQUE.gap) / columns);
  const textRoom = rowWidth - UNIQUE.textX - 4;
  // A long list (raids, Barrows) as a grid of icons with their rates when its rows would push the
  // rest out of view; a cell you have one of is green.
  const rowsHeight = Math.ceil(uniques.length / columns) * (UNIQUE.height + 2);
  const cells = Math.max(1, Math.floor((view.width + 2) / (UNIQUE_CELL.width + 2)));
  const cellWidth = Math.floor((view.width - (cells - 1) * 2) / cells);
  const gridHeight = Math.ceil(uniques.length / cells) * (UNIQUE_CELL.height + 2);
  const after = others.length ? HEAD_HEIGHT + OTHER.height + 2 + SECTION_GAP : 0;
  const grid = uniques.length > 0 && y + rowsHeight + after > view.height && gridHeight < rowsHeight;
  for (let slot = 0; slot < UNIQUE_SLOTS; slot++) {
    const drop = uniques[slot];
    show(uniquePart(slot, "BOX"), !!drop);
    show(uniqueMark(slot, false), !!drop && gearIds.has(drop.itemId) && !gear.beaten);
    show(uniqueMark(slot, true), !!drop && gearIds.has(drop.itemId) && gear.beaten);
    if (!drop) {
      sender.clearItemOnInterface?.(uid(uniquePart(slot, "ICON")));
      continue;
    }
    const count = obtained(player, drop.itemId);
    sender.sendItemOnInterface?.(uid(uniquePart(slot, "ICON")), drop.itemId, 0, 1);
    if (grid) {
      const rate = Loot.rateText(drop.rate);
      at(uniquePart(slot, "BOX"), (slot % cells) * (cellWidth + 2), y + Math.floor(slot / cells) * (UNIQUE_CELL.height + 2), cellWidth, UNIQUE_CELL.height);
      at(uniquePart(slot, "BACK"), 0, 0, cellWidth, UNIQUE_CELL.height);
      at(uniquePart(slot, "ICON"), Math.floor((cellWidth - 36) / 2), 1, 36, 32);
      at(uniquePart(slot, "NAME"), 0, 0, 0, 0);
      sender.sendString("", uid(uniquePart(slot, "NAME")));
      const info = fit(rate, cellWidth - 2);
      const infoX = Math.max(0, Math.floor((cellWidth - textWidth(info)) / 2));
      at(uniquePart(slot, "INFO"), infoX, 32, cellWidth - infoX, 14);
      sender.sendString(info, uid(uniquePart(slot, "INFO")));
      sender.sendInterfaceColour(uid(uniquePart(slot, "BACK")), rgb15(count > 0 ? COLOR.have : COLOR.row));
    } else {
      at(uniquePart(slot, "BOX"), (slot % columns) * (rowWidth + UNIQUE.gap), y + Math.floor(slot / columns) * (UNIQUE.height + 2), rowWidth, UNIQUE.height);
      at(uniquePart(slot, "BACK"), 0, 0, rowWidth, UNIQUE.height);
      at(uniquePart(slot, "ICON"), 3, 2, 36, 32);
      at(uniquePart(slot, "NAME"), UNIQUE.textX, 3, textRoom, 15);
      at(uniquePart(slot, "INFO"), UNIQUE.textX, 18, textRoom, 15);
      sender.sendString(fit(itemName(drop.itemId), textRoom), uid(uniquePart(slot, "NAME")));
      sender.sendString(fit(`${Loot.rateText(drop.rate)}  ${count > 0 ? colour(COLOR.green, `${fmt(count)} obtained`) : "not yet"}`, textRoom), uid(uniquePart(slot, "INFO")));
      sender.sendInterfaceColour(uid(uniquePart(slot, "BACK")), rgb15(COLOR.row));
    }
  }
  if (uniques.length) y += (grid ? gridHeight : rowsHeight) + SECTION_GAP - 2;
  // Other drops: their most valuable. Rows like the uniques' (icon, name and rate) when they fit
  // the view without scrolling; else a strip of icons with their rates.
  show(C.OTHER_HEAD, others.length > 0);
  if (others.length) {
    at(C.OTHER_HEAD, 0, y, view.width, HEAD_HEIGHT);
    y += HEAD_HEIGHT;
  }
  const listRows = Math.ceil(others.length / columns);
  const listed = others.length > 0 && y + listRows * (UNIQUE.height + 2) <= view.height;
  const cell = Math.floor(view.width / OTHER_SLOTS);
  for (let slot = 0; slot < OTHER_SLOTS; slot++) {
    const drop = others[slot];
    show(otherPart(slot, "BOX"), !!drop);
    if (!drop) {
      sender.clearItemOnInterface?.(uid(otherPart(slot, "ICON")));
      continue;
    }
    sender.sendItemOnInterface?.(uid(otherPart(slot, "ICON")), drop.itemId, 0, 1);
    if (listed) {
      at(otherPart(slot, "BOX"), (slot % columns) * (rowWidth + UNIQUE.gap), y + Math.floor(slot / columns) * (UNIQUE.height + 2), rowWidth, UNIQUE.height);
      at(otherPart(slot, "BACK"), 0, 0, rowWidth, UNIQUE.height);
      at(otherPart(slot, "ICON"), 3, 2, 36, 32);
      at(otherPart(slot, "RATE"), 0, 0, 0, 0);
      sender.sendString("", uid(otherPart(slot, "RATE")));
      at(otherPart(slot, "NAME"), UNIQUE.textX, 3, textRoom, 30);
      sender.sendString(`${fit(itemName(drop.itemId), textRoom)}<br>${fit(Loot.rateText(drop.rate), textRoom)}`, uid(otherPart(slot, "NAME")));
    } else {
      at(otherPart(slot, "BOX"), slot * cell, y, cell, OTHER.height);
      at(otherPart(slot, "BACK"), 0, 0, 0, 0);
      at(otherPart(slot, "ICON"), Math.floor((cell - 36) / 2), 0, 36, 32);
      at(otherPart(slot, "RATE"), 0, 32, cell, 13);
      at(otherPart(slot, "NAME"), 0, 0, 0, 0);
      sender.sendString("", uid(otherPart(slot, "NAME")));
      sender.sendString(Loot.rateText(drop.rate), uid(otherPart(slot, "RATE")));
    }
  }
  if (others.length) y += listed ? listRows * (UNIQUE.height + 2) : OTHER.height + 2;
  sender.sendString(String(y), uid(C.CONTENT_HEIGHT));
  return entries;
}

/**
 * "Unlocks gear": the boss's lockable gear (GearLock.BossMastery.js), each with a padlock until the
 * boss's first kill and a tick after ("Gear unlocked"). Gear that is one of its uniques is marked
 * in the uniques (`inUniques`); the rest (made from them: a godsword, boots) shows here as a row of
 * icons. `gear`: { items, beaten } or null (no gear, or the normal game). Returns the y under it.
 */
function layoutGear(player, view, gear, y, at, inUniques = new Set()) {
  const sender = player.getPacketSender();
  const shown = (gear?.items?.length ?? 0) > 0;
  const items = (gear?.items ?? []).filter((id) => !inUniques.has(id)).slice(0, GEAR_SLOTS);
  for (const component of [C.GEAR_HEAD, C.GEAR_STATUS]) sender.sendInterfaceDisplayState(uid(component), !shown);
  if (shown) {
    const where = inUniques.size ? (items.length ? " (and the marked uniques)" : ": the marked uniques") : "";
    const status = gear.beaten ? colour(COLOR.green, "Gear unlocked") : `Locked until your first kill${where}`;
    sender.sendString(fit(status, view.width - 110), uid(C.GEAR_STATUS));
    at(C.GEAR_HEAD, 0, y, 108, HEAD_HEIGHT);
    at(C.GEAR_STATUS, 108, y, view.width - 110, HEAD_HEIGHT);
    y += HEAD_HEIGHT + 2;
  }
  const cells = Math.max(1, Math.floor((view.width + 2) / (GEAR_CELL.width + 2)));
  for (let slot = 0; slot < GEAR_SLOTS; slot++) {
    const itemId = items[slot];
    sender.sendInterfaceDisplayState(uid(gearPart(slot, "BOX")), itemId === undefined);
    if (itemId === undefined) {
      sender.clearItemOnInterface?.(uid(gearPart(slot, "ICON")));
      continue;
    }
    sender.sendItemOnInterface?.(uid(gearPart(slot, "ICON")), itemId, 0, 1);
    sender.sendInterfaceDisplayState(uid(gearPart(slot, "LOCK")), gear.beaten);
    sender.sendInterfaceDisplayState(uid(gearPart(slot, "TICK")), !gear.beaten);
    sender.sendInterfaceColour(uid(gearPart(slot, "BACK")), rgb15(gear.beaten ? COLOR.have : COLOR.row));
    at(gearPart(slot, "BOX"), (slot % cells) * (GEAR_CELL.width + 2), y + Math.floor(slot / cells) * (GEAR_CELL.height + 2), GEAR_CELL.width, GEAR_CELL.height);
  }
  if (shown) y += Math.ceil(items.length / cells) * (GEAR_CELL.height + 2) + (items.length ? SECTION_GAP - 2 : 2);
  return y;
}

/** The boss's gear and whether it's unlocked ("gear-locks:boss"), or null when it has none. */
function gearOf(player, boss) {
  const request = ask("gear-locks:boss", { player, boss, items: null, beaten: false });
  return request.items?.length ? { items: request.items, beaten: request.beaten === true } : null;
}

/** With nothing picked: a one-line prompt in the bottom bar. */
const PROMPT = "Tap a boss for its details.";

/** The (?) help: what the log's numbers mean, once instead of on every boss. */
function helpLines() {
  return [
    `${label("Trials:")} win a boss's trial to idle it. Attack a locked boss yourself to start it: you can't lose, and its damage stays for 30 minutes.`,
    `${label("Idle:")} sends you to the boss and keeps fighting it while you're away, on your bank's supplies.`,
    `${label("Stars")} come with kills. ${rewardsLine()} Past the last, Veteran's Mark adds to its drop rates.`,
    `${label("Momentum:")} each kill you make yourself stores 1h of +25% idle kill speed for that boss (up to 24h).`,
    ...(Medals() ? [`${label("Medals:")} ${Medals().helpLine()}`] : []),
    `${label("Drop rates")} are base rates per kill, before drop-rate bonuses; a chest's or reward roll's vary.`,
    `${label("Attack hints:")} the toggle at the top, or hold (right-click) a card.`,
  ];
}

/** The Idle button: hidden, or shown; a `locked` one is greyed out (its click says what it needs). */
function setIdleShown(player, shown, locked = false) {
  const sender = player.getPacketSender();
  for (const component of [C.IDLE_EDGE, C.IDLE, C.IDLE_LABEL]) sender.sendInterfaceDisplayState(uid(component), !shown);
  if (!shown) return;
  sender.sendInterfaceColour?.(uid(C.IDLE), locked ? COLOR.locked : COLOR.button);
  sender.sendInterfaceColour?.(uid(C.IDLE_LABEL), locked ? COLOR.muted : COLOR.orange);
}

/** The details panel: the picked boss, the help, or the prompt. Returns its view's geometry. */
function drawDetails(player, layout = layoutOf(player)) {
  const st = stateOf(player);
  const sender = player.getPacketSender();
  const boss = byKey(st.selected);
  const shown = detailsShown(layout, st);
  for (const component of [C.DETAILS, C.TITLE, C.DIVIDER, C.VIEW, C.BAR]) sender.sendInterfaceDisplayState(uid(component), !shown);
  for (const component of [C.BACK_EDGE, C.BACK, C.BACK_LABEL]) sender.sendInterfaceDisplayState(uid(component), !(shown && layout.stacked));
  // Trial and Teleport with a boss picked; else a prompt in their place.
  for (const component of [C.TRIAL_EDGE, C.TRIAL, C.TRIAL_LABEL, C.TELEPORT_EDGE, C.TELEPORT, C.TELEPORT_LABEL]) sender.sendInterfaceDisplayState(uid(component), !boss || st.help);
  sender.sendInterfaceDisplayState(uid(C.PROMPT), !layout.stacked || !!boss || st.help);
  // A readied trial: the Trial button cancels it.
  sender.sendString(boss && trialOf(player, boss.name).readied ? "Cancel" : "Trial", uid(C.TRIAL_LABEL));
  sender.sendString(st.help ? "" : PROMPT, uid(C.PROMPT));
  if (st.help) {
    sender.sendString("How the Boss log works", uid(C.TITLE));
    setIdleShown(player, false);
    return layoutView(player, layout.view, { note: helpLines() });
  }
  if (!boss) {
    sender.sendString("Pick a boss", uid(C.TITLE));
    setIdleShown(player, false);
    return layoutView(player, layout.view, { note: shown ? [label("Its trial, what idling it is worth with your gear now, and its loot show here. The (?) at the top explains stars, momentum and drop rates.")] : null });
  }
  const panel = panelOf(player, boss);
  sender.sendString(panel.title, uid(C.TITLE));
  // Unlocked: shown, greyed out while a requirement is missing (the details say which).
  setIdleShown(player, panel.unlocked && !!panel.plan, panel.plan?.canIdle !== true);
  return layoutView(player, layout.view, { panel, loot: Loot.lootOf(api, boss.name, npcOf(boss.name)), gear: gearOf(player, boss.name) });
}

/** Sends the layout for the window's size: its own parts and the details view's content. */
function sendGeometry(player, layout, viewEntries) {
  player.getPacketSender().sendString([...frameGeometry(layout), ...viewEntries].join(";"), uid(C.GEOMETRY));
}

/** Everything, for the player's window size. */
function draw(player) {
  const layout = layoutOf(player);
  const st = stateOf(player);
  st.page = Math.min(st.page, pagesOf(player, st.tab) - 1);
  drawHeader(player);
  drawCards(player, layout);
  sendGeometry(player, layout, drawDetails(player, layout));
}

/** The details again (a new pick, the help), with the cards' edges. */
function redrawDetails(player) {
  const layout = layoutOf(player);
  if (layout.stacked) return draw(player);
  drawEdges(player);
  sendGeometry(player, layout, drawDetails(player, layout));
}

function open({ player, boss: wanted = null }) {
  player.setInterfaceId(GROUP_ID);
  player.getPacketSender().sendSubInterface(MAIN_MODAL_UID, GROUP_ID, 0, {
    postScripts: [{ scriptId: 227, args: [uid(C.FRAME), "Boss log"] }],
  });
  const st = stateOf(player);
  st.help = false;
  const boss = BOSSES.find((entry) => entry.name === wanted);
  if (boss) {
    st.tab = boss.tab;
    st.page = Math.floor(onTab(boss.tab).indexOf(boss) / perPage(player));
    st.selected = boss.key;
  } else {
    st.selected = null;
  }
  draw(player);
  return true;
}

/**
 * The size the client gave the window ("custom-interface:size", PhoneLayout.plugin.js): the window
 * is laid out again for it, on the page that keeps the picked boss in view.
 */
function resized({ player, groupId, width, height }) {
  if (groupId !== GROUP_ID || !player) return;
  const st = stateOf(player);
  const size = { width: clamp(Math.round(Number(width) || WIDTH), MIN_WIDTH, 2000), height: clamp(Math.round(Number(height) || HEIGHT), HEIGHT, 2000) };
  if (size.width === st.size.width && size.height === st.size.height) return;
  st.size = size;
  if (!isOpen(player)) return;
  const boss = byKey(st.selected);
  if (boss && boss.tab === st.tab) st.page = Math.floor(onTab(st.tab).indexOf(boss) / perPage(player));
  draw(player);
}

function clickTab(player, tab) {
  const st = stateOf(player);
  st.tab = tab;
  st.page = 0;
  // A stacked window goes back to the cards.
  if (layoutOf(player).stacked && detailsShown(layoutOf(player), st)) return back(player);
  drawCards(player);
}

/** Back to the cards (a stacked window), on the page of the boss that was picked. */
function back(player) {
  const st = stateOf(player);
  const boss = byKey(st.selected);
  if (boss && boss.tab === st.tab) st.page = Math.floor(onTab(st.tab).indexOf(boss) / perPage(player));
  st.selected = null;
  st.help = false;
  draw(player);
}

function clickPage(player, step) {
  const st = stateOf(player);
  const pages = pagesOf(player, st.tab);
  st.page = (st.page + step + pages) % pages;
  drawCards(player);
}

function toggleHints(player) {
  const toggled = ask("boss-trial:toggle-hints", { player, on: null });
  if (toggled.on === null) player.sendMessage("Attack hints only apply in the Idle World.");
  drawHeader(player);
}

function clickCard(player, slot, opId) {
  const boss = pageOf(player)[slot];
  if (!boss) return;
  const st = stateOf(player);
  st.selected = boss.key;
  st.help = false;
  if (opId === 2) toggleHints(player);
  redrawDetails(player);
}

function clickHelp(player) {
  const st = stateOf(player);
  st.help = !st.help;
  redrawDetails(player);
}

function selectedBoss(player) {
  const boss = byKey(stateOf(player).selected);
  if (!boss) player.sendMessage("Pick a boss first.");
  return boss;
}

/** Trial readies the boss's trial; with one readied for it, Cancel drops it (the next fight is a normal kill). */
function clickTrial(player) {
  const boss = selectedBoss(player);
  if (!boss) return;
  if (trialOf(player, boss.name).readied) ask("boss-trial:cancel", { player, cancelled: null });
  else ask("boss-trial:start", { player, boss: boss.name });
  if (isOpen(player)) redrawDetails(player);
}

/** Teleport and Idle drop a readied trial: going there to kill or idle it is a normal fight. */
const cancelTrial = (player) => ask("boss-trial:cancel", { player, cancelled: null });

/**
 * Teleports to the boss (its entrance used on landing, or the boss's own way in: `enter` in
 * boss-mastery.json, TzTok-Jad's Jad-only run); false when it has none.
 */
function teleportTo(player, boss) {
  const enter = Data.DATA.enter?.[boss.name] ?? null;
  const request = ask("teleports:to-boss", { player, boss: Data.teleportName(boss.name), enter, found: false });
  if (!request.found) player.sendMessage(`There's no teleport to ${shortName(boss.name)} yet.`);
  else player.getPacketSender().closeInterface?.(GROUP_ID);
  return request.found;
}

function clickTeleport(player) {
  const boss = selectedBoss(player);
  if (!boss) return;
  cancelTrial(player);
  teleportTo(player, boss);
}

/**
 * Idle: the autopilot is sent to the boss (it starts the fight once the teleport and entrance bring
 * you there), idle mode takes it as a boss run from now ("idle:start-boss": safe to log out at once),
 * and the teleport goes. Only for a boss you can idle now.
 */
function clickIdle(player) {
  const boss = selectedBoss(player);
  if (!boss) return;
  const panel = panelOf(player, boss);
  if (!panel.unlocked || !panel.plan?.canIdle) {
    player.sendMessage(panel.plan?.reason ?? `You can't idle ${shortName(boss.name)} yet.`);
    return;
  }
  cancelTrial(player);
  // A boss idled its own way ("boss-log:idle" -> handled: a raid run's, from the safe spot by its entrance).
  if (ask("boss-log:idle", { player, boss: boss.name, handled: false }).handled) {
    player.getPacketSender().closeInterface?.(GROUP_ID);
    return;
  }
  const npcId = idleNpcOf(boss.name);
  const pilot = ask("autopilot:fight-boss", { player, npcId, started: false });
  if (!pilot.started) {
    player.sendMessage("Turn the autopilot on (::autopilot) to idle a boss.");
    return;
  }
  if (!teleportTo(player, boss)) {
    ask("autopilot:stop", { player, why: null });
    return;
  }
  ask("idle:start-boss", { player, npcId, boss: shortName(boss.name) });
}

const HIT_UIDS = HIT_COMPONENTS.map(uid);
const TAB_UIDS = TAB_NAMES.map((_, index) => uid(C.TAB_START + index));
const BUTTON_UIDS = [C.PREV, C.NEXT, C.TRIAL, C.TELEPORT, C.IDLE, C.HINTS, C.HELP, C.BACK].map(uid);

/** Every button of the window, by component. */
function click({ player, buttonId, opId }) {
  if (!isOpen(player)) return false;
  const id = Number(buttonId) & 0xffff;
  const slot = HIT_UIDS.indexOf(uid(id));
  if (slot >= 0) clickCard(player, slot, opId);
  else if (TAB_UIDS.includes(uid(id))) clickTab(player, id - C.TAB_START);
  else if (id === C.PREV) clickPage(player, -1);
  else if (id === C.NEXT) clickPage(player, 1);
  else if (id === C.TRIAL) clickTrial(player);
  else if (id === C.TELEPORT) clickTeleport(player);
  else if (id === C.IDLE) clickIdle(player);
  else if (id === C.HINTS) toggleHints(player);
  else if (id === C.HELP) clickHelp(player);
  else if (id === C.BACK) back(player);
  return true;
}

function attach(pluginApi) {
  api = pluginApi;
  pluginApi.registerCustomInterface(definition());
  pluginApi.registerCommand("bosslog", open, undefined, "Open the Boss log");
  pluginApi.onCustomEvent("boss-log:open", open);
  // The Boss log's teleport, for other windows (the Armoury): drops a readied trial, then goes.
  pluginApi.onCustomEvent("boss-log:teleport", (request) => {
    if (!request?.player || !request.boss) return;
    cancelTrial(request.player);
    request.found = teleportTo(request.player, { name: request.boss });
  });
  pluginApi.onCustomEvent("custom-interface:size", resized);
  pluginApi.onInterfaceActionButton([...HIT_UIDS, ...TAB_UIDS, ...BUTTON_UIDS], click);
}

module.exports = {
  attach, rows, panelOf, cardOf, definition, layoutFor, perPage, BOSSES, GROUP_ID, TAB_NAMES, COLOR, npcOf, idleNpcOf, modelOf, shortName, teleportTo,
  _test: { open, click, resized, stateOf, part, uniquePart, otherPart, gearPart, gearOf, uniqueMark, C, uid, layoutView, npcOf, CARD_TEXT, CARD_SLOTS, helpLines, medalsLine },
};
