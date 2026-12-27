/**
 * The design kit: one look for every custom window (dark stone frame, orange title, a row of tabs,
 * dark cards, flat bars and buttons), and the small framework that draws it.
 *
 *   const window = createKitWindow({
 *     groupId, title: "Boss log",                    // or (player, ctx) => words
 *     tabs: (player, ctx) => [{ key, label }],       // optional; the open one is ctx.view.tab
 *     draw(pen, ctx) { pen.card({}, (c) => c.line("Hello", { font: "bold", color: "orange" })); },
 *     foot(pen, ctx) { pen.button(...); }, footHeight: 38,   // optional, stays at the bottom
 *   });
 *   window.attach(api); window.open(player);
 *
 * How it works: `draw` runs again for every change and says everything the window shows. The kit
 * takes the parts from pools of plain widgets, keeps what it sent, and sends only what differs. The
 * body scrolls when it is taller than the window, and the window ends under it when it is shorter.
 * It fills an upright phone (over the chat) and grows on a desktop (`desktop`). The client reports
 * the size it gave the window, and `draw` gets it as `ctx.width` / `ctx.height`.
 *
 * ctx: { player, view, width (the body's), height (the window's), room (the body's height), wide,
 *        show(view), redraw() }. `view` is the window's own state for the player (any object).
 *
 * Pens. A pen draws in its own box: x and y count from its corner, `pen.width` is its width.
 * Placed parts: text, item, sprite, npc, person, box, panel, well, bar, button, slot, badge, hit, shade, pager.
 * In flow, from `pen.y` down: card, line, heading, progress, grid, buttons, empty, space.
 * Text that doesn't fit is cut with "..."; `window.sceneOf(player, size)` lists what was cut or
 * dropped (a pool too small), which tests/idle-screens.test.cjs checks for every window.
 *
 * A window that needs the client's own list runtime (search, thousands of rows) keeps its own
 * definition: `createPanel` gives it the same frame, parts and sizing.
 */
const { FLAG_OP1, FLAG_OP2, TYPE_GRAPHIC, TYPE_MODEL, TYPE_RECTANGLE, TYPE_TEXT, createWidgetGroup } = require("./widgetGroup");
const { fit, wrap, width: textWidth } = require("./textFit");

const MAIN_MODAL_UID = (161 << 16) | 16;
/** The cache's main modal, and the narrowest the client makes it (a phone held sideways). */
const WIDTH = 512;
const HEIGHT = 334;
const MIN_WIDTH = 440;
const DESKTOP = { maxWidth: 640, maxHeight: 640 };

const COLOR = {
  // The window.
  face: 0x2b2620, border: 0x0d0b08, outline: 0x5b5141,
  // Cards, and the line around them.
  card: 0x1e1a15, line: 0x4a4235, on: 0x332a19, onLine: 0xc4902c, done: 0x1f2a1a, doneLine: 0x3f6d35, off: 0x231f19, offLine: 0x3a342a,
  // Tabs and buttons.
  tab: 0x1d1914, tabText: 0xb7ab90, tabOn: 0x584a2b, tabOnLine: 0xa38543, tabOnText: 0xffcf6b,
  button: 0x4b4029, buttonLine: 0x927a45, buttonText: 0xffd98a,
  primary: 0x2f5b28, primaryLine: 0x5ea04f, primaryText: 0xdfffd6,
  danger: 0x5a2a22, dangerLine: 0x9c5040, dangerText: 0xffd6cc,
  buttonOff: 0x29241c, buttonOffLine: 0x4a4235,
  // Bars, slots, and the dark blue behind a model.
  bar: 0x0f0d0a, green: 0x3f8f35, gold: 0xc4902c, redBar: 0x9c3a2c, slot: 0x2f2920, slotLine: 0x5b5141, wellTop: 0x26313a, wellBottom: 0x1b1f1c,
  next: 0x8a651d, nextLine: 0xffcf6b,
  // Words.
  text: 0xe8dfc8, orange: 0xff981f, muted: 0xa79c84, yellow: 0xffe45c, lime: 0x58d158, red: 0xff6a5a, white: 0xffffff,
};
/** Fonts of the cache, with the line height each reads well at. */
const FONT = { small: { id: 494, line: 13 }, body: { id: 495, line: 15 }, bold: { id: 496, line: 16 } };
const SPACE = { margin: 13, pad: 10, gap: 6 };
const TITLE = { y: 7, height: 28 };
const TABS = { y: 40, height: 32, gap: 4 };
const BUTTON = { height: 36 };
/** A card's, a button's and a badge's looks, by name: face, line and words. */
const looks = {
  card: [COLOR.card, COLOR.line, COLOR.text], on: [COLOR.on, COLOR.onLine, COLOR.yellow], done: [COLOR.done, COLOR.doneLine, COLOR.text], off: [COLOR.off, COLOR.offLine, COLOR.muted],
  normal: [COLOR.button, COLOR.buttonLine, COLOR.buttonText], primary: [COLOR.primary, COLOR.primaryLine, COLOR.primaryText],
  danger: [COLOR.danger, COLOR.dangerLine, COLOR.dangerText], disabled: [COLOR.buttonOff, COLOR.buttonOffLine, COLOR.muted],
  next: [COLOR.next, COLOR.nextLine, COLOR.white],
};
/** The flat scrollbar (a definition's `scrollbarStyle`). */
const SCROLLBAR = { track: COLOR.card, thumb: 0x6b604c };
const SCROLLBAR_WIDTH = 16;
/** Item pictures are 36 by 32. */
const ITEM = { width: 36, height: 32 };
const SPRITE = { lock: 3014, starFull: 2588, starEmpty: 2587, left: 6861, right: 6859 };

/** How see-through a faint picture is (0 to 255). */
const FAINT = 165;

