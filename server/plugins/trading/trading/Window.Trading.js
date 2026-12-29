"use strict";
/**
 * The trading window (Idle World, custom, design kit; docs/trading.md):
 *
 * - Caravans: your wagon and its next size, and each caravan: at home (load it), or on the road with
 *   what it brings and when. Loading: pick a kingdom, tap goods to fill crates, or "Fill for me"; "-" on
 *   a good, a tap on a crate, or "Empty all" takes them out again.
 * - Shops: a kingdom's stall, your favour there, and its goods. Tap one, then Buy.
 * - Smuggler: this week's swap, treasures and forge part.
 *   On the road you see the places it passes, and what it found once it got there.
 * - Orders: each kingdom's grand order, what they ask for now, and the prices of goods you sell on.
 * - Yard: your machines, the oyster, the animals and the curios from the road.
 * - The Djinn lamp's wishes and the Moon mirror have a view of their own.
 */
const { createKitWindow, SPRITE, fmt } = require("../../interface/designKit");
const Market = require("./Market.Trading");
const Kingdoms = require("./Kingdoms.Trading");
const Goods = require("./Goods.Trading");
const Orders = require("./Orders.Trading");
const Road = require("./Road.Trading");
const Owned = require("./Owned.Trading");

const { DATA, KEYS } = Market;
const GROUP_ID = 30096;
/** Where the yard's teleports land; the yard comes with its own plugin. */
let LANDINGS = null;
try { ({ LANDINGS } = require("../../caravanyard/Yard.CaravanYard")); } catch (error) { if (error.code !== "MODULE_NOT_FOUND") throw error; }

const TABS = [["caravans", "Caravans"], ["shops", "Shops"], ["smuggler", "Smuggler"], ["news", "Orders"], ["yard", "Yard"]].map(([key, label]) => ({ key, label }));
const MINUTE = 60_000;
let core;

const short = (value) => (value >= 1e9 ? `${+(value / 1e9).toFixed(1)}B` : value >= 1e6 ? `${+(value / 1e6).toFixed(1)}M` : value >= 1e5 ? `${Math.floor(value / 1e3)}K` : fmt(value));
function duration(ms) {
  const minutes = Math.max(1, Math.ceil(ms / MINUTE));
  if (minutes < 60) return `${minutes}m`;
  if (minutes < 1440) return `${Math.floor(minutes / 60)}h${minutes % 60 ? ` ${minutes % 60}m` : ""}`;
  return `${Math.floor(minutes / 1440)}d ${Math.floor((minutes % 1440) / 60)}h`;
}
const kingdom = (key) => DATA.kingdoms[key];
const name = (id) => Kingdoms.itemName(id);
const say = (player, words) => { if (words) player.sendMessage(words); };
const costWords = (costs) => costs.map(([id, amount]) => `${short(amount)} ${KEYS.map(kingdom).find((entry) => entry.coin === id)?.coins ?? (id === Kingdoms.COINS ? "coins" : name(id).toLowerCase())}`).join(" and ");

/** What you have of the three coins. */
function drawCoins(pen, player) {
  pen.grid(KEYS, { columns: 3, height: 34 }, (cell, key) => {
    cell.panel(0, 0, cell.width, cell.height);
    cell.item(kingdom(key).coin, 5, 5, { size: 0.75, amount: 100, plain: true });
    cell.text(short(Kingdoms.have(player, kingdom(key).coin)), 36, 2, cell.width - 40, 17, { font: "bold", color: "yellow" });
    cell.text(kingdom(key).coins, 36, 18, cell.width - 40, 13, { font: "small", color: "muted" });
  });
}
/** Three buttons to pick a kingdom, with your rank there. */
function drawKingdoms(pen, state, chosen, pick) {
  pen.grid(KEYS, { columns: 3, height: 40 }, (cell, key) => {
    cell.panel(0, 0, cell.width, cell.height, key === chosen ? "on" : "card");
    cell.text(kingdom(key).short, 4, 4, cell.width - 8, 18, { font: "bold", color: key === chosen ? "yellow" : "orange", align: "centre" });
    cell.text(DATA.rankNames[Market.rankOf(state, key)], 4, 22, cell.width - 8, 13, { font: "small", color: "muted", align: "centre" });
    cell.hit(0, 0, cell.width, cell.height, () => pick(key), { go: true });
  });
}

/**
 * What a grand order wants, a row for each good, in items: how many arrived of how many, the crates that
 * is, and where the rest stands (`loaded`: { id: crates } in the caravan being filled).
 */
function drawWanted(c, key, order, player, loaded = {}) {
  for (const { id, need, sent, got } of order.goods) {
    const [, crate] = kingdom(key).goods.find(([good]) => good === id);
    const items = (crates) => Math.round(crates * crate);
    const done = got >= need - 1e-6;
    const road = items(sent - got);
    const put = items(Math.min(loaded[id] ?? 0, need - sent));
    const now = done ? ["All there", "lime"] : put > 0 ? [`${fmt(put)} loaded`, "lime"] : road > 0 ? [`${fmt(road)} on the road`, "yellow"] : [`In your bank: ${fmt(Kingdoms.banked(player, id))}`, "muted"];
    c.item(id, 0, c.y + 3, { size: 0.75, amount: 100, plain: true });
    c.text(name(id), 34, c.y, c.width - 174, 16, { color: "text" });
    c.text(`${fmt(items(got))} / ${fmt(items(need))}`, c.width - 138, c.y, 138, 16, { color: done ? "lime" : "yellow", align: "right" });
    c.text(`${need} crates of ${fmt(crate)}`, 34, c.y + 16, c.width - 184, 14, { font: "small", color: "muted" });
    c.text(now[0], c.width - 148, c.y + 16, 148, 14, { font: "small", color: now[1], align: "right" });
    c.y += 34;
  }
}

