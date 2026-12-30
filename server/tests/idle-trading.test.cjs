// Run after `yarn build`: node --test tests/idle-trading.test.cjs
// The Idle World's caravans (plugins/trading): settled from the clock alone, exact and once; items idle
// mode never measures; prices, favour, shops, machines and the smuggler; and every view's layout.
process.env.IDLE_WORLD = "1";
process.env.DISABLE_PLAYER_BOTS = "1";
const assert = require("node:assert/strict");
const path = require("node:path");
const { before, after, test } = require("node:test");
const { flawsOf, press, textsOf, SIZES } = require("./helpers/kit-window.cjs");
require("../dist/Server").Server.installProductionPathResolver();
const { CachePipeline } = require("../dist/game/cache/CachePipeline");
const { PluginManager: PM } = require("../dist/plugins/PluginManager");
const { Player } = require("../dist/game/entity/impl/player/Player");
const { PlayerSession } = require("../dist/net/PlayerSession");

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const PEARLS = 56100, CINDERS = 56101, MOONMARKS = 56102, COINS = 995;
const IRON = 440, COAL = 453;
let core, Orders, Road, Kingdoms, Market, Goods, Owned, Window, Plugin, Idle;
before(async () => {
  await CachePipeline.initialize(path.resolve(__dirname, ".."));
  PM.loadFromDirectory(path.resolve(__dirname, "../plugins"));
  core = PM.getCoreApi();
  PM.emitServerStartup({});
  Kingdoms = require("../plugins/trading/trading/Kingdoms.Trading");
  Market = require("../plugins/trading/trading/Market.Trading");
  Orders = require("../plugins/trading/trading/Orders.Trading");
  Road = require("../plugins/trading/trading/Road.Trading");
  Goods = require("../plugins/trading/trading/Goods.Trading");
  Owned = require("../plugins/trading/trading/Owned.Trading");
  Window = require("../plugins/trading/trading/Window.Trading");
  Plugin = require("../plugins/trading/Trading.plugin");
  Idle = require("../plugins/idle/Idle.plugin")._test;
});
after(() => PM.emitServerShutdown({}));

let next = 9800;
function player(t) {
  const ch = { kind: "test", remoteAddress: "127.0.0.1", isOpen: () => true, send: () => true, close() {}, onData() {}, onError() {}, onClose() {} };
  const p = new Player(new PlayerSession(ch));
  p.setIndex(next++); p.setUsername(`trade${next}`); p.setRegistered(true); p.setAttribute("bot-skip-persistence", true);
  p.setLocation(new core.Location(3233, 3295, 0));
  p.said = [];
  p.sendMessage = (line) => { p.said.push(line); };
  t.after(() => p.setRegistered(false));
  return p;
}
const stock = (p, id, amount) => p.getBank(core.Bank.getTabForItem(p, id)).add(new core.Item(id, amount), true);
const have = (p, id) => Kingdoms.have(p, id);
const NO_ORDER = { done: 0, got: {}, restAt: 0 };
/** The odds of a find: none (`quiet`) unless a test asks for them. */
const odds = { ...require("../plugins/trading/data/trading.json").road.odds };
const setOdds = (to) => Object.assign(Market.DATA.road.odds, to);
const quiet = () => setOdds({ tide: 0, sun: 0, moon: 0 });
const loud = (t) => { setOdds(odds); t.after(quiet); };
/** A trader with a wagon, at some favour with every kingdom. */
function trader(t, { tier = 1, favour = 0, now = Date.now(), orders = false, finds = false } = {}) {
  const p = player(t);
  const state = Kingdoms.stateOf(p);
  Object.assign(state, { seed: 7, tier, settledAt: now, favour: { tide: favour, sun: favour, moon: favour } });
  if (!orders) for (const key of Market.KEYS) state.orders[key] = { ...NO_ORDER, sent: Object.fromEntries(Market.DATA.kingdoms[key].goods.map(([id]) => [id, 999])) };
  if (!finds) quiet();
  Kingdoms.settle(p, now);
  return p;
}
/** What a crate of a good pays at full price, not asked for. */
const plain = (key, id) => { const [, , worth] = Market.DATA.kingdoms[key].goods.find(([good]) => good === id); return Math.round(worth * Market.DATA.kingdoms[key].pays); };

test("every item, price and rank in the data exists, and crates are worth what they say", () => {
  const { DATA, KEYS } = Market;
  const real = (id) => assert.ok(core.ItemDefinition.forId(id)?.getName?.(), `item ${id}`);
  const guide = require("../data/definitions/item-guide-prices.json").data;
  for (const key of KEYS) {
    real(DATA.kingdoms[key].coin);
    assert.equal(DATA.kingdoms[key].goods.length, 12);
    for (const [id, crate, worth] of DATA.kingdoms[key].goods) { real(id); assert.ok(Math.abs((guide[id] * crate) / 1000 - worth) <= 1, `${id}: ${(guide[id] * crate) / 1000} is not ${worth}`); }
    for (const row of DATA.shop[key]) { real(row.id); assert.ok(row.price > 0 && row.rank >= 0 && row.rank <= 4 && row.does); assert.equal(row.kind === "owned", !!row.key); }
  }
  for (const entry of [...DATA.smuggler.treasures, ...DATA.wagons.flatMap((w) => w.materials.map(([id]) => ({ id }))), ...DATA.smuggler.swaps.flatMap((s) => [{ id: s.want[0] }, { id: s.give[0] }])]) real(entry.id);
  // A treasure sells for what the smuggler says.
  for (const { id, worth } of DATA.smuggler.treasures) {
    const definition = core.ItemDefinition.forId(id);
    const sells = definition.getGrandExchangeSellValue?.() ?? definition.getGrandExchangeValue();
    assert.ok(Math.abs(sells / 1e6 - worth) / worth < 0.15, `${definition.getName()} sells for ${sells}`);
    assert.ok(definition.isTradeable());
  }
});

