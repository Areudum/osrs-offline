/**
 * The Farm manager's window (Idle World, custom): his garden, a bed a card.
 *
 * - The garden: a card per kind of patch (data/farm-manager.json) with the crop on its soil, how many
 *   patches grow, how long the seeds last and a bar to the next harvest. Above it the Farming level,
 *   the next harvest and the XP a day; below it the last harvest, Compost, and Collect while the
 *   bank had no room for a harvest.
 * - A bed (tap a card): its patches with their crops and times, what it brings a day, Take back for
 *   the unused seeds, and the seeds you own and can plant. Tap a seed, then 10, 50 or All.
 * - Compost is the same view, with the three composts for patches and seeds.
 *
 * It sizes itself to the screen like the Boss log (BossLog.BossMastery.js): the client reports the
 * size it gave the window and places the parts from one text (`geometryComponent`). `sceneOf` works
 * out everything the window shows for a player and size, `draw` sends what changed of it.
 */
const { FLAG_OP1, TYPE_GRAPHIC, TYPE_RECTANGLE, TYPE_TEXT, createWidgetGroup } = require("../../interface/widgetGroup");
const { fit, wrap } = require("../../interface/textFit");
const Data = require("../../skills/farming/Data.Farming");
const Farm = require("./Farm.FarmManager");

const GROUP_ID = 30092;
const MAIN_MODAL_UID = (161 << 16) | 16;
const WIDTH = 512;
const HEIGHT = 334;
const MIN_WIDTH = 440;
const TITLE = "Farm manager";
const COMPOST = "compost"; // the view that isn't a group

const CARDS = Farm.GROUPS.length;
const PLOTS = Math.max(...Farm.GROUPS.map((group) => group.levels.length));
const CHOICES = 32;

// Widgets draw in component order. A card, a plot and a choice are each a layer placed as one.
const C = {
  ROOT: 0, FRAME: 1, GEOMETRY: 2, CONTENT_HEIGHT: 3,
  CHIP_START: 4, CHIP_TEXT_START: 7, // three header chips
  HEAD: 10, HEAD_NOTE: 11, LAWN: 12, VIEW: 13, SCROLLBAR: 14,
  BED: 15, INFO_BACK: 16, INFO: 17, PICK_HEAD: 18, PICK_NOTE: 19,
  LAST: 20, SEED_NAME: 21, SEED_NOTE: 22,
  BACK: 30, TAKE: 33, COLLECT: 36, COMPOST: 39, TEN: 42, FIFTY: 45, ALL: 48, // each: edge, face, caption
  CARD_START: 100, PLOT_START: 500, CHOICE_START: 700,
};
const CARD_PARTS = ["BOX", "EDGE", "FACE", "GRASS", "SOIL", "FURROW1", "FURROW2", "FURROW3", "ICON", "LOCK", "NAME", "CROP", "STOCK", "BAR", "FILL", "TIME", "HIT"];
const PLOT_PARTS = ["BOX", "SOIL", "FURROW1", "FURROW2", "FURROW3", "ICON", "LOCK", "BAR", "FILL", "TEXT"];
const CHOICE_PARTS = ["BOX", "EDGE", "BACK", "ICON", "NAME", "COUNT", "HIT"];
const partOf = (start, parts) => (slot, name) => start + slot * parts.length + parts.indexOf(name);
const card = partOf(C.CARD_START, CARD_PARTS);
const plot = partOf(C.PLOT_START, PLOT_PARTS);
const choice = partOf(C.CHOICE_START, CHOICE_PARTS);

const MARGIN = 10;
const HEADER = { y: 35, height: 20, gap: 4 };
const VIEW_TOP = 60;
const FOOT = { height: 30, bottom: 8 };
const CARD = { columns: 3, gap: 5, minHeight: 72, maxHeight: 92, textX: 55, bar: 14, pad: 5 };
const PLOT = { most: 62, height: 62, soil: 38, gap: 3, pad: 7 };
/** A seed: what it grows into (seeds look alike), its name and how many you have. */
const CHOICE = { minWidth: 132, height: 40, gap: 4, textX: 43 };
const LINE = 14;
const SPRITE_LOCK = 3014;

const COLOR = {
  lawn: 0x2b3a1c, soil: 0x33231a, furrow: 0x48321f, face: 0x4a3828, bed: 0x5b432c, panel: 0x382c20,
  grass: 0x5f8a34, grassDim: 0x5a5146, amber: 0xc98a2b, edge: 0x6b5236, edgeOff: 0x40382f, faceOff: 0x332d27,
  bar: 0x221910, fill: 0x4f8a2e, chip: 0x35412a,
  orange: 0xff981f, gold: 0xffd27a, text: 0xece0c0, muted: 0xb9ab8c, green: 0x9fe06a, red: 0xff8a6a,
  button: 0x4d6a2b, buttonHover: 0x618437, buttonEdge: 0x86ab52,
};
const uid = (component) => (GROUP_ID << 16) | component;
const rgb15 = (rgb) => (((rgb >> 19) & 31) << 10) | (((rgb >> 11) & 31) << 5) | ((rgb >> 3) & 31);
const colour = (rgb, words) => `<col=${rgb.toString(16).padStart(6, "0")}>${words}</col>`;
const fmt = (value) => Math.round(value).toLocaleString("en-US");
const clamp = (value, low, high) => Math.max(low, Math.min(high, value));

