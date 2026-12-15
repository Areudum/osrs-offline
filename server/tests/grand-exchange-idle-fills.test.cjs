// Idle World Grand Exchange fill times (plugins/interface/grandexchange/IdleFills.GrandExchange.js):
// short, item-dependent waits instead of instant fills, partial fills on large offers, offers that
// complete while logged out, and Auto-Restock still buying at once.
// Run after `yarn build`: node --test tests/grand-exchange-idle-fills.test.cjs
process.env.IDLE_WORLD = '1';
process.env.DISABLE_PLAYER_BOTS = '1';
const assert = require('node:assert/strict');
const path = require('node:path');
const { before, after, test } = require('node:test');
require('../dist/Server').Server.installProductionPathResolver();
const { CachePipeline } = require('../dist/game/cache/CachePipeline');
const { PluginManager: PM } = require('../dist/plugins/PluginManager');
const { Player } = require('../dist/game/entity/impl/player/Player');
const { PlayerSession } = require('../dist/net/PlayerSession');
const IdleFills = require('../plugins/interface/grandexchange/IdleFills.GrandExchange');

const GE = 465;
const COINS = 995;
const COAL = 453;
const LOBSTER = 379;
const FIRE_RUNE = 554;
const RUNE_PLATEBODY = 1127;
const ABYSSAL_WHIP = 4151;
const TWISTED_BOW = 20997;
const AMULET_OF_FURY = 6585;
let core;
let plugin;
let index = 5900;

before(async () => {
  await CachePipeline.initialize(path.resolve(__dirname, '..'));
  core = PM.getCoreApi();
  PM.loadFromDirectory(path.resolve(__dirname, '../plugins'));
  PM.emitServerStartup({});
  plugin = require('../plugins/interface/GrandExchange.plugin');
});
after(() => PM.emitServerShutdown({}));

function trader(t) {
  const channel = { kind: 'test', remoteAddress: '127.0.0.1', isOpen: () => true, send: () => true, close() {}, onData() {}, onError() {}, onClose() {} };
  const p = new Player(new PlayerSession(channel));
  p.setIndex(index++);
  p.setUsername('geidle' + index);
  p.setRegistered(true);
  p.setLocation(new core.Location(3164, 3488, 0));
  p.needsPlacement = false;
  p.setAttribute('bot-skip-persistence', true);
  t.after(() => {
    PM.emitPlayerLogout({ player: p, username: p.getUsername() });
    p.setRegistered(false);
    core.TaskManager.cancelTasks(p);
  });
  const messages = [];
  t.mock.method(p.getPacketSender(), 'sendMessage', function (text) { messages.push(text); return this; });
  return { p, messages, offers: () => p.getAttribute(plugin._test.OFFERS_ATTRIBUTE) };
}

/** Places a buy at the guide price through Confirm, catching the timers it sets. */
function placeBuy(t, f, itemId, quantity, random = 0.5) {
  const { p } = f;
  const price = plugin._test.price(itemId);
  p.getInventory().add(new core.Item(COINS, quantity * price));
  p.setInterfaceId(GE);
  const offer = { itemId, sell: false, slot: 0, quantity, price };
  plugin._test.setOffer(p, offer);
  const timers = [];
  const rand = t.mock.method(Math, 'random', () => random);
  const timeout = t.mock.method(globalThis, 'setTimeout', (callback, delay) => { timers.push({ callback, delay }); return 0; });
  plugin._test.confirm(p, offer);
  timeout.mock.restore();
  rand.mock.restore();
  return { timers, saved: f.offers()[0] };
}

const delay = (itemId, quantity, random) => plugin._test.fillDelayMs({ itemId, quantity }, () => random);

