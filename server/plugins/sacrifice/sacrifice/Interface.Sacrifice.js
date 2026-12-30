/**
 * The Sacrifice window (custom, design kit). Altar rank, the way to the next one and your favour on
 * top, then five tabs.
 * - Altar: the items in your inventory the altar takes; tap one (or use it on the altar druid) to see
 *   what it's worth, then Offer, Offer all or Auto-offer. Offering plays the altar's flame burst and
 *   counts the favour up.
 * - Boons: a page per rank group (open or locked), a card per boon: Buy, Refund (once a week), and
 *   Choose for the patron boons.
 * - Auto-offer: the ticked items (idle drops of them go straight to the altar).
 * - Tray: swept items and the hours before they burn, with Take back.
 * - Souls: your souls per boss; tap a boss for its soul shop.
 */
const { createKitWindow } = require("../../interface/designKit");
const Favour = require("./Favour.Sacrifice");
const Hunt = require("./Hunt.Sacrifice");
const Souls = require("./Souls.Sacrifice");

const GROUP_ID = 30043;
const TABS = ["Altar", "Boons", "Auto-offer", "Tray", "Souls"];
const TAB = { ALTAR: 0, BOONS: 1, AUTO: 2, TRAY: 3, SOULS: 4 };
const GROUPS = Favour.DATA.groups;
const TRAY_MS = 24 * 3_600_000;
const PATRON_SLOT = { "patron-boss": 0, "second-patron": 1 };

let api;
let core;
let ghostRaid = null;
const fmt = Favour.fmt;
const hours = (ms) => (ms >= 3_600_000 ? `${Math.ceil(ms / 3_600_000)}h` : `${Math.max(1, Math.ceil(ms / 60_000))}m`);
const plural = (count, word) => `${fmt(count)} ${word}${count === 1 ? "" : "s"}`;

function drawRank(pen, player) {
  const next = Favour.nextRankAt(player);
  const lifetime = Favour.lifetime(player);
  pen.line(`Altar rank ${Favour.rank(player)}`, { font: "bold", color: "orange", right: `${fmt(Favour.balance(player))} favour`, rightColor: "yellow", rightFont: "bold", gap: 4 });
  pen.progress(next === null ? 1 : lifetime / next, { height: 18, gap: 8, words: next === null ? `${fmt(lifetime)} offered in all` : `${fmt(lifetime)} of ${fmt(next)} to rank ${Favour.rank(player) + 1}` });
}

/** An item's card: its picture, a name and a line under it, and a button on the right. */
function drawItem(cell, { itemId, amount = 1, name, note, noteColor = "muted", button, wide = 84, onPress, tone = "normal", dim = false }) {
  cell.panel(0, 0, cell.width, cell.height);
  cell.item(itemId, 8, (cell.height - 32) / 2, { amount });
  const words = cell.width - 60 - wide;
  cell.text(name, 50, cell.height / 2 - 18, words, 18, { font: "bold", color: "orange", cut: true });
  cell.text(note, 50, cell.height / 2 + 1, words, 15, { font: "small", color: noteColor });
  cell.button(button, cell.width - wide - 7, (cell.height - 34) / 2, wide, 34, onPress, { font: "body", tone, dim });
}

// ---------------------------------------------------------------- Altar tab

function currentOffer(player) {
  const { offer } = WINDOW.stateOf(player).view;
  if (!offer) return null;
  const item = player.getInventory().getItems()[offer.slot];
  return item && item.getId() === offer.id ? { slot: offer.slot, id: offer.id, amount: item.getAmount() } : null;
}

