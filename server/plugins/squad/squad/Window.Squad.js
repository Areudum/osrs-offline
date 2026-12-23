/**
 * The Squad's window (Idle World, custom).
 *
 * - Home: a card per companion (level, where they are, Gear, Join/Rest, Trip/Recall), kills an hour at a
 *   boss you pick with and without them, "Fight alone (medals)" and the raid together.
 * - Gear: a companion's worn slots and backpack as your own equipment has them, the bonuses, kills an
 *   hour at the picked boss, what the next level adds; Best from bank, Copy my gear, Rename.
 * - Lists: who joins, bank items for a slot, bosses, trips (with why not), raids, what levels open.
 *   Tap a line, then the button below (a bank item goes on at once).
 *
 * The parts are pools of plain widgets (boxes, icons, texts, click areas), placed for the window's
 * size from one text (`geometryComponent`), like the Farm manager's window. `sceneOf` works out what
 * a player sees, `draw` sends what changed of it.
 */
const { FLAG_OP1, TYPE_GRAPHIC, TYPE_RECTANGLE, TYPE_TEXT, createWidgetGroup } = require("../../interface/widgetGroup");
const { fit, wrap } = require("../../interface/textFit");
const BossAway = require("../../idleworld/BossAway.IdleWorld");
const Medals = require("../../idleworld/Medals.IdleWorld");
const RaidRuns = require("../../idleworld/RaidRuns.IdleWorld");
const Roster = require("./Roster.Squad");
const Gear = require("./Gear.Squad");
const Fight = require("./Fight.Squad");
const Trips = require("./Trips.Squad");
const Raid = require("./Raid.Squad");

const GROUP_ID = 30093;
const MAIN_MODAL_UID = (161 << 16) | 16;
const WIDTH = 512;
const HEIGHT = 334;
const MIN_WIDTH = 440;
const TITLE = "Squad";

/** How many of each part the view (scrolled) and the window around it (fixed) hold. */
const POOLS = {
  view: { box: 150, icon: 66, small: 130, bold: 66, centre: 24, caption: 16, hit: 70, go: 66 },
  fixed: { box: 16, small: 4, right: 2, bold: 2, centre: 6, caption: 6, hit: 4, go: 4 },
};
/** The empty worn slots' own pictures (the Worn Equipment tab's), by equipment slot name. */
const SLOT_SPRITES = { Head: 156, Cape: 157, Neck: 158, Weapon: 159, Ring: 160, Body: 161, Shield: 162, Legs: 163, Hands: 164, Feet: 165, Ammo: 166 };
const SLOT_PLACES = { Head: [1, 0], Cape: [0, 1], Neck: [1, 1], Ammo: [2, 1], Weapon: [0, 2], Body: [1, 2], Shield: [2, 2], Legs: [1, 3], Hands: [0, 4], Feet: [1, 4], Ring: [2, 4] };
const SLOT_NAMES = Object.keys(SLOT_SPRITES);

// Widgets draw in component order: the fixed parts, then the view's boxes, slot pictures, icons, texts and click areas.
const C = { ROOT: 0, FRAME: 1, GEOMETRY: 2, CONTENT_HEIGHT: 3, PANEL: 4, VIEW: 5, SCROLLBAR: 6, FIXED: 10 };
const starts = { fixed: {}, view: {} };
let nextId = C.FIXED;
for (const [kind, count] of Object.entries(POOLS.fixed)) { starts.fixed[kind] = nextId; nextId += count; }
starts.view.box = nextId; nextId += POOLS.view.box;
C.SPRITES = nextId; nextId += SLOT_NAMES.length;
for (const [kind, count] of Object.entries(POOLS.view)) if (kind !== "box") { starts.view[kind] = nextId; nextId += count; }
const LAST = nextId - 1;
/** The click areas' components: { fixed: { hit, go }, view: { hit, go } }. */
const HITS = Object.fromEntries(["fixed", "view"].map((where) => [where, Object.fromEntries(["hit", "go"].map((kind) => [kind, Array.from({ length: POOLS[where][kind] }, (_, index) => starts[where][kind] + index)]))]));

const MARGIN = 10;
const HEADER = { y: 35, height: 20, gap: 4 };
const VIEW_TOP = 60;
const FOOT = { height: 30, bottom: 8 };
const LINE = 14;
const COLOR = {
  panel: 0x231f1c, card: 0x3a332b, cardOn: 0x31402c, cardOff: 0x2c2824, inset: 0x28231e, edge: 0x5b5043, edgeOn: 0xd9a441, bar: 0x1d1915, fill: 0x4f8a2e,
  chip: 0x3b3228, button: 0x5a4a2e, buttonOn: 0x4d6a2b, buttonOff: 0x37322b, buttonEdge: 0x8a7040,
  orange: 0xff981f, gold: 0xffd27a, text: 0xece0c0, muted: 0xb9ab8c, green: 0x9fe06a, red: 0xff8a6a, white: 0xffffff,
};
const uid = (component) => (GROUP_ID << 16) | component;
const rgb15 = (rgb) => (((rgb >> 19) & 31) << 10) | (((rgb >> 11) & 31) << 5) | ((rgb >> 3) & 31);
const colour = (rgb, words) => `<col=${rgb.toString(16).padStart(6, "0")}>${words}</col>`;
const clamp = (value, low, high) => Math.max(low, Math.min(high, value));
const fmt = Trips.fmt;
const anHour = (rate) => (rate >= 100 ? fmt(rate) : (Math.round(rate * 10) / 10).toFixed(1));
const hours = (ms) => { const minutes = Math.max(0, Math.ceil(ms / 60_000)); return minutes >= 60 ? `${Math.floor(minutes / 60)}h ${minutes % 60}m` : `${minutes}m`; };