let api;
const state = new WeakMap(); // player -> { size, view: group key | "compost" | null, seed: item id | tier | null, sent: Map }
const stateOf = (player) => {
  if (!state.has(player)) state.set(player, { size: { width: WIDTH, height: HEIGHT }, view: null, seed: null, sent: new Map() });
  return state.get(player);
};
const isOpen = (player) => player.getInterfaceId?.() === GROUP_ID;

// ---------------------------------------------------------------- the widgets

const text = (x, y, width, height, overrides = {}) => ({
  type: TYPE_TEXT, rawX: x, rawY: y, rawWidth: width, rawHeight: height, width, height,
  text: "", fontId: 494, textColor: COLOR.text, textShadowed: true, yTextAlignment: 1, ...overrides,
});
const box = (x, y, width, height, color, overrides = {}) => ({
  type: TYPE_RECTANGLE, rawX: x, rawY: y, rawWidth: width, rawHeight: height, width, height, filled: true, color, opacity: 0, ...overrides,
});
const icon = (x, y) => ({ type: TYPE_GRAPHIC, rawX: x, rawY: y, rawWidth: 36, rawHeight: 32, width: 36, height: 32, itemQuantityMode: 0 });
const layer = () => ({ rawWidth: 0, rawHeight: 0, width: 0, height: 0 });
const lock = () => ({ type: TYPE_GRAPHIC, rawX: 0, rawY: 0, rawWidth: 24, rawHeight: 24, width: 24, height: 24, spriteId: SPRITE_LOCK });
const centred = { xTextAlignment: 1 };
/** As wide (or tall) as the parent less `less` px. */
const wide = (less) => ({ rawWidth: less, widthMode: 1 });
const tall = (less) => ({ rawHeight: less, heightMode: 1 });
const hit = (words) => ({ actions: [words], flags: FLAG_OP1 });

/** An edge, its face (the click) and a caption; placed by the geometry. */
function addButton(add, parent, component, words) {
  add(component, parent, box(0, 0, 0, 0, COLOR.buttonEdge));
  add(component + 1, parent, box(0, 0, 0, 0, COLOR.button, { mouseOverColor: COLOR.buttonHover, ...hit(words) }));
  add(component + 2, parent, text(0, 0, 0, 0, { text: words, fontId: 495, textColor: 0xffffff, ...centred }));
}

