"use strict";
/**
 * Trading with the kingdoms: the saved state and everything that changes it (docs/trading.md).
 *
 * Settled from the clock like the Farm manager: `settle` brings caravans home, pays them, sends the ones
 * on Repeat again at the moment they were back, runs the machines and lets prices recover. It doesn't
 * matter how often it runs. What the bank has no room for waits in `held`. A price is fixed when a
 * caravan leaves, so what the window shows is what it brings.
 *
 * None of it is the activity the player idles: items move in the reward scope (idle/RewardScope.Idle.js).
 */
const Market = require("./Market.Trading");
const Orders = require("./Orders.Trading");
const Road = require("./Road.Trading");
const Owned = require("./Owned.Trading");
const RewardScope = require("../../idle/RewardScope.Idle");
const Farm = require("../../farmmanager/farm/Farm.FarmManager");

const { DATA, KEYS, HOUR, DAY } = Market;
const ATTRIBUTE = "trading";
const COINS = 995;
const LOG_PAGE = "Caravan Trading"; // the collection log
const RETRY = 60_000; // a caravan on Repeat without goods looks again

let core;
let emit = () => {};
const bind = (api) => { core = api.core; emit = (event, details) => api.emitCustomEvent(event, details); };
/** Something the tasks count went up. */
const progressed = (player) => emit("trading:progress", { player });
/** A slot of the collection log's Caravan Trading page (items it doesn't have do nothing). */
const log = (player, id, amount = 1) => emit("collection-log:obtain", { player, itemId: id, amount });

const itemName = (id) => core.ItemDefinition.forId(Number(id))?.getName?.() ?? `item ${id}`;
const theName = (key) => { const { name } = DATA.kingdoms[key]; return name.startsWith("The ") ? `the ${name.slice(4)}` : name; };
const have = (player, id) => Farm.amountIn(player, id);
const banked = (player, id) => Farm.containers(player, false).reduce((sum, tab) => sum + tab.getAmount(id), 0);

/** The Monday (local time) a moment's week starts on, as a day number. */
function weekOf(now) {
  const day = new Date(now);
  day.setHours(12, 0, 0, 0);
  day.setDate(day.getDate() - ((day.getDay() + 6) % 7));
  return Math.round(day.getTime() / DAY);
}
/** The smuggler's legendary visit: the week with the month's first Monday. */
function legendWeek(now) {
  const day = new Date(now);
  day.setHours(12, 0, 0, 0);
  day.setDate(day.getDate() - ((day.getDay() + 6) % 7));
  return day.getDate() <= 7;
}
const newWeek = (key) => ({ key, bought: {}, marker: 0, roll: 0 });

function stateOf(player) {
  let state = player.getAttribute(ATTRIBUTE);
  if (!state || typeof state !== "object") {
    state = { seed: Math.floor(Math.random() * 1e9) };
    player.setAttribute(ATTRIBUTE, state);
  }
  state.settledAt ??= 0;
  state.tier ??= 0;
  state.favour ??= {};
  state.sold ??= {};
  state.caravans ??= [];
  state.held ??= {};
  state.machines ??= {};
  state.pearls ??= 0;
  state.bottles ??= 0;
  state.resold ??= { day: 0, bought: {} };
  state.week ??= newWeek(0);
  state.news ??= null;
  state.curios ??= [];
  state.orders ??= {};
  state.feed ??= 0;
  state.star ??= 0;
  state.stats ??= {};
  for (const what of ["trips", "finds", "treasures"]) state.stats[what] ??= 0;
  for (const key of KEYS) { state.favour[key] ??= 0; state.sold[key] ??= {}; }
  return state;
}

// ---------------------------------------------------------------- caravans