let api;
/** player -> { size, view: { name, key, slot, picked, list }, note, sent, hits: Map(component -> fn) } */
const state = new WeakMap();
const stateOf = (player) => {
  if (!state.has(player)) state.set(player, { size: { width: WIDTH, height: HEIGHT }, view: { name: "home" }, note: null, sent: new Map(), hits: new Map() });
  return state.get(player);
};
const isOpen = (player) => player.getInterfaceId?.() === GROUP_ID;

// ---------------------------------------------------------------- the widgets

const LOOKS = {
  box: { type: TYPE_RECTANGLE, filled: true, color: COLOR.card, opacity: 0 },
  icon: { type: TYPE_GRAPHIC, itemQuantityMode: 0 },
  small: { type: TYPE_TEXT, text: "", fontId: 494, textColor: COLOR.text, textShadowed: true, yTextAlignment: 1, lineHeight: LINE },
  right: { type: TYPE_TEXT, text: "", fontId: 494, textColor: COLOR.muted, textShadowed: true, yTextAlignment: 1, xTextAlignment: 2 },
  bold: { type: TYPE_TEXT, text: "", fontId: 495, textColor: COLOR.orange, textShadowed: true, yTextAlignment: 1 },
  centre: { type: TYPE_TEXT, text: "", fontId: 494, textColor: COLOR.text, textShadowed: true, yTextAlignment: 1, xTextAlignment: 1, lineHeight: LINE },
  caption: { type: TYPE_TEXT, text: "", fontId: 495, textColor: COLOR.white, textShadowed: true, yTextAlignment: 1, xTextAlignment: 1 },
  hit: { type: TYPE_TEXT, text: "", fontId: 494, actions: ["Select"], flags: FLAG_OP1 },
  // A click that opens another view: that one starts at its top.
  go: { type: TYPE_TEXT, text: "", fontId: 494, actions: ["Open"], flags: FLAG_OP1 },
};

function definition() {
  const { widgets, add } = createWidgetGroup(GROUP_ID);
  const none = { rawX: 0, rawY: 0, rawWidth: 0, rawHeight: 0, width: 0, height: 0 };
  const root = add(C.ROOT, -1, { rawWidth: 0, rawHeight: 0, widthMode: 1, heightMode: 1, width: WIDTH, height: HEIGHT, xPositionMode: 1, yPositionMode: 1 });
  add(C.FRAME, root, { widthMode: 1, heightMode: 1, width: WIDTH, height: HEIGHT });
  for (const component of [C.GEOMETRY, C.CONTENT_HEIGHT]) add(component, root, { type: TYPE_TEXT, hidden: true, isHidden: true });
  add(C.PANEL, root, { ...none, ...LOOKS.box, color: COLOR.panel });
  const view = add(C.VIEW, root, { ...none });
  add(C.SCROLLBAR, root, { ...none, noClickThrough: true });
  for (const [where, parent] of [["fixed", root], ["view", view]]) {
    for (const [kind, count] of Object.entries(POOLS[where])) {
      for (let index = 0; index < count; index++) add(starts[where][kind] + index, parent, { ...none, ...LOOKS[kind] });
    }
  }
  SLOT_NAMES.forEach((name, index) => add(C.SPRITES + index, view, { ...none, type: TYPE_GRAPHIC, spriteId: SLOT_SPRITES[name] }));
  return {
    groupId: GROUP_ID, widgets,
    portraitFill: true, portraitCover: true, desktopFill: { maxWidth: 720, maxHeight: 600 },
    reportSize: true, geometryComponent: C.GEOMETRY,
    scroll: [{ viewComponent: C.VIEW, scrollbarComponent: C.SCROLLBAR, contentHeightComponent: C.CONTENT_HEIGHT, contentHeight: 0, resetOnComponents: [...HITS.fixed.go, ...HITS.view.go] }],
  };
}

// ---------------------------------------------------------------- drawing