// ---------------------------------------------------------------- caravans

const COUNT_NEEDS = ["Build a handcart to start trading.", "Reach Friend with two kingdoms.", "Reach Partner with all three kingdoms."];

function drawCaravans(pen, { player, show }) {
  const state = Kingdoms.stateOf(player);
  const wagon = Kingdoms.wagon(state);
  const next = Kingdoms.nextWagon(state);
  const now = Date.now();
  drawCoins(pen, player);
  pen.card({}, (c) => {
    const room = c.width - (next ? 104 : 0);
    c.text(wagon ? wagon.name : "No wagon yet", 0, 0, room, 18, { font: "bold", color: "orange" });
    c.text(wagon ? `${Kingdoms.crates(player, state)} crates in each caravan` : "Start with a handcart: 2 crates", 0, 19, room, 15, { font: "small", color: "muted" });
    if (next) c.button(wagon ? "Upgrade" : "Build", c.width - 96, 0, 96, 34, () => show({ tab: "caravans", build: true }), { go: true, tone: wagon ? "normal" : "primary" });
    return 34;
  });
  const count = Kingdoms.caravanCount(state);
  for (let index = 0; index < 3; index++) {
    if (index >= count) {
      pen.card({ look: "off" }, (c) => {
        c.sprite(SPRITE.lock, 0, 5, 24, 24);
        c.text(`Caravan ${index + 1}`, 34, 0, c.width - 34, 18, { font: "bold", color: "muted" });
        c.text(COUNT_NEEDS[index], 34, 19, c.width - 34, 15, { font: "small", color: "muted" });
        return 34;
      });
      continue;
    }
    const caravan = Kingdoms.caravanOf(state, index);
    if (caravan.load) drawTravelling(pen, caravan, index, now, () => show({ tab: "caravans", load: index }));
    else {
      pen.card({}, (c) => {
        c.text(`Caravan ${index + 1}`, 0, 0, c.width - 104, 18, { font: "bold", color: "orange" });
        const last = caravan.repeat && caravan.waits ? (caravan.waits === "price" ? "Repeat: waiting for better prices" : "Repeat: out of goods") : "At home, ready to load";
        c.text(last, 0, 19, c.width - 104, 15, { font: "small", color: caravan.repeat && caravan.waits ? "red" : "lime" });
        c.button("Load", c.width - 96, 0, 96, 34, () => show({ tab: "caravans", load: index }), { go: true, tone: "primary" });
        return 34;
      });
    }
  }
}

function drawTravelling(pen, caravan, index, now, open) {
  const { to, load, leftAt, backAt, repeat } = caravan;
  const coins = load.reduce((sum, entry) => sum + entry.coins, 0);
  pen.card({ look: "done", fn: open, go: true }, (c) => {
    c.text(`Caravan ${index + 1}: ${kingdom(to).short}`, 0, 0, c.width - 110, 18, { font: "bold", color: "orange" });
    c.text(repeat ? "On repeat" : "One trip", c.width - 106, 0, 106, 18, { font: "small", color: "muted", align: "right" });
    c.item(kingdom(to).coin, 0, 21, { size: 0.75, amount: 100, plain: true });
    c.text(`Brings ${fmt(coins)} ${kingdom(to).coins}`, 32, 21, c.width - 32, 24);
    c.bar(0, 50, c.width, 16, (now - leftAt) / Math.max(1, backAt - leftAt), { words: backAt > now ? `Back in ${duration(backAt - now)}` : "Arriving" });
    if (!open) return 66;
    const { place, back, stop, seen } = Road.where(caravan, now);
    c.text(`${stop === 2 ? "Trading at" : back ? "On the way back:" : "On the way:"} ${place}`, 0, 71, c.width - (seen ? 82 : 0), 24, { font: "small", color: "muted" });
    if (seen) {
      c.text("Found", c.width - 80, 71, 44, 24, { font: "small", color: "lime", align: "right" });
      c.item(caravan.find.id, c.width - 30, 70, { size: 0.75, amount: caravan.find.amount, plain: true });
    }
    return 95;
  });
}

/** The road of a travelling caravan: each place, when it gets there, and the find. */
function drawRoad(pen, caravan, now) {
  const { to, leftAt, backAt, find } = caravan;
  const at = Road.where(caravan, now);
  pen.heading("On the road");
  Road.stops[to].forEach((place, index) => {
    const here = index === at.stop;
    const past = index < at.stop;
    const found = at.seen && find.stop === index;
    pen.card({ height: 38, pad: 6, gap: 3, look: here ? "on" : past ? "done" : "off" }, (c) => {
      const reached = leftAt + ((backAt - leftAt) * index) / Road.stops[to].length;
      c.text(place, 4, 0, c.width - (found ? 180 : 96), 26, { font: "bold", color: here ? "yellow" : past ? "orange" : "muted" });
      if (found) {
        c.text(`Found ${find.amount > 1 ? `${find.amount} x ` : ""}${name(find.id)}`, c.width - 174, 0, 140, 26, { font: "small", color: "lime", align: "right", lines: 2 });
        c.item(find.id, c.width - 30, 0, { size: 0.75, amount: find.amount, plain: true });
      } else c.text(here ? "Here now" : past ? "Passed" : `In ${duration(reached - now)}`, c.width - 92, 0, 88, 26, { font: "small", color: here ? "yellow" : "muted", align: "right" });
      return 26;
    });
  });
}