function definition() {
  const { widgets, add } = createWidgetGroup(GROUP_ID);
  const root = add(C.ROOT, -1, { rawWidth: 0, rawHeight: 0, widthMode: 1, heightMode: 1, width: WIDTH, height: HEIGHT, xPositionMode: 1, yPositionMode: 1 });
  add(C.FRAME, root, { widthMode: 1, heightMode: 1, width: WIDTH, height: HEIGHT });
  // Texts the client reads (the parts' places, the scrolled height), not shown.
  for (const component of [C.GEOMETRY, C.CONTENT_HEIGHT]) add(component, root, { type: TYPE_TEXT, hidden: true, isHidden: true });
  for (let chip = 0; chip < 3; chip++) {
    add(C.CHIP_START + chip, root, box(0, 0, 0, 0, COLOR.chip));
    add(C.CHIP_TEXT_START + chip, root, text(0, 0, 0, 0, centred));
  }
  add(C.HEAD, root, text(0, 0, 0, 0, { fontId: 496, textColor: COLOR.orange, ...centred }));
  add(C.HEAD_NOTE, root, text(0, 0, 0, 0, { textColor: COLOR.muted, xTextAlignment: 2 }));
  add(C.LAWN, root, box(0, 0, 0, 0, COLOR.lawn));
  const view = add(C.VIEW, root, layer());
  add(C.SCROLLBAR, root, { ...layer(), noClickThrough: true });
  for (let slot = 0; slot < CARDS; slot++) {
    const at = add(card(slot, "BOX"), view, layer());
    const part = (name, widget) => add(card(slot, name), at, widget);
    part("EDGE", box(0, 0, 0, 0, COLOR.edge, { ...wide(0), ...tall(0) }));
    part("FACE", box(1, 1, 0, 0, COLOR.face, { ...wide(2), ...tall(2) }));
    part("GRASS", box(1, 1, 0, 3, COLOR.grass, wide(2)));
    part("SOIL", box(5, 8, 44, 40, COLOR.soil));
    for (let row = 0; row < 3; row++) part(`FURROW${row + 1}`, box(7, 17 + row * 11, 40, 2, COLOR.furrow));
    part("ICON", icon(9, 12));
    part("LOCK", { ...lock(), rawX: 9, rawY: 16 });
    part("NAME", text(CARD.textX, 6, 0, 15, { fontId: 495, textColor: COLOR.orange, ...wide(CARD.textX + 3) }));
    part("CROP", text(CARD.textX, 21, 0, 13, wide(CARD.textX + 3)));
    part("STOCK", text(CARD.textX, 34, 0, 13, { textColor: COLOR.muted, ...wide(CARD.textX + 3) }));
    part("BAR", box(CARD.pad, CARD.pad, 0, CARD.bar, COLOR.bar, { yPositionMode: 2, ...wide(CARD.pad * 2) }));
    part("FILL", box(0, 0, 0, 0, COLOR.fill));
    part("TIME", text(CARD.pad, CARD.pad, 0, CARD.bar, { yPositionMode: 2, ...centred, ...wide(CARD.pad * 2) }));
    part("HIT", text(0, 0, 0, 0, { ...hit("Open"), ...wide(0), ...tall(0) }));
  }
  add(C.BED, view, box(0, 0, 0, 0, COLOR.bed));
  for (let slot = 0; slot < PLOTS; slot++) {
    const at = add(plot(slot, "BOX"), view, layer());
    const part = (name, widget) => add(plot(slot, name), at, widget);
    part("SOIL", box(0, 0, 0, PLOT.soil, COLOR.soil, wide(0)));
    for (let row = 0; row < 3; row++) part(`FURROW${row + 1}`, box(2, 8 + row * 11, 0, 2, COLOR.furrow, wide(4)));
    part("ICON", icon(0, 3));
    part("LOCK", { ...lock(), rawX: -6, rawY: 7, xPositionMode: 1 });
    part("BAR", box(0, PLOT.soil + 2, 0, 5, COLOR.bar, wide(0)));
    part("FILL", box(0, 0, 0, 0, COLOR.fill));
    part("TEXT", text(0, PLOT.soil + 9, 0, 14, { ...centred, ...wide(0) }));
  }
  add(C.INFO_BACK, view, box(0, 0, 0, 0, COLOR.panel));
  add(C.INFO, view, text(0, 0, 0, 0, { lineHeight: LINE, yTextAlignment: 0 }));
  addButton(add, view, C.TAKE, "Take back");
  add(C.PICK_HEAD, view, text(0, 0, 0, 0, { fontId: 496, textColor: COLOR.orange }));
  add(C.PICK_NOTE, view, text(0, 0, 0, 0, { textColor: COLOR.muted, lineHeight: LINE, yTextAlignment: 0 }));
  for (let slot = 0; slot < CHOICES; slot++) {
    const at = add(choice(slot, "BOX"), view, layer());
    const part = (name, widget) => add(choice(slot, name), at, widget);
    part("EDGE", box(0, 0, 0, 0, COLOR.edge, { ...wide(0), ...tall(0) }));
    part("BACK", box(1, 1, 0, 0, COLOR.panel, { ...wide(2), ...tall(2) }));
    part("ICON", icon(4, 4));
    part("NAME", text(CHOICE.textX, 5, 0, 15, { fontId: 495, textColor: COLOR.orange, ...wide(CHOICE.textX + 3) }));
    part("COUNT", text(CHOICE.textX, 20, 0, 14, { textColor: COLOR.muted, ...wide(CHOICE.textX + 3) }));
    part("HIT", text(0, 0, 0, 0, { ...hit("Pick"), ...wide(0), ...tall(0) }));
  }
  add(C.LAST, root, text(0, 0, 0, 0, { textColor: COLOR.muted, lineHeight: LINE }));
  add(C.SEED_NAME, root, text(0, 0, 0, 0, { fontId: 495, textColor: COLOR.orange }));
  add(C.SEED_NOTE, root, text(0, 0, 0, 0));
  addButton(add, root, C.BACK, "Back");
  addButton(add, root, C.COLLECT, "Collect");
  addButton(add, root, C.COMPOST, "Compost");
  for (const [component, words] of [[C.TEN, "Add 10"], [C.FIFTY, "Add 50"], [C.ALL, "Add all"]]) addButton(add, root, component, words);
  return {
    groupId: GROUP_ID, widgets,
    portraitFill: true, portraitCover: true, desktopFill: { maxWidth: 720, maxHeight: 600 },
    reportSize: true, geometryComponent: C.GEOMETRY,
    scroll: [{
      viewComponent: C.VIEW, scrollbarComponent: C.SCROLLBAR, contentHeightComponent: C.CONTENT_HEIGHT, contentHeight: 0,
      resetOnComponents: [...Farm.GROUPS.map((_, slot) => card(slot, "HIT")), C.BACK + 1, C.COMPOST + 1],
    }],
  };
}

// ---------------------------------------------------------------- what it shows