const clamp = (value, low, high) => Math.max(low, Math.min(high, value));
const rgb = (color) => (typeof color === "number" ? color : COLOR[color] ?? COLOR.text);
/** `words` in a colour (a name of COLOR, or 24-bit), inside a longer text. */
const tint = (color, words) => `<col=${rgb(color).toString(16).padStart(6, "0")}>${words}</col>`;
const fmt = (value) => Math.round(value).toLocaleString("en-US");
const ALIGN = { left: 0, centre: 1, center: 1, right: 2, top: 0, middle: 1, bottom: 2 };

// ---------------------------------------------------------------- the pools

/**
 * Widgets draw in component order, so the kinds are layered: cards, the well behind a model, boxes
 * (bars, buttons, slots), models, the shade over a locked one, items, sprites (a padlock lies on
 * its item), the badges over those, words, and the click areas.
 */
const KINDS = ["card", "well", "box", "model", "person", "shade", "item", "sprite", "over", "text", "hit", "go"];
const POOLS = {
  view: { card: 60, well: 6, box: 120, model: 6, person: 0, shade: 6, sprite: 24, item: 60, over: 24, text: 120, hit: 40, go: 30 },
  fixed: { card: 12, well: 0, box: 40, model: 0, person: 0, shade: 0, sprite: 4, item: 8, over: 0, text: 28, hit: 8, go: 12 },
};
const LOOKS = {
  card: { type: TYPE_RECTANGLE, filled: true, color: COLOR.card, opacity: 0 },
  well: { type: TYPE_RECTANGLE, filled: true, fillMode: 1, color: COLOR.wellTop, color2: COLOR.wellBottom, opacity: 0 },
  box: { type: TYPE_RECTANGLE, filled: true, color: COLOR.card, opacity: 0 },
  model: { type: TYPE_MODEL, modelId: -1, npcFullBody: true, rotationX: 160, rotationY: 256 },
  // A window that shows people asks for some (`pools`).
  person: { type: TYPE_MODEL, modelId: -1, rotationX: 100, rotationY: 0 },
  shade: { type: TYPE_RECTANGLE, filled: true, color: 0x000000, opacity: 150 },
  sprite: { type: TYPE_GRAPHIC },
  item: { type: TYPE_GRAPHIC, itemQuantityMode: 2 },
  over: { type: TYPE_RECTANGLE, filled: true, color: COLOR.card, opacity: 0 },
  text: { type: TYPE_TEXT, text: "", fontId: FONT.body.id, textColor: COLOR.text, textShadowed: true, lineHeight: FONT.body.line },
  hit: { type: TYPE_TEXT, text: "", fontId: 494 },
  // A click that opens another view: that one starts at its top.
  go: { type: TYPE_TEXT, text: "", fontId: 494 },
};
const NOWHERE = { rawX: 0, rawY: 0, rawWidth: 0, rawHeight: 0, width: 0, height: 0, hidden: true, isHidden: true };
const C = { ROOT: 0, GEOMETRY: 1, CONTENT_HEIGHT: 2, OUTLINE: 3, BORDER: 4, FACE: 5, VIEW: 6, SCROLLBAR: 7, FIRST: 10 };

/** Where each pool starts: { fixed: { card: 10, ... }, view: {...}, last }. The view's sit after the frame's own cards and boxes. */
function startsOf(pools) {
  const starts = { fixed: {}, view: {} };
  let next = C.FIRST;
  for (const where of ["fixed", "view"]) for (const kind of KINDS) { starts[where][kind] = next; next += pools[where][kind] ?? 0; }
  starts.last = next - 1;
  return starts;
}

// ---------------------------------------------------------------- the pen

/** What a window shows: the parts used, with their places, words, pictures and clicks. */
function createScene(pools, starts) {
  const scene = { parts: new Map(), clicks: new Map(), dropped: new Map(), cut: [], used: { fixed: {}, view: {} } };
  scene.take = (where, kind, x, y, width, height, more = {}) => {
    const index = scene.used[where][kind] ?? 0;
    if (index >= (pools[where][kind] ?? 0)) {
      scene.dropped.set(`${where}.${kind}`, (scene.dropped.get(`${where}.${kind}`) ?? 0) + 1);
      return null;
    }
    scene.used[where][kind] = index + 1;
    const component = starts[where][kind] + index;
    scene.parts.set(component, { where, kind, place: [x, y, Math.max(0, width), Math.max(0, height)].map(Math.round), ...more });
    return component;
  };
  return scene;
}

/** A skill's symbol (25 by 25), as on the Stats tab. */
const SKILL_SPRITES = {
  Attack: 197, Strength: 198, Defence: 199, Ranged: 200, Prayer: 201, Magic: 202, Hitpoints: 203, Agility: 204, Herblore: 205,
  Thieving: 206, Crafting: 207, Fletching: 208, Mining: 209, Smithing: 210, Fishing: 211, Cooking: 212, Firemaking: 213,
  Woodcutting: 214, Runecraft: 215, Runecrafting: 215, Slayer: 216, Farming: 217, Hunter: 220, Construction: 221,
};
const skillSprite = (name) => SKILL_SPRITES[name] ?? 222;

class Pen {
  constructor(scene, where, x, y, width, height = 0) {
    Object.assign(this, { scene, where, left: x, top: y, width, height, y: 0, trail: 0 });
  }

  _take(kind, x, y, width, height, more) {
    return this.scene.take(this.where, kind, this.left + x, this.top + y, width, height, more);
  }

  /** A pen for a box inside this one. */
  at(x, y, width = this.width - x, height = 0) {
    return new Pen(this.scene, this.where, this.left + x, this.top + y, width, height);
  }

  // ---- placed parts

  box(x, y, width, height, color, kind = "box") {
    if (width > 0 && height > 0) this._take(kind, x, y, width, height, { color: rgb(color) });
    return this;
  }

  /** A face with a line around it, `thick` px. */
  framed(x, y, width, height, face, line, { thick = 1, kind = "box" } = {}) {
    this.box(x, y, width, height, line, kind);
    return this.box(x + thick, y + thick, width - thick * 2, height - thick * 2, face, kind);
  }

