/**
 * The perk web's window. In the browser and the app it is a page over the game
 * (web/idle/host/perk-web.js, drawn from data/relics.json): the server only tells it the state and
 * hears what was tapped, through the worker's `__idleWorldPerks` (web/idle/runtime/worker.js).
 * Everywhere else (tests, a plain server) it is a design-kit list: a side, its perks, and one
 * button for the perk tapped. ::perks, ::relics and the hub menu open it.
 *
 *   to the page:   { open, level, points, from, next, left, spent, owned: [id], notes: { id: text }, title, volume, unlocked, refused }
 *   from the page: action "unlock" | "give-back" | "second-self" | "closed", with the perk's id
 */
const Common = require("./Common.Relics");
const Eye = require("./Eye.Relics");
const Pace = require("./Pace.Relics");
const { goldMedals } = require("./Drops.Relics");
const { createKitWindow } = require("../../interface/designKit");
const { celebrate } = require("../../interface/celebrate");

const GROUP_ID = 30091;
/** The gold behind an owned perk, from the league's relic window. */
const GLOW = 6301;
const ROW = { height: 90, icon: 64 };
const secondSelf = () => require("./SecondSelf.Relics");
const SIDES = Common.DATA.sides;
/** Players with the page open. */
const watching = new WeakSet();

const page = () => (typeof globalThis.__idleWorldPerks === "function" ? globalThis.__idleWorldPerks : null);

/** What a perk is doing right now, for the owned ones that change: { perk name: text }. */
function notes(player) {
  const lines = {
    [secondSelf().NAME]: () => secondSelf().statusText(player),
    [Eye.NAME]: () => (Eye.runningText(player) ? `Now: ${Eye.runningText(player)}.` : ""),
    "Trophy Hunter": () => `You have ${goldMedals(player)} gold medals.`,
    "Fresh Start": () => `Now: ${Pace.freshSkill(player) ?? "no skill"}.`,
    "Master's Touch": () => `You have ${Pace.masters(player)} skills at 99.`,
  };
  return Object.fromEntries(Object.entries(lines).filter(([name]) => Common.has(player, name)).map(([name, text]) => [name, text()]).filter(([, text]) => text));
}

/** The game's own sound effect volume (varp 169), 0 to 1, for the unlock's sounds. */
function soundVolume(player) {
  const value = Number(player.getPacketSender()?.getVarp?.(169) ?? NaN);
  return Number.isFinite(value) ? Math.max(0, Math.min(1, value / 100)) : 0.6;
}

function stateOf(player, extra = {}) {
  const level = Common.level(player);
  const last = level >= Common.MAX_LEVEL;
  return {
    open: true,
    level,
    points: Common.earned(player),
    from: Common.pointsFor(level),
    next: last ? null : Common.pointsFor(level + 1),
    left: Common.unspent(player),
    spent: Common.spent(player),
    owned: [...Common.ownedIds(player)],
    notes: Object.fromEntries(Object.entries(notes(player)).map(([name, text]) => [Common.BY_NAME.get(name).id, text])),
    title: Common.legend(player) ? Common.DATA.legendTitle : null,
    volume: soundVolume(player),
    ...extra,
  };
}

/** What the kit list's header says. */
function headerLines(player) {
  const { level, points, from, next, left, owned } = stateOf(player);
  return {
    header: `Level ${level}: ${left} point${left === 1 ? "" : "s"} to spend`,
    right: `${owned.length} / ${Common.PERKS.length} owned`,
    sub: next == null ? "Every level reached" : `Level ${level + 1} at ${Common.fmt(next)} task points: ${Common.fmt(next - points)} more`,
    part: next == null ? 1 : (points - from) / Math.max(1, next - from),
  };
}

function drawPerk(pen, { player, view }, perk) {
  const mine = Common.owned(player).has(perk.name);
  const why = mine ? null : Common.unlockRefusal(player, perk.name);
  pen.card({ height: ROW.height, pad: 8, look: view.perk === perk.name ? "on" : mine ? "done" : why ? "off" : "card", fn: () => { view.perk = perk.name; } }, (c) => {
    const y = Math.floor((c.height - ROW.icon) / 2);
    if (mine) c.sprite(GLOW, -3, y - 5, ROW.icon + 10, ROW.icon + 10);
    c.sprite(perk.icon, 2, y, ROW.icon, ROW.icon, { faint: Boolean(why) });
    const words = c.at(ROW.icon + 16, 2);
    words.line(perk.name, { font: "bold", color: why ? "muted" : "orange", right: mine ? "Owned" : `${perk.size} point${perk.size > 1 ? "s" : ""}`, rightColor: mine ? "lime" : why ? "muted" : "yellow", gap: 5 });
    words.line(`${perk.text}${mine && notes(player)[perk.name] ? ` ${notes(player)[perk.name]}` : ""}`, { color: why ? "muted" : "text", lines: 3, gap: 4 });
  });
}