/** Collects what the window shows: shown parts with their place, and texts, icons and colours. */
function scene() {
  const shown = new Set();
  const places = new Map();
  const texts = new Map();
  const icons = new Map();
  const colours = new Map();
  const it = {
    shown, places, texts, icons, colours,
    /** Shows a part, at a place in its parent when given one (parts placed by the definition need none). */
    at(component, x, y, width, height) {
      shown.add(component);
      if (width !== undefined) places.set(component, [x, y, Math.max(0, width), Math.max(0, height)].map(Math.round));
      return it;
    },
    /** A line cut to `width`. */
    say(component, words, width, font = 494) {
      shown.add(component);
      texts.set(component, fit(words, width, font));
      return it;
    },
    paragraph(component, lines) { shown.add(component); texts.set(component, lines.join("<br>")); return it; },
    icon(component, itemId) { shown.add(component); icons.set(component, itemId); return it; },
    colour(component, rgb) { colours.set(component, rgb); return it; },
    button(component, x, y, width, height, words = null) {
      it.at(component, x, y, width, height).at(component + 1, x + 1, y + 1, width - 2, height - 2).at(component + 2, x, y, width, height);
      if (words) texts.set(component + 2, words);
      return it;
    },
  };
  return it;
}

const cropName = (crop) => crop.name.replace(/\b[a-z]/g, (letter, at) => (at ? letter : letter.toUpperCase()));
const progressOf = (patch, now) => clamp((now - patch.at) / Math.max(1, patch.ready - patch.at), 0, 1);
/** A growing patch's picture: the seed, a sapling where it has one, then what it grows into. */
function stageIcon(crop, progress) {
  if (progress >= 0.66) return Farm.iconOf(crop);
  return progress >= 0.33 && crop.sapling ? crop.sapling : crop.seed;
}

/** The view's place in a window this size, with a scrollbar beside it when `content` is taller. */
function frame(out, width, height, content) {
  const area = { x: MARGIN, y: VIEW_TOP, width: width - MARGIN * 2, height: height - VIEW_TOP - FOOT.bottom - FOOT.height - 6 };
  out.at(C.LAWN, area.x, area.y, area.width, area.height);
  const inner = { x: area.x + 5, y: area.y + 5, width: area.width - 10, height: area.height - 10 };
  const scrolls = content(inner.width, inner.height, null) > inner.height;
  if (scrolls) inner.width -= 18;
  out.at(C.VIEW, inner.x, inner.y, inner.width, inner.height);
  if (scrolls) out.at(C.SCROLLBAR, inner.x + inner.width + 4, inner.y, 16, inner.height);
  out.texts.set(C.CONTENT_HEIGHT, String(scrolls ? content(inner.width, inner.height, out) : content(inner.width, inner.height, out) && 0));
}

function drawCard(out, slot, seen, width, height, now) {
  const { group } = seen;
  const words = width - CARD.textX - 3;
  for (const name of ["EDGE", "FACE", "GRASS", "SOIL", "FURROW1", "FURROW2", "FURROW3", "HIT"]) out.at(card(slot, name));
  const locked = seen.open === 0;
  const idle = !locked && seen.growing === 0;
  out.colour(card(slot, "EDGE"), locked ? COLOR.edgeOff : seen.dry ? COLOR.amber : COLOR.edge);
  out.colour(card(slot, "FACE"), locked ? COLOR.faceOff : COLOR.face);
  out.colour(card(slot, "GRASS"), locked ? COLOR.grassDim : seen.dry ? COLOR.amber : COLOR.grass);
  out.say(card(slot, "NAME"), locked ? colour(COLOR.muted, group.name) : group.name, words, 495);
  if (locked) {
    out.at(card(slot, "LOCK")).say(card(slot, "CROP"), `Level ${seen.nextLevel}`, words);
    return;
  }
  const next = seen.patches.map((entry) => entry.planted).filter(Boolean).sort((a, b) => a.ready - b.ready)[0];
  const crop = next ? Farm.cropOf(next.crop) : seen.crop;
  out.icon(card(slot, "ICON"), crop ? Farm.iconOf(crop) : Data.itemId(group.icon));
  out.say(card(slot, "CROP"), crop ? cropName(crop) : `${seen.open} ${seen.open === 1 ? "patch" : "patches"}`, words);
  const stock = seen.dry ? colour(COLOR.red, "Out of seeds") : !seen.crop && next ? "Last crop" : !seen.crop ? colour(COLOR.green, "Tap to plant") : `Lasts ${Farm.duration(seen.lastsMs)}`;
  out.say(card(slot, "STOCK"), stock, words);
  if (idle) return;
  out.at(card(slot, "BAR"));
  out.at(card(slot, "FILL"), CARD.pad, height - CARD.pad - CARD.bar, (width - CARD.pad * 2) * progressOf(next, now), CARD.bar);
  out.say(card(slot, "TIME"), Farm.duration(next.ready - now), width - CARD.pad * 2);
}