function drawBuild(pen, { player }) {
  const next = Kingdoms.nextWagon(Kingdoms.stateOf(player));
  if (!next) { pen.empty("Your caravans can't get any bigger."); return; }
  pen.card({}, (c) => {
    c.line(next.wagon.name, { font: "bold", color: "orange", gap: 2 });
    c.line(`${next.wagon.crates} crates in every caravan`, { color: "muted" });
  });
  pen.heading("What it takes");
  for (const [id, amount] of next.costs) {
    const have = Kingdoms.have(player, id);
    pen.card({ height: 46, pad: 6 }, (c) => {
      c.item(id, 2, 1, { amount, plain: true });
      c.text(id === Kingdoms.COINS ? "Coins" : name(id), 48, 0, c.width - 190, 34, { font: "bold" });
      c.text(`${short(have)} / ${short(amount)}`, c.width - 140, 0, 136, 34, { color: have >= amount ? "lime" : "red", align: "right" });
      return 34;
    });
  }
  if (next.reason) pen.line(next.reason, { color: "red", lines: 2 });
}

/** The crates of an open load view, priced: { key, room, plan, quote }. */
function loading(player, view) {
  const state = Kingdoms.stateOf(player);
  const caravan = Kingdoms.caravanOf(state, view.load);
  view.to ??= caravan?.to ?? "tide";
  view.plan ??= (caravan?.plan ?? []).map(({ id }) => ({ id }));
  view.repeat ??= caravan?.repeat ?? false;
  const room = Kingdoms.crates(player, state);
  const now = Date.now();
  view.plan = view.plan.filter(({ id }) => Market.goodOf(state, view.to, id)).slice(0, room);
  return { state, caravan, room, now, quote: Market.quote(state, view.to, view.plan, Kingdoms.stockOf(player), now) };
}

function drawLoad(pen, { player, view }) {
  const { state, caravan, room, now, quote } = loading(player, view);
  if (!caravan) { pen.empty("You don't have that caravan yet."); return; }
  if (caravan.load) {
    drawTravelling(pen, caravan, view.load, now, null);
    drawRoad(pen, caravan, now);
    pen.heading("On board", caravan.load.some((entry) => entry.order !== undefined) ? "Orange: for their order" : null);
    pen.grid(caravan.load, { minWidth: 150, height: 46 }, (cell, entry) => {
      cell.panel(0, 0, cell.width, cell.height);
      cell.item(entry.id, 6, 7, { amount: entry.amount, plain: true });
      cell.text(name(entry.id), 46, 5, cell.width - 50, 18, { font: "small", color: "orange", cut: true });
      cell.text(`${fmt(entry.amount)} for ${fmt(entry.coins)}`, 46, 24, cell.width - 50, 15, { font: "small", color: entry.order !== undefined ? "orange" : "muted" });
    });
    return;
  }
  drawKingdoms(pen, state, view.to, (key) => { if (key !== view.to) Object.assign(view, { to: key, plan: [] }); });
  const full = quote.reduce((sum, entry) => sum + entry.part, 0) / room;
  const luck = state.star > 0 ? "It surely finds something" : `${full ? "" : "Up to "}${Math.round(Road.odds(state, view.to, full || 1, require("../../relics/relics/World.Relics").roadFinds(player)) * 100)}% to find something`;
  pen.line(`${duration(Kingdoms.tripTime(player, view.to))} there and back. ${luck}.`, { font: "small", color: "muted", align: "centre", gap: 4 });
  const order = Orders.current(state, view.to, now);
  if (order.goods.some(({ id }) => Orders.wants(state, view.to, id, now) > 1e-6)) {
    const loaded = {};
    for (const entry of quote) if (entry.order) loaded[entry.id] = (loaded[entry.id] ?? 0) + entry.part;
    pen.card({ pad: 8 }, (c) => {
      c.line(`Grand order: ${order.name}`, { font: "bold", color: "orange", right: "Always full price", rightFont: "small", gap: 3 });
      drawWanted(c, view.to, order, player, loaded);
      return c.y;
    });
  }
  /** Someone is loading: a caravan waiting on Repeat doesn't leave with the old goods meanwhile. */
  const edit = (change) => () => {
    if (caravan.repeat) caravan.tryAt = Math.max(caravan.tryAt ?? 0, Date.now() + 5 * MINUTE);
    change();
  };
  // The crates: tap one to empty it.
  pen.heading("Your crates", view.plan.length ? "Tap a crate to empty it" : `Room for ${room}`);
  const cells = Array.from({ length: room }, (_, index) => ({ plan: view.plan[index], filled: quote.find((entry) => entry.index === index) }));
  pen.grid(cells, { columns: Math.min(room, pen.width >= 460 ? 8 : 6), height: 70, gap: 4 }, (cell, { plan, filled }, index) => {
    cell.framed(0, 0, cell.width, cell.height, plan ? 0x4a3626 : 0x26221d, filled?.triple ? 0xffcf40 : 0x7a5a34);
    if (!plan) { cell.text("Empty", 1, 0, cell.width - 2, cell.height, { font: "small", color: "muted", align: "centre" }); return; }
    cell.item(plan.id, (cell.width - 36) / 2, 3, { amount: filled?.amount ?? 1, plain: true, faint: !filled });
    cell.text(filled ? `x ${fmt(filled.amount)}` : "None", 1, 36, cell.width - 2, 15, { font: "small", color: filled ? "text" : "red", align: "centre" });
    cell.text(filled ? fmt(filled.coins) : "in bank", 1, 51, cell.width - 2, 15, { font: "small", color: filled ? (filled.request ? "lime" : "yellow") : "red", align: "centre" });
    cell.hit(0, 0, cell.width, cell.height, edit(() => { view.plan.splice(index, 1); }));
  });
  if (view.plan.length) pen.buttons([{ words: "Empty all", fn: edit(() => { view.plan = []; }) }], { height: 30 });
  if (state.bottles > 0 && view.plan.length) {
    const marked = view.plan.some((entry) => entry.triple);
    pen.card({ pad: 6, look: marked ? "on" : "card", fn: () => {
      // The dearest crate gets the bottle.
      const top = [...quote].sort((a, b) => b.coins - a.coins)[0];
      view.plan.forEach((entry, at) => { entry.triple = !marked && at === top?.index; });
    } }, (c) => {
      c.item(Goods.ID.bottle, 0, 0, { size: 0.75 });
      c.text(marked ? "Your best crate sells for triple" : "Use a bottle: your best crate sells for triple", 34, 0, c.width - 34, 24, { font: "small" });
      return 24;
    });
  }
  pen.heading("Goods they buy", "Tap to fill a crate");
  const stock = Kingdoms.stockOf(player);
  pen.grid(Market.goodsOf(state, view.to), { minWidth: 150, height: 74, gap: 5 }, (cell, good) => {
    const used = view.plan.filter((entry) => entry.id === good.id).length;
    const have = stock(good.id);
    const forOrder = good.resell ? 0 : Orders.wants(state, view.to, good.id, now);
    const ordered = quote.reduce((sum, entry) => sum + (entry.id === good.id && entry.order ? entry.part : 0), 0);
    const price = Market.crate(state, view.to, good, now, { more: used, ordered });
    const reason = view.plan.length >= room ? "Every crate is full. Take one out first." : have <= used * good.crate ? `Your bank has no ${used ? "more " : ""}${name(good.id).toLowerCase()} to load.` : null;
    const wide = cell.width - 49 - (used ? 34 : 0);
    cell.panel(0, 0, cell.width, cell.height, used ? "on" : have ? "card" : "off");
    cell.item(good.id, 5, 5, { amount: good.crate, plain: true, faint: !have });
    if (used) cell.text(`x ${used}`, 3, 38, 40, 16, { font: "bold", color: "yellow", align: "centre" });
    if (forOrder > 1e-6) cell.text("Order", 3, 54, 40, 15, { font: "small", color: "orange", align: "centre" });
    cell.text(name(good.id), 45, 4, cell.width - 49, 16, { font: "small", color: have ? "orange" : "muted" });
    cell.text(`${fmt(price.coins)} ${kingdom(view.to).coins}`, 45, 20, cell.width - 49, 16, { font: "small", color: price.request ? "lime" : price.share < 0.7 ? "red" : "yellow" });
    cell.text(`for ${fmt(good.crate)}`, 45, 36, wide, 16, { font: "small", color: "text" });
    cell.text(`Bank: ${short(have)}`, 45, 53, wide, 16, { font: "small", color: "muted" });
    cell.hit(0, 0, cell.width, cell.height, reason ? () => say(player, reason) : edit(() => { view.plan.push({ id: good.id }); }));
    // Over the card's own click area.
    if (used) cell.button("-", cell.width - 37, 38, 32, 31, edit(() => { view.plan.splice(view.plan.map(({ id }) => id).lastIndexOf(good.id), 1); }));
  });
}