/** Collects what the window shows: parts taken from the pools with their place, words, colours and clicks. */
function scene() {
  const out = { shown: new Set(), places: new Map(), texts: new Map(), colours: new Map(), icons: new Map(), hits: new Map() };
  const part = (component, x, y, width, height) => {
    out.shown.add(component);
    out.places.set(component, [x, y, Math.max(0, width), Math.max(0, height)].map(Math.round));
    return component;
  };
  const pen = (where) => {
    const used = {};
    const take = (kind) => {
      const index = used[kind] ?? 0;
      if (index >= POOLS[where][kind]) return null;
      used[kind] = index + 1;
      return starts[where][kind] + index;
    };
    const say = (kind, x, y, width, height, words) => {
      const component = take(kind);
      if (component === null) return;
      part(component, x, y, width, height);
      const font = LOOKS[kind].fontId;
      out.texts.set(component, String(words).split("<br>").map((line) => fit(line, width, font)).join("<br>"));
    };
    const it = {
      box(x, y, width, height, rgb) {
        const component = take("box");
        if (component === null) return;
        part(component, x, y, width, height);
        out.colours.set(component, rgb);
      },
      icon(x, y, itemId) {
        const component = take("icon");
        if (component === null) return;
        part(component, x, y, 36, 32);
        out.icons.set(component, itemId);
      },
      small: (...args) => say("small", ...args),
      right: (...args) => say("right", ...args),
      bold: (...args) => say("bold", ...args),
      centre: (...args) => say("centre", ...args),
      caption: (...args) => say("caption", ...args),
      hit(x, y, width, height, fn, kind = "hit") {
        const component = take(kind);
        if (component === null) return;
        part(component, x, y, width, height);
        out.hits.set(component, fn);
      },
      framed(x, y, width, height, rgb, edge = COLOR.edge) { it.box(x, y, width, height, edge); it.box(x + 1, y + 1, width - 2, height - 2, rgb); },
      go: (x, y, width, height, fn) => it.hit(x, y, width, height, fn, "go"),
      button(x, y, width, height, words, fn, rgb = COLOR.button, kind = "hit") {
        it.framed(x, y, width, height, fn ? rgb : COLOR.buttonOff, fn ? COLOR.buttonEdge : COLOR.edge);
        it.caption(x, y, width, height, fn ? words : colour(COLOR.muted, words));
        if (fn) it.hit(x, y, width, height, fn, kind);
      },
      bar(x, y, width, height, part_, words) {
        it.box(x, y, width, height, COLOR.bar);
        if (part_ > 0) it.box(x, y, Math.max(1, width * clamp(part_, 0, 1)), height, COLOR.fill);
        if (words) it.centre(x, y, width, height, words);
      },
    };
    return it;
  };
  out.part = part;
  out.fixed = pen("fixed");
  out.newView = () => { out.view = pen("view"); return out.view; };
  return out;
}

/** The scrolled view: `content(width, pen or null) -> height`, measured first, then drawn. */
function frame(out, width, height, content) {
  const area = { x: MARGIN, y: VIEW_TOP, width: width - MARGIN * 2, height: height - VIEW_TOP - FOOT.bottom - FOOT.height - 6 };
  out.part(C.PANEL, area.x, area.y, area.width, area.height);
  const inner = { x: area.x + 5, y: area.y + 5, width: area.width - 10, height: area.height - 10 };
  const scrolls = content(inner.width, scene().newView()) > inner.height;
  if (scrolls) inner.width -= 18;
  out.part(C.VIEW, inner.x, inner.y, inner.width, inner.height);
  if (scrolls) out.part(C.SCROLLBAR, inner.x + inner.width + 4, inner.y, 16, inner.height);
  const tall = content(inner.width, out.newView());
  out.texts.set(C.CONTENT_HEIGHT, String(scrolls ? Math.ceil(tall) : 0));
}

const show = (player, view) => { const st = stateOf(player); st.view = view; st.note = null; };
const note = (player, words) => { stateOf(player).note = words || null; };

/** Back, a title and a word on the right. */
function heading(out, player, width, title, right, back) {
  const { fixed } = out;
  fixed.button(MARGIN, HEADER.y, 64, HEADER.height, "Back", () => show(player, back), COLOR.button, "go");
  fixed.bold(MARGIN + 74, HEADER.y, width - MARGIN * 2 - 74 - 134, HEADER.height, title);
  if (right) fixed.right(width - MARGIN - 134, HEADER.y, 130, HEADER.height, right);
}
/** The line at the foot, and its buttons [{ words, width, fn, on }] from the right. */
function foot(out, player, width, height, words, buttons = []) {
  const y = height - FOOT.bottom - FOOT.height;
  let right = width - MARGIN;
  for (const button of [...buttons].reverse()) {
    right -= button.width;
    out.fixed.button(right, y, button.width, FOOT.height, button.words, button.fn, button.on ? COLOR.buttonOn : COLOR.button, button.kind);
    right -= 4;
  }
  const room = right - MARGIN - 6;
  const said = stateOf(player).note ?? words;
  if (said && room > 60) out.fixed.small(MARGIN + 2, y, room, FOOT.height, wrap(said, room).slice(0, 2).join("<br>"));
}

// ---------------------------------------------------------------- numbers

/** The boss the window counts for: the picked one, else the hardest you've beaten, else General Graardor. */
function targetOf(player) {
  const list = Trips.bosses();
  const { target } = Roster.stateOf(player);
  return list.find(({ boss }) => boss === target)
    ?? [...list].reverse().find(({ boss, raid }) => !raid && Roster.isBeaten(player, boss)) ?? list.find(({ boss }) => boss === "General Graardor") ?? list[0];
}
const rateWith = (player, target, members) => BossAway.estimate(player, target.npcId, { team: Fight.teamBeside(player, members) }).killsPerHour;
/** As if a companion were `level`. */
function atLevel(member, level, fn) {
  const { xp } = member;
  member.xp = Roster.xpFor(level);
  try { return fn(); } finally { member.xp = xp; }
}

// ---------------------------------------------------------------- home

function statusOf(player, member) {
  const { trip } = member;
  if (trip) return `${colour(COLOR.gold, `At ${Roster.shown(trip.boss)}`)}: ${fmt(trip.kills)} kill${trip.kills === 1 ? "" : "s"}, back in ${hours(Trips.endsAt(trip) - Date.now())}`;
  if (!Roster.armed(member)) return colour(COLOR.red, "Needs a weapon");
  return Roster.besideOf(player).includes(member) ? colour(COLOR.green, "Fights beside you") : "Rests in the hub";
}