test("a trip takes its goods once, brings the shown coins at its hour, and only once", (t) => {
  const now = Date.now();
  const p = trader(t, { now });
  stock(p, IRON, 6000);
  const [first, second] = Market.quote(Kingdoms.stateOf(p), "tide", [{ id: IRON }, { id: IRON }], Kingdoms.stockOf(p), now);
  assert.equal(Math.round(second.share * 100), 85);
  assert.equal(Kingdoms.send(p, 0, "tide", [{ id: IRON }, { id: IRON }, { id: IRON }], now).crates, 2, "a handcart holds two");
  assert.equal(have(p, IRON), 1000);
  assert.ok(Kingdoms.send(p, 0, "tide", [{ id: IRON }], now).reason, "it's on the road");
  Kingdoms.settle(p, now + 6 * HOUR - 1000);
  assert.equal(have(p, PEARLS), 0);
  Kingdoms.settle(p, now + 6 * HOUR);
  assert.equal(have(p, PEARLS), first.coins + second.coins);
  const favour = Kingdoms.stateOf(p).favour.tide;
  assert.equal(favour, first.favour + second.favour);
  for (let i = 0; i < 5; i++) Kingdoms.settle(p, now + 7 * HOUR + i);
  assert.equal(have(p, PEARLS), first.coins + second.coins);
  assert.equal(Kingdoms.stateOf(p).favour.tide, favour);
});

test("a part crate pays its part, and a crate with nothing in it stays home", (t) => {
  const now = Date.now();
  const p = trader(t, { now });
  stock(p, IRON, 1250);
  const quote = Market.quote(Kingdoms.stateOf(p), "tide", [{ id: IRON }, { id: COAL }], Kingdoms.stockOf(p), now);
  assert.equal(quote.length, 1);
  assert.equal(quote[0].part, 0.5);
  assert.ok(Math.abs(quote[0].coins * 2 - plain("tide", IRON) * (quote[0].request ? 1.5 : 1)) <= 2);
  assert.match(Kingdoms.send(p, 0, "tide", [{ id: COAL }], now).reason, /nothing/);
});

test("a caravan on repeat makes the same trips in one long absence as in many short looks", (t) => {
  const now = Date.now();
  const run = (steps) => {
    const p = trader(t, { now, tier: 2 });
    stock(p, IRON, 40_000); stock(p, COAL, 40_000);
    Kingdoms.send(p, 0, "tide", [{ id: IRON }, { id: IRON }, { id: COAL }, { id: COAL }], now, { repeat: true });
    for (let i = 1; i <= steps; i++) Kingdoms.settle(p, now + (3 * DAY * i) / steps);
    return { pearls: have(p, PEARLS), iron: have(p, IRON), coal: have(p, COAL), favour: Kingdoms.stateOf(p).favour.tide, trips: Kingdoms.stateOf(p).news.trips };
  };
  const once = run(1);
  assert.ok(once.trips >= 3 && once.trips <= 12, `${once.trips} trips`);
  const often = run(400);
  assert.equal(often.trips, once.trips);
  assert.ok(Math.abs(often.pearls - once.pearls) <= once.trips * 4, `${often.pearls} and ${once.pearls}`);
});

test("repeat waits for goods, and leaves by itself once they're there", (t) => {
  const now = Date.now();
  const p = trader(t, { now });
  stock(p, IRON, 2500);
  Kingdoms.send(p, 0, "tide", [{ id: IRON }], now, { repeat: true });
  Kingdoms.settle(p, now + 20 * HOUR);
  const caravan = Kingdoms.stateOf(p).caravans[0];
  assert.equal(caravan.load, null);
  assert.equal(caravan.waits, "goods");
  stock(p, IRON, 2500);
  Kingdoms.settle(p, now + 20 * HOUR + 61_000);
  assert.ok(caravan.load);
  assert.ok(caravan.backAt > now + 25 * HOUR, "it left when the goods came, not before");
});

test("selling a lot lowers the price to a floor, and days bring it back", (t) => {
  const now = Date.now();
  const p = trader(t, { now });
  const state = Kingdoms.stateOf(p);
  state.sold.tide[IRON] = 9;
  assert.equal(Market.crate(state, "tide", Market.goodOf(state, "tide", IRON), now).share, 0.4);
  Kingdoms.settle(p, now + 4 * DAY);
  assert.ok(Math.abs(state.sold.tide[IRON] - 7) < 0.01, "half a crate a day for a stranger");
  Kingdoms.settle(p, now + 40 * DAY);
  assert.equal(state.sold.tide[IRON], undefined);
});

test("a clock set back gives nothing twice", (t) => {
  const now = Date.now();
  const p = trader(t, { now });
  Owned.give(p, "crab_pots");
  Kingdoms.settle(p, now);
  Kingdoms.settle(p, now + DAY);
  const sharks = have(p, 383);
  assert.equal(sharks, 250);
  Kingdoms.settle(p, now);
  Kingdoms.settle(p, now + DAY);
  assert.equal(have(p, 383), sharks);
});