const wagon = (state) => DATA.wagons[state.tier - 1] ?? null;
const crates = (player, state = stateOf(player)) => (wagon(state) ? wagon(state).crates + DATA.animals.filter((key) => Owned.has(player, key)).length : 0);
/** Caravans you may have: the first with a wagon, the second a Friend of two kingdoms, the third a Partner of all. */
function caravanCount(state) {
  if (!state.tier) return 0;
  const ranks = KEYS.map((key) => Market.rankOf(state, key));
  return ranks.every((rank) => rank >= 3) ? 3 : ranks.filter((rank) => rank >= 2).length >= 2 ? 2 : 1;
}
const caravanOf = (state, index) => (index < caravanCount(state) ? (state.caravans[index] ??= { to: "tide", plan: [], repeat: false, load: null, backAt: 0, leftAt: 0 }) : null);
const tripTime = (player, key, state = stateOf(player)) => (DATA.kingdoms[key].hours - Road.sooner(state, key)) * HOUR
  * (Owned.has(player, "harbour_seal") ? 0.8 : 1) * (state.feed > 0 ? DATA.feedShare : 1) * require("../../relics/relics/World.Relics").caravanTime(player);
const stockOf = (player) => (id) => banked(player, id);

/** Loads and sends a caravan at `at`. Returns { crates } or { reason }. */
function send(player, index, key, plan, at = Date.now(), { repeat = false, least = DATA.floor } = {}) {
  const state = stateOf(player);
  const caravan = caravanOf(state, index);
  if (!caravan) return { reason: "You don't have that caravan yet." };
  if (caravan.load) return { reason: "That caravan is still on the road." };
  if (!DATA.kingdoms[key]) return { reason: "Nobody lives there." };
  let bottles = state.bottles;
  const list = plan.slice(0, crates(player, state)).map(({ id, triple }) => ({ id, triple: !!triple && bottles-- > 0 }));
  const all = Market.quote(state, key, list, stockOf(player), at);
  const load = all.filter((entry) => entry.share >= least - 1e-9);
  if (!load.length) return { reason: all.length ? "Prices are too low right now." : "Your bank has nothing to fill those crates with.", low: all.length > 0 };
  const taken = [];
  let full = 0;
  RewardScope.run(player, () => {
    for (const entry of load) {
      const got = Farm.take(player, entry.id, entry.amount);
      if (!got) continue;
      const pays = got === entry.amount ? 1 : got / entry.amount;
      taken.push({ id: entry.id, amount: got, coins: Math.round(entry.coins * pays), favour: Math.round(entry.favour * pays) });
      full += entry.part * pays;
      if (entry.order) Object.assign(taken.at(-1), { order: Orders.leave(state, key, entry.id, entry.part * pays), part: entry.part * pays });
      else state.sold[key][entry.id] = (state.sold[key][entry.id] ?? 0) + entry.part * pays;
      if (entry.triple) state.bottles -= 1;
    }
  });
  if (!taken.length) return { reason: "Your bank has nothing to fill those crates with." };
  const time = tripTime(player, key, state);
  if (state.feed > 0) state.feed -= 1;
  const sure = state.star > 0;
  if (sure) state.star -= 1;
  state.left = (state.left ?? 0) + 1;
  const coming = state.caravans.map((other) => other?.load && other.find?.curio).filter(Boolean);
  const find = Road.find(state, key, state.left, Math.min(1, full / crates(player, state)), { sure, coming, luck: require("../../relics/relics/World.Relics").roadFinds(player) });
  Object.assign(caravan, { find, to: key, plan: list.map(({ id }) => ({ id })), repeat, load: taken, leftAt: at, backAt: at + time, tryAt: 0, waits: null });
  return { crates: taken.length };
}

function bringHome(player, state, caravan) {
  const { to, load, find, backAt } = caravan;
  const coins = load.reduce((sum, entry) => sum + entry.coins, 0);
  const favour = load.reduce((sum, entry) => sum + entry.favour, 0);
  const before = Market.rankOf(state, to);
  hold(state, DATA.kingdoms[to].coin, coins);
  state.favour[to] += favour;
  state.stats.trips += 1;
  const news = tell(state);
  news.trips += 1;
  news.coins[to] = (news.coins[to] ?? 0) + coins;
  emit("collection-log:count", { player, category: LOG_PAGE });
  if (find) foundIt(player, state, news, find);
  for (const entry of load) if (entry.order !== undefined) Orders.arrive(state, to, entry.order, entry.id, entry.part);
  const order = Orders.finish(state, to, backAt);
  if (order) {
    hold(state, DATA.kingdoms[to].coin, order.bonus);
    hold(state, ...order.materials);
    log(player, ...order.materials);
    news.coins[to] += order.bonus;
    news.orders.push({ key: to, name: order.name, does: order.does });
  }
  const after = Market.rankOf(state, to);
  if (after > before) news.ranks[to] = after;
  Object.assign(caravan, { load: null, find: null });
}
/** What was found on the road: a curio is yours for good, the rest goes in the bank. */
function foundIt(player, state, news, { id, amount, curio }) {
  if (curio) state.curios.push(curio);
  else hold(state, id, amount);
  state.stats.finds += 1;
  news.finds.push([id, amount]);
  log(player, id, amount);
}