function card(player, pen, member, x, y, width, stacked) {
  const level = Roster.levelOf(member);
  const beside = Roster.chosen(player).includes(member);
  const height = stacked ? 86 : 62;
  pen.framed(x, y, width, height, beside ? COLOR.cardOn : COLOR.card);
  pen.box(x + 6, y + 6, 42, 40, COLOR.inset);
  const weapon = member.worn[Gear.SLOTS().find(({ name }) => name === "Weapon").slot]?.id;
  if (weapon) pen.icon(x + 9, y + 10, weapon);
  const textX = x + 56;
  const size = stacked ? Math.floor((width - 12 - 8) / 3) : 64;
  const room = stacked ? width - 62 : width - 62 - 3 * (size + 4) - 4;
  pen.bold(textX, y + 4, room, 15, member.name);
  pen.bar(textX, y + 20, room, 13, Roster.progressOf(member), level >= Roster.DATA.masterLevel ? "Level 99, master" : `Level ${level}`);
  pen.small(textX, y + 34, room, stacked ? 14 : 26, wrap(statusOf(player, member), room).slice(0, stacked ? 1 : 2).join("<br>"));
  const buttonY = stacked ? y + 54 : y + 17;
  const buttonX = stacked ? x + 6 : x + width - 3 * (size + 4) - 2;
  pen.button(buttonX, buttonY, size, 27, "Gear", () => show(player, { name: "gear", key: member.key }), COLOR.button, "go");
  pen.button(buttonX + size + 4, buttonY, size, 27, beside ? "Rest" : "Join", member.trip ? null : () => note(player, Roster.setBeside(player, member.key, !beside)), beside ? COLOR.button : COLOR.buttonOn);
  if (member.trip) pen.button(buttonX + 2 * (size + 4), buttonY, size, 27, "Recall", () => { Trips.callHome(player, member); note(player, `${member.name} is back.`); });
  else pen.button(buttonX + 2 * (size + 4), buttonY, size, 27, "Trip", level < Roster.DATA.trips.level ? null : () => show(player, { name: "trip", key: member.key }), COLOR.button, "go");
  return height;
}

function emptyCard(player, pen, index, x, y, width) {
  const waiting = Roster.picks(player) > index;
  pen.framed(x, y, width, 40, waiting ? COLOR.cardOn : COLOR.cardOff);
  const open = Roster.steps(player).filter((step) => !step.done)[index - Roster.picks(player)];
  const room = width - 16 - (waiting ? 84 : 0);
  pen.bold(x + 8, y + 4, room, 15, waiting ? "Someone wants to join you" : colour(COLOR.muted, "A place in your squad"));
  pen.small(x + 8, y + 20, room, 14, waiting ? "Pick who it is." : open?.text ?? "");
  if (waiting) pen.button(x + width - 84, y + 7, 78, 26, "Choose", () => show(player, { name: "recruit" }), COLOR.buttonOn, "go");
  return 40;
}

function home(player, width, height) {
  const out = scene();
  const target = targetOf(player);
  const alone = rateWith(player, target, []);
  const members = Roster.besideOf(player);
  const beaten = Roster.isBeaten(player, target.boss);
  const together = members.length && beaten ? BossAway.estimate(player, target.npcId, { team: Fight.teamBeside(player, members) }) : null;
  const chips = [
    [colour(COLOR.orange, Roster.shown(target.boss)), () => show(player, { name: "boss", back: { name: "home" } })],
    [alone > 0 ? `Alone ${colour(COLOR.gold, anHour(alone))} an hour` : "You can't hurt it", null],
    [!members.length ? "No companions beside you" : !beaten ? "Beat it yourself first" : together.killsPerHour > 0 ? `Together ${colour(COLOR.gold, anHour(together.killsPerHour))} an hour` : "Can't be hurt", null],
  ];
  const chipWidth = Math.floor((width - MARGIN * 2 - HEADER.gap * 2) / 3);
  chips.forEach(([words, fn], index) => {
    const x = MARGIN + index * (chipWidth + HEADER.gap);
    if (fn) out.fixed.framed(x, HEADER.y, chipWidth, HEADER.height, COLOR.button, COLOR.buttonEdge);
    else out.fixed.box(x, HEADER.y, chipWidth, HEADER.height, COLOR.chip);
    out.fixed.centre(x + 3, HEADER.y, chipWidth - 6, HEADER.height, words);
    if (fn) out.fixed.go(x, HEADER.y, chipWidth, HEADER.height, fn);
  });
  const st = Roster.stateOf(player);
  frame(out, width, height, (inner, pen) => {
    let y = 0;
    for (const member of st.members) y += card(player, pen, member, 0, y, inner, inner < 470) + 5;
    for (let index = 0; index < Roster.DATA.companions.length - st.members.length; index++) y += emptyCard(player, pen, index, 0, y, inner) + 5;
    if (!st.members.length) return y - 5;
    const line = (title, about, words, fn, rgb, kind) => {
      const room = inner - 100;
      const lines = wrap(about, room).slice(0, 2);
      const tall = Math.max(40, 25 + lines.length * LINE);
      pen.framed(0, y, inner, tall, COLOR.card);
      pen.bold(8, y + 4, room, 15, title);
      pen.small(8, y + 20, room, lines.length * LINE, lines.join("<br>"));
      pen.button(inner - 84, y + Math.floor((tall - 27) / 2), 78, 27, words, fn, rgb, kind);
      y += tall + 5;
    };
    line("Fight alone (medals)", st.alone
      ? "Bosses you fight yourself are yours alone until their gold medal. Away and on autopilot the squad joins."
      : "The squad joins every boss you've beaten. Those kills can't earn medals.",
    st.alone ? "On" : "Off", () => { st.alone = !st.alone; }, st.alone ? COLOR.buttonOn : COLOR.button);
    const why = Raid.closed(player);
    const left = Raid.left(player);
    line("Raid together", why ?? `All three clear a raid and bring you its chest. ${left} left today.`, "Raid", why ? null : () => show(player, { name: "raid" }), COLOR.buttonOn, "go");
    return y - 5;
  });
  const move = together?.squad?.move;
  foot(out, player, width, height, move ? `${colour(COLOR.gold, move.name)} works best here.` : st.members.length ? "They fight in the gear you give them." : "Beat bosses, and companions join you.",
    [{ words: "Levels", width: 82, kind: "go", fn: () => show(player, { name: "levels" }) }]);
  return out;
}