  /** A card's background; `look` is card, on (picked: a gold line), done (green) or off. Under everything else. */
  panel(x, y, width, height, look = "card") {
    const [face, line] = looks[look] ?? looks.card;
    return this.framed(x, y, width, height, face, line, { thick: look === "on" ? 2 : 1, kind: "card" });
  }

  /** The dark blue behind a model. */
  well(x, y, width, height) { this._take("well", x, y, width, height); return this; }

  /** An npc's animated body, in a well unless `bare`; `locked` dims it under a padlock. */
  npc(npcId, x, y, width, height, { locked = false, bare = false } = {}) {
    if (!bare) this.well(x, y, width, height);
    if (npcId > 0) this._take("model", x, y, width, height, { npc: npcId });
    if (locked) {
      this._take("shade", x, y, width, height);
      this.sprite(SPRITE.lock, x + width - 24, y + 1, 24, 24);
    }
    return this;
  }

  /**
   * A person, whole and standing, in a well unless `bare`: { look (an Appearance's look array), worn (item ids
   * by worn slot), animation }.
   */
  person({ look, worn = [], animation = 808 }, x, y, width, height, { bare = false } = {}) {
    if (!bare) this.well(x, y, width, height);
    const [gender, head, chest, arms, hands, legs, feet, beard, hairColour, torsoColour, legColour, feetColour, skin] = look;
    const equipment = Array.from({ length: 14 }, (_, slot) => worn[slot] ?? -1);
    this._take("person", x, y, width, height, {
      person: [gender, [hairColour, torsoColour, legColour, feetColour, skin].join("."), [head, beard, chest, arms, hands, legs, feet].join("."), equipment.join("."), animation].join("/"),
    });
    return this;
  }

  shade(x, y, width, height) { this._take("shade", x, y, width, height); return this; }

  sprite(spriteId, x, y, width, height, { faint = false } = {}) {
    if (spriteId >= 0) this._take("sprite", x, y, width, height, { sprite: spriteId, faint });
    return this;
  }

  /** An item's picture, `size` 1 at 36 by 32; a count above 1 is written on it unless `plain` (then it only picks the pile's picture); `faint`: half see-through. */
  item(itemId, x, y, { amount = 1, size = 1, faint = false, plain = false } = {}) {
    if (itemId > 0) this._take("item", x, y, ITEM.width * size, ITEM.height * size, { item: itemId, amount: Math.max(1, Math.floor(amount)), faint, plain });
    return this;
  }

  /**
   * Words in a box: { font: small | body | bold, color, align: left | centre | right, valign: top |
   * middle | bottom (middle), lines }. One line cut to the width, or up to `lines` wrapped ones.
   * `cut: true` says that being cut is fine (a player's own text). Returns the lines drawn.
   */
  text(words, x, y, width, height, { font = "body", color = "text", align = "left", valign = "middle", lines = 1, cut = false } = {}) {
    const face = FONT[font];
    const source = String(words ?? "");
    if (!source || width <= 0) return 0;
    const all = lines > 1 || /<br>/i.test(source) ? wrap(source, width, face.id) : [source];
    const shown = all.slice(0, Math.max(1, lines));
    if (all.length > shown.length) shown[shown.length - 1] += " ...";
    const drawn = shown.map((line) => fit(line, width, face.id));
    if (!cut && (all.length > shown.length || drawn.some((line, index) => line !== shown[index]))) this.scene.cut.push(source);
    this._take("text", x, y, width, height, {
      words: drawn.join("<br>"), color: rgb(color), font: face.id, align: ALIGN[align], valign: ALIGN[valign], line: face.line,
      drawn: Math.max(...drawn.map((line) => textWidth(line, face.id))), lines: drawn.length,
    });
    return drawn.length;
  }

  /** A click area. `go`: it opens another view, which starts at its top. `second` runs for the window's second option. */
  hit(x, y, width, height, fn, { go = false, second = null } = {}) {
    if (!fn) return this;
    const component = this._take(go ? "go" : "hit", x, y, width, height);
    if (component !== null) this.scene.clicks.set(component, { fn, second });
    return this;
  }

  /** A progress bar: `part` 0 to 1, `tone` green, gold or red; `words` over it. */
  bar(x, y, width, height, part, { tone = "green", words = null, color = "white" } = {}) {
    this.framed(x, y, width, height, COLOR.bar, COLOR.line);
    const filled = Math.round((width - 2) * clamp(Number(part) || 0, 0, 1));
    if (part > 0) this.box(x + 1, y + 1, Math.max(1, filled), height - 2, tone === "red" ? COLOR.redBar : COLOR[tone] ?? tone);
    if (words) this.text(words, x, y, width, height, { font: "small", align: "centre", color });
    return this;
  }

  /** A button: `tone` normal, primary (the one thing to do here) or danger; without `fn` it is greyed out. An `item` stands before the words, a `sprite` (an arrow) in their place; `dim`: greyed out, but a click says why. */
  button(words, x, y, width, height, fn, { tone = "normal", go = false, item = null, sprite = null, font = "bold", second = null, dim = false } = {}) {
    const [face, line, color] = fn && !dim ? looks[tone] : looks.disabled;
    this.framed(x, y, width, height, face, line);
    if (sprite) this.sprite(sprite, x + Math.floor((width - 12) / 2), y + Math.floor((height - 12) / 2), 12, 12);
    else if (item) {
      const room = textWidth(words, FONT[font].id) + 32;
      const start = x + Math.max(4, Math.floor((width - room) / 2));
      this.item(item, start, y + Math.floor((height - 24) / 2), { size: 0.75 });
      this.text(words, start + 32, y, x + width - start - 34, height, { font, color });
    } else this.text(words, x + 3, y, width - 6, height, { font, color, align: "centre" });
    return this.hit(x, y, width, height, fn, { go, second });
  }