/** On Repeat: the same goods again, while they pay more than half their price and the bank has them. */
function again(player, state, index, caravan, at, now) {
  const { reason, low } = send(player, index, caravan.to, caravan.plan, at, { repeat: true, least: DATA.repeatFloor });
  if (!reason) return;
  caravan.waits = low ? "price" : "goods";
  caravan.tryAt = low ? at + HOUR : Math.max(at, now) + RETRY;
}

/** The next thing that happens to a caravan by `now`: { index, caravan, at, back } or null. */
function nextTrip(state, now) {
  let next = null;
  state.caravans.forEach((caravan, index) => {
    if (!caravan || index >= caravanCount(state)) return;
    const at = caravan.load ? caravan.backAt : caravan.repeat && caravan.plan.length ? Math.max(caravan.tryAt ?? 0, state.settledAt) : Infinity;
    if (at <= now && (!next || at < next.at)) next = { index, caravan, at, back: !!caravan.load };
  });
  return next;
}

// ---------------------------------------------------------------- settling

const hold = (state, id, amount) => { state.held[id] = (state.held[id] ?? 0) + amount; };
const tell = (state) => (state.news ??= { trips: 0, coins: {}, ranks: {}, made: {}, finds: [], orders: [] });

/** Prices recover from `state.settledAt` to `at`. */
function recover(state, at) {
  const days = Math.max(0, at - state.settledAt) / DAY;
  for (const key of KEYS) {
    const back = DATA.recovers[Market.rankOf(state, key)] * days * (Orders.has(state, key, "recovers") ? 2 : 1);
    for (const id of Object.keys(state.sold[key])) {
      state.sold[key][id] -= back;
      if (!(state.sold[key][id] > 1e-9)) delete state.sold[key][id];
    }
  }
  state.settledAt = Math.max(state.settledAt, at);
}

/** What a machine makes a day now: [id, amount]. */
function makesOf(state, machine) {
  const [id, daily] = machine.makes[state.machines[machine.key]?.makes ?? 0] ?? machine.makes[0];
  const more = KEYS.some((key) => DATA.machineOf[key] === machine.key && Orders.has(state, key, "machine"));
  return [id, more ? daily * 1.5 : daily];
}
/** What the machines made since each was last looked at. */
function runMachines(player, state, now) {
  for (const machine of DATA.machines) {
    if (!Owned.has(player, machine.key)) continue;
    const own = (state.machines[machine.key] ??= { at: now, part: 0, makes: 0 });
    const [id, daily] = makesOf(state, machine);
    const made = own.part + (daily * Math.max(0, now - own.at)) / DAY;
    const whole = Math.floor(made + 1e-6);
    own.part = made - whole;
    own.at = Math.max(own.at, now);
    if (whole <= 0) continue;
    hold(state, id, whole);
    const news = tell(state);
    news.made[id] = (news.made[id] ?? 0) + whole;
  }
  if (state.pearls > 0) {
    const grown = state.pearls * (1 + DATA.oyster.week) ** (Math.max(0, now - (state.pearlsAt ?? now)) / (7 * DAY));
    state.pearls = Math.max(state.pearls, Math.min(DATA.oyster.most, grown));
  }
  state.pearlsAt = Math.max(state.pearlsAt ?? 0, now);
}

/** A new Monday: weekly goods and the smuggler's stock are back. A clock turned back changes nothing. */
function turnWeek(state, now) {
  const key = weekOf(now);
  if (key > state.week.key) state.week = newWeek(key);
}