function footLoad(pen, { player, view, show }) {
  const { state, caravan, room, now, quote } = loading(player, view);
  if (!caravan) return;
  const wide = Math.floor((pen.width - 12) / 3);
  if (caravan.load) {
    pen.button(caravan.repeat ? "Stop repeating" : "Repeat this trip", pen.width - 170, 0, 170, 38, () => { caravan.repeat = !caravan.repeat; });
    pen.text(caravan.repeat ? "Leaves again by itself." : "Stays home after this trip.", 0, 0, pen.width - 178, 38, { font: "small", color: "muted", lines: 2 });
    return;
  }
  pen.button("Fill for me", 0, 0, wide, 38, () => {
    // Crates the bank has nothing for make room.
    const before = view.plan.filter((_, index) => quote.some((entry) => entry.index === index));
    view.plan = Market.best(state, view.to, before, room, Kingdoms.stockOf(player), now);
    if (view.plan.length === before.length) say(player, before.length >= room ? "Every crate is full already." : "Your bank has nothing more to load for them.");
    if (caravan.repeat) caravan.tryAt = Math.max(caravan.tryAt ?? 0, Date.now() + 5 * MINUTE);
  });
  pen.button(`Repeat: ${view.repeat ? "on" : "off"}`, wide + 6, 0, wide, 38, () => {
    view.repeat = !view.repeat;
    // Off counts at once: one that waits at home would leave again by itself.
    if (!view.repeat) Object.assign(caravan, { repeat: false, waits: null });
  });
  const coins = quote.reduce((sum, entry) => sum + entry.coins, 0);
  pen.button(coins ? `Send: ${fmt(coins)}` : "Send", (wide + 6) * 2, 0, pen.width - (wide + 6) * 2, 38, coins ? () => {
    Kingdoms.settle(player);
    const { reason, crates } = Kingdoms.send(player, view.load, view.to, view.plan, Date.now(), { repeat: view.repeat });
    if (reason) { say(player, reason); return; }
    say(player, `Your caravan leaves for ${Kingdoms.theName(view.to)} with ${crates} crate${crates === 1 ? "" : "s"}.`);
    changed(player);
    show({ tab: "caravans" });
  } : null, { tone: "primary", go: true, item: coins ? kingdom(view.to).coin : null });
}

// ---------------------------------------------------------------- shops