function drawAltar(pen, { player, view }) {
  const offer = currentOffer(player);
  const stacks = Favour.inventoryOffer(player);
  pen.card({ height: 86 }, (c) => {
    c.slot(0, 0, 66, 66, { item: offer?.id ?? null, amount: offer?.amount });
    const x = 78;
    const wide = c.width - x;
    if (view.gained) {
      c.text(`+${fmt(view.gained)} favour`, x, 0, wide, 66, { font: "bold", color: "yellow" });
    } else if (!offer) {
      c.text("Pick an item", x, 2, wide, 18, { font: "bold", color: "orange" });
      c.text("The altar takes gear and unique drops worth 50k or more: 1 favour for every 1,000 coins.", x, 24, wide, 42, { font: "small", color: "muted", lines: 3, valign: "top" });
    } else {
      const why = Favour.refusal(offer.id);
      c.text(Favour.nameOf(offer.id), x, 2, wide, 18, { font: "bold", color: "orange" });
      if (why) c.text(why, x, 24, wide, 42, { font: "small", color: "red", lines: 3, valign: "top" });
      else {
        const worth = Favour.favourFor(player, offer.id, offer.amount);
        const notes = [worth.first ? "First offering: +50%" : `Offered before: ${fmt(Favour.offeredCount(player, offer.id))}`, worth.bulked ? "Bulk Rites: +20%" : null].filter(Boolean);
        c.text(`${fmt(worth.total)} favour`, x, 24, wide, 18, { font: "bold", color: "yellow" });
        c.text(notes.join("   "), x, 46, wide, 16, { font: "small", color: "lime" });
      }
    }
  });
  const total = stacks.reduce((sum, stack) => sum + stack.favour, 0);
  pen.heading("In your inventory", stacks.length ? `${fmt(total)} favour in all` : null);
  if (!stacks.length) pen.empty("Nothing here is fit for the altar.");
  pen.grid(stacks.slice(0, 28), { minWidth: 60, maxColumns: 7, height: 52, gap: 6 }, (cell, stack) => {
    cell.slot(0, 0, cell.width, cell.height, { item: stack.id, amount: stack.amount, on: offer?.slot === stack.slot, fn: () => { view.offer = { slot: stack.slot, id: stack.id }; view.gained = 0; } });
  });
}

function footAltar(pen, player) {
  const offer = currentOffer(player);
  const ready = Boolean(offer) && !Favour.refusal(offer.id);
  const ticked = offer && Favour.autoOfferList(player).includes(Favour.baseIdOf(offer.id));
  pen.buttons([
    { words: "Offer", fn: ready ? () => clickOffer(player) : null, tone: "primary" },
    { words: "Offer all", fn: Favour.inventoryOffer(player).length ? () => clickOfferAll(player) : null },
    { words: ticked ? "Stop auto-offer" : "Auto-offer", fn: ready ? () => toggleAuto(player, offer.id) : null },
  ]);
}

/** The flame burst and the favour counting up, a tick at a time. */
function celebrate(player, gained) {
  const seq = core.CacheDefinitions.getSeqId?.("human_bone_sacrifice");
  const flame = core.CacheDefinitions.getSpotanimId?.("poh_bone_sacrifice");
  if (Number.isInteger(seq)) player.performAnimation(new core.Animation(seq));
  if (Number.isInteger(flame)) player.performGraphic(new core.Graphic(flame));
  const steps = 6;
  let step = 0;
  const { view } = WINDOW.stateOf(player);
  const task = new core.Task(1, player.getIndex(), false);
  task.execute = () => {
    step += 1;
    if (!WINDOW.isOpen(player) || step > steps) {
      task.stop();
      return;
    }
    view.gained = Math.round((gained * step) / steps);
    WINDOW.redraw(player);
  };
  api.getTaskManager().submit(task);
}

function offer(player, stacks) {
  if (!stacks.length) {
    player.sendMessage("There's nothing the altar would take.");
    return;
  }
  const result = Favour.offerFromInventory(player, stacks);
  WINDOW.stateOf(player).view.offer = null;
  WINDOW.redraw(player);
  if (result.favour > 0) celebrate(player, result.favour);
}

function clickOffer(player) {
  const picked = currentOffer(player);
  if (picked) offer(player, Favour.inventoryOffer(player).filter((stack) => stack.slot === picked.slot));
}

function clickOfferAll(player) {
  const stacks = Favour.inventoryOffer(player);
  const total = stacks.reduce((sum, stack) => sum + stack.favour, 0);
  api.sendMultiChatboxPrompt(player, `Offer ${plural(stacks.length, "item")} for ${fmt(total)} favour?`,
    "Yes, offer them.", () => { open(player, TAB.ALTAR); offer(player, Favour.inventoryOffer(player)); },
    "No.", () => open(player, TAB.ALTAR));
}

function toggleAuto(player, itemId) {
  const why = Favour.toggleAutoOffer(player, itemId);
  player.sendMessage(why ?? (Favour.autoOfferList(player).includes(Favour.baseIdOf(itemId))
    ? `${Favour.nameOf(itemId)} is on your auto-offer list: idle drops of it go straight to the altar.`
    : `${Favour.nameOf(itemId)} is off your auto-offer list.`));
}

// ---------------------------------------------------------------- Boons tab

