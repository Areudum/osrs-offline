/**
 * The Tasks window (design kit): ::tasks and the hub menu open it. How far you are and what you can
 * spend on top, a tab per type, a line of tiers and one of what to show (to do, done, all) with a
 * search, then the tasks in pages, each with its tier's mark, its points and its reward.
 */
const Common = require("./Common.Tasks");
const Catalog = require("./Catalog.Tasks");
const Ledger = require("./Ledger.Tasks");
const { createKitWindow } = require("../../interface/designKit");

const GROUP_ID = 30095;
/** The cache's task tier marks (enum 2674), Easy..Master. */
const TIER_ICONS = [2317, 2318, 2319, 2320, 3739];
const TYPES = ["All", ...Object.values(Common.DATA.categoryNames)];
const TIERS = ["All", ...Common.DATA.tiers.map(({ name }) => name)];
const SHOWN = ["All", "To do", "Done"];
const ROW = { height: 50, gap: 4 };

/** The tier (1-5) a task is shown under: combat achievements have six of their own. */
function tierOf(task) {
  const { listTiers, icons } = Common.DATA.combat;
  return listTiers.includes(task.tier) ? icons[listTiers.indexOf(task.tier)] : task.tier;
}

/** The saved filters: { type, tier, completed (0 all, 1 to do, 2 done) }. */
function filtersOf(player) {
  const saved = player.getAttribute(Common.FILTERS_ATTRIBUTE);
  const value = saved && typeof saved === "object" && !Array.isArray(saved) ? saved : {};
  const pick = (key, count) => (Number.isInteger(value[key]) && value[key] >= 0 && value[key] < count ? value[key] : 0);
  return { type: pick("type", TYPES.length), tier: pick("tier", TIERS.length), completed: pick("completed", SHOWN.length) };
}

function setFilter(player, change) {
  player.setAttribute(Common.FILTERS_ATTRIBUTE, { ...filtersOf(player), ...change });
}

/** The tasks the filters and the search leave, in the catalogue's order: { list, done, total } of the type. */
function listFor(player, query = "") {
  const { type, tier, completed } = filtersOf(player);
  const done = Ledger.completed(player);
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  const ofType = Catalog.tasks(player).filter((task) => type === 0 || task.category === type);
  const list = ofType.filter((task) => (tier === 0 || tierOf(task) === tier)
    && (completed === 0 || done.has(task.id) === (completed === 2))
    && words.every((word) => `${task.name} ${task.description}`.toLowerCase().includes(word)));
  return { list, done, total: ofType.length, complete: ofType.filter((task) => done.has(task.id)).length };
}

const spendable = (player) => Math.max(0, Math.floor(Number(Common.ask("relics:unspent", { player, points: 0 }).points) || 0));

function chips(pen, words, picked, pick, { height = 28 } = {}) {
  pen.grid(words, { columns: words.length, height, gap: 4 }, (cell, word, index) => {
    const on = index === picked;
    cell.panel(0, 0, cell.width, height, on ? "on" : "card");
    cell.text(word, 2, 0, cell.width - 4, height, { align: "centre", color: on ? "yellow" : "muted", cut: true });
    cell.hit(0, 0, cell.width, height, () => pick(index), { go: true });
  });
}

function drawTask(cell, task, done) {
  const tier = tierOf(task);
  const [reward] = Ledger.rewardsOf(task);
  cell.panel(0, 0, cell.width, cell.height, done ? "done" : "card");
  cell.sprite(TIER_ICONS[tier - 1], 8, 14, 22, 22);
  const right = reward ? 96 : 54;
  cell.text(task.name, 40, 4, cell.width - 44 - right, 16, { font: "bold", color: "orange", cut: true });
  cell.text(task.description, 40, 21, cell.width - 44 - right, 26, { font: "small", color: "muted", lines: 2, valign: "top" });
  cell.text(done ? "Done" : `+${Common.fmt(task.points)}`, cell.width - right, 0, right - (reward ? 48 : 8), cell.height, { align: "right", color: done ? "lime" : "yellow" });
  if (reward) cell.item(reward[0], cell.width - 42, 9, { amount: reward[1], faint: done });
}