function drawShop(pen, { player, view }) {
  const state = Kingdoms.stateOf(player);
  view.at ??= "tide";
  const { at } = view;
  const rank = Market.rankOf(state, at);
  drawKingdoms(pen, state, at, (key) => { view.at = key; view.pick = null; });
  const next = DATA.ranks[rank + 1];
  pen.card({ pad: 8 }, (c) => {
    c.item(kingdom(at).coin, 0, 2, { amount: 100, plain: true });
    c.text(`${fmt(Kingdoms.have(player, kingdom(at).coin))} ${kingdom(at).coins}`, 44, 0, c.width - 44, 18, { font: "bold", color: "yellow" });
    c.bar(44, 20, c.width - 44, 16, next ? state.favour[at] / next : 1, { words: next ? `${fmt(state.favour[at])} / ${fmt(next)} favour to ${DATA.rankNames[rank + 1]}` : "Royal: the highest rank" });
    return 36;
  });
  const now = Date.now();
  let shown = -1;
  for (const row of [...DATA.shop[at]].sort((a, b) => a.rank - b.rank)) {
    if (row.rank !== shown) { shown = row.rank; pen.heading(shown ? DATA.rankNames[shown] : "For everyone", shown > rank ? "Locked" : null); }
    const open = Kingdoms.available(player, at, row, now);
    const locked = open.state === "rank";
    pen.card({ height: 50, pad: 6, gap: 4, look: view.pick === row.id ? "on" : open.state === "owned" ? "done" : locked ? "off" : "card", fn: () => { view.pick = row.id; } }, (c) => {
      c.item(row.id, 0, 3, { faint: locked });
      c.text(name(row.id), 44, 0, c.width - 144, 18, { font: "bold", color: locked ? "muted" : "orange" });
      c.text(row.does, 44, 19, c.width - 44, 17, { font: "small", color: locked ? "muted" : "text" });
      const words = { owned: "Owned", sold: "Next Monday", today: "Tomorrow" }[open.state] ?? `${row.kind === "weekly" && open.left > 1 ? `${open.left} left: ` : ""}${fmt(Kingdoms.priceOf(state, at, row))}`;
      c.text(words, c.width - 98, 0, 98, 18, { font: open.state && !locked ? "small" : "bold", color: open.state === "owned" ? "lime" : open.state ? "muted" : "yellow", align: "right" });
      return 38;
    });
  }
}

function footShop(pen, { player, view }) {
  const row = view.pick && Kingdoms.shopRow(view.at, view.pick);
  if (!row) { pen.text("Tap something to buy it.", 0, 0, pen.width, 38, { color: "muted" }); return; }
  const open = Kingdoms.available(player, view.at, row);
  const again = Kingdoms.canReplace(player, row);
  const most = Kingdoms.weekly(Kingdoms.stateOf(player), view.at, row);
  const price = Kingdoms.priceOf(Kingdoms.stateOf(player), view.at, row);
  const many = row.kind !== "owned" && (row.kind !== "weekly" || most > 1);
  const amounts = !many ? [1] : row.kind === "weekly" ? [1, Math.min(5, most)] : row.kind === "resell" ? [100, 200] : [1, 5, 20];
  const wide = many ? 66 : 100;
  const left = pen.width - amounts.length * (wide + 4) + 4;
  const have = Kingdoms.have(player, kingdom(view.at).coin);
  pen.text(name(row.id), 0, 1, left - 6, 18, { font: "bold", color: "orange", cut: true });
  const note = open.state === "rank" ? `From ${DATA.rankNames[row.rank]}` : again ? "Lost it? Take a new one" : open.state === "owned" ? "Yours for good" : open.state === "sold" ? "Back on Monday" : open.state === "today" ? "More tomorrow"
    : row.kind === "resell" ? `${fmt(open.left)} left today` : `${fmt(price)} each${row.kind === "weekly" && many ? `, ${open.left} left` : ""}`;
  pen.text(note, 0, 20, left - 6, 15, { font: "small", color: "muted" });
  amounts.forEach((amount, index) => {
    const can = again || (open.left > 0 && have >= price * Math.min(amount, open.left));
    pen.button(again ? "Take" : many ? `Buy ${amount}` : "Buy", left + index * (wide + 4), 0, wide, 38, () => {
      const got = again ? 1 : Math.min(amount, open.left);
      const reason = Kingdoms.buy(player, view.at, row.id, amount);
      say(player, reason ?? `${name(row.id)}${got > 1 ? ` x ${got}` : ""}: ${row.kind === "owned" && !row.item ? "it's working for you now." : "in your bank."}`);
      changed(player);
    }, { tone: "primary", font: many ? "body" : "bold", dim: !can });
  });
}

// ---------------------------------------------------------------- the smuggler

const untilMonday = (now) => { const day = new Date(now); day.setHours(24, 0, 0, 0); while (day.getDay() !== 1) day.setDate(day.getDate() + 1); return day.getTime() - now; };