/** Brings everything up to `now`. */
function settle(player, now = Date.now()) {
  const state = stateOf(player);
  const { trips } = state.stats;
  if (!state.settledAt) state.settledAt = now;
  if (now >= state.settledAt) {
    for (let next = nextTrip(state, now); next; next = nextTrip(state, now)) {
      recover(state, next.at);
      if (next.back) {
        runMachines(player, state, next.at); // a finished order may speed one up from here
        bringHome(player, state, next.caravan);
      }
      if (next.caravan.repeat && next.caravan.plan.length) again(player, state, next.index, next.caravan, next.at, now);
      else if (!next.back) break;
    }
    recover(state, now);
    runMachines(player, state, now);
    turnWeek(state, now);
  }
  deposit(player, state);
  if (state.stats.trips > trips) progressed(player);
  return state;
}

function deposit(player, state) {
  if (Object.keys(state.held).length) RewardScope.run(player, () => Farm.deposit(player, state));
}

/** What the player hasn't been told yet, once: { trips, coins: { key: n }, ranks: { key: rank }, made: { id: n } }. */
function takeNews(player) {
  const state = player.getAttribute(ATTRIBUTE);
  const news = state?.news ?? null;
  if (news) state.news = null;
  return news;
}

/** Everything is `ms` further along (testing, and talents that do so). */
function advance(player, ms) {
  const state = player.getAttribute(ATTRIBUTE);
  if (!(ms > 0) || !state) return false;
  const back = (at) => (at ? at - ms : at);
  state.settledAt = back(state.settledAt);
  state.pearlsAt = back(state.pearlsAt);
  for (const order of Object.values(state.orders ?? {})) order.restAt = back(order.restAt);
  for (const caravan of state.caravans) if (caravan) { caravan.leftAt = back(caravan.leftAt); caravan.backAt = back(caravan.backAt); caravan.tryAt = back(caravan.tryAt); }
  for (const own of Object.values(state.machines)) own.at = back(own.at);
  return true;
}

// ---------------------------------------------------------------- buying

/** Takes every [id, amount], or nothing: returns a reason when something is short. */
function charge(player, costs) {
  const short = costs.find(([id, amount]) => have(player, id) < amount);
  if (short) return `You need ${short[1].toLocaleString("en-US")} ${short[0] === COINS ? "coins" : itemName(short[0]).toLowerCase()}.`;
  RewardScope.run(player, () => { for (const [id, amount] of costs) Farm.take(player, id, amount); });
  return null;
}
/** Puts items in the bank (what doesn't fit waits). */
function give(player, state, items) {
  for (const [id, amount] of items) hold(state, id, amount);
  deposit(player, state);
}

/** The next wagon: { wagon, costs, reason } or null at the last. */
function nextWagon(state) {
  const next = DATA.wagons[state.tier];
  if (!next) return null;
  return { wagon: next, costs: [[COINS, next.coins], ...next.materials], reason: Market.bestRank(state) < next.rank ? `Reach ${DATA.rankNames[next.rank]} with a kingdom first.` : null };
}
function buildWagon(player) {
  const state = settle(player);
  const next = nextWagon(state);
  if (!next) return "Your caravans can't get any bigger.";
  const reason = next.reason ?? charge(player, next.costs);
  if (reason) return reason;
  state.tier += 1;
  progressed(player);
  return null;
}

const shopRow = (key, id) => DATA.shop[key].find((row) => row.id === id) ?? null;
/** What a row costs now. */
const priceOf = (state, key, row) => (Orders.has(state, key, "cheaper") ? Math.max(1, Math.round(row.price * 0.9)) : row.price);
/** How many of a weekly row a week brings. */
const weekly = (state, key, row) => (row.most ?? 1) + (Orders.has(state, key, `extra:${row.id}`) ? 1 : 0);
/** How many of a shop row you may still buy now, or a word for why not: { left, state: "rank" | "owned" | "sold" | null }. */
function available(player, key, row, now = Date.now()) {
  const state = stateOf(player);
  if (Market.rankOf(state, key) < row.rank) return { left: 0, state: "rank" };
  if (row.kind === "owned") return Owned.has(player, row.key) ? { left: 0, state: "owned" } : { left: 1, state: null };
  if (row.kind === "weekly") {
    const left = weekly(state, key, row) - (state.week.bought[row.id] ?? 0);
    return left > 0 ? { left, state: null } : { left: 0, state: "sold" };
  }
  if (row.kind === "resell") {
    const day = Math.floor(now / DAY);
    const bought = state.resold.day === day ? state.resold.bought[row.id] ?? 0 : 0;
    const left = DATA.resellCratesADay[Market.rankOf(state, key)] * 100 - bought;
    return left > 0 ? { left, state: null } : { left: 0, state: "today" };
  }
  return { left: Infinity, state: null };
}
/** An owned thing whose item went missing can be had again. */
const canReplace = (player, row) => row.item === true && Owned.has(player, row.key) && have(player, row.id) === 0 && !Owned.has(player, "endless_overload");