// ---------------------------------------------------------------- gear

const SLOT = { width: 40, height: 38, gap: 3 };
const signed = (value) => `${value >= 0 ? "+" : ""}${value}`;

/** The worn bonuses as a small table (an item's own order: attack, defence, strength, ranged strength, magic damage, prayer). Returns its height. */
function bonusTable(pen, member, x, y, width) {
  const b = Gear.bonuses(member);
  const label = 46;
  const each = Math.floor((width - label) / 5);
  const rows = [
    ["", ["Stab", "Slash", "Crush", "Magic", "Range"]],
    ["Attack", b.slice(0, 5).map(signed)],
    ["Defence", b.slice(5, 10).map(signed)],
  ];
  rows.forEach(([name, cells], row) => {
    if (name) pen.small(x, y + row * LINE, label, LINE, colour(COLOR.muted, name));
    cells.forEach((words, index) => pen.centre(x + label + index * each, y + row * LINE, each, LINE, row ? words : colour(COLOR.muted, words)));
  });
  const strengths = [["Strength", b[10]], ["Ranged", b[11]], ["Prayer", b[13]]];
  const third = Math.floor(width / strengths.length);
  strengths.forEach(([name, value], index) => pen.small(x + index * third, y + rows.length * LINE + 2, third, LINE, `${colour(COLOR.muted, name)} ${signed(value)}`));
  return (rows.length + 1) * LINE + 2;
}

function gearLines(player, member, target) {
  const level = Roster.levelOf(member);
  const lines = [];
  if (!Roster.armed(member)) lines.push(colour(COLOR.red, "Give them a weapon first."));
  else {
    const alone = rateWith(player, target, []);
    const now = rateWith(player, target, [member]);
    if (Gear.fightOf(player, member, target.npcId).killsPerHour > 0 || BossAway.setOf(target.npcId)) {
      lines.push(`You two: ${colour(COLOR.gold, anHour(now))} an hour (alone ${anHour(alone)})`);
      if (level < Roster.DATA.masterLevel && now > 0) {
        const more = atLevel(member, level + 1, () => rateWith(player, target, [member])) - now;
        if (more > 0) lines.push(`Level ${level + 1}: ${colour(COLOR.green, `+${more.toFixed(2)}`)} an hour`);
      }
      if (level >= Roster.DATA.trips.level && !Trips.closed(player, target.boss)) {
        const trip = Trips.plan(player, member, target.boss).fight?.killsPerHour ?? 0;
        if (trip > 0) lines.push(`On a trip: ${colour(COLOR.gold, anHour(trip))} an hour`);
      }
    } else lines.push(colour(COLOR.red, "Can't hurt it with this gear."));
  }
  const next = Roster.nextUnlock(level);
  if (next) lines.push(`Level ${next.level}: ${colour(COLOR.gold, next.name)}`);
  return lines;
}