function drawSmuggler(pen, { player }) {
  const now = Date.now();
  const stock = Kingdoms.stock(player, now);
  drawCoins(pen, player);
  if (!stock.open) { pen.empty("The smuggler deals with traders the kingdoms know. Reach Trader with one of them first."); return; }
  const deal = (what) => () => {
    const reason = Kingdoms.deal(player, what);
    say(player, reason ?? "The smuggler nods. It's in your bank.");
    changed(player);
  };
  const row = (id, title, words, price, what, bought, { amount = 1, label = "Buy", can = true } = {}) => pen.card({ height: 58, pad: 8, look: bought ? "off" : "card" }, (c) => {
    c.item(id, 0, 5, { amount, faint: bought });
    c.text(title, 46, 0, c.width - 128, 18, { font: "bold", color: bought ? "muted" : "orange" });
    c.text(words, 46, 18, c.width - 128, 13, { font: "small", color: "muted" });
    c.text(price, 46, 31, c.width - 128, 13, { font: "small", color: bought ? "muted" : "yellow" });
    c.button(bought ? "Sold" : label, c.width - 76, 3, 76, 36, bought ? null : deal(what), { tone: "primary", dim: !can });
    return 42;
  });
  const able = (costs) => costs.every(([id, amount]) => Kingdoms.have(player, id) >= amount);
  pen.heading("Treasures to sell on", `New in ${duration(untilMonday(now))}`);
  for (const entry of stock.treasures) row(entry.id, name(entry.id), `Sells for about ${entry.worth}M coins`, costWords([[entry.coin, entry.coins]]), entry.id, entry.bought, { can: able([[entry.coin, entry.coins]]) });
  const { want, give, bought } = stock.swap;
  pen.heading("Strange swap");
  row(give[0], `${give[1] > 1 ? `${give[1]} x ` : ""}${name(give[0])}`, `For ${want[1]} x ${name(want[0])}`, `You have ${fmt(Kingdoms.have(player, want[0]))}`, "swap", bought, { label: "Swap", can: able([want]) });
  if (stock.heart || stock.legend) pen.heading("Forge parts");
  if (stock.heart) row(stock.heart.id, name(stock.heart.id), "For the last forge upgrade", costWords(stock.heart.costs), "heart", stock.heart.bought, { can: able(stock.heart.costs) });
  if (stock.legend) row(stock.legend.id, name(stock.legend.id), "This month only: two enchantments", stock.legend.costs.map(([, amount]) => fmt(amount))[0] + " of each coin", "legend", stock.legend.bought, { can: able(stock.legend.costs) });
}

// ---------------------------------------------------------------- orders and news

function drawOrder(pen, player, state, key, now) {
  const order = Orders.current(state, key, now);
  const [material, amount] = order.materials;
  pen.card({ look: order.locked || order.restAt ? "off" : "card" }, (c) => {
    c.text(order.name, 0, 0, c.width - 104, 18, { font: "bold", color: order.locked || order.restAt ? "muted" : "orange" });
    c.text(kingdom(key).short, c.width - 100, 0, 100, 18, { font: "small", color: "muted", align: "right" });
    if (order.restAt) { c.text(`Their next order comes in ${duration(order.restAt - now)}.`, 0, 20, c.width, 16, { font: "small", color: "muted" }); return 36; }
    if (order.locked) { c.text(`Reach ${DATA.rankNames[order.locked]} there first.`, 0, 20, c.width, 16, { font: "small", color: "muted" }); return 36; }
    c.y = 22;
    drawWanted(c, key, order, player);
    c.y += 2;
    c.line(`When it is all there: ${fmt(order.bonus)} ${kingdom(key).coins} extra and ${amount} x ${name(material).toLowerCase()}.`, { font: "small", color: "yellow", lines: 2 });
    if (order.does) c.line(`For good: ${order.does}`, { font: "small", color: "lime", lines: 2 });
    return c.y;
  });
}

function drawNews(pen, { player }) {
  const state = Kingdoms.stateOf(player);
  const now = Date.now();
  pen.heading("Grand orders", "No deadline");
  for (const key of KEYS) drawOrder(pen, player, state, key, now);
  const won = Orders.perks(state);
  if (won.length) {
    pen.heading("Won with orders");
    pen.card({}, (c) => { for (const perk of won) c.line(`${kingdom(perk.key).short}: ${perk.does}`, { font: "small", color: "lime", lines: 2, gap: 2 }); });
  }
  pen.heading("They ask for", `Changes in ${duration(Market.newsIn(now))}`);
  for (const key of KEYS) {
    const wanted = Market.requests(state, key, now);
    pen.card({ height: 48, pad: 6, gap: 4 }, (c) => {
      c.text(kingdom(key).short, 4, 0, 96, 36, { font: "bold", color: "orange" });
      wanted.forEach((id, index) => {
        const wide = Math.floor((c.width - 104) / wanted.length);
        c.item(id, 104 + index * wide, wanted.length > 2 ? 6 : 2, { size: wanted.length > 2 ? 0.7 : 1, amount: 100, plain: true });
        const from = wanted.length > 2 ? 27 : 40;
        c.text(name(id), 104 + index * wide + from, 0, wide - from - 2, 36, { font: "small", lines: 2, cut: true });
      });
      return 36;
    });
  }
  pen.line(`Pays ${Math.round((Road.best(state, "request", DATA.request) - 1) * 100)}% more, and counts double for favour.`, { font: "small", color: "muted", align: "centre" });
  pen.heading("Goods to sell on", "Buy at Friend");
  for (const route of DATA.resell) {
    const [today, soon] = [0, 1].map((ahead) => Market.newsOf(state, route, now, ahead));
    const good = Market.goodOf(state, route.to, route.item);
    const pays = Market.crate(state, route.to, good, now).coins;
    const fill = (entry) => entry.words.replace("{to}", kingdom(route.to).name).replace("{item}", name(route.item).toLowerCase()).replace(/: The /, ": the ");
    pen.card({ pad: 8, gap: 5 }, (c) => {
      c.item(route.item, 0, 4, { amount: 100, plain: true });
      const words = c.at(46, 0, c.width - 46);
      words.line(`${kingdom(route.from).short} to ${kingdom(route.to).short}`, { font: "bold", color: "orange" });
      words.line(`100 cost ${route.stack * route.price} ${kingdom(route.from).coins}, sell for ${fmt(pays)} ${kingdom(route.to).coins}`, { font: "small", color: today.times > 1 ? "lime" : today.times < 1 ? "red" : "yellow", lines: 2 });
      words.line(`Next: ${fill(soon)}`, { font: "small", color: soon.times > 1 ? "lime" : soon.times < 1 ? "red" : "muted", lines: 2 });
      return Math.max(40, words.y);
    });
  }
}