  /** `most` stars side by side, `have` of them lit. */
  stars(have, most, x, y, size = 14) {
    for (let index = 0; index < most; index++) this.sprite(index < have ? SPRITE.starFull : SPRITE.starEmpty, x + index * (size + 1), y, size, size, { faint: index >= have });
    return this;
  }

  /** An item slot: { item, amount, sprite (an empty slot's picture), on, look, fn, go }. */
  slot(x, y, width, height, { item = null, amount = 1, sprite = null, on = false, look = null, fn = null, go = false } = {}) {
    const [face, line] = look ? looks[look] : [COLOR.slot, on ? COLOR.onLine : COLOR.slotLine];
    this.framed(x, y, width, height, on ? COLOR.on : face, on ? COLOR.onLine : line, { thick: on ? 2 : 1 });
    const size = Math.min(1, (width - 4) / ITEM.width, (height - 4) / ITEM.height);
    if (item) this.item(item, x + Math.round((width - ITEM.width * size) / 2), y + Math.round((height - ITEM.height * size) / 2), { amount, size });
    else if (sprite) this.sprite(sprite, x + Math.round((width - 32) / 2), y + Math.round((height - 32) / 2), 32, 32);
    return this.hit(x, y, width, height, fn, { go });
  }

  /** A small label on its own colour, over pictures too. Returns its width. */
  badge(words, x, y, { look = "primary", width = null, height = 18, align = "left" } = {}) {
    const [face, line, color] = looks[look];
    const wide = width ?? textWidth(words, FONT.small.id) + 12;
    const from = align === "right" ? x - wide : x;
    this.framed(from, y, wide, height, face, line, { kind: "over" });
    this.text(words, from + 2, y, wide - 4, height, { font: "small", color, align: "centre" });
    return wide;
  }

  // ---- in flow: each takes its place under what came before (`y`)

  space(height = SPACE.gap) { return this._down(0, height); }

  /** Moves on past a part and the gap under it; the last gap isn't part of the window's height. */
  _down(height, gap = 0) { this.y += height + gap; this.trail = gap; return this; }

  /**
   * A card across the pen: `draw(c)` with a pen inside its padding, as tall as what it drew (or
   * `height`). { look, height, pad, fn (the whole card is a button), go, second, gap }.
   */
  card({ look = "card", height = null, pad = SPACE.pad, fn = null, go = false, second = null, gap = SPACE.gap } = {}, draw = null) {
    const inner = this.at(pad, this.y + pad, this.width - pad * 2, height === null ? 0 : height - pad * 2);
    // Taken first, so it lies under the click areas of what's in the card.
    const click = fn ? this._take(go ? "go" : "hit", 0, this.y, this.width, 0) : null;
    if (click !== null) this.scene.clicks.set(click, { fn, second });
    const tall = draw ? draw(inner) : 0;
    const total = height ?? Math.max(inner.y - inner.trail, Number(tall) || 0) + pad * 2;
    this.panel(0, this.y, this.width, total, look);
    if (click !== null) this.scene.parts.get(click).place[3] = Math.round(total);
    this._down(total, gap);
    return total;
  }

  /** Words under what came before, wrapped to `lines` at most; `right` sits on the same line. */
  line(words, { font = "body", color = "text", lines = 1, align = "left", right = null, rightColor = "muted", rightFont = "body", gap = 0 } = {}) {
    const face = FONT[font];
    const used = right ? textWidth(right, FONT[rightFont].id) + 10 : 0;
    const drawn = this.text(words, 0, this.y, this.width - used, lines > 1 ? face.line * lines : face.line, { font, color, align, lines, valign: "top" });
    if (right) this.text(right, this.width - used, this.y, used, face.line, { font: rightFont, color: rightColor, align: "right", valign: "top" });
    return this._down(Math.max(1, drawn) * face.line, gap);
  }

  /** A section's title, with an optional word on the right. */
  heading(words, right = null, { gap = 4, rightColor = "muted" } = {}) {
    if (this.y > 0) this.y += Math.max(0, 10 - this.trail);
    return this.line(words, { font: "bold", color: "orange", right, rightColor, gap });
  }

  /** A bar across the pen, in flow. */
  progress(part, { height = 14, gap = 4, ...look } = {}) {
    this.bar(0, this.y, this.width, height, part, look);
    return this._down(height, gap);
  }

  /**
   * Cells side by side: `draw(cell, entry, index)` with a pen of the cell's own size. { columns, or
   * minWidth (as many as fit), height, gap }.
   */
  grid(entries, { columns = null, minWidth = 100, maxColumns = 12, height, gap = SPACE.gap }, draw) {
    const count = columns ?? clamp(Math.floor((this.width + gap) / (minWidth + gap)), 1, maxColumns);
    const wide = (this.width - (count - 1) * gap) / count;
    entries.forEach((entry, index) => {
      const x = Math.round((index % count) * (wide + gap));
      const right = Math.round((index % count) * (wide + gap) + wide);
      draw(this.at(x, this.y + Math.floor(index / count) * (height + gap), right - x, height), entry, index);
    });
    return entries.length ? this._down(Math.ceil(entries.length / count) * (height + gap) - gap, gap) : this;
  }

  /**
   * The page of `entries` that fits the pen's height, as a grid; `view.page` is kept in range and
   * `view.pages` set, for the pager in the window's foot. `most`: cells the pools hold.
   */
  pages(entries, view, { height, gap = SPACE.gap, most = 60, ...look }, draw) {
    const columns = look.columns ?? clamp(Math.floor((this.width + gap) / ((look.minWidth ?? 100) + gap)), 1, look.maxColumns ?? 12);
    const rows = Math.max(1, Math.min(Math.floor((this.height - this.y + gap) / (height + gap)), Math.floor(most / columns)));
    const size = rows * columns;
    view.pages = Math.max(1, Math.ceil(entries.length / size));
    view.page = clamp(Number(view.page) || 0, 0, view.pages - 1);
    return this.grid(entries.slice(view.page * size, (view.page + 1) * size), { columns, height, gap }, draw);
  }