test('items are bucketed from their trade volume, buy limit and price', () => {
  const bucket = (id) => IdleFills.bucketOf(require('../plugins/interface/data/grand-exchange.json').data[id], plugin._test.price(id));
  for (const id of [FIRE_RUNE, LOBSTER, COAL]) assert.equal(bucket(id), 'basic', `item ${id}`);
  for (const id of [RUNE_PLATEBODY, ABYSSAL_WHIP]) assert.equal(bucket(id), 'mid', `item ${id}`);
  for (const id of [TWISTED_BOW, AMULET_OF_FURY]) assert.equal(bucket(id), 'rare', `item ${id}`);
  assert.equal(IdleFills.bucketOf(undefined, 100), 'rare', 'no market data: low volume');
});

test('a basic item fills within its bucket, not at once; a rare item takes longer', () => {
  const { basic, mid, rare } = IdleFills.RULES.buckets;
  for (const random of [0, 0.5, 0.999]) {
    const lobster = delay(LOBSTER, 1, random);
    assert.ok(lobster >= basic.minMs && lobster <= basic.maxMs, `lobster ${lobster}`);
    assert.ok(lobster > 0, 'not instant');
    const whip = delay(ABYSSAL_WHIP, 1, random);
    assert.ok(whip >= mid.minMs && whip <= mid.maxMs, `whip ${whip}`);
    const bow = delay(TWISTED_BOW, 1, random);
    assert.ok(bow >= rare.minMs && bow <= rare.maxMs, `bow ${bow}`);
    assert.ok(bow > lobster);
  }
  // A full buy limit never waits past the bucket's longest.
  assert.ok(delay(LOBSTER, 6000, 0.999) <= basic.maxMs);
  assert.ok(delay(LOBSTER, 6000, 0) > delay(LOBSTER, 1, 0), 'a bigger order waits longer');
  // Under the guide price the market still never meets it (pricing rules unchanged).
  const guide = plugin._test.price(LOBSTER);
  assert.equal(plugin._test.fillDelayMs({ itemId: LOBSTER, quantity: 1, price: Math.floor(guide * 0.9) }, () => 0.5), null);
  assert.ok(plugin._test.fillDelayMs({ itemId: LOBSTER, quantity: 1, price: guide * 2 }, () => 0.5) <= basic.maxMs);
});

test('a large offer fills in parts, then finishes like OSRS', (t) => {
  const f = trader(t);
  const { timers, saved } = placeBuy(t, f, COAL, 1000);
  assert.equal(saved.finished, false);
  assert.ok(Array.isArray(saved.fills) && saved.fills.length >= 1 && saved.fills.length <= 3, JSON.stringify(saved.fills));
  const span = saved.completesAt - saved.placedAt;
  assert.ok(span >= IdleFills.RULES.buckets.basic.minMs && span <= IdleFills.RULES.buckets.basic.maxMs, `span ${span}`);
  let last = 0;
  for (const step of saved.fills) {
    assert.ok(step.at > saved.placedAt && step.at < saved.completesAt);
    assert.ok(step.filled > last && step.filled < 1000);
    last = step.filled;
  }
  assert.equal(timers.length, saved.fills.length + 1, 'one timer a part and one to finish');
  assert.equal(plugin._test.filledCount(saved, saved.placedAt), 0);
  assert.equal(plugin._test.filledCount(saved, saved.fills[0].at), saved.fills[0].filled, 'the bar moves at the first part');
  const varps = plugin._test.marketVarps(0, { ...saved, fills: saved.fills.map((s) => ({ ...s, at: 0 })) });
  assert.equal(varps[7902], last, 'completed count while still trading');
  assert.equal(varps[7905], 2, 'still trading (orange bar)');

  timers[0].callback();
  assert.ok(f.messages.some((m) => m === `Grand Exchange: Bought ${saved.fills[0].filled.toLocaleString('en-US')} / 1,000 x Coal.`), f.messages.join(' | '));
  assert.equal(saved.finished, false);
  timers.at(-1).callback();
  assert.equal(saved.finished, true);
  assert.ok(f.messages.includes('Grand Exchange: Finished buying 1,000 x Coal.'), f.messages.join(' | '));
  assert.equal(plugin._test.marketVarps(0, saved)[7905], 5, 'finished (green bar)');
  assert.equal(plugin._test.marketVarps(0, saved)[7902], 1000);
});