/** A boon as the window shows it: { boon, at, max, state, cost, sub, extra: Choose | Start | null }. */
function boonRow(player, boon) {
  const at = Favour.level(player, boon.key);
  const max = boon.levels;
  const slot = PATRON_SLOT[boon.key];
  let sub = boon.short;
  if (slot !== undefined && at > 0) sub = Hunt.patrons(player)[slot] ? `Patron: ${Hunt.patrons(player)[slot]}.` : "No patron yet.";
  if (boon.key === "bounty-hunter" && at > 0) sub = "Four weekly bounties a week. The Grand chest needs all four.";
  if (boon.key === "ghost-raid" && at > 0) sub = ghostRaid?.readyLine?.(player) ?? sub;
  return {
    boon, at, max, sub, cost: !boon.free && at < max ? boon.costs[at] : null,
    extra: at > 0 && slot !== undefined ? "Choose" : at > 0 && boon.key === "ghost-raid" ? "Start" : null,
  };
}

const boonRows = (player, group) => Favour.BOONS.filter((boon) => boon.rank === GROUPS[group].rank).map((boon) => boonRow(player, boon));

function drawBoons(pen, { player, view }) {
  const rank = Favour.rank(player);
  view.group ??= Math.max(0, GROUPS.filter((group) => rank >= group.rank).length - 1);
  pen.grid(GROUPS, { columns: GROUPS.length, height: 30, gap: 4 }, (cell, group, index) => {
    const on = index === view.group;
    cell.panel(0, 0, cell.width, cell.height, on ? "on" : "card");
    cell.text(`Rank ${group.rank}`, 4, 0, cell.width - 8, cell.height, { align: "centre", color: rank >= group.rank ? "text" : "muted" });
    cell.hit(0, 0, cell.width, cell.height, () => { view.group = index; }, { go: true });
  });
  const group = GROUPS[view.group];
  const open = rank >= group.rank;
  pen.heading(group.name, open ? "Open" : `Opens at ${group.about}`, { rightColor: open ? "lime" : "red" });
  pen.grid(boonRows(player, view.group), { columns: 1, height: 70, gap: 5 }, (cell, row) => {
    const { boon, at, max } = row;
    cell.panel(0, 0, cell.width, cell.height, at > 0 ? "done" : "card");
    cell.item(boon.icon, 9, 19, { faint: !open });
    const right = 92;
    const wide = cell.width - 54 - right - 14;
    cell.text(max > 1 ? `${boon.name}  ${at} / ${max}` : boon.name, 54, 6, wide, 18, { font: "bold", color: open ? "orange" : "muted" });
    cell.text(row.sub, 54, 26, wide, 40, { font: "small", color: open ? "text" : "muted", lines: 3, valign: "top" });
    const buttons = [];
    if (row.extra) buttons.push([row.extra, () => (row.extra === "Choose" ? choosePatron(player, PATRON_SLOT[boon.key]) : startRaid(player)), "primary"]);
    if (row.cost !== null) buttons.push([`${fmt(row.cost)}`, () => buy(player, boon), "primary", !open || Favour.balance(player) < row.cost]);
    if (!boon.free && at > 0) buttons.push(["Refund", () => refund(player, boon), "normal", Boolean(Favour.refundReadyAt(player))]);
    const left = cell.width - right - 7;
    if (!buttons.length) cell.text(at > 0 ? "Open" : "Free", left, 0, right, cell.height, { align: "centre", color: at > 0 ? "lime" : "muted" });
    const height = buttons.length > 1 ? 27 : 36;
    // Three only when a patron boon has levels left, which none has.
    buttons.slice(0, 2).forEach(([words, fn, tone, dim], index) => cell.button(words, left, buttons.length > 1 ? 6 + index * 31 : 17, right, height, fn, { tone, dim, font: "body" }));
  });
  const ready = Favour.refundReadyAt(player);
  pen.line(ready ? `Next refund in ${hours(ready - Date.now())}.` : "You can refund one boon a week.", { font: "small", color: "muted", align: "centre" });
}

function buy(player, boon) {
  const why = Favour.buy(player, boon.key);
  player.sendMessage(why ?? `<col=a35400>You gain the boon ${boon.name}${boon.levels > 1 ? ` (level ${Favour.level(player, boon.key)})` : ""}.</col>`);
}