/** Buys from a kingdom's stall, paid in its coin. Returns a reason, or null. */
function buy(player, key, id, amount = 1, now = Date.now()) {
  const row = shopRow(key, id);
  const state = settle(player, now);
  if (!row) return "They don't sell that.";
  if (canReplace(player, row)) { give(player, state, [[id, 1]]); return null; }
  const open = available(player, key, row, now);
  const count = Math.min(Math.floor(amount) || 0, open.left);
  if (!(count > 0)) return { rank: `Reach ${DATA.rankNames[row.rank]} first.`, owned: "You already have that.", sold: "Back on Monday.", today: "That's all for today." }[open.state] ?? "You can't buy that.";
  const reason = charge(player, [[DATA.kingdoms[key].coin, priceOf(state, key, row) * count]]);
  if (reason) return reason;
  if (row.kind === "weekly") state.week.bought[id] = (state.week.bought[id] ?? 0) + count;
  if (row.kind === "resell") {
    const day = Math.floor(now / DAY);
    if (state.resold.day !== day) state.resold = { day, bought: {} };
    state.resold.bought[id] = (state.resold.bought[id] ?? 0) + count;
  }
  log(player, id, count);
  if (row.kind === "owned") {
    Owned.give(player, row.key);
    runMachines(player, state, now); // a machine starts now
    if (!row.item) return null;
  }
  give(player, state, [[id, count]]);
  return null;
}

// ---------------------------------------------------------------- the smuggler

/** This week's stock: { open, treasures: [{ id, coins, coin, worth, bought }], left, heart, legend, swap }. */
function stock(player, now = Date.now()) {
  const state = stateOf(player);
  const rank = Market.bestRank(state);
  const { smuggler: S } = DATA;
  const { week } = state;
  const luck = (...words) => Market.chance(state.seed, "smuggler", week.key, week.roll, ...words);
  const known = KEYS.filter((key) => Market.rankOf(state, key) >= 1);
  if (rank < 1) return { open: false };
  const bought = (id) => week.bought[`t${week.roll}:${id}`] === 1;
  const size = (at) => S.treasures.filter((entry) => entry.rank === at);
  const pick = (at, turn = 0) => { const list = size(at); return list[(Math.floor(luck("t", at) * list.length) + turn) % list.length]; };
  const shown = [];
  for (let at = rank; at > 0 && shown.length < S.treasuresByRank[rank]; at--) shown.push(pick(at));
  // A marker brings one more, from the size under your best.
  for (let extra = 0; extra < week.marker; extra++) shown.push(pick(Math.max(1, rank - 1), 1));
  const coinOf = (id) => DATA.kingdoms[known[Math.floor(luck("coin", id) * known.length)]].coin;
  const treasures = [...new Map(shown.map((entry) => [entry.id, entry])).values()].map((entry) => ({ ...entry, coin: coinOf(entry.id), bought: bought(entry.id) }));
  const byFavour = [...known].sort((a, b) => state.favour[b] - state.favour[a]);
  const heart = rank >= S.heart.rank ? {
    id: S.heart.id, bought: week.bought.heart === 1,
    costs: byFavour.length > 1 ? byFavour.slice(0, 2).map((key) => [DATA.kingdoms[key].coin, S.heart.coins]) : [[DATA.kingdoms[byFavour[0]].coin, S.heart.coins * 2]],
  } : null;
  const legend = rank >= S.legend.rank && legendWeek(now) ? { id: S.legend.id, bought: week.bought.legend === 1, costs: KEYS.map((key) => [DATA.kingdoms[key].coin, S.legend.coins]) } : null;
  const swaps = S.swaps.filter((entry) => entry.rank <= rank);
  const swap = { ...swaps[Math.floor(luck("swap") * swaps.length)], bought: week.bought.swap === 1 };
  return { open: true, treasures, heart, legend, swap };
}