function gear(player, width, height) {
  const st = stateOf(player);
  const member = Roster.memberOf(player, st.view.key);
  if (!member) { show(player, { name: "home" }); return home(player, width, height); }
  const out = scene();
  const target = targetOf(player);
  heading(out, player, width, `${member.name}, level ${Roster.levelOf(member)}`, member.trip ? "On a trip: gear stays on" : `${member.pack.length} of ${Roster.DATA.pack} packed`, { name: "home" });
  frame(out, width, height, (inner, pen) => {
    const { shown, places } = out;
    const left = 3 * (SLOT.width + SLOT.gap) + 5;
    const wornHeight = 5 * (SLOT.height + SLOT.gap) - SLOT.gap + 8;
    pen.framed(0, 0, left, wornHeight, COLOR.card);
    for (const { slot, name } of Gear.SLOTS()) {
      const [column, row] = SLOT_PLACES[name];
      const x = 4 + column * (SLOT.width + SLOT.gap);
      const y = 4 + row * (SLOT.height + SLOT.gap);
      pen.framed(x, y, SLOT.width, SLOT.height, COLOR.inset);
      const item = member.worn[slot];
      if (item) pen.icon(x + 2, y + 3, item.id);
      else {
        const sprite = C.SPRITES + SLOT_NAMES.indexOf(name);
        shown.add(sprite);
        places.set(sprite, [x + 4, y + 3, 32, 32]);
      }
      if (!member.trip) pen.go(x, y, SLOT.width, SLOT.height, () => show(player, { name: "slot", key: member.key, slot, title: name }));
    }
    const x = left + 6;
    const room = inner - x;
    let y = 0;
    pen.framed(x, y, room, 22, COLOR.button, COLOR.buttonEdge);
    pen.caption(x + 4, y, room - 8, 22, `At ${Roster.shown(target.boss)}`);
    pen.go(x, y, room, 22, () => show(player, { name: "boss", back: { name: "gear", key: member.key } }));
    y += 26;
    const lines = gearLines(player, member, target);
    pen.small(x + 2, y, room - 4, lines.length * LINE, lines.join("<br>"));
    y += lines.length * LINE + 4;
    y += bonusTable(pen, member, x + 2, y, room - 4) + 5;
    const columns = Math.min(Roster.DATA.pack, Math.floor((room + SLOT.gap) / (SLOT.width + SLOT.gap)));
    pen.bold(x + 2, y, room - 4, 15, "Backpack: switches they may use");
    y += 18;
    for (let index = 0; index < Roster.DATA.pack; index++) {
      const slotX = x + (index % columns) * (SLOT.width + SLOT.gap);
      const slotY = y + Math.floor(index / columns) * (SLOT.height + SLOT.gap);
      pen.framed(slotX, slotY, SLOT.width, SLOT.height, COLOR.inset);
      const item = member.pack[index];
      if (item) pen.icon(slotX + 2, slotY + 3, item.id);
      if (member.trip) continue;
      if (item) pen.hit(slotX, slotY, SLOT.width, SLOT.height, () => note(player, Gear.unpack(player, member, index) ?? `${Gear.itemName(item.id)} went to your bank.`));
      else pen.go(slotX, slotY, SLOT.width, SLOT.height, () => show(player, { name: "slot", key: member.key, slot: null, title: "Backpack" }));
    }
    y += Math.ceil(Roster.DATA.pack / columns) * (SLOT.height + SLOT.gap) + 3;
    y = Math.max(y, wornHeight + 5);
    const actions = [
      ["Best from bank", () => best(player, member, target)],
      ["Copy my gear", () => copy(player, member)],
      ["Rename", () => askName(player, member)],
      ["All to bank", () => note(player, Gear.strip(player, member) ?? "All of it is in your bank.")],
    ];
    const each = Math.floor((inner - 12) / 4);
    actions.forEach(([words, fn], index) => pen.button(index * (each + 4), y, each, 28, words, member.trip && index !== 2 ? null : fn, index === 0 ? COLOR.buttonOn : COLOR.button));
    return y + 28;
  });
  foot(out, player, width, height, member.trip ? "Recall them to change their gear." : "Tap a slot to change it. Items come from your bank and go back to it.");
  return out;
}

function best(player, member, target) {
  const set = BossAway.setOf(target.npcId);
  note(player, Gear.bestFromBank(player, member, target.npcId, set?.members[0].estimateFor?.(player) ?? null) ?? `Best for ${Roster.shown(target.boss)} is on.`);
}
function copy(player, member) {
  const { missing, why } = Gear.copyMine(player, member);
  if (missing.length) player.sendMessage(`Not in your bank for ${member.name}: ${missing.join(", ")}.`);
  note(player, why ?? (missing.length ? `Missing: ${missing.join(", ")}.` : "They wear what you wear."));
}
function askName(player, member) {
  player.setEnteredSyntaxAction({
    execute: (words) => {
      const name = Roster.rename(player, member.key, words);
      note(player, name ? `They go by ${name} now.` : "Use 2 to 12 letters.");
      refresh(player);
    },
  });
  player.getPacketSender().sendEnterInputPrompt(`A new name for ${member.name}:`);
}

// ---------------------------------------------------------------- lists

const ROW = { height: 42, gap: 4 };

/**
 * A list: { title, right, intro, rows: [{ name, about, icon, off, fn }], empty, back, words, button }.
 * A row with `fn` acts at once; else tapping picks it (`view.picked`) and the foot's button acts.
 */
function listScene(player, width, height, list) {
  const out = scene();
  const { view } = stateOf(player);
  const picked = list.rows.find((row) => row.id === view.picked && !row.off) ?? null;
  heading(out, player, width, list.title, list.right, list.back);
  frame(out, width, height, (inner, pen) => {
    let y = 0;
    if (list.intro) {
      const lines = wrap(list.intro, inner - 8);
      pen.small(4, 0, inner - 8, lines.length * LINE, lines.join("<br>"));
      y = lines.length * LINE + 5;
    }
    if (!list.rows.length) {
      const lines = wrap(list.empty ?? "", inner - 8);
      pen.small(4, y, inner - 8, lines.length * LINE, lines.join("<br>"));
      return y + lines.length * LINE;
    }
    const columns = list.columns ?? 2;
    const wide = Math.floor((inner - (columns - 1) * ROW.gap) / columns);
    const iconRoom = list.rows.some((row) => row.icon) ? 44 : 8;
    const room = wide - iconRoom - 6;
    const texts = list.rows.map((row) => (list.wraps ? wrap(row.about ?? "", room) : [row.about ?? ""]));
    const tall = Math.max(ROW.height, 24 + Math.max(...texts.map((lines) => lines.length)) * LINE);
    list.rows.forEach((row, index) => {
      const x = (index % columns) * (wide + ROW.gap);
      const rowY = y + Math.floor(index / columns) * (tall + ROW.gap);
      pen.framed(x, rowY, wide, tall, row === picked || row.on ? COLOR.cardOn : row.off ? COLOR.cardOff : COLOR.card, row === picked ? COLOR.edgeOn : COLOR.edge);
      if (row.icon) pen.icon(x + 5, rowY + 5, row.icon);
      pen.bold(x + iconRoom, rowY + 5, room, 15, row.off ? colour(COLOR.muted, row.name) : row.name);
      pen.small(x + iconRoom, rowY + 21, room, texts[index].length * LINE, row.off ? texts[index].map((line) => colour(COLOR.muted, line)).join("<br>") : texts[index].join("<br>"));
      if (!row.off && row.fn) pen.go(x, rowY, wide, tall, row.fn);
      else if (!row.off && list.button) pen.hit(x, rowY, wide, tall, () => { view.picked = row.id; });
    });
    return y + Math.ceil(list.rows.length / columns) * (tall + ROW.gap) - ROW.gap;
  });
  const words = picked ? picked.words ?? picked.name : list.words;
  foot(out, player, width, height, words, list.button ? [{ words: list.button, width: 90, on: true, fn: picked ? () => list.act(picked) : null }] : []);
  return out;
}