  /** Arrows and "2 / 5" at the pen's right end, for a list in pages; `turn(step)`. Returns the width used. */
  pager(page, pages, turn, { y = 0, height = BUTTON.height } = {}) {
    if (pages <= 1) return 0;
    const step = (by) => () => turn((page + by + pages) % pages);
    this.button("", this.width - 44, y, 44, height, step(1), { sprite: SPRITE.right, go: true });
    this.text(`${page + 1} / ${pages}`, this.width - 94, y, 50, height, { align: "centre", color: "muted" });
    this.button("", this.width - 138, y, 44, height, step(-1), { sprite: SPRITE.left, go: true });
    return 138;
  }

  /** Buttons across the pen, equally wide: [{ words, fn, tone, go }]. */
  buttons(list, { height = BUTTON.height, gap = SPACE.gap } = {}) {
    return this.grid(list, { columns: list.length, height, gap }, (cell, { words, fn, ...look }) => cell.button(words, 0, 0, cell.width, height, fn, look));
  }

  /** A line for an empty view. */
  empty(words) {
    return this.card({ pad: 16 }, (c) => c.line(words, { color: "muted", align: "centre", lines: 3 }));
  }
}

// ---------------------------------------------------------------- a window

/** player -> the last size the client gave a kit window, so the next one opens at about that. */
const lastSize = new WeakMap();

// ---------------------------------------------------------------- the frame, for windows with their own definition

const box = (x, y, width, height, color, more = {}) => ({ type: TYPE_RECTANGLE, rawX: x, rawY: y, rawWidth: width, rawHeight: height, width, height, filled: true, color, opacity: 0, ...more });
/** As wide and tall as the parent, less `inset` px on every side. */
const inside = (inset) => ({ rawX: 0, rawY: 0, xPositionMode: 1, yPositionMode: 1, rawWidth: inset * 2, rawHeight: inset * 2, widthMode: 1, heightMode: 1 });

/**
 * The kit's frame for a window with its own definition, in place of the cache's (script 227): its
 * back, the title and a close button. `ids`: { outline, border, face, title, closeEdge, close,
 * closeLabel }, components of the group; the first three must come before everything else.
 */
function addFrame(add, root, ids, title = "") {
  add(ids.outline, root, { ...box(0, 0, 0, 0, COLOR.outline), ...inside(0) });
  add(ids.border, root, { ...box(0, 0, 0, 0, COLOR.border), ...inside(2) });
  add(ids.face, root, { ...box(0, 0, 0, 0, COLOR.face, { noClickThrough: true }), ...inside(5) });
  add(ids.title, root, { type: TYPE_TEXT, rawX: 0, rawY: TITLE.y, rawWidth: 100, rawHeight: TITLE.height, widthMode: 1, xPositionMode: 1, text: title, fontId: FONT.bold.id, textColor: COLOR.orange, textShadowed: true, xTextAlignment: 1, yTextAlignment: 1 });
  const corner = (inset, size) => ({ xPositionMode: 2, rawX: SPACE.margin + inset, rawY: TITLE.y + 2 + inset, rawWidth: size, rawHeight: size, width: size, height: size });
  add(ids.closeEdge, root, { ...box(0, 0, 0, 0, 0x6b604c), ...corner(0, 24) });
  add(ids.close, root, { ...box(0, 0, 0, 0, COLOR.face, { mouseOverColor: COLOR.button, actions: ["Close"], flags: FLAG_OP1 }), ...corner(1, 22) });
  add(ids.closeLabel, root, { type: TYPE_TEXT, ...corner(0, 24), text: "x", fontId: FONT.bold.id, textColor: COLOR.text, textShadowed: true, xTextAlignment: 1, yTextAlignment: 1 });
}

/** Names for a group's components, in the order they are drawn: `{ ROOT: 0, FRAME: 1, ... }`; "ROW*18" takes 18. */
function componentNames(...names) {
  let next = 0;
  return Object.fromEntries(names.flatMap((name) => name.trim().split(/\s+/)).map((name) => {
    const [key, count] = name.split("*");
    const first = next;
    next += Number(count ?? 1);
    return [key, first];
  }));
}

/** Every panel by its group (tests/idle-screens.test.cjs lays them all out). */
const panels = new Map();
const FRAME_PARTS = "ROOT GEOMETRY OUTLINE BORDER FACE TITLE CLOSE_EDGE CLOSE CLOSE_LABEL";

/**
 * A window with a definition of its own, in the kit's look and at the size the client gives it.
 * `components`: names from componentNames(FRAME_PARTS, ...). `build(parts)` adds the widgets once:
 * parts.text / box / item / sprite / layer / model (component, parent, overrides) and parts.button
 * ([edge, face, label], parent, words, overrides); returns the rest of the definition (list, search,
 * tabs). `place(put, size, player)` says where everything goes at a size: put(component, x, y, width,
 * height, ...look), put.framed([edge, face], ...), put.button([edge, face, label], ...),
 * put.look(component, ...look). `tall(size, player)`: the height it needs, where that is less than what it was given.
 */