test('a small offer fills in one go', (t) => {
  const f = trader(t);
  const { timers, saved } = placeBuy(t, f, LOBSTER, 5);
  assert.equal(saved.fills, undefined);
  assert.equal(timers.length, 1);
  assert.ok(timers[0].delay > 0, 'not instant');
});

test('an offer placed before logging out is complete on return', (t) => {
  const f = trader(t);
  const { saved } = placeBuy(t, f, COAL, 1000);
  PM.emitPlayerLogout({ player: f.p, username: f.p.getUsername() });
  const later = saved.completesAt + 60_000;
  t.mock.method(Date, 'now', () => later);
  const timers = [];
  const timeout = t.mock.method(globalThis, 'setTimeout', (callback, ms) => { timers.push({ callback, ms }); return 0; });
  PM.emitPlayerLogin({ player: f.p, username: f.p.getUsername() });
  timeout.mock.restore();
  assert.equal(timers.length, 1, 'parts that passed while away are not replayed');
  assert.equal(timers[0].ms, 0);
  timers[0].callback();
  assert.equal(saved.finished, true);
  assert.equal(saved.traded, 1000 * plugin._test.price(COAL));
});

test('aborting part-way keeps what filled and refunds the rest', (t) => {
  const f = trader(t);
  const { saved } = placeBuy(t, f, COAL, 1000);
  const at = saved.fills[0].at;
  const filled = saved.fills[0].filled;
  t.mock.method(Date, 'now', () => at);
  plugin._test.stopOffer(f.p, 0);
  assert.equal(saved.aborted, true);
  assert.equal(saved.filled, filled);
  const price = plugin._test.price(COAL);
  assert.deepEqual(plugin._test.payout(saved), [{ itemId: COAL, amount: filled }, { itemId: COINS, amount: (1000 - filled) * price }]);
  assert.equal(plugin._test.remainingLimit(f.p, COAL, at), 13000 - filled, 'what filled counts against the limit');
});

test('Auto-Restock (not the GE) still buys at once in the Idle World', (t) => {
  const f = trader(t);
  const Common = require('../plugins/relics/relics/Common.Relics');
  f.p.setAttribute(Common.OWNED_ATTRIBUTE, [...Common.owned(f.p), 'Auto-Restock']);
  f.p.getInventory().add(new core.Item(COINS, 1_000_000));
  const timeout = t.mock.method(globalThis, 'setTimeout');
  const request = { player: f.p, pool: { key: 'food', label: 'food', itemId: LOBSTER, perUnit: 1 }, missing: 10, bought: 0 };
  PM.emitCustomEvent('idle-boss:restock', request);
  assert.equal(request.bought, 10);
  assert.equal(timeout.mock.callCount(), 0, 'no delay scheduled');
  assert.deepEqual(f.offers() ?? {}, {}, 'no GE offer');
});

test('selling waits and fills in parts the same way; a stopped sale pays for what sold, less the fee', () => {
  const sell = plugin._test.fillPlan({ itemId: COAL, sell: true, quantity: 1000 }, () => 0.5);
  assert.ok(sell.delay >= IdleFills.RULES.buckets.basic.minMs && sell.delay <= IdleFills.RULES.buckets.basic.maxMs);
  assert.ok(sell.steps.length >= 1);
  const unit = 1000;
  const stopped = { itemId: RUNE_PLATEBODY, sell: true, quantity: 10, price: unit, finished: true, aborted: true, filled: 4, traded: 4 * unit };
  assert.equal(plugin._test.tax(stopped), 4 * Math.floor(unit / 50));
  assert.deepEqual(plugin._test.payout(stopped), [{ itemId: RUNE_PLATEBODY, amount: 6 }, { itemId: COINS, amount: 4 * unit - 4 * 20 }]);
});