/** The garden: every kind of patch as a card. */
function garden(player, width, height, now) {
  const out = scene();
  const farm = Farm.farmOf(player);
  const help = Farm.helpers(player);
  const groups = Farm.GROUPS.map((group) => Farm.view(player, group.key, now, help));
  const next = Math.min(...groups.map((seen) => seen.nextAt ?? Infinity));
  const perDay = groups.reduce((sum, seen) => sum + seen.xpPerDay, 0);
  const chips = [
    `Farming level ${colour(COLOR.gold, help.level)}`,
    Number.isFinite(next) ? `Next harvest ${colour(COLOR.gold, Farm.duration(next - now))}` : "Nothing growing",
    `${colour(COLOR.gold, fmt(perDay))} XP a day`,
  ];
  const chipWidth = Math.floor((width - MARGIN * 2 - HEADER.gap * 2) / 3);
  chips.forEach((words, index) => {
    const x = MARGIN + index * (chipWidth + HEADER.gap);
    out.at(C.CHIP_START + index, x, HEADER.y, chipWidth, HEADER.height).at(C.CHIP_TEXT_START + index, x, HEADER.y, chipWidth, HEADER.height);
    out.say(C.CHIP_TEXT_START + index, words, chipWidth - 6);
  });
  frame(out, width, height, (inner, room, draw) => {
    const rows = Math.ceil(CARDS / CARD.columns);
    const cardWidth = Math.floor((inner - (CARD.columns - 1) * CARD.gap) / CARD.columns);
    const cardHeight = clamp(Math.floor((room - (rows - 1) * CARD.gap) / rows), CARD.minHeight, CARD.maxHeight);
    if (draw) groups.forEach((seen, slot) => {
      draw.at(card(slot, "BOX"), (slot % CARD.columns) * (cardWidth + CARD.gap), Math.floor(slot / CARD.columns) * (cardHeight + CARD.gap), cardWidth, cardHeight);
      drawCard(draw, slot, seen, cardWidth, cardHeight, now);
    });
    return rows * cardHeight + (rows - 1) * CARD.gap;
  });
  const y = height - FOOT.bottom - FOOT.height;
  const held = Farm.heldCount(farm);
  let right = width - MARGIN - 82;
  out.button(C.COMPOST, right, y, 82, FOOT.height);
  if (held) {
    right -= 86;
    out.button(C.COLLECT, right, y, 82, FOOT.height);
  }
  const room = right - MARGIN - 8;
  const line = held ? colour(COLOR.red, `Bank full: ${fmt(held)} items wait here.`)
    : farm.last ? `Last: ${farm.last.text}` : "Tap a patch and give me seeds. I'll keep it growing.";
  const lines = wrap(line, room).slice(0, 2);
  out.at(C.LAST, MARGIN + 2, y, room, FOOT.height).paragraph(C.LAST, lines.map((part) => fit(part, room)));
  return out;
}

const COMPOST_TIERS = [3, 2, 1];
const plural = (count, word) => `${fmt(count)} ${word}${count === 1 ? "" : "s"}`;
const unit = (crop) => (crop.produce > 0 ? Farm.itemName(crop.produce).replace(/^Grimy /, "").toLowerCase() : "");

/** What a bed's view holds: { title, note, plots, lines, take, head, choices, empty }. */
function bedOf(player, key, now) {
  const seen = Farm.view(player, key, now);
  const { group, crop, shown } = seen;
  const plots = seen.patches.map(({ level, open, planted }) => {
    if (!open) return { locked: true, text: `Lv ${level}` };
    if (!planted) return { text: "Empty" };
    const progress = progressOf(planted, now);
    return { itemId: stageIcon(Farm.cropOf(planted.crop), progress), progress, text: Farm.duration(planted.ready - now) };
  });
  const lines = [];
  const stock = [seen.saplings && plural(seen.saplings, "sapling"), (seen.seeds || !seen.saplings) && plural(seen.seeds, "seed")].filter(Boolean).join(" and ");
  // Another crop still in the ground: it finishes first.
  const before = seen.patches.map(({ planted }) => planted && Farm.cropOf(planted.crop)).find((entry) => entry && entry !== crop);
  if (crop) {
    lines.push(`${colour(COLOR.gold, cropName(crop))}: ${stock} left`);
    lines.push(seen.dry ? colour(COLOR.red, seen.growing ? "Out of seeds: this is the last crop." : "Out of seeds: the patches are empty.") : `Lasts ${Farm.duration(seen.lastsMs)}${before ? `, after the ${before.name.toLowerCase()} growing now` : ""}`);
  } else lines.push(seen.growing ? `${colour(COLOR.gold, cropName(shown))}: last crop, then empty` : !seen.open ? `Opens at Farming level ${seen.nextLevel}.` : "Pick a seed to plant.");
  if (shown && seen.growing) {
    const items = Data.WOOD_TREES.has(shown.type) ? 0 : (seen.mean.items * seen.growing * Farm.DAY) / seen.mean.ms;
    lines.push(`A day: ${items ? `${fmt(items)} ${unit(shown)}, ` : ""}${fmt(seen.xpPerDay)} XP`);
  }
  const choices = Farm.choices(player, key).slice(0, CHOICES);
  return {
    title: group.name, note: `${seen.open} of ${group.levels.length} open`, plots, lines, take: seen.seeds + seen.saplings > 0,
    head: "Your seeds", choices, empty: `You have no seeds for ${group.name.toLowerCase()} that you can plant.`,
    cell: (seed) => ({ name: cropName(seed.crop), itemId: seed.sapling ? seed.itemId : Farm.iconOf(seed.crop), count: plural(seed.amount, seed.sapling ? "sapling" : "seed") }),
    current: crop, picked: (seed) => ({
      name: Farm.itemName(seed.itemId),
      note: crop && crop !== seed.crop ? `Replaces ${crop.name.toLowerCase()}, seeds return` : `You have ${fmt(seed.amount)}`,
    }),
  };
}