test("ranks open goods, caravans and stalls; wagons cost what they say", (t) => {
  const p = trader(t, { tier: 0 });
  const state = Kingdoms.stateOf(p);
  assert.equal(Kingdoms.caravanCount(state), 0);
  assert.match(Kingdoms.buildWagon(p), /250,000 coins/);
  stock(p, COINS, 7_000_000); stock(p, 8778, 100); stock(p, 8782, 200); stock(p, 2353, 200);
  assert.equal(Kingdoms.buildWagon(p), null);
  assert.equal(Kingdoms.buildWagon(p), null);
  assert.equal(have(p, COINS), 5_750_000);
  assert.match(Kingdoms.buildWagon(p), /Reach Trader/);
  assert.equal(Market.goodsOf(state, "tide").filter((good) => !good.resell).length, 4);
  state.favour.tide = 5000;
  assert.equal(Market.goodsOf(state, "tide").filter((good) => !good.resell).length, 8);
  assert.equal(Kingdoms.buildWagon(p), null);
  assert.equal(have(p, 8782), 0);
  assert.equal(Kingdoms.caravanCount(state), 1);
  Object.assign(state.favour, { tide: 25_000, sun: 25_000 });
  assert.equal(Kingdoms.caravanCount(state), 2);
  Object.assign(state.favour, { tide: 70_000, sun: 70_000, moon: 70_000 });
  assert.equal(Kingdoms.caravanCount(state), 3);
  Owned.give(p, "sea_turtle");
  assert.equal(Kingdoms.crates(p), 7);
  // The last one: 80M, for a Royal friend.
  state.tier = 5;
  stock(p, 995, 80_000_000);
  stock(p, 52002, 6);
  assert.match(Kingdoms.buildWagon(p), /Reach Royal/);
  state.favour.tide = 1_000_000;
  assert.equal(Kingdoms.buildWagon(p), null);
  assert.deepEqual([state.tier, Kingdoms.wagon(state).name, Kingdoms.crates(p)], [6, "Royal caravan", 17]);
  assert.equal(Kingdoms.nextWagon(state), null);
});

test("the stalls: ranks, once a week, for good, and only so much to sell on a day", (t) => {
  const p = trader(t, { favour: 5000 });
  const state = Kingdoms.stateOf(p);
  stock(p, PEARLS, 200_000);
  assert.match(Kingdoms.buy(p, "tide", 56116), /Friend/);
  assert.equal(Kingdoms.buy(p, "tide", 56110, 5), null);
  assert.equal(have(p, 56110), 5);
  assert.equal(have(p, PEARLS), 199_800);
  assert.equal(Kingdoms.buy(p, "tide", 56112), null);
  assert.match(Kingdoms.buy(p, "tide", 56112), /Monday/);
  Kingdoms.settle(p, Date.now() + 7 * DAY);
  assert.equal(state.week.bought[56112], undefined);
  state.favour.tide = 150_000;
  assert.equal(Kingdoms.buy(p, "tide", 56103, 1000), null);
  assert.equal(have(p, 56103), 400);
  assert.match(Kingdoms.buy(p, "tide", 56103, 100), /today/);
  assert.equal(Kingdoms.buy(p, "tide", 56120), null);
  assert.equal(have(p, 56120), 1);
  assert.match(Kingdoms.buy(p, "tide", 56120), /already/);
  Kingdoms.charge(p, [[56120, 1]]);
  const pearls = have(p, PEARLS);
  assert.equal(Kingdoms.buy(p, "tide", 56120), null, "a lost flask is replaced");
  assert.equal(have(p, PEARLS), pearls);
});

test("machines, the harbour seal and the oyster", (t) => {
  const now = Date.now();
  const p = trader(t, { now, favour: 150_000 });
  Owned.give(p, "rune_loom"); Owned.give(p, "harbour_seal"); Owned.give(p, "giant_oyster");
  Kingdoms.settle(p, now);
  assert.equal(Kingdoms.tripTime(p, "tide"), 4.8 * HOUR);
  stock(p, PEARLS, 10_000);
  assert.equal(Kingdoms.movePearls(p, Infinity), 10_000);
  Kingdoms.settle(p, now + 7 * DAY);
  assert.equal(have(p, 565), 750 * 7);
  assert.equal(Math.round(Kingdoms.stateOf(p).pearls), 10_300);
  Kingdoms.chooseMake(p, "rune_loom", 1);
  assert.equal(Kingdoms.stateOf(p).machines.rune_loom.makes, 1);
});

test("selling on: the good is bought in one kingdom, sold in the next, and the news moves its price", (t) => {
  const now = Date.now();
  const p = trader(t, { now, favour: 25_000 });
  const state = Kingdoms.stateOf(p);
  stock(p, 56103, 200);
  const route = Market.DATA.resell[0];
  const { times } = Market.newsOf(state, route, now);
  const [crate] = Market.quote(state, "sun", [{ id: 56103 }], Kingdoms.stockOf(p), now);
  assert.equal(crate.coins, Math.round(600 * times));
  assert.equal(Market.quote(state, "tide", [{ id: 56103 }], Kingdoms.stockOf(p), now).length, 0);
  // Over a long time every kind of news comes by, about as often as it should.
  const seen = Array.from({ length: 2000 }, (_, i) => Market.newsOf(state, route, now, i).times);
  const mean = seen.reduce((sum, n) => sum + n, 0) / seen.length;
  assert.ok(mean > 1.05 && mean < 1.25, `on average x${mean}`);
  assert.equal(new Set(seen).size, 4);
  // A normal crate earns about as much as it cost, a festival far more, and plenty is a small loss.
  const profit = Market.DATA.resellNews.map((entry) => route.sells * entry.times - route.stack * route.price);
  assert.deepEqual(profit.map(Math.round), [900, 600, 300, -30]);
  // "Fill for me" never sells them on at a loss: they wait in the bank for better news.
  const only = (id) => (id === 56103 ? 1000 : 0);
  for (let i = 0; i < 40; i++) {
    const then = now + i * Market.DATA.newsDays * 86_400_000;
    const plan = Market.best(state, "sun", [], 6, only, then);
    for (const row of Market.quote(state, "sun", plan, only, then)) assert.ok(row.coins >= 300, `${row.coins} coins`);
    assert.equal(plan.length > 0, Market.newsOf(state, route, then).times >= 1);
  }
});