const WINDOW = createKitWindow({
  groupId: GROUP_ID,
  title: "Perk web",
  desktop: { maxWidth: 640, maxHeight: 640 },
  pools: { view: { card: 60, box: 8, sprite: 44, text: 70, hit: 20, go: 12, item: 0, well: 0, model: 0, shade: 0, over: 0 }, fixed: { item: 0, sprite: 0 } },
  onOpen(player, view) {
    view.side = SIDES[0].key;
    view.perk = null;
  },
  draw(pen, ctx) {
    const { player, view, wide } = ctx;
    const { header, right, sub, part } = headerLines(player);
    pen.card({ pad: 9 }, (c) => {
      c.line(header, { font: "bold", color: "yellow", right, gap: 6 });
      c.progress(part, { words: sub, tone: "gold", height: 18, gap: 0 });
    });
    pen.grid(SIDES, { columns: wide ? 4 : 2, height: 30, gap: 4 }, (cell, side) => {
      const perks = Common.PERKS.filter((perk) => perk.side === side.key);
      const have = perks.filter((perk) => Common.owned(player).has(perk.name)).length;
      cell.panel(0, 0, cell.width, cell.height, side.key === view.side ? "on" : have === perks.length ? "done" : "card");
      cell.text(`${side.name} ${have}/${perks.length}`, 0, 0, cell.width, cell.height, { font: "small", align: "centre", color: side.key === view.side ? "yellow" : "orange" });
      cell.hit(0, 0, cell.width, cell.height, () => ctx.show({ side: side.key, perk: null }), { go: true });
    });
    pen.heading(SIDES.find(({ key }) => key === view.side).line);
    for (const perk of Common.PERKS.filter(({ side }) => side === view.side)) drawPerk(pen, ctx, perk);
  },
  footHeight: 38,
  foot(pen, { player, view }) {
    const { perk } = view;
    const button = (words, fn, options) => pen.button(words, 0, 0, pen.width, 38, fn, options);
    if (!perk) button("Tap a perk", null);
    else if (Common.owned(player).has(perk)) {
      if (perk === secondSelf().NAME) button("Choose activity", () => secondSelf().choose(player), { tone: "primary" });
      else if (Common.canGiveBack(player, perk)) button(`Give ${perk} back`, () => giveBack(player, perk));
      else button("Owned", null);
    } else button(`Unlock ${perk}`, () => unlock(player, perk), { tone: "primary", dim: Common.unlockRefusal(player, perk) !== null });
  },
});

/** Unlocks one perk, or says why not. */
function unlock(player, name) {
  const why = Common.unlock(player, name);
  if (why) {
    player.sendMessage(why);
    return why;
  }
  player.sendMessage(`<col=a35400>Perk unlocked: ${name}. ${Common.BY_NAME.get(name).text}</col>`);
  // The page has its own show; the list window borrows the game's banner.
  if (!watching.has(player)) celebrate(Common.api, player, { title: "Perk unlocked!", text: name });
  return null;
}

function giveBack(player, name) {
  const points = Common.giveBack(player, name);
  if (points > 0) player.sendMessage(`<col=8a6400>${name} given back: ${points} perk point${points > 1 ? "s" : ""} to spend.</col>`);
}

function open({ player }) {
  if (!Common.isRealPlayer(player)) return true;
  Common.begin(player);
  if (page()) {
    watching.add(player);
    page()(stateOf(player));
  } else WINDOW.open(player);
  return true;
}

/** Something tapped on the page. */
function fromPage(player, { action, id } = {}) {
  if (!Common.isRealPlayer(player) || !watching.has(player)) return;
  const perk = Common.BY_ID.get(Number(id));
  if (action === "closed") {
    watching.delete(player);
  } else if (action === "second-self") {
    watching.delete(player);
    page()?.({ open: false });
    if (Common.has(player, secondSelf().NAME)) secondSelf().choose(player);
  } else if (action === "unlock" && perk) {
    const why = unlock(player, perk.name);
    page()?.(stateOf(player, why ? { refused: { id: perk.id, why } } : { unlocked: perk.id }));
  } else if (action === "give-back" && perk) {
    giveBack(player, perk.name);
    page()?.(stateOf(player));
  }
}

/** Points earned, or a perk's note changed: whatever is open shows it. */
function changed({ player }) {
  if (!player) return;
  if (watching.has(player)) page()?.(stateOf(player));
  else WINDOW.redraw(player);
}

function attach(api) {
  WINDOW.attach(api);
  api.registerCommand("relics", open, undefined, "Open your perk web");
  api.registerCommand("perks", open, undefined, "Open your perk web");
  api.onCustomEvent("relics:open", open);
  api.onCustomEvent("tasks:points-changed", changed);
  api.onCustomEvent("relics:redraw", changed);
  api.onCustomEvent("relics:unlocked", ({ player }) => WINDOW.redraw(player));
  api.onCustomEvent("relics:given-back", ({ player }) => WINDOW.redraw(player));
  api.onPlayerLogout(({ player }) => { if (watching.delete(player)) page()?.({ open: false }); });
  if (typeof globalThis.__idleWorldPerks === "function") (globalThis.__idleWorldHooks ??= {}).perks = fromPage;
}

module.exports = { attach, open, WINDOW, headerLines, stateOf, fromPage, unlock };