function createPanel({ groupId, title, components: C2, desktop = DESKTOP, cover = true, tall = null, build, place }) {
  const uid = (component) => (groupId << 16) | component;
  const sizes = new WeakMap();
  const isOpen = (player) => player.getInterfaceId?.() === groupId;
  const sizeOf = (player) => {
    const known = sizes.get(player);
    if (known) return known;
    const last = lastSize.get(player) ?? { width: WIDTH, height: HEIGHT };
    return last.width <= WIDTH ? last : { width: Math.min(last.width, desktop.maxWidth), height: Math.min(last.height, desktop.maxHeight) };
  };

  function definition() {
    const { widgets, add } = createWidgetGroup(groupId);
    const root = add(C2.ROOT, -1, { rawWidth: 0, rawHeight: 0, widthMode: 1, heightMode: 1, width: WIDTH, height: HEIGHT, xPositionMode: 1, yPositionMode: 1 });
    add(C2.GEOMETRY, root, { type: TYPE_TEXT, hidden: true, isHidden: true });
    addFrame(add, root, { outline: C2.OUTLINE, border: C2.BORDER, face: C2.FACE, title: C2.TITLE, closeEdge: C2.CLOSE_EDGE, close: C2.CLOSE, closeLabel: C2.CLOSE_LABEL }, title);
    const nowhere = { rawX: 0, rawY: 0, rawWidth: 0, rawHeight: 0, width: 0, height: 0 };
    const part = (look) => (component, parent = root, more = {}) => add(component, parent, { ...nowhere, ...look, ...more });
    const parts = {
      root, add,
      text: part({ ...LOOKS.text, yTextAlignment: 1 }), box: part(LOOKS.box), well: part(LOOKS.well), item: part({ type: TYPE_GRAPHIC, itemQuantityMode: 0 }),
      sprite: part({ type: TYPE_GRAPHIC }), model: part(LOOKS.model), layer: part({}), hidden: part({ type: TYPE_TEXT, hidden: true, isHidden: true }),
      framed([edge, face], parent = root, look = "card", more = {}) {
        parts.box(edge, parent, { color: looks[look][1], ...more });
        parts.box(face, parent, { color: looks[look][0], ...more });
      },
      button([edge, face, label], parent = root, words = "", { tone = "normal", font = "bold", actions = [words], ...more } = {}) {
        const [back, line, color] = looks[tone];
        parts.box(edge, parent, { color: line, ...more });
        parts.box(face, parent, { color: back, actions, flags: actions.reduce((bits, _, index) => bits | (FLAG_OP1 << index), 0), ...more });
        parts.text(label, parent, { text: words, fontId: FONT[font].id, textColor: color, xTextAlignment: 1, ...more });
      },
    };
    const rest = build(parts) ?? {};
    return {
      groupId, widgets, portraitFill: true, portraitCover: cover, desktopFill: desktop,
      reportSize: true, geometryComponent: C2.GEOMETRY, scrollbarStyle: SCROLLBAR, ...rest,
    };
  }

  /** Where every part goes at a size: Map(component -> [x, y, width, height, ...look]). */
  function placesOf(player = null, size = sizeOf(player)) {
    const width = Math.max(MIN_WIDTH, Math.round(size.width));
    const room = Math.max(HEIGHT, Math.round(size.height));
    const height = Math.min(room, Math.round(tall?.({ width, height: room }, player) ?? room));
    const places = new Map();
    const put = (component, x, y, w, h, ...look) => places.set(component, [x, y, Math.max(0, w), Math.max(0, h)].map(Math.round).concat(look));
    // Only a look, for a list row's part: the list moves those itself.
    put.look = (component, ...look) => places.set(component, ["", "", "", "", ...look]);
    put.framed = ([edge, face], x, y, w, h) => { put(edge, x, y, w, h); put(face, x + 1, y + 1, w - 2, h - 2); };
    put.button = ([edge, face, label], x, y, w, h) => { put.framed([edge, face], x, y, w, h); put(label, x + 2, y, w - 4, h); };
    if (height < room) {
      put(C2.OUTLINE, 0, 0, width, height);
      put(C2.BORDER, 2, 2, width - 4, height - 4);
      put(C2.FACE, 5, 5, width - 10, height - 10);
    }
    place(put, { width, height, wide: width >= 600, x: SPACE.margin, y: TABS.y, inner: width - SPACE.margin * 2, bottom: height - SPACE.margin }, player);
    return places;
  }

  function layOut(player) {
    const text = [...placesOf(player)].map(([component, at]) => `${component},${at.join(",")}`).join(";");
    player.getPacketSender().sendString(text, uid(C2.GEOMETRY));
  }

  const window = {
    groupId, uid, definition, placesOf, layOut, isOpen, sizeOf,
    open(player) {
      player.setInterfaceId(groupId);
      player.getPacketSender().sendSubInterface(MAIN_MODAL_UID, groupId, 0);
      layOut(player);
    },
    close: (player) => { if (isOpen(player)) player.getPacketSender().closeInterface(groupId); },
    resized({ player, groupId: group, width, height }) {
      if (group !== groupId || !player) return;
      const size = { width: clamp(Math.round(Number(width) || WIDTH), MIN_WIDTH, 2000), height: clamp(Math.round(Number(height) || HEIGHT), HEIGHT, 2000) };
      sizes.set(player, size);
      lastSize.set(player, size);
      if (isOpen(player)) layOut(player);
    },
    attach(api) {
      api.registerCustomInterface(definition());
      api.onCustomEvent("custom-interface:size", window.resized);
      api.onInterfaceActionButton([uid(C2.CLOSE)], ({ player }) => { window.close(player); return true; });
    },
  };
  panels.set(groupId, window);
  return window;
}