test("the smuggler: nothing for strangers, the week's stock stays the same, and each deal is once", (t) => {
  const p = trader(t);
  assert.equal(Kingdoms.stock(p).open, false);
  const state = Kingdoms.stateOf(p);
  const sizes = [0, 1, 2, 3, 3];
  [0, 5000, 25_000, 70_000, 150_000].forEach((favour, rank) => {
    if (!rank) return;
    state.favour = { tide: favour, sun: favour, moon: favour };
    const seen = Kingdoms.stock(p);
    assert.equal(seen.treasures.length, sizes[rank]);
    assert.equal(seen.treasures[0].rank, rank, "the biggest is your rank's");
    assert.deepEqual(Kingdoms.stock(p), seen);
  });
  const [big] = Kingdoms.stock(p).treasures;
  for (const coin of [PEARLS, CINDERS, MOONMARKS]) stock(p, coin, 60_000);
  assert.equal(Kingdoms.deal(p, big.id), null);
  assert.equal(have(p, big.id), 1);
  assert.equal(have(p, big.coin), 60_000 - big.coins);
  assert.match(Kingdoms.deal(p, big.id), /only one/);
  const { swap } = Kingdoms.stock(p);
  assert.match(Kingdoms.deal(p, "swap"), /You need/);
  stock(p, swap.want[0], swap.want[1]);
  assert.equal(Kingdoms.deal(p, "swap"), null);
  assert.equal(have(p, swap.want[0]), 0);
  assert.equal(Kingdoms.deal(p, "heart"), null);
  assert.equal(have(p, 56172), 1);
  // A marker brings one more; the lamp's wish brings new ones.
  const before = Kingdoms.stock(p).treasures.length;
  stock(p, Goods.ID.marker, 1);
  assert.equal(Goods.useMarker(p), null);
  assert.equal(Kingdoms.stock(p).treasures.length, before + 1);
  stock(p, Goods.ID.lamp, 1);
  assert.ok(Goods.wish(p, "stock").said);
  assert.ok(Kingdoms.stock(p).treasures.every((entry) => !entry.bought));
});

test("a strange swap always gives more than it takes, and never the world", () => {
  const guide = require("../data/definitions/item-guide-prices.json").data;
  // A foreign coin is worth about 2,000 GP with him; a piece of forge material costs 1,000 of them.
  const worth = { 56172: 12e6, 56114: 2e6, 56134: 2e6, 56153: 2e6 };
  for (const { want, give } of Market.DATA.smuggler.swaps) {
    const takes = guide[want[0]] * want[1];
    const gives = give[1] * (worth[give[0]] ?? Market.DATA.smuggler.treasures.find((entry) => entry.id === give[0]).worth * 1e6);
    assert.ok(gives / takes >= 1.05 && gives / takes <= 4, `${want} for ${give}: ${(gives / takes).toFixed(2)}`);
  }
});

test("the bottle, the lamp, the chest and the mirror", (t) => {
  const now = Date.now();
  const p = trader(t, { now, favour: 5000 });
  stock(p, Goods.ID.bottle, 1); stock(p, IRON, 5000);
  assert.equal(Goods.openBottle(p), null);
  const [triple, normal] = Market.quote(Kingdoms.stateOf(p), "tide", [{ id: IRON, triple: true }, { id: IRON }], Kingdoms.stockOf(p), now);
  assert.ok(triple.coins > normal.coins * 3);
  Kingdoms.send(p, 0, "tide", [{ id: IRON, triple: true }, { id: IRON, triple: true }], now);
  assert.equal(Kingdoms.stateOf(p).caravans[0].load.reduce((sum, entry) => sum + entry.coins, 0), triple.coins + normal.coins, "one bottle, one crate");
  assert.equal(Kingdoms.stateOf(p).bottles, 0);
  stock(p, Goods.ID.lamp, 1);
  assert.ok(Goods.wish(p, 52000).said);
  assert.equal(have(p, 52000), 6);
  assert.ok(Goods.wish(p, 52000).reason);
  stock(p, 4151, 1); stock(p, 20997, 1); stock(p, Goods.ID.mirror, 1); stock(p, PEARLS, 5);
  const choices = Goods.mirrorChoices(core, p).map((entry) => entry.id);
  assert.ok(choices.includes(4151));
  assert.ok(!choices.includes(20997), "a twisted bow is worth too much");
  assert.ok(choices.every((id) => id < 50000 && id !== COINS));
  assert.ok(Goods.copy(core, p, 20997));
  assert.equal(Goods.copy(core, p, 4151), null);
  assert.equal(have(p, 4151), 2);
  assert.equal(have(p, Goods.ID.mirror), 0);
  for (let i = 0; i < 300; i++) { const [id, amount] = Goods.rollChest(p); assert.ok(core.ItemDefinition.forId(id) && amount >= 1); }
});