function refund(player, boon) {
  api.sendMultiChatboxPrompt(player, `Refund ${boon.name} for ${fmt(Favour.spentOn(player, boon.key))} favour? (once a week)`,
    "Yes, refund it.", () => { const why = Favour.refund(player, boon.key); if (why) player.sendMessage(why); open(player); },
    "No.", () => open(player));
}

function startRaid(player) {
  WINDOW.close(player);
  api.emitCustomEvent("sacrifice:ghost-raid", { player });
}

// ---------------------------------------------------------------- Auto-offer, Tray and Souls tabs

const LIST = { minWidth: 300, height: 48, gap: 5, most: 20 };

function drawAuto(pen, { player, view }) {
  const list = Favour.autoOfferList(player);
  const slots = Favour.autoOfferSlots(player);
  pen.line("Idle drops of these go straight to the altar.", { color: "muted", right: `${list.length} / ${slots}`, gap: 6 });
  if (!list.length) pen.empty("Pick an item on the Altar tab, then tap Auto-offer.");
  pen.pages(list, view, LIST, (cell, itemId) => drawItem(cell, {
    itemId, name: Favour.nameOf(itemId), note: `${fmt(Favour.geValue(itemId) / Favour.DATA.coinsPerFavour)} favour each`,
    button: "Remove", onPress: () => { Favour.toggleAutoOffer(player, itemId); },
  }));
}

function drawTray(pen, { player, view }) {
  const now = Date.now();
  const list = Favour.tray(player).map((entry, index) => ({ entry, index }));
  pen.line(Favour.has(player, "sweep") ? "Swept drops wait here a day, then burn for favour." : "The Sweep boon (rank 1) puts cheap gear drops here.", { color: "muted", lines: 2, gap: 6 });
  if (!list.length) pen.empty("The tray is empty.");
  pen.pages(list, view, { ...LIST, height: 58 }, (cell, { entry, index }) => {
    const left = Favour.trayLeftMs(entry, now);
    cell.panel(0, 0, cell.width, cell.height);
    cell.item(entry.id, 8, 13, { amount: entry.amount });
    const wide = cell.width - 146;
    cell.text(Favour.nameOf(entry.id), 50, 4, wide, 18, { font: "bold", color: "orange", cut: true });
    cell.text(`${fmt(Favour.favourFor(player, entry.id, entry.amount).total)} favour`, 50, 21, wide, 14, { font: "small", color: "yellow" });
    cell.bar(50, 38, wide, 14, left / TRAY_MS, { tone: "gold", words: `Burns in ${hours(left)}` });
    cell.button("Take back", cell.width - 91, 12, 84, 34, () => { const why = Favour.takeFromTray(player, index); if (why) player.sendMessage(why); }, { font: "body" });
  });
}

function drawSouls(pen, ctx) {
  const { player, view } = ctx;
  const souls = Souls.souls(player);
  const entry = view.boss ? souls[view.boss] : null;
  if (entry) {
    pen.card({ height: 92, pad: 6 }, (c) => {
      c.npc(entry.npcId, 0, 0, 96, 80);
      c.text(view.boss, 108, 8, c.width - 200, 20, { font: "bold", color: "orange" });
      c.text(plural(entry.count, "soul"), 108, 30, c.width - 200, 18, { font: "bold", color: "yellow" });
      c.text("What you buy goes to your bank.", 108, 52, c.width - 112, 16, { font: "small", color: "muted" });
      c.button("Back", c.width - 80, 4, 76, 34, () => ctx.show({ tab: TAB.SOULS, page: 0 }), { go: true, font: "body" });
    });
    pen.pages(Souls.shopOf(entry.npcId), view, LIST, (cell, item) => drawItem(cell, {
      itemId: item.itemId, name: item.name, note: `1/${fmt(item.outOf)} drop`, button: plural(item.price, "soul"), wide: 96,
      tone: "primary", dim: entry.count < item.price, onPress: () => { const why = Souls.buy(player, view.boss, item.itemId); if (why) player.sendMessage(why); },
    }));
    return;
  }
  const bosses = Object.entries(souls);
  const has = Favour.has(player, "soul-harvest");
  if (!bosses.length) pen.empty(has ? "Kill a boss to harvest its souls." : "The Soul Harvest boon (rank 20) gives souls for boss kills. Spend them on that boss's uniques.");
  else pen.line("Tap a boss to spend its souls.", { color: "muted", gap: 6 });
  pen.pages(bosses, view, { minWidth: 150, height: 138, gap: 6, most: 12 }, (cell, [name, { npcId, count }]) => {
    cell.panel(0, 0, cell.width, cell.height);
    cell.npc(npcId, 5, 5, cell.width - 10, 90);
    cell.text(name, 6, 97, cell.width - 12, 18, { font: "bold", color: "orange", align: "centre", cut: true });
    cell.text(plural(count, "soul"), 6, 116, cell.width - 12, 16, { color: "yellow", align: "centre" });
    cell.hit(0, 0, cell.width, cell.height, () => ctx.show({ tab: TAB.SOULS, boss: name, page: 0 }), { go: true });
  });
}