function compostOf(player) {
  const farm = Farm.farmOf(player);
  const used = COMPOST_TIERS.find((tier) => farm.bin[tier] > 0);
  const choices = COMPOST_TIERS.map((tier) => ({ itemId: Data.itemId(Farm.COMPOSTS[tier]), tier })).map((entry) => ({ ...entry, amount: Farm.amountIn(player, entry.itemId) })).filter(({ amount }) => amount > 0);
  return {
    title: "Compost", note: "Best first",
    plots: COMPOST_TIERS.map((tier) => ({ itemId: Data.itemId(Farm.COMPOSTS[tier]), text: `${["", "Plain", "Super", "Ultra"][tier]}: ${fmt(farm.bin[tier])}`, dim: !farm.bin[tier] })),
    lines: [
      used ? `Using ${colour(COLOR.gold, Farm.COMPOSTS[used].toLowerCase())}, one a patch` : "No compost: crops grow fine without.",
      "Adds to herbs, allotments, hops, seaweed and celastrus.",
    ],
    take: farm.bin.some((amount) => amount > 0), head: "Your compost", choices, empty: "You have no compost in your bank.",
    cell: (entry) => ({ name: Farm.COMPOSTS[entry.tier], itemId: entry.itemId, count: `${fmt(entry.amount)} in your bank` }),
    current: null, picked: (entry) => ({ name: Farm.COMPOSTS[entry.tier], note: `You have ${fmt(entry.amount)}` }),
  };
}

const viewOf = (player, key, now) => (key === COMPOST ? compostOf(player) : bedOf(player, key, now));
/**
 * The picked seed: the one tapped, else what grows here now, else (an empty bed) the best. Once the
 * last of it is handed over nothing is picked: another tap on Add must not swap the crop.
 */
function pickedOf(st, bed) {
  if (st.seed !== null) return bed.choices.find((entry) => entry.itemId === st.seed) ?? null;
  return (bed.current ? bed.choices.find((entry) => entry.crop === bed.current) : bed.choices[0]) ?? null;
}