const LISTS = {
  recruit: (player) => ({
    title: "Who joins you?", back: { name: "home" }, columns: 1, words: "Tap one. The others may join later.", button: "Welcome",
    rows: Roster.picks(player) > 0 ? Roster.candidates(player).map(({ key, name, line }) => ({ id: key, name, about: line })) : [],
    empty: "Nobody is waiting to join right now.",
    act: ({ id }) => { if (Roster.recruit(player, id)) show(player, { name: "gear", key: id }); },
  }),
  levels: () => ({
    title: "What levels open", back: { name: "home" }, columns: 1, wraps: true,
    intro: "Every boss kill with you gives them XP, also while you're away; their own trips give half.",
    rows: Roster.LADDER.map(({ level, name, text }) => ({ id: level, name: `${level}: ${name}`, about: text })),
    words: "One signature move works per fight: the best for that boss.",
  }),
  boss: (player, view) => ({
    title: "Count kills at", back: view.back ?? { name: "home" }, words: "Kills an hour are shown for this boss.",
    rows: Trips.bosses().map(({ boss, npcId, raid }) => ({
      id: boss, name: brief(boss), icon: iconOf(player, boss), on: targetOf(player).npcId === npcId, about: !Roster.isBeaten(player, boss) ? "Not beaten yet" : raid ? "Raid" : medalWord(player, boss),
      fn: () => { Roster.stateOf(player).target = boss; show(player, view.back ?? { name: "home" }); },
    })),
  }),
  raid: (player) => ({
    title: "Raid together", right: `${Raid.left(player)} left today`, back: { name: "home" }, columns: 1, button: "Raid", words: "Tap a raid. Its chest goes to your bank.",
    rows: Raid.closed(player) ? [] : Raid.raids(player).map(({ raid, tier }) => ({ id: raid, name: Roster.shown(raid), about: `${tier} difficulty, unique 1 in ${Math.round(RaidRuns.uniqueChance(raid, tier, false))}`, icon: iconOf(player, raid) })),
    empty: Raid.closed(player) ?? "",
    act: ({ id }) => {
      const { why, loot } = Raid.run(player, id);
      note(player, why ?? `Chest: ${loot.map(([item, amount]) => `${fmt(amount)} ${Gear.itemName(item)}`).join(", ")}.`);
    },
  }),
  trip: (player, view) => {
    const member = Roster.memberOf(player, view.key);
    const stays = member ? Trips.stays(player, member) : "Nobody to send.";
    return {
      title: `A trip for ${member?.name ?? ""}`, right: "24 hours at most", back: { name: "home" }, button: "Send", words: stays ?? "They farm it alone, on supplies from your bank.",
      rows: stays ? [] : tripRows(player, member), empty: stays ?? "",
      act: ({ id }) => {
        const why = Trips.send(player, member, id);
        if (why) note(player, why);
        else { show(player, { name: "home" }); note(player, `${member.name} sets off for ${Roster.shown(id)}.`); }
      },
    };
  },
  slot: (player, view) => {
    const member = Roster.memberOf(player, view.key);
    const back = { name: "gear", key: view.key };
    const done = (why) => { if (why) note(player, why); else show(player, back); };
    const worn = view.slot === null ? null : member?.worn[view.slot];
    const rows = Gear.optionsFor(player, member, view.slot).slice(0, 60).map(({ id, amount }) => ({
      id, icon: id, name: Gear.itemName(id), about: `${fmt(amount)} in your bank`,
      fn: () => done(view.slot === null ? Gear.pack(player, member, id) : Gear.wear(player, member, id)),
    }));
    if (worn) rows.unshift({ id: -1, icon: worn.id, name: "Take off", about: Gear.itemName(worn.id), on: true, fn: () => done(Gear.takeOff(player, member, view.slot)) });
    return {
      title: view.title === "Backpack" ? "Backpack" : `${member?.name}: ${view.title}`, right: "From your bank", back, rows,
      words: view.title === "Ammo" ? "One is worn: what they fire comes from your bank." : "Only what you could wear yourself, best first.",
      empty: "Your bank has nothing for this that you could wear yourself.",
    };
  },
};