test("nothing it moves is measured as what the player idles, and the recap tells it once", (t) => {
  const now = Date.now();
  const p = trader(t, { now });
  stock(p, IRON, 5000);
  Owned.give(p, "crab_pots"); Kingdoms.settle(p, now);
  Kingdoms.send(p, 0, "tide", [{ id: IRON }, { id: IRON }], now);
  Kingdoms.advance(p, 10 * HOUR);
  const request = { player: p, trade: null };
  PM.emitCustomEvent("idle-world:trade-away", request);
  assert.match(request.trade.name, /1 caravan home/);
  assert.match(request.trade.about, /pearls/);
  assert.equal(request.trade.icons.length, 2);
  const again = { player: p, trade: null };
  PM.emitCustomEvent("idle-world:trade-away", again);
  assert.equal(again.trade, null);
});

test("the road, the orders and the curios are whole: real items, goods a rank can sell, perks once", () => {
  const { DATA, KEYS } = Market;
  const real = (id) => assert.ok(core.ItemDefinition.forId(id)?.getName?.(), `item ${id}`);
  DATA.log.forEach(real); DATA.curios.forEach(({ id }) => real(id));
  assert.equal(new Set(DATA.log).size, DATA.log.length);
  const { finds } = DATA.road;
  assert.ok(finds.curio + finds.treasure + finds.material + finds.vials < 1);
  for (const key of KEYS) {
    assert.equal(DATA.road.stops[key].length, 5);
    DATA.road.vialsOf[key].forEach(real);
    assert.ok(DATA.shop[key].filter((row) => row.rank === 0).length >= 2, "something to buy from day one");
    const perks = DATA.orders[key].map(({ perk }) => perk);
    assert.equal(new Set(perks).size, perks.length);
    DATA.orders[key].forEach(({ goods, perk }, rank) => {
      const sold = DATA.kingdoms[key].goods.slice(0, DATA.kinds[rank]).map(([id]) => id);
      for (const [id] of goods) assert.ok(sold.includes(id), `${key} order ${rank + 1}: ${id}`);
      if (perk.startsWith("extra:")) assert.equal(DATA.shop[key].find((row) => row.id === Number(perk.slice(6)))?.kind, "weekly");
    });
  }
});

test("a grand order: its crates pay full price, count when they arrive, and it pays once", (t) => {
  const now = Date.now();
  const p = trader(t, { now, tier: 5, orders: true });
  const state = Kingdoms.stateOf(p);
  const order = Orders.current(state, "tide", now);
  assert.deepEqual(order.goods.map(({ need }) => need), [3, 3]);
  stock(p, IRON, 30_000); stock(p, 1515, 30_000);
  assert.deepEqual(Market.best(state, "tide", [], 6, Kingdoms.stockOf(p), now).map(({ id }) => id), [1515, 1515, 1515, IRON, IRON, IRON], "Fill for me starts with the order");
  const quote = Market.quote(state, "tide", Array(5).fill({ id: IRON }), Kingdoms.stockOf(p), now);
  assert.deepEqual(quote.map(({ share, order: wanted }) => [Math.round(share * 100), wanted]), [[100, true], [100, true], [100, true], [100, false], [85, false]]);
  Kingdoms.send(p, 0, "tide", [...Array(3).fill({ id: IRON }), ...Array(2).fill({ id: 1515 })], now);
  assert.equal(state.sold.tide[IRON], undefined, "the price didn't fall");
  assert.equal(Orders.wants(state, "tide", IRON, now), 0, "all of it is on the road");
  assert.equal(Orders.current(state, "tide", now).goods[1].got, 0);
  Kingdoms.settle(p, now + 6 * HOUR);
  assert.equal(state.orders.tide.done, 0);
  const pearls = have(p, PEARLS), bars = have(p, 56114);
  const last = Market.quote(state, "tide", [{ id: 1515 }], Kingdoms.stockOf(p), now + 6 * HOUR)[0].coins;
  Kingdoms.send(p, 0, "tide", [{ id: 1515 }], now + 6 * HOUR);
  Kingdoms.settle(p, now + 12 * HOUR);
  assert.equal(state.orders.tide.done, 1);
  assert.equal(have(p, PEARLS) - pearls, last + order.bonus);
  assert.equal(have(p, 56114) - bars, 1);
  assert.equal(Market.requests(state, "tide", now).length, 3, "the perk works");
  Kingdoms.settle(p, now + 20 * HOUR);
  assert.equal(have(p, PEARLS) - pearls, last + order.bonus, "paid once");
  assert.equal(Orders.current(state, "tide", now).locked, 1, "the next waits for Trader");
  assert.ok(Kingdoms.reached(p, "orders", 1) && Kingdoms.reached(p, "trips", 2) && !Kingdoms.reached(p, "trips", 3));
});

test("after four orders a standing order comes back each week, and advance moves its day", (t) => {
  const now = Date.now();
  const p = trader(t, { now, tier: 5, favour: 200_000, orders: true });
  const state = Kingdoms.stateOf(p);
  state.orders.moon = { done: 4, sent: {}, got: {}, restAt: 0 };
  const order = Orders.current(state, "moon", now);
  assert.equal(order.goods.length, 2);
  assert.notEqual(order.goods[0].id, order.goods[1].id);
  for (const { id, need } of order.goods) Orders.arrive(state, "moon", Orders.leave(state, "moon", id, need), id, need);
  assert.ok(Orders.finish(state, "moon", now));
  assert.equal(Orders.finish(state, "moon", now), null);
  assert.equal(Orders.wants(state, "moon", Orders.current(state, "moon", now).goods[0].id, now), 0);
  Kingdoms.advance(p, 7 * DAY);
  assert.equal(Orders.current(state, "moon", Date.now() + 1000).restAt, null);
  assert.equal(new Set(Orders.perks(state).map(({ does }) => does)).size, 4);
});