/** A bed's own view, or the compost's. */
function bedView(player, width, height, now) {
  const out = scene();
  const st = stateOf(player);
  const bed = viewOf(player, st.view, now);
  const picked = pickedOf(st, bed);
  out.button(C.BACK, MARGIN, HEADER.y, 64, HEADER.height);
  out.at(C.HEAD, MARGIN + 100, HEADER.y, width - (MARGIN + 100) * 2, HEADER.height).texts.set(C.HEAD, bed.title);
  out.at(C.HEAD_NOTE, width - MARGIN - 100, HEADER.y, 98, HEADER.height).say(C.HEAD_NOTE, bed.note, 98);
  frame(out, width, height, (inner, _room, draw) => {
    const count = bed.plots.length;
    const plotWidth = Math.min(PLOT.most, Math.floor((inner - PLOT.pad * 2 - (count - 1) * PLOT.gap) / count));
    const bedHeight = PLOT.height + PLOT.pad * 2 - 2;
    const left = Math.floor((inner - count * plotWidth - (count - 1) * PLOT.gap) / 2);
    if (draw) {
      draw.at(C.BED, 0, 0, inner, bedHeight);
      bed.plots.forEach((entry, slot) => {
        draw.at(plot(slot, "BOX"), left + slot * (plotWidth + PLOT.gap), PLOT.pad, plotWidth, PLOT.height);
        for (const name of ["SOIL", "FURROW1", "FURROW2", "FURROW3"]) draw.at(plot(slot, name));
        draw.colour(plot(slot, "SOIL"), entry.locked ? COLOR.faceOff : COLOR.soil);
        if (entry.locked) draw.at(plot(slot, "LOCK"));
        if (entry.itemId) draw.icon(plot(slot, "ICON"), entry.itemId).at(plot(slot, "ICON"), (plotWidth - 36) / 2, 3, 36, 32);
        if (entry.progress !== undefined) {
          draw.at(plot(slot, "BAR")).at(plot(slot, "FILL"), 0, PLOT.soil + 2, plotWidth * entry.progress, 5);
        }
        draw.say(plot(slot, "TEXT"), entry.locked || entry.dim || !entry.itemId ? colour(COLOR.muted, entry.text) : entry.text, plotWidth);
      });
    }
    let y = bedHeight + 5;
    const words = inner - 16 - (bed.take ? 92 : 0);
    const lines = bed.lines.flatMap((line) => wrap(line, words)).map((line) => fit(line, words));
    const infoHeight = Math.max(bed.take ? 38 : 0, lines.length * LINE + 10);
    if (draw) {
      draw.at(C.INFO_BACK, 0, y, inner, infoHeight).at(C.INFO, 8, y + 5, words, lines.length * LINE).paragraph(C.INFO, lines);
      if (bed.take) draw.button(C.TAKE, inner - 90, y + (infoHeight - 28) / 2, 84, 28);
    }
    y += infoHeight + 5;
    if (draw) draw.at(C.PICK_HEAD, 4, y, inner - 8, 18).texts.set(C.PICK_HEAD, bed.head);
    y += 21;
    if (!bed.choices.length) {
      const note = wrap(bed.empty, inner - 8);
      if (draw) draw.at(C.PICK_NOTE, 4, y, inner - 8, note.length * LINE).paragraph(C.PICK_NOTE, note);
      return y + note.length * LINE;
    }
    const columns = Math.max(3, Math.floor((inner + CHOICE.gap) / (CHOICE.minWidth + CHOICE.gap)));
    const width = Math.floor((inner - (columns - 1) * CHOICE.gap) / columns);
    if (draw) bed.choices.forEach((entry, slot) => {
      draw.at(choice(slot, "BOX"), (slot % columns) * (width + CHOICE.gap), y + Math.floor(slot / columns) * (CHOICE.height + CHOICE.gap), width, CHOICE.height);
      draw.at(choice(slot, "EDGE")).at(choice(slot, "BACK")).at(choice(slot, "HIT"));
      draw.colour(choice(slot, "EDGE"), entry === picked ? COLOR.gold : COLOR.edge).colour(choice(slot, "BACK"), entry === picked ? COLOR.bed : COLOR.panel);
      const { name, itemId, count } = bed.cell(entry);
      const words = width - CHOICE.textX - 3;
      draw.icon(choice(slot, "ICON"), itemId).say(choice(slot, "NAME"), name, words, 495).say(choice(slot, "COUNT"), count, words);
    });
    const rows = Math.ceil(bed.choices.length / columns);
    return y + rows * (CHOICE.height + CHOICE.gap) - CHOICE.gap;
  });
  if (!picked && bed.choices.length) {
    const y = height - FOOT.bottom - FOOT.height;
    out.at(C.LAST, MARGIN + 2, y, width - MARGIN * 2 - 4, FOOT.height).paragraph(C.LAST, [st.view === COMPOST ? "All handed over. Tap another to add it." : "Tap a seed to plant it instead."]);
  }
  if (picked) {
    const y = height - FOOT.bottom - FOOT.height;
    const size = 66;
    [C.TEN, C.FIFTY, C.ALL].forEach((component, index) => out.button(component, width - MARGIN - (3 - index) * size - (2 - index) * 4, y, size, FOOT.height));
    const room = width - MARGIN * 2 - 3 * size - 8 - 10;
    const { name, note } = bed.picked(picked);
    out.at(C.SEED_NAME, MARGIN + 2, y, room, 15).say(C.SEED_NAME, name, room, 495);
    out.at(C.SEED_NOTE, MARGIN + 2, y + 15, room, 14).say(C.SEED_NOTE, note, room);
  }
  return out;
}

const sceneOf = (player, { width, height } = stateOf(player).size, now = Date.now()) => (stateOf(player).view === null ? garden : bedView)(player, width, height, now);

// ---------------------------------------------------------------- sending it

/** Every part that is shown or hidden as the view changes (all but the root, frame and stored texts). */
const PARTS = [
  ...Array.from({ length: 22 - C.CHIP_START + 1 }, (_, index) => C.CHIP_START + index),
  ...[C.BACK, C.TAKE, C.COLLECT, C.COMPOST, C.TEN, C.FIFTY, C.ALL].flatMap((component) => [component, component + 1, component + 2]),
  ...Array.from({ length: CARDS * CARD_PARTS.length }, (_, index) => C.CARD_START + index),
  ...Array.from({ length: PLOTS * PLOT_PARTS.length }, (_, index) => C.PLOT_START + index),
  ...Array.from({ length: CHOICES * CHOICE_PARTS.length }, (_, index) => C.CHOICE_START + index),
];
const LAYERS = [[C.CARD_START, CARD_PARTS.length, CARDS], [C.PLOT_START, PLOT_PARTS.length, PLOTS], [C.CHOICE_START, CHOICE_PARTS.length, CHOICES]];
/** The layer a card's, plot's or choice's part sits in: hiding it hides them all. */
const layerOf = (component) => {
  for (const [start, size, count] of LAYERS) if (component >= start && component < start + size * count) return start + Math.floor((component - start) / size) * size;
  return component;
};