const DRAW = [drawAltar, drawBoons, drawAuto, drawTray, drawSouls];

const WINDOW = createKitWindow({
  groupId: GROUP_ID,
  title: "Sacrifice",
  desktop: { maxWidth: 600, maxHeight: 600 },
  pools: { view: { card: 48, box: 90, sprite: 4, item: 32, text: 80, hit: 40, go: 14, well: 12, model: 12, shade: 0, over: 0 }, fixed: { item: 0 } },
  tabs: () => TABS.map((label, key) => ({ key, label })),
  onOpen(player, view) { view.tab ??= TAB.ALTAR; },
  draw(pen, ctx) {
    drawRank(pen, ctx.player);
    (DRAW[ctx.view.tab] ?? drawAltar)(pen, ctx);
  },
  footHeight: (player, { view }) => (!view.tab || (view.tab > TAB.BOONS && (view.pages ?? 1) > 1) ? 38 : 0),
  foot(pen, { player, view }) {
    if (!view.tab) footAltar(pen, player);
    else pen.pager(view.page ?? 0, view.pages ?? 1, (page) => { view.page = page; });
  },
});

/** Opens the window, on the tab it was left on unless told. */
function open(player, tab = null, more = {}) {
  Favour.burnTray(player);
  const last = WINDOW.stateOf(player).view;
  WINDOW.open(player, tab === null ? { tab: last.tab, group: last.group } : { tab, ...more });
}

// ---------------------------------------------------------------- Patron choice

/** The bosses (and raids) of the collection log, to pick a patron from. */
function bossNames() {
  const request = { categories: [] };
  api.emitCustomEvent("collection-log:all-categories", request);
  return (request.categories ?? []).filter((category) => category.tab === "Bosses" || category.tab === "Raids").map((category) => category.name);
}

function choosePatron(player, slot, page = 0) {
  const names = bossNames();
  const current = Hunt.patrons(player)[slot];
  const per = 4;
  const pages = Math.max(1, Math.ceil(names.length / per));
  const shown = names.slice(page * per, page * per + per);
  const options = [];
  for (const name of shown) {
    options.push(current ? `${name} (${Hunt.switchCost(name) / 1e6}M coins)` : name, () => {
      const why = Hunt.setPatron(player, slot, name);
      player.sendMessage(why ?? `<col=a35400>${name} is now your patron boss.</col>`);
      open(player, TAB.BOONS, { group: GROUPS.findIndex((group) => group.rank === Favour.boon(slot === 0 ? "patron-boss" : "second-patron").rank) });
    });
  }
  options.push(pages > 1 ? "More..." : "Cancel", () => (pages > 1 ? choosePatron(player, slot, (page + 1) % pages) : open(player)));
  const ready = Hunt.patronReadyAt(player);
  const title = current ? `Change patron${ready ? ` (in ${hours(ready - Date.now())})` : ""}` : "Choose your patron boss";
  api.sendMultiChatboxPrompt(player, title, ...options);
}

/** "sacrifice:item-on" { player, slot, itemId }: an item used on the altar druid is picked. */
function itemOn({ player, slot, itemId }) {
  const item = player.getInventory().getItems()[slot];
  open(player, TAB.ALTAR, { offer: item && item.getId() === itemId ? { slot, id: itemId } : null });
}

function openCommand({ player }) {
  open(player);
  return true;
}

function attach(pluginApi, ghost) {
  api = pluginApi;
  core = pluginApi.core;
  ghostRaid = ghost ?? null;
  WINDOW.attach(pluginApi);
  pluginApi.registerCommand("sacrifice", openCommand, undefined, "Open the Sacrifice window");
  pluginApi.onCustomEvent("sacrifice:open", openCommand);
  pluginApi.onCustomEvent("sacrifice:item-on", itemOn);
}

module.exports = { attach, GROUP_ID, WINDOW, open, _test: { boonRows, bossNames } };