test("the road: about as many finds as it says, the same however often you look, each curio once", (t) => {
  loud(t);
  const now = Date.now();
  const p = trader(t, { now, finds: true });
  const state = Kingdoms.stateOf(p);
  for (const key of Market.KEYS) {
    let found = 0, curios = 0;
    for (let trip = 0; trip < 4000; trip++) { const find = Road.find(state, key, `${key}${trip}`, 1); found += !!find; curios += !!find?.curio; if (find) assert.ok(find.amount > 0 && find.stop !== 2); }
    assert.ok(Math.abs(found / 4000 - odds[key]) < 0.03, `${key}: ${found / 4000}`);
    assert.ok(Math.abs(curios / found - 0.04) < 0.02, `${key}: ${curios / found}`);
  }
  state.curios = Market.DATA.curios.map(({ key }) => key);
  for (let trip = 0; trip < 2000; trip++) assert.ok(!Road.find(state, "moon", trip, 1)?.curio);
  assert.equal(Kingdoms.tripTime(p, "moon"), 20 * HOUR);
  const run = (steps) => {
    const q = trader(t, { now, finds: true });
    stock(q, 379, 100_000);
    Kingdoms.send(q, 0, "sun", [{ id: 379 }], now, { repeat: true });
    for (let i = 1; i <= steps; i++) Kingdoms.settle(q, now + (20 * DAY * i) / steps);
    const { stats, curios } = Kingdoms.stateOf(q);
    return { stats, curios, news: Kingdoms.stateOf(q).news.finds };
  };
  const once = run(1);
  assert.ok(once.stats.finds > 0);
  assert.deepEqual(run(300), once);
});

test("a find shows once the caravan reaches the place, and comes home with it", (t) => {
  const now = Date.now();
  const p = trader(t, { now });
  const state = Kingdoms.stateOf(p);
  stock(p, IRON, 5000); stock(p, 56189, 1); stock(p, 56186, 1);
  assert.equal(Goods.ready(p, "star"), null);
  assert.equal(Goods.ready(p, "feed"), null);
  assert.ok(Goods.ready(p, "feed"), "only one");
  Kingdoms.send(p, 0, "tide", [{ id: IRON }], now);
  const [caravan] = state.caravans;
  assert.ok(caravan.find, "the star");
  assert.equal(caravan.backAt - now, 4.5 * HOUR, "the feed");
  assert.deepEqual([state.star, state.feed], [0, 0]);
  Object.assign(caravan, { find: { id: 56190, amount: 1, stop: 3, curio: "sea_chart" } });
  assert.equal(Road.where(caravan, now + HOUR).seen, false);
  assert.deepEqual([Road.where(caravan, now + 3 * HOUR).place, Road.where(caravan, now + 3 * HOUR).seen], ["Shipwreck Beach", true]);
  Kingdoms.settle(p, now + 5 * HOUR);
  assert.deepEqual(state.curios, ["sea_chart"]);
  assert.equal(have(p, 56190), 0, "a curio is kept, not banked");
  assert.equal(Kingdoms.tripTime(p, "tide"), 5 * HOUR);
  const ItemsLogged = p.getAttribute("clog.items") ?? {};
  assert.equal(ItemsLogged[56190], 1, "it's in the collection log");
});

test("starter goods: open to strangers, so many a week, and a lesson is a reward by your level", (t) => {
  const now = Date.now();
  const p = trader(t, { now });
  stock(p, PEARLS, 1000);
  for (let i = 0; i < 2; i++) assert.equal(Kingdoms.buy(p, "tide", 56185, 5, now), null);
  assert.match(Kingdoms.buy(p, "tide", 56185, 1, now), /Monday/);
  assert.equal(have(p, PEARLS), 750);
  const fishing = core.Skill.FISHING;
  const before = p.getSkillManager().getExperience(fishing);
  const { xp, skill } = Goods.lesson(core, p, 56185);
  assert.equal(skill, "Fishing");
  assert.equal(p.getSkillManager().getExperience(fishing) - before, xp);
  assert.equal(have(p, 56185), 9);
});

test("trading tasks and the Caravan Trading page of the collection log", (t) => {
  const Catalog = require("../plugins/tasks/tasks/Catalog.Tasks");
  const Data = require("../plugins/achievements/collectionlog/Data.CollectionLog");
  const page = Data.tabs().find((tab) => tab.name === "Other").categories.find(({ name }) => name === Kingdoms.LOG_PAGE);
  assert.deepEqual([...page.items], Market.DATA.log);
  const rows = Data.contentRows();
  assert.ok(rows[1].rows.some(({ entries }) => entries.some(([, struct]) => struct === page.struct)));
  const { custom } = require("../plugins/tasks/data/tasks.json").collection;
  for (const id of Market.DATA.log) assert.ok(custom[id] > 0, `points for ${id}`);
  const trade = Catalog.tasks().filter(({ id }) => String(id).startsWith("trade-"));
  assert.ok(trade.length > 30, `${trade.length} tasks`);
  const p = trader(t, { favour: 30_000 });
  const ids = [...Catalog.satisfied(p, ["trading"])].map((entry) => entry.id ?? entry);
  assert.ok(ids.includes("trade-moon-2") && !ids.includes("trade-moon-3"));
});