// ---------------------------------------------------------------- the yard

function drawYard(pen, { player }) {
  const state = Kingdoms.stateOf(player);
  pen.heading("Machines", "They fill your bank");
  for (const machine of DATA.machines) {
    const own = Owned.has(player, machine.key);
    const at = state.machines[machine.key]?.makes ?? 0;
    const [id, daily] = Kingdoms.makesOf(state, machine);
    pen.card({ height: 50, pad: 6, gap: 4, look: own ? "done" : "off" }, (c) => {
      c.item(machine.icon, 0, 3, { faint: !own });
      const button = own && machine.makes.length > 1 ? 104 : 0;
      c.text(machine.name, 46, 0, c.width - 46 - button, 18, { font: "bold", color: own ? "orange" : "muted" });
      c.text(own ? `${fmt(daily)} ${name(id).toLowerCase()}s a day`.replace(/potion\(4\)s/, "potions") : `Buy it from ${machine.from === "tide" ? "Tidewarden" : machine.from === "sun" ? "the desert" : "the mages"} at Friend`, 46, 19, c.width - 46 - button, 15, { font: "small", color: "muted" });
      if (button) c.button("Change", c.width - 96, 2, 96, 34, () => Kingdoms.chooseMake(player, machine.key, (at + 1) % machine.makes.length));
      return 38;
    });
  }
  pen.heading("Giant oyster", "Grows 3% a week");
  const oyster = Owned.has(player, DATA.oyster.key);
  pen.card({ pad: 8, look: oyster ? "card" : "off" }, (c) => {
    c.item(DATA.oyster.icon, 0, 3, { faint: !oyster });
    c.text(oyster ? `${fmt(Math.floor(state.pearls))} pearls inside` : "Buy it from Tidewarden at Partner", 46, 0, c.width - 46, 18, { font: "bold", color: oyster ? "yellow" : "muted" });
    c.text(oyster ? `You have ${fmt(Kingdoms.have(player, kingdom("tide").coin))} more. It holds up to 100,000.` : "Pearls you store in it grow", 46, 19, c.width - 46, 15, { font: "small", color: "muted" });
    if (!oyster) return 38;
    c.y = 44;
    c.buttons([["Add 1,000", 1000], ["Add all", Infinity], ["Take 1,000", -1000], ["Take all", -Infinity]].map(([words, amount]) => ({ words, font: "small", fn: () => { Kingdoms.movePearls(player, amount); } })), { height: 32, gap: 4 });
    return c.y;
  });
  pen.heading("Animals", "One more crate each");
  pen.grid(DATA.animals, { columns: 3, height: 62 }, (cell, key) => {
    const own = Owned.has(player, key);
    const row = KEYS.flatMap((where) => DATA.shop[where]).find((entry) => entry.key === key);
    cell.panel(0, 0, cell.width, cell.height, own ? "done" : "off");
    cell.item(row.id, (cell.width - 36) / 2, 5, { faint: !own });
    cell.text(name(row.id), 4, 40, cell.width - 8, 16, { font: "small", color: own ? "orange" : "muted", align: "centre" });
  });
  pen.heading("Road curios", `${state.curios.length} of ${DATA.curios.length} found`);
  for (const curio of DATA.curios) {
    const own = state.curios.includes(curio.key);
    pen.card({ height: 46, pad: 6, gap: 4, look: own ? "done" : "off" }, (c) => {
      c.item(curio.id, 0, 1, { faint: !own });
      c.text(name(curio.id), 46, 0, c.width - 46, 17, { font: "bold", color: own ? "orange" : "muted" });
      c.text(own ? curio.does : `On the road to ${Kingdoms.theName(curio.from)}`, 46, 18, c.width - 46, 15, { font: "small", color: "muted" });
      return 34;
    });
  }
  const held = Object.values(state.held).reduce((sum, amount) => sum + amount, 0);
  if (held) pen.line(`Your bank is full: ${fmt(held)} items wait here.`, { color: "red", lines: 2 });
}

// ---------------------------------------------------------------- the lamp and the mirror

function drawLamp(pen, { player }) {
  pen.line("The djinn grants one wish.", { color: "muted", align: "centre", gap: 8 });
  const wishes = [
    ...DATA.lamp.cores.map(([id, amount]) => [id, `${amount} x ${name(id)}`, "For your next forge upgrade", id]),
    [kingdom("sun").coin, "Cinders", `Between ${fmt(DATA.lamp.cinders[0])} and ${fmt(DATA.lamp.cinders[1])}`, "cinders"],
    [Goods.ID.marker, "New smuggler stock", "New treasures and a new swap", "stock"],
  ];
  for (const [id, title, words, what] of wishes) pen.card({ height: 52, pad: 8 }, (c) => {
    c.item(id, 0, 2, { amount: 100, plain: true });
    c.text(title, 46, 0, c.width - 128, 18, { font: "bold", color: "orange" });
    c.text(words, 46, 19, c.width - 128, 15, { font: "small", color: "muted" });
    c.button("Wish", c.width - 76, 0, 76, 36, () => {
      const { reason, said } = Goods.wish(player, what);
      say(player, reason ?? said);
      if (!Kingdoms.have(player, Goods.ID.lamp)) WINDOW.show(player, { tab: what === "stock" ? "smuggler" : "caravans" });
    }, { tone: "primary" });
    return 36;
  });
}