/** A boss's name where there's little room. */
const brief = (boss) => (boss === "Thermonuclear Smoke Devil" ? "Thermonuclear Devil" : Roster.shown(boss));
const medalWord = (player, boss) => { const medal = Medals.medalOf(player, boss); return medal ? `${medal[0].toUpperCase()}${medal.slice(1)} medal` : "No medal yet"; };
/** A piece of the boss's own gear, for its picture. */
const icons = new Map();
function iconOf(player, boss) {
  if (!icons.has(boss)) icons.set(boss, Roster.ask("gear-locks:boss", { player, boss, items: [] }).items?.[0] ?? 526);
  return icons.get(boss);
}

/** The bosses in reach first, with how it goes there; then the others and why not. */
function tripRows(player, member) {
  const rows = Trips.bosses().filter(({ raid }) => !raid).map(({ boss }) => {
    const row = { id: boss, name: brief(boss), icon: iconOf(player, boss) };
    const closed = Trips.closed(player, boss);
    if (closed) return { ...row, off: true, about: closed, order: 2 };
    const { fight, kills, runsOut, reason } = Trips.plan(player, member, boss);
    if (reason) return { ...row, off: true, about: /can't hurt/.test(reason) ? "Can't hurt it with this gear." : reason, order: 1 };
    const lasts = (kills / fight.killsPerHour) * Trips.HOUR;
    return { ...row, about: `${anHour(fight.killsPerHour)} kills an hour`, words: `${colour(COLOR.gold, Roster.shown(boss))}: ${anHour(fight.killsPerHour)} an hour. ${lasts >= Trips.LONGEST ? "Your bank has enough for 24 hours." : `${runsOut} lasts ${hours(lasts)}.`}`, order: 0 };
  });
  return rows.sort((a, b) => a.order - b.order);
}

/** What a list shows is worked out when it opens and after each click, not every refresh. */
function listOf(player, view) {
  view.list ??= LISTS[view.name](player, view);
  return view.list;
}

function sceneOf(player, { width, height } = stateOf(player).size) {
  const { view } = stateOf(player);
  if (view.name === "home") return home(player, width, height);
  if (view.name === "gear") return gear(player, width, height);
  return listScene(player, width, height, listOf(player, view));
}

// ---------------------------------------------------------------- sending it

function draw(player) {
  const st = stateOf(player);
  const out = sceneOf(player);
  st.hits = out.hits;
  const sender = player.getPacketSender();
  const once = (kind, component, value, send) => {
    const key = `${kind}${component}`;
    if (st.sent.get(key) === value) return;
    st.sent.set(key, value);
    send();
  };
  for (const [component, words] of out.texts) once("t", component, words, () => sender.sendString(words, uid(component)));
  for (const [component, rgb] of out.colours) once("c", component, rgb, () => sender.sendInterfaceColour(uid(component), rgb15(rgb)));
  for (const [component, itemId] of out.icons) once("i", component, itemId, () => sender.sendItemOnInterface(uid(component), itemId, 0, 1));
  const places = [...out.places].map(([component, place]) => `${component},${place.join(",")}`).join(";");
  once("g", 0, places, () => sender.sendString(places, uid(C.GEOMETRY)));
  for (let component = C.PANEL; component <= LAST; component++) {
    if (component > C.SCROLLBAR && component < C.FIXED) continue;
    once("s", component, out.shown.has(component), () => sender.sendInterfaceDisplayState(uid(component), !out.shown.has(component)));
  }
}

function open({ player }) {
  if (!Roster.isReal(player)) return false;
  Trips.settle(player);
  const st = stateOf(player);
  Object.assign(st, { view: { name: "home" }, note: null, sent: new Map() });
  player.setInterfaceId(GROUP_ID);
  player.getPacketSender().sendSubInterface(MAIN_MODAL_UID, GROUP_ID, 0, { postScripts: [{ scriptId: 227, args: [uid(C.FRAME), TITLE] }] });
  draw(player);
  return true;
}

/** While it's open, trips and levels move on. */
function refresh(player) {
  if (isOpen(player)) draw(player);
}

function resized({ player, groupId, width, height }) {
  if (groupId !== GROUP_ID || !player) return;
  stateOf(player).size = { width: clamp(Math.round(Number(width) || WIDTH), MIN_WIDTH, 2000), height: clamp(Math.round(Number(height) || HEIGHT), HEIGHT, 2000) };
  refresh(player);
}

function click({ player, buttonId }) {
  if (!isOpen(player)) return false;
  const st = stateOf(player);
  const act = st.hits.get(buttonId & 0xffff);
  if (!act) return true;
  Trips.settle(player);
  st.note = null;
  act();
  if (st.view.list) st.view.list = null;
  draw(player);
  return true;
}

const BUTTONS = Object.values(HITS).flatMap(({ hit, go }) => [...hit, ...go]).map(uid);

function attach(pluginApi) {
  api = pluginApi;
  api.registerCustomInterface(definition());
  api.registerCommand("squad", open, undefined, "Open your Squad: companions who fight bosses with you");
  api.onCustomEvent("squad:open", open);
  api.onCustomEvent("custom-interface:size", resized);
  api.onInterfaceActionButton(BUTTONS, click);
}

module.exports = { attach, open, refresh, GROUP_ID, _test: { C, POOLS, starts, uid, sceneOf, stateOf, show, click, resized, definition, targetOf } };
