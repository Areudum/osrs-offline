/**
 * A window of goals in the design kit's look (designKit.js): tabs, then a card per goal with its
 * picture, name, a line about it, a bar when there is progress to show, its rewards and an optional
 * button (Claim, Go). A footer button and a summary line sit under the cards; a long list has pages.
 * Rested bounties, bonuses, pet perks, collection log rewards and the Slayer teleporter share it:
 * createProgressWindow(groupId, options) builds one window.
 *
 * options { title, tabs: [label], footer: "Check now" | null,
 *           rows(player, tab) -> [{ name, about, have, need, done, barText?, rewards: [[itemId, amount]], button }],
 *           summary(player, tab) -> string,
 *           onButton(player, tab, index) -> void, onFooter(player, tab) -> void }
 *
 * A row's first reward is its picture; any more stand at its right. A bar shows only for a goal with
 * steps (need above 1); a yes or no goal shows its `barText` (or "Done" / "Not yet") as a word.
 */
const { createKitWindow, fmt } = require("./designKit");

/** Rows a page holds; the page scrolls when they don't fit. */
const PER_PAGE = 20;
const REWARDS = 3;
const SLOT = { width: 44, height: 40 };
const MODAL_HEIGHT_ATTRIBUTE = "phone:modal-height";
const windows = new Set();

/** Source strings use "  -  " between facts; the cards read better with commas. */
const plainLine = (words) => String(words ?? "").replace(/\s{2,}-\s{2,}/g, ", ");

function drawRow(pen, entry, press) {
  const rewards = (entry.rewards ?? []).slice(0, REWARDS);
  const steps = entry.need > 1;
  const need = Math.max(1, entry.need);
  const have = Math.min(need, Math.max(0, entry.have));
  const state = entry.barText ?? (steps ? (entry.done ? "Complete" : `${fmt(have)} / ${fmt(need)}`) : entry.done ? "Done" : "Not yet");
  pen.card({ look: entry.done ? "done" : "card", pad: 8 }, (c) => {
    const top = c.y;
    const right = (entry.button ? 72 : 0) + (rewards.length > 1 ? rewards.length * 40 + 4 : 0);
    const left = rewards.length === 1 ? SLOT.width + 10 : 0;
    if (left) c.slot(0, top, SLOT.width, SLOT.height, { item: rewards[0][0], amount: rewards[0][1] });
    if (rewards.length > 1) rewards.forEach(([itemId, amount], index) => c.item(itemId, c.width - right + 4 + index * 40, top + 4, { amount }));
    if (entry.button) c.button(entry.button, c.width - 66, top + 2, 66, 36, press, { tone: entry.done || steps ? "primary" : "normal" });
    const words = c.at(left, top, c.width - left - right);
    const wordy = state.length > 22;
    words.line(entry.name, { font: "bold", color: "orange", right: wordy || steps ? null : state, rightColor: entry.done ? "lime" : "muted", lines: 2, gap: 4 });
    if (steps) words.progress(entry.done ? 1 : have / need, { words: state, height: 15 });
    if (entry.about) words.line(plainLine(entry.about), { color: "muted", lines: 3 });
    if (wordy && !steps) words.line(state, { color: entry.done ? "lime" : "yellow", lines: 2 });
    c.y = Math.max(top + words.y, top + (left || right ? SLOT.height : 0));
  });
}

function createProgressWindow(groupId, options) {
  const stateOf = (player) => {
    const { view } = kit.stateOf(player);
    view.tab ??= 0;
    view.page ??= 0;
    return view;
  };
  const pagesOf = (list) => Math.max(1, Math.ceil(list.length / PER_PAGE));
  const listOf = (player, ctx) => (ctx.list ??= options.rows(player, stateOf(player).tab));

  const kit = createKitWindow({
    groupId,
    title: (player) => (typeof options.title === "function" ? options.title(player) : options.title),
    desktop: { maxWidth: 560, maxHeight: 620 },
    pools: { view: { card: PER_PAGE * 2, well: 0, model: 0, shade: 0, sprite: 0, over: 0, go: 0, box: PER_PAGE * 7, item: PER_PAGE * REWARDS, text: PER_PAGE * 5, hit: PER_PAGE }, fixed: { item: 0, sprite: 0 } },
    // One tab says nothing the title doesn't.
    tabs: () => (options.tabs.length > 1 ? options.tabs.map((label, key) => ({ key, label })) : null),
    onTab: (player, key, ctx) => ctx.show({ tab: key, page: 0 }),
    draw(pen, ctx) {
      const view = stateOf(ctx.player);
      const list = listOf(ctx.player, ctx);
      view.page = Math.max(0, Math.min(view.page, pagesOf(list) - 1));
      const from = view.page * PER_PAGE;
      if (!list.length) pen.empty("Nothing here yet.");
      list.slice(from, from + PER_PAGE).forEach((entry, index) => drawRow(pen, entry, () => options.onButton?.(ctx.player, view.tab, from + index)));
    },
    footHeight: 36,
    foot(pen, ctx) {
      const { player } = ctx;
      const view = stateOf(player);
      const pages = pagesOf(listOf(player, ctx));
      const used = pen.pager(view.page, pages, (page) => { view.page = page; });
      const right = pen.width - (used ? used + 8 : 0);
      let left = 0;
      if (options.footer) {
        left = Math.min(130, right);
        pen.button(options.footer, 0, 0, left, 36, () => options.onFooter?.(player, view.tab), { tone: options.footerTone ?? "normal" });
        left += 10;
      }
      const said = plainLine(options.summary?.(player, view.tab));
      if (said && right - left > 60) pen.text(said, left, 0, right - left, 36, { color: "muted", lines: 2 });
    },
  });

  const window = {
    groupId, PER_PAGE, kit, stateOf,
    perPage: () => PER_PAGE,
    isOpen: kit.isOpen,
    draw: kit.redraw,
    attach: kit.attach,
    open(player, tab = null) {
      const before = kit.stateOf(player).view;
      return kit.open(player, Number.isInteger(tab) ? { tab, page: 0 } : { tab: before.tab ?? 0, page: before.page ?? 0 });
    },
  };
  windows.add(window);
  return window;
}

/** The window height a player's client reports (PhoneLayout.plugin.js), for windows that lay out by it. */
function setModalHeight(player, height) {
  const value = Math.max(334, Math.min(900, Math.round(Number(height) || 334)));
  if (player.getAttribute?.(MODAL_HEIGHT_ATTRIBUTE) === value) return false;
  player.setAttribute?.(MODAL_HEIGHT_ATTRIBUTE, value);
  for (const window of windows) if (window.isOpen(player)) window.draw(player);
  return true;
}

module.exports = { setModalHeight, MODAL_HEIGHT_ATTRIBUTE, createProgressWindow, drawRow };