test("every view fits at every size, for a new trader and a royal one", (t) => {
  const kit = Window.WINDOW;
  const flaws = new Set();
  const look = (p, view, where) => {
    kit.open(p, view);
    for (const [size, at] of Object.entries(SIZES)) for (const flaw of flawsOf(kit.sceneOf(p, at))) flaws.add(`${where} (${size}): ${flaw}`);
  };
  const fresh = trader(t, { tier: 0 });
  const royal = trader(t, { tier: 5, favour: 1_234_567 });
  for (const key of ["sea_turtle", "fire_camel", "frost_elk", "crab_pots", "rune_loom", "scarab_miners", "potion_still", "giant_oyster"]) Owned.give(royal, key);
  for (const key of Market.KEYS) for (const [id, crate] of Market.DATA.kingdoms[key].goods) stock(royal, id, crate * 40);
  for (const coin of [PEARLS, CINDERS, MOONMARKS]) stock(royal, coin, 999_999);
  Kingdoms.stateOf(royal).bottles = 1;
  Kingdoms.stateOf(royal).held = { 440: 12_345_678 };
  const mid = trader(t, { tier: 3, favour: 30_000 });
  for (const [who, p] of [["new", fresh], ["friend", mid], ["royal", royal]]) {
    for (const tab of Window.TABS) look(p, { tab: tab.key }, `${who} ${tab.label}`);
    for (const at of Market.KEYS) for (const row of Market.DATA.shop[at]) look(p, { tab: "shops", at, pick: row.id }, `${who} ${at} ${row.id}`);
    look(p, { tab: "caravans", build: true }, `${who} build`);
    for (const key of Market.KEYS) look(p, { tab: "caravans", load: 0, to: key, plan: [] }, `${who} load ${key}`);
    for (const special of ["lamp", "mirror"]) look(p, { special }, `${who} ${special}`);
  }
  // Every smuggler stock of a year.
  for (let week = 0; week < 52; week++) { Kingdoms.stateOf(royal).week.key = week; look(royal, { tab: "smuggler" }, `smuggler ${week}`); }
  for (const key of Market.KEYS) {
    const plan = Market.best(Kingdoms.stateOf(royal), key, [], 15, Kingdoms.stockOf(royal), Date.now());
    look(royal, { tab: "caravans", load: 0, to: key, plan }, `full ${key}`);
    Kingdoms.send(royal, Market.KEYS.indexOf(key), key, plan, Date.now(), { repeat: true });
    look(royal, { tab: "caravans", load: Market.KEYS.indexOf(key) }, `on the road ${key}`);
  }
  look(royal, { tab: "caravans" }, "three on the road");
  for (const key of Market.KEYS) look(mid, { tab: "caravans", load: 0, to: key, plan: Market.goodsOf(Kingdoms.stateOf(mid), key).slice(0, 6).map(({ id }) => ({ id })) }, `nothing in the bank ${key}`);
  // Orders at every step, everything found, and a find on board at each place.
  const state = Kingdoms.stateOf(royal);
  state.curios = Market.DATA.curios.map(({ key }) => key);
  for (let done = 0; done <= 6; done++) for (const resting of [false, true]) {
    for (const key of Market.KEYS) state.orders[key] = { done, sent: {}, got: { 440: 1.5 }, restAt: resting ? Date.now() + 3 * DAY : 0 };
    look(royal, { tab: "news" }, `orders ${done}`);
    for (const at of Market.KEYS) look(royal, { tab: "shops", at }, `stall ${done}`);
    look(royal, { tab: "yard" }, `yard ${done}`);
  }
  for (const id of Market.DATA.log) for (const caravan of state.caravans) {
    Object.assign(caravan, { find: { id, amount: 80, stop: 4 }, leftAt: Date.now() - 9.5 * HOUR, backAt: Date.now() + HOUR });
    look(royal, { tab: "caravans" }, `found ${id}`);
  }
  look(royal, { tab: "caravans", load: 1 }, "found");
  for (const key of Market.KEYS) { fresh.setAttribute("trading", undefined); Object.assign(Kingdoms.stateOf(fresh), { tier: 1, star: 1 }); look(fresh, { tab: "news" }, "first orders"); look(fresh, { tab: "caravans", load: 0, to: key, plan: [] }, `first order ${key}`); }
  assert.deepEqual([...flaws].slice(0, 25), [], `${flaws.size} flaws`);
});

test("by hand: build a cart, fill it for me, send it, buy at the stall", (t) => {
  const p = trader(t, { tier: 0 });
  stock(p, COINS, 1_000_000); stock(p, IRON, 5000); stock(p, COAL, 4000);
  const kit = Window.WINDOW;
  PM.emitCommand({ player: p, base: "trade", command: "trade", parts: ["trade"], handled: false });
  assert.ok(kit.isOpen(p));
  press(kit, p, /^Build$/); press(kit, p, /^Build$/);
  assert.equal(Kingdoms.stateOf(p).tier, 1);
  press(kit, p, /^Load$/);
  press(kit, p, /^Fill for me$/);
  assert.equal(kit.stateOf(p).view.plan.length, 2);
  press(kit, p, /^Send: /);
  assert.ok(Kingdoms.stateOf(p).caravans[0].load);
  assert.ok(textsOf(kit, p).some((words) => /Back in/.test(words)));
  Kingdoms.stateOf(p).favour.tide = 5000;
  stock(p, PEARLS, 100);
  PM.emitCustomEvent("trading:open", { player: p, view: "tide" });
  press(kit, p, /^Ranged overload$/);
  press(kit, p, /^Buy 1$/);
  assert.equal(have(p, 56110), 1);
});