const WINDOW = createKitWindow({
  groupId: GROUP_ID,
  title: "Tasks",
  desktop: { maxWidth: 640, maxHeight: 640 },
  pools: { view: { card: 60, box: 6, sprite: 16, item: 16, text: 80, go: 12, hit: 2, well: 0, model: 0, shade: 0, over: 0 }, fixed: { box: 36, text: 24, item: 0, sprite: 4 } },
  tabs: () => TYPES.map((label, key) => ({ key, label })),
  onTab(player, key, ctx) {
    setFilter(player, { type: key });
    ctx.show({ ...ctx.view, tab: key, page: 0 });
  },
  onOpen(player, view) { view.tab = filtersOf(player).type; },
  draw(pen, ctx) {
    const { player, view } = ctx;
    const { tier, completed } = filtersOf(player);
    const { list, done, total, complete } = (ctx.tasks ??= listFor(player, view.query));
    const set = (change) => { setFilter(player, change); view.page = 0; };
    pen.progress(total ? complete / total : 0, { height: 20, gap: 6, words: `${Common.fmt(complete)} of ${Common.fmt(total)} done` });
    chips(pen, TIERS, tier, (index) => set({ tier: index }));
    pen.grid(["shown", "search"], { columns: 2, height: 28, gap: 4 }, (cell, part) => {
      if (part === "shown") chips(cell, SHOWN, completed, (index) => set({ completed: index }));
      else if (view.query) cell.button(`Clear "${view.query}"`, 0, 0, cell.width, 28, () => { view.query = ""; view.page = 0; }, { font: "body", go: true });
      else cell.button("Search", 0, 0, cell.width, 28, () => search(player, view), { font: "body" });
    });
    pen.space(2);
    if (!list.length) pen.empty(view.query ? `Nothing matches "${view.query}".` : completed === 2 ? "None done yet." : "Nothing left here. Well done!");
    pen.pages(list, view, { columns: ctx.wide && ctx.room < 420 ? 2 : 1, ...ROW, most: 14 }, (cell, task) => drawTask(cell, task, done.has(task.id)));
  },
  footHeight: 38,
  foot(pen, { player, view }) {
    const used = pen.pager(view.page ?? 0, view.pages ?? 1, (page) => { view.page = page; });
    const points = spendable(player);
    const wide = pen.width - (used ? used + 8 : 0);
    pen.button(points > 0 ? `Spend ${Common.fmt(points)} perk point${points === 1 ? "" : "s"}` : "Perk web", 0, 0, wide, 38, () => {
      WINDOW.close(player);
      Common.api.emitCustomEvent("relics:open", { player });
    }, { tone: points > 0 ? "primary" : "normal" });
  },
});

/** Asks for words in the chat box (behind the window on a phone, so it closes) and opens again on them. */
function search(player, view) {
  WINDOW.close(player);
  player.setEnteredSyntaxAction({ execute: (text) => WINDOW.open(player, { ...view, query: String(text ?? "").replace(/[^\w' -]/g, "").trim().slice(0, 24), page: 0 }) });
  player.getPacketSender().sendEnterInputPrompt("Search tasks for:");
}

function open({ player }) {
  if (!Common.isRealPlayer(player)) return true;
  Ledger.check(player);
  WINDOW.open(player);
  return true;
}

function attach(api) {
  WINDOW.attach(api);
  api.persistAttribute(Common.FILTERS_ATTRIBUTE, {});
  api.registerCommand("tasks", open, undefined, "Open your tasks");
  api.onCustomEvent("tasks:open", open);
  // A task paid while the window is open shows it at once.
  api.onCustomEvent("tasks:points-changed", ({ player }) => WINDOW.redraw(player));
}

module.exports = { attach, open, WINDOW, listFor };