function draw(player) {
  const { sent } = stateOf(player);
  const out = sceneOf(player);
  const sender = player.getPacketSender();
  const once = (kind, component, value, send) => {
    const key = `${kind}${component}`;
    if (sent.get(key) === value) return;
    sent.set(key, value);
    send();
  };
  for (const [component, words] of out.texts) once("t", component, words, () => sender.sendString(words, uid(component)));
  for (const [component, rgb] of out.colours) once("c", component, rgb, () => sender.sendInterfaceColour(uid(component), rgb15(rgb)));
  for (const [component, itemId] of out.icons) once("i", component, itemId, () => sender.sendItemOnInterface(uid(component), itemId, 0, 1));
  const places = [...out.places].map(([component, place]) => `${component},${place.join(",")}`).join(";");
  once("g", 0, places, () => sender.sendString(places, uid(C.GEOMETRY)));
  for (const component of PARTS) {
    const parent = layerOf(component);
    if (parent !== component && !out.shown.has(parent)) continue;
    once("s", component, out.shown.has(component), () => sender.sendInterfaceDisplayState(uid(component), !out.shown.has(component)));
  }
}

function open({ player }) {
  Farm.settle(player);
  const st = stateOf(player);
  st.view = null;
  st.seed = null;
  st.sent = new Map();
  player.setInterfaceId(GROUP_ID);
  player.getPacketSender().sendSubInterface(MAIN_MODAL_UID, GROUP_ID, 0, { postScripts: [{ scriptId: 227, args: [uid(C.FRAME), TITLE] }] });
  draw(player);
  return true;
}

/** While it's open, the times and bars move on. */
function refresh(player) {
  if (isOpen(player)) draw(player);
}

function resized({ player, groupId, width, height }) {
  if (groupId !== GROUP_ID || !player) return;
  const st = stateOf(player);
  st.size = { width: clamp(Math.round(Number(width) || WIDTH), MIN_WIDTH, 2000), height: clamp(Math.round(Number(height) || HEIGHT), HEIGHT, 2000) };
  refresh(player);
}

function give(player, amount) {
  const st = stateOf(player);
  const picked = st.view === null ? null : pickedOf(st, viewOf(player, st.view, Date.now()));
  if (!picked) return;
  st.seed = picked.itemId;
  if (st.view === COMPOST) {
    if (!Farm.moveCompost(player, picked.tier, amount)) player.sendMessage("You have none left.");
    return;
  }
  const { reason } = Farm.addSeeds(player, st.view, picked.itemId, amount);
  if (reason) player.sendMessage(reason);
}

function takeBack(player) {
  const { view } = stateOf(player);
  if (view === COMPOST) for (const tier of COMPOST_TIERS) Farm.moveCompost(player, tier, -Infinity);
  else if (view !== null) Farm.takeBack(player, view);
}

function click({ player, buttonId }) {
  if (!isOpen(player)) return false;
  const component = buttonId & 0xffff;
  const st = stateOf(player);
  const show = (view) => { st.view = view; st.seed = null; };
  if (component === C.BACK + 1) show(null);
  else if (component === C.COMPOST + 1) show(COMPOST);
  else if (component === C.TEN + 1) give(player, 10);
  else if (component === C.FIFTY + 1) give(player, 50);
  else if (component === C.ALL + 1) give(player, Infinity);
  else if (component === C.TAKE + 1) takeBack(player);
  else if (component === C.COLLECT + 1) {
    Farm.settle(player);
    if (Farm.heldCount(Farm.farmOf(player))) player.sendMessage("Your bank has no room for all of it yet.");
  } else if (component >= C.CHOICE_START) {
    const slot = Math.floor((component - C.CHOICE_START) / CHOICE_PARTS.length);
    st.seed = st.view === null ? null : viewOf(player, st.view, Date.now()).choices[slot]?.itemId ?? null;
  } else if (component >= C.CARD_START && component < C.PLOT_START) {
    show(Farm.GROUPS[Math.floor((component - C.CARD_START) / CARD_PARTS.length)]?.key ?? null);
  }
  draw(player);
  return true;
}

const BUTTONS = [
  ...[C.BACK, C.TAKE, C.COLLECT, C.COMPOST, C.TEN, C.FIFTY, C.ALL].map((component) => uid(component + 1)),
  ...Farm.GROUPS.map((_, slot) => uid(card(slot, "HIT"))),
  ...Array.from({ length: CHOICES }, (_, slot) => uid(choice(slot, "HIT"))),
];

function attach(pluginApi) {
  api = pluginApi;
  api.registerCustomInterface(definition());
  api.registerCommand("farm", open, undefined, "Open the Farm manager: patches that grow and harvest themselves");
  api.onCustomEvent("farm-manager:open", open);
  api.onCustomEvent("custom-interface:size", resized);
  api.onInterfaceActionButton(BUTTONS, click);
}

module.exports = { attach, open, refresh, GROUP_ID, _test: { C, card, plot, choice, uid, sceneOf, stateOf, click, resized, definition, layerOf, CARDS, CHOICES } };