const isTreasure = (id) => DATA.smuggler.treasures.some((entry) => entry.id === id);
/** Buys "swap", "heart", "legend" or a treasure's id from the smuggler. Returns a reason, or null. */
function deal(player, what, now = Date.now()) {
  const state = settle(player, now);
  const seen = stock(player, now);
  if (!seen.open) return "He only deals with traders the kingdoms know.";
  const treasure = seen.treasures.find((entry) => entry.id === what);
  const entry = treasure ?? { swap: seen.swap, heart: seen.heart, legend: seen.legend }[what];
  if (!entry) return "He doesn't have that this week.";
  if (entry.bought) return "That was the only one.";
  const reason = charge(player, treasure ? [[treasure.coin, treasure.coins]] : what === "swap" ? [entry.want] : entry.costs);
  if (reason) return reason;
  state.week.bought[treasure ? `t${state.week.roll}:${what}` : what] = 1;
  const got = what === "swap" ? entry.give : [entry.id, 1];
  give(player, state, [got]);
  log(player, ...got);
  if (isTreasure(got[0])) state.stats.treasures += 1;
  progressed(player);
  return null;
}

// ---------------------------------------------------------------- the oyster and the loom

function movePearls(player, amount) {
  const state = settle(player);
  const coin = DATA.kingdoms.tide.coin;
  if (!Owned.has(player, DATA.oyster.key)) return 0;
  if (amount > 0) {
    const put = Math.floor(Math.min(amount, have(player, coin), DATA.oyster.most - state.pearls));
    if (!(put > 0)) return 0;
    let taken = 0;
    RewardScope.run(player, () => { taken = Farm.take(player, coin, put); });
    state.pearls += taken;
    return taken;
  }
  const out = Math.floor(Math.min(-amount, state.pearls) + 1e-6);
  if (!(out > 0)) return 0;
  state.pearls = Math.max(0, state.pearls - out);
  if (state.pearls < 1) state.pearls = 0;
  give(player, state, [[coin, out]]);
  return out;
}
/** What a machine with a choice makes from now on. */
function chooseMake(player, key, makes) {
  const state = settle(player);
  if (state.machines[key]) Object.assign(state.machines[key], { makes, part: 0 });
}

/** Whether a task's goal is met (plugins/tasks): `count` of wagon, trips, finds, curios, orders, treasures, or a rank with "tide", "sun", "moon". */
function reached(player, goal, count) {
  const state = player.getAttribute(ATTRIBUTE);
  if (!state) return false;
  if (KEYS.includes(goal)) return Market.rankOf(stateOf(player), goal) >= count;
  const have_ = { wagon: state.tier, curios: state.curios?.length, orders: Orders.doneCount(state) }[goal] ?? state.stats?.[goal];
  return (have_ ?? 0) >= count;
}

/** The yard's picture of it (plugins/caravanyard): docs/trading.md. */
function yard(player) {
  const state = stateOf(player);
  const count = caravanCount(state);
  return {
    caravans: [0, 1, 2].map((index) => (index < count ? { tier: state.tier, home: !state.caravans[index]?.load, loaded: false } : null)),
    machines: [...DATA.machines.map(({ key }) => key), DATA.oyster.key].filter((key) => Owned.has(player, key)),
    animals: DATA.animals.filter((key) => Owned.has(player, key)),
  };
}
/** When something next happens by itself, for the plugin's clock. */
function nextDue(player) {
  const state = player.getAttribute(ATTRIBUTE);
  if (!state?.tier) return Infinity;
  return Math.min(Infinity, ...state.caravans.filter(Boolean).map((caravan) => (caravan.load ? caravan.backAt : caravan.repeat ? caravan.tryAt ?? 0 : Infinity)));
}

module.exports = {
  LOG_PAGE, reached, log, progressed, isTreasure, priceOf, weekly, makesOf,
  ATTRIBUTE, COINS, bind, stateOf, settle, takeNews, advance, send, crates, caravanCount, caravanOf, wagon, tripTime, stockOf, nextWagon, buildWagon,
  shopRow, available, canReplace, buy, stock, deal, movePearls, chooseMake, yard, nextDue, have, banked, itemName, theName, give, charge, weekOf, legendWeek,
};