function createKitWindow(options) {
  const { groupId } = options;
  const uid = (component) => (groupId << 16) | component;
  const pools = { view: { ...POOLS.view, ...options.pools?.view }, fixed: { ...POOLS.fixed, ...options.pools?.fixed } };
  const starts = startsOf(pools);
  const desktop = { ...DESKTOP, ...options.desktop };
  const op = options.action ?? "Select";
  let api = null;

  const state = new WeakMap(); // player -> { size, view, sent, clicks }
  const stateOf = (player) => {
    if (!state.has(player)) state.set(player, { size: null, view: {}, sent: new Map(), clicks: new Map() });
    return state.get(player);
  };
  const isOpen = (player) => player.getInterfaceId?.() === groupId;
  const sizeOf = (player) => {
    const known = stateOf(player).size;
    if (known) return known;
    const last = lastSize.get(player) ?? { width: WIDTH, height: HEIGHT };
    return last.width <= WIDTH ? last : { width: Math.min(last.width, desktop.maxWidth), height: Math.min(last.height, desktop.maxHeight) };
  };
  const componentsOf = (kinds) => ["fixed", "view"].flatMap((where) => kinds.flatMap((kind) => Array.from({ length: pools[where][kind] }, (_, index) => starts[where][kind] + index)));

  function definition() {
    const { widgets, add } = createWidgetGroup(groupId);
    const root = add(C.ROOT, -1, { rawWidth: 0, rawHeight: 0, widthMode: 1, heightMode: 1, width: WIDTH, height: HEIGHT, xPositionMode: 1, yPositionMode: 1 });
    for (const component of [C.GEOMETRY, C.CONTENT_HEIGHT]) add(component, root, { type: TYPE_TEXT, hidden: true, isHidden: true });
    add(C.OUTLINE, root, { ...NOWHERE, ...LOOKS.card, color: COLOR.outline });
    add(C.BORDER, root, { ...NOWHERE, ...LOOKS.card, color: COLOR.border });
    add(C.FACE, root, { ...NOWHERE, ...LOOKS.card, color: COLOR.face, noClickThrough: true });
    const view = add(C.VIEW, root, { ...NOWHERE });
    add(C.SCROLLBAR, root, { ...NOWHERE, noClickThrough: true });
    const click = options.secondAction ? { actions: [op, options.secondAction], flags: FLAG_OP1 | FLAG_OP2 } : { actions: [op], flags: FLAG_OP1 };
    for (const [where, parent] of [["fixed", root], ["view", view]]) {
      for (const kind of KINDS) {
        const extra = kind === "hit" || kind === "go" ? (where === "view" ? click : { actions: ["Select"], flags: FLAG_OP1 }) : {};
        for (let index = 0; index < pools[where][kind]; index++) add(starts[where][kind] + index, parent, { ...NOWHERE, ...LOOKS[kind], ...extra });
      }
    }
    return {
      groupId, widgets,
      portraitFill: true, portraitCover: options.cover !== false, desktopFill: desktop,
      reportSize: true, geometryComponent: C.GEOMETRY, scrollbarStyle: SCROLLBAR,
      ...(options.lifecycle ? { lifecycle: options.lifecycle } : {}),
      scroll: [{ viewComponent: C.VIEW, scrollbarComponent: C.SCROLLBAR, contentHeightComponent: C.CONTENT_HEIGHT, contentHeight: 0, resetOnComponents: componentsOf(["go"]) }],
    };
  }

  // ---- what it shows

  function contextOf(player, width, height) {
    return {
      player, view: stateOf(player).view, width: width - SPACE.margin * 2, height, room: 0, wide: width >= 600,
      show: (view) => show(player, view), redraw: () => draw(player), close: () => close(player),
    };
  }

  /** Everything the window shows for a player at a size: { parts, clicks, cut, dropped, used, height }. */
  function sceneOf(player, size = sizeOf(player)) {
    const width = Math.max(MIN_WIDTH, Math.round(size.width));
    const height = Math.max(HEIGHT, Math.round(size.height));
    const ctx = contextOf(player, width, height);
    const tabs = options.tabs?.(player, ctx) ?? null;
    if (tabs && !tabs.some(({ key }) => key === ctx.view.tab)) ctx.view.tab = tabs[0]?.key;
    const top = tabs?.length ? TABS.y + TABS.height + 8 : TABS.y;
    const footHeight = options.foot ? (typeof options.footHeight === "function" ? options.footHeight(player, ctx) : options.footHeight ?? BUTTON.height) : 0;
    const below = SPACE.margin + (footHeight ? footHeight + 8 : 0);
    ctx.room = height - top - below;

    let scene = createScene(pools, starts);
    const body = (wide) => {
      const pen = new Pen(scene, "view", 0, 0, wide, ctx.room);
      const told = options.draw(pen, ctx);
      return Math.ceil(Number(told) || Math.max(0, pen.y - pen.trail));
    };
    let tall = body(ctx.width);
    const scrolls = tall > ctx.room;
    if (scrolls) {
      scene = createScene(pools, starts);
      ctx.width -= SCROLLBAR_WIDTH + 2;
      tall = body(ctx.width);
      ctx.width += SCROLLBAR_WIDTH + 2;
    }
    const shown = scrolls || options.fill ? ctx.room : tall;
    const total = top + shown + below;

    const place = (component, x, y, w, h) => scene.parts.set(component, { where: "frame", place: [x, y, w, h] });
    place(C.OUTLINE, 0, 0, width, total);
    place(C.BORDER, 2, 2, width - 4, total - 4);
    place(C.FACE, 5, 5, width - 10, total - 10);
    place(C.VIEW, SPACE.margin, top, ctx.width - (scrolls ? SCROLLBAR_WIDTH + 2 : 0), shown);
    if (scrolls) place(C.SCROLLBAR, width - SPACE.margin - SCROLLBAR_WIDTH + 2, top, SCROLLBAR_WIDTH, shown);
    scene.contentHeight = scrolls ? tall : 0;

    const pen = new Pen(scene, "fixed", SPACE.margin, 0, ctx.width, total);
    const title = typeof options.title === "function" ? options.title(player, ctx) : options.title;
    pen.text(title, 40, TITLE.y, ctx.width - 80, TITLE.height, { font: "bold", color: "orange", align: "centre" });
    pen.framed(ctx.width - 24, TITLE.y + 2, 24, 24, COLOR.face, 0x6b604c).text("x", ctx.width - 24, TITLE.y + 2, 24, 23, { font: "bold", align: "centre" });
    pen.hit(ctx.width - 40, 0, 40 + SPACE.margin, TITLE.y + TITLE.height, () => close(player));
    if (options.back?.(player, ctx)) {
      const back = options.back(player, ctx);
      pen.button("Back", 0, TITLE.y + 1, 54, 26, back, { go: true, font: "body" });
    }
    if (tabs?.length) {
      const wide = (ctx.width - (tabs.length - 1) * TABS.gap) / tabs.length;
      tabs.forEach(({ key, label }, index) => {
        const x = Math.round(index * (wide + TABS.gap));
        const w = Math.round(index * (wide + TABS.gap) + wide) - x;
        const on = key === ctx.view.tab;
        pen.framed(x, TABS.y, w, TABS.height, on ? COLOR.tabOn : COLOR.tab, on ? COLOR.tabOnLine : COLOR.line);
        pen.text(label, x + 2, TABS.y, w - 4, TABS.height, { align: "centre", color: on ? COLOR.tabOnText : COLOR.tabText, font: textWidth(label, FONT.body.id) > w - 4 ? "small" : "body" });
        pen.hit(x, TABS.y, w, TABS.height, () => (options.onTab ? options.onTab(player, key, ctx) : show(player, { tab: key })), { go: true });
      });
    }
    if (footHeight) options.foot(pen.at(0, total - SPACE.margin - footHeight, ctx.width, footHeight), ctx);
    scene.height = total;
    scene.width = width;
    return scene;
  }

  // ---- sending it

  function draw(player) {
    if (!isOpen(player)) return;
    const st = stateOf(player);
    const scene = sceneOf(player);
    st.clicks = scene.clicks;
    const sender = player.getPacketSender();
    const once = (key, value, send) => {
      if (st.sent.get(key) === value) return;
      st.sent.set(key, value);
      send();
    };
    const places = [];
    for (const [component, part] of [...scene.parts].sort((a, b) => a[0] - b[0])) {
      if (part.words !== undefined) once(`t${component}`, part.words, () => sender.sendString(part.words, uid(component)));
      if (part.item !== undefined) once(`i${component}`, `${part.item}x${part.amount}`, () => sender.sendItemOnInterface(uid(component), part.item, 0, part.amount));
      if (part.npc !== undefined) once(`n${component}`, part.npc, () => sender.sendNpcHeadOnInterface(part.npc, uid(component)));
      const look = part.kind === "text" ? `,${part.color},${part.font},${part.align},${part.valign},${part.line}` : part.color !== undefined ? `,${part.color}` : part.person !== undefined ? `,${part.person}` : part.sprite !== undefined ? `,${part.sprite},,${part.faint ? FAINT : 0}` : part.item !== undefined ? `,,${part.amount > 1 && !part.plain ? 1 : 0},${part.faint ? FAINT : 0}` : "";
      places.push(`${component},${part.place.join(",")}${look}`);
    }
    const geometry = places.join(";");
    once("geometry", geometry, () => sender.sendString(geometry, uid(C.GEOMETRY)));
    once("height", scene.contentHeight, () => sender.sendString(String(scene.contentHeight), uid(C.CONTENT_HEIGHT)));
    for (let component = C.OUTLINE; component <= starts.last; component++) {
      const shown = scene.parts.has(component);
      if ((st.sent.get(`s${component}`) ?? false) === shown) continue;
      st.sent.set(`s${component}`, shown);
      sender.sendInterfaceDisplayState(uid(component), !shown);
    }
  }

  /** Opens it, on `view` ({} without one). */
  function open(player, view = null) {
    const st = stateOf(player);
    st.view = view ?? {};
    // Opened again while it's open, the client keeps the parts it shows: each is told anew to show or hide.
    const kept = isOpen(player) ? [...st.sent].filter(([key, value]) => value === true && /^s\d+$/.test(key)) : [];
    st.sent = new Map(kept.map(([key]) => [key, "kept"]));
    player.setInterfaceId(groupId);
    player.getPacketSender().sendSubInterface(MAIN_MODAL_UID, groupId, 0);
    options.onOpen?.(player, st.view);
    draw(player);
    return true;
  }

  function show(player, view) {
    stateOf(player).view = view;
    draw(player);
  }

  function close(player) {
    if (isOpen(player)) player.getPacketSender().closeInterface(groupId);
  }

  function resized({ player, groupId: group, width, height }) {
    if (group !== groupId || !player) return;
    const size = { width: clamp(Math.round(Number(width) || WIDTH), MIN_WIDTH, 2000), height: clamp(Math.round(Number(height) || HEIGHT), HEIGHT, 2000) };
    const before = sizeOf(player);
    stateOf(player).size = size;
    lastSize.set(player, size);
    if (size.width !== before.width || size.height !== before.height) draw(player);
  }

  function click({ player, buttonId, opId }) {
    if (!isOpen(player)) return false;
    const entry = stateOf(player).clicks.get(buttonId & 0xffff);
    if (!entry) return true;
    if (opId === 2 && entry.second) entry.second(player);
    else entry.fn(player);
    draw(player); // nothing when it closed the window, or changed nothing
    return true;
  }

  function attach(pluginApi) {
    api = pluginApi;
    api.registerCustomInterface(definition());
    api.onCustomEvent("custom-interface:size", resized);
    api.onInterfaceActionButton(componentsOf(["hit", "go"]).map(uid), click);
  }

  const window = { groupId, open, close, show, redraw: draw, attach, isOpen, stateOf, sceneOf, definition, resized, click, pools, starts, uid };
  windows.set(groupId, window);
  return window;
}

/** Every kit window by its group (tests/idle-screens.test.cjs opens them all). */
const windows = new Map();

module.exports = { createKitWindow, windows, Pen, COLOR, FONT, SPACE, BUTTON, ITEM, SPRITE, SCROLLBAR, SCROLLBAR_WIDTH, TITLE, TABS, looks, tint, fmt, skillSprite, addFrame, createPanel, componentNames, FRAME_PARTS, panels, C, WIDTH, HEIGHT, MAIN_MODAL_UID, fit, wrap, textWidth };