function drawMirror(pen, { player, view }) {
  pen.line("Pick one item from your bank to copy.", { color: "muted", align: "centre", gap: 8 });
  const choices = Goods.mirrorChoices(core, player);
  if (!choices.length) pen.empty("Nothing in your bank can be copied. It takes tradeable items worth up to 5M.");
  pen.grid(choices, { minWidth: 150, height: 46, gap: 5 }, (cell, { id, value }) => {
    cell.panel(0, 0, cell.width, cell.height, view.pick === id ? "on" : "card");
    cell.item(id, 6, 7);
    cell.text(name(id), 46, 5, cell.width - 50, 18, { font: "small", color: "orange", cut: true });
    cell.text(short(value), 46, 24, cell.width - 50, 15, { font: "small", color: "muted" });
    cell.hit(0, 0, cell.width, cell.height, () => { view.pick = id; });
  });
}
function footMirror(pen, { player, view }) {
  pen.text(view.pick ? name(view.pick) : "Tap an item.", 0, 0, pen.width - 110, 38, { font: "bold", color: "orange", cut: true });
  pen.button("Copy", pen.width - 100, 0, 100, 38, view.pick ? () => {
    const reason = Goods.copy(core, player, view.pick);
    say(player, reason ?? `The mirror cracks, and there are two. ${name(view.pick)} is in your bank.`);
    if (!reason && !Kingdoms.have(player, Goods.ID.mirror)) WINDOW.show(player, { tab: "caravans" });
  } : null, { tone: "primary" });
}

// ---------------------------------------------------------------- the window

const viewKey = (view) => view.special ?? (view.tab === "caravans" ? (view.build ? "build" : view.load !== undefined ? "load" : "caravans") : view.tab ?? "caravans");
const DRAW = { caravans: drawCaravans, build: drawBuild, load: drawLoad, shops: drawShop, smuggler: drawSmuggler, news: drawNews, yard: drawYard, lamp: drawLamp, mirror: drawMirror };
const FOOT = {
  load: footLoad, shops: footShop, mirror: footMirror,
  build: (pen, { player, show }) => {
    const next = Kingdoms.nextWagon(Kingdoms.stateOf(player));
    if (!next) return;
    const can = !next.reason && next.costs.every(([id, amount]) => Kingdoms.have(player, id) >= amount);
    pen.button("Build", pen.width - 140, 0, 140, 38, () => {
      const reason = Kingdoms.buildWagon(player);
      say(player, reason ?? `Your ${next.wagon.name.toLowerCase()} is ready: ${Kingdoms.crates(player)} crates in every caravan.`);
      changed(player);
      if (!reason) show({ tab: "caravans" });
    }, { tone: "primary", go: true, dim: !can });
  },
};
/** "Go to the yard", under Caravans and Yard: a teleport to the bays or the machines. */
const footVisit = (place) => (pen, { player }) => {
  if (LANDINGS) pen.button("Go to the yard", 0, 0, pen.width, 38, () => visit(player, place));
};
FOOT.caravans = footVisit("caravans");
FOOT.yard = footVisit("machines");

function visit(player, place) {
  const { x, y, z } = LANDINGS[place];
  const { TeleportHandler, TeleportType, Location } = core;
  const to = new Location(x, y, z);
  player.getPacketSender().closeInterface?.(GROUP_ID);
  if (!TeleportHandler.checkReqs(player, to)) return;
  TeleportHandler.confirm(player, to, () => {
    if (TeleportHandler.checkReqs(player, to)) TeleportHandler.teleport(player, to, TeleportType.NORMAL, false);
  });
}

const TITLES = { build: "Build a wagon", lamp: "Djinn lamp", mirror: "Moon mirror" };

let changed = () => {};
/** Runs after anything that changes the yard. */
const onChange = (fn) => { changed = fn; };

const WINDOW = createKitWindow({
  groupId: GROUP_ID,
  title: (player, { view }) => (viewKey(view) === "load" ? `Caravan ${view.load + 1}` : TITLES[viewKey(view)] ?? "Trading"),
  desktop: { maxWidth: 720, maxHeight: 640 },
  pools: { view: { card: 80, box: 120, sprite: 8, item: 70, over: 0, text: 220, hit: 80, go: 12, well: 0, model: 0, shade: 0 } },
  tabs: (player, { view }) => (["build", "load", "lamp", "mirror"].includes(viewKey(view)) ? null : TABS),
  onOpen(player, view) { view.tab ??= "caravans"; },
  back: (player, { view, show }) => (["build", "load"].includes(viewKey(view)) ? () => show({ tab: "caravans" }) : null),
  draw: (pen, ctx) => DRAW[viewKey(ctx.view)](pen, ctx),
  footHeight: (player, { view }) => (FOOT[viewKey(view)] ? 38 : 0),
  foot: (pen, ctx) => FOOT[viewKey(ctx.view)]?.(pen, ctx),
});

const PLACES = { tide: { tab: "shops", at: "tide" }, sun: { tab: "shops", at: "sun" }, moon: { tab: "shops", at: "moon" }, machines: { tab: "yard" } };
/** Opens a view of docs/trading.md (caravans, tide, sun, moon, smuggler, news, machines), or lamp and mirror. */
function open(player, view = "caravans", index = null) {
  Kingdoms.settle(player);
  const state = Kingdoms.stateOf(player);
  const to = PLACES[view] ?? (view === "lamp" || view === "mirror" ? { special: view } : { tab: TABS.some((tab) => tab.key === view) ? view : "caravans" });
  if (view === "caravans" && Number.isInteger(index) && index < Kingdoms.caravanCount(state)) WINDOW.open(player, { tab: "caravans", load: index });
  else WINDOW.open(player, { ...to });
  return true;
}
const refresh = (player) => { if (WINDOW.isOpen(player)) WINDOW.redraw(player); };

function attach(api) {
  core = api.core;
  WINDOW.attach(api);
}

module.exports = { GROUP_ID, WINDOW, TABS, attach, open, refresh, onChange, duration };