test("by hand: goods come out again with -, a tap on the crate or Empty all, and full crates say so", (t) => {
  const p = trader(t, { tier: 2 });
  stock(p, IRON, 30_000); stock(p, COAL, 500);
  const kit = Window.WINDOW;
  kit.open(p, { tab: "caravans", load: 0, to: "tide" });
  const plan = () => kit.stateOf(p).view.plan.map(({ id }) => id);
  for (const good of [/^Iron ore$/, /^Coal$/, /^Iron ore$/]) press(kit, p, good);
  assert.deepEqual(plan(), [IRON, COAL, IRON]);
  press(kit, p, /^Coal$/);
  assert.match(p.said.at(-1), /no more coal/);
  press(kit, p, /^-$/); // iron's comes first
  assert.deepEqual(plan(), [IRON, COAL]);
  press(kit, p, /^x 500$/); // the crate with 500 coal
  assert.deepEqual(plan(), [IRON]);
  for (let i = 0; i < 3; i++) press(kit, p, /^Iron ore$/);
  press(kit, p, /^Iron ore$/);
  assert.equal(plan().length, 4);
  assert.match(p.said.at(-1), /Every crate is full/);
  press(kit, p, /^Empty all$/);
  assert.deepEqual(plan(), []);
  assert.ok(have(p, IRON) === 30_000 && !Kingdoms.stateOf(p).caravans[0].load, "nothing left the bank");
});

test("an order says how many items it wants, what's loaded, on the road and there", (t) => {
  const now = Date.now();
  const p = trader(t, { now, tier: 2, orders: true });
  stock(p, 561, 7000);
  const kit = Window.WINDOW;
  const says = (words) => assert.ok(textsOf(kit, p).includes(words), `${words} in ${JSON.stringify(textsOf(kit, p))}`);
  kit.open(p, { tab: "news" });
  says("0 / 6,000"); says("3 crates of 2,000"); says("In your bank: 7,000");
  kit.open(p, { tab: "caravans", load: 0, to: "moon" });
  press(kit, p, /^Nature rune$/); // the order's own row isn't a button, the good is
  says("2,000 loaded"); says("for 2,000");
  Kingdoms.send(p, 0, "moon", [{ id: 561 }], now);
  kit.open(p, { tab: "news" });
  says("2,000 on the road");
  Kingdoms.settle(p, now + 25 * HOUR);
  kit.open(p, { tab: "news" });
  says("2,000 / 6,000");
});

test("Repeat turned off at home stops a waiting caravan, and loading holds it back", (t) => {
  const now = Date.now();
  const p = trader(t, { now });
  const state = Kingdoms.stateOf(p);
  state.caravans[0] = { to: "tide", plan: [{ id: IRON }], repeat: true, load: null, waits: "goods", backAt: 0, leftAt: 0, tryAt: 0 };
  const kit = Window.WINDOW;
  stock(p, COAL, 4000);
  kit.open(p, { tab: "caravans", load: 0 });
  press(kit, p, /^Coal$/);
  stock(p, IRON, 5000);
  Kingdoms.settle(p, now + 1000);
  assert.equal(state.caravans[0].load, null, "it waits while you load");
  press(kit, p, /^Repeat: on$/);
  Kingdoms.settle(p, now + DAY);
  assert.equal(state.caravans[0].load, null);
  assert.equal(have(p, IRON), 5000);
});

test("Fill for me replaces crates the bank has nothing for, and a few items aren't a full caravan", (t) => {
  const now = Date.now();
  const p = trader(t, { now, finds: true });
  loud(t);
  stock(p, IRON, 30_000);
  const kit = Window.WINDOW;
  kit.open(p, { tab: "caravans", load: 0, to: "tide", plan: [{ id: COAL }, { id: COAL }] });
  press(kit, p, /^Fill for me$/);
  assert.deepEqual(kit.stateOf(p).view.plan.map(({ id }) => id), [IRON, IRON]);
  setOdds({ tide: 1 });
  let finds = 0;
  for (let trip = 0; trip < 60; trip++) {
    const one = trader(t, { now, finds: true });
    Kingdoms.stateOf(one).left = trip;
    stock(one, IRON, 1); stock(one, COAL, 1);
    Kingdoms.send(one, 0, "tide", [{ id: IRON }, { id: COAL }], now);
    if (Kingdoms.stateOf(one).caravans[0].find) finds++;
  }
  assert.ok(finds <= 2, `${finds} finds with two items`);
});

test("opened again on another view while it's open, a window hides what only the first one showed", (t) => {
  const p = trader(t, { tier: 5, favour: 30_000 });
  const kit = Window.WINDOW;
  const shown = new Map();
  const sender = p.getPacketSender();
  const send = sender.sendInterfaceDisplayState;
  sender.sendInterfaceDisplayState = (id, hidden) => { shown.set(id, !hidden); return sender; };
  t.after(() => { sender.sendInterfaceDisplayState = send; });
  const right = (where) => {
    const parts = new Set([...kit.sceneOf(p).parts.keys()].map(kit.uid));
    assert.deepEqual([...shown].filter(([id, on]) => on !== parts.has(id)), [], where);
  };
  kit.open(p, { tab: "caravans", load: 0 }); right("first");
  kit.open(p, { tab: "news" }); right("opened again");
  kit.show(p, { tab: "yard" }); right("another tab");
});

test("Go to the yard teleports to the bays, and to the machines from the Yard tab", (t) => {
  const p = trader(t);
  const { LANDINGS } = require("../plugins/caravanyard/Yard.CaravanYard");
  const went = [];
  t.mock.method(core.TeleportHandler, "checkReqs", () => true);
  t.mock.method(core.TeleportHandler, "confirm", (who, to, go) => go());
  t.mock.method(core.TeleportHandler, "teleport", (who, to) => went.push([to.getX(), to.getY()]));
  for (const [view, place] of [["caravans", "caravans"], ["machines", "machines"]]) {
    Window.open(p, view);
    press(Window.WINDOW, p, /^Go to the yard$/);
    assert.deepEqual(went.pop(), [LANDINGS[place].x, LANDINGS[place].y]);
  }
});
