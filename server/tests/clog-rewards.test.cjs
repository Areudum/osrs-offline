// Run after `yarn build`: node --test tests/clog-rewards.test.cjs
// Collection log rewards (custom): completing a page pays tokens at once; reaching a slot milestone
// lets you claim it once. Real engine, every plugin loaded, items logged through the real path.
const assert = require("node:assert/strict");
const path = require("node:path");
const { before, after, test } = require("node:test");
require("../dist/Server").Server.installProductionPathResolver();
const { CachePipeline } = require("../dist/game/cache/CachePipeline");
const { PluginManager: PM } = require("../dist/plugins/PluginManager");
const { Player } = require("../dist/game/entity/impl/player/Player");
const { PlayerSession } = require("../dist/net/PlayerSession");
const Rewards = require("../plugins/clogrewards/ClogRewards.plugin");

let core;
before(async () => {
  await CachePipeline.initialize(path.resolve(__dirname, ".."));
  PM.loadFromDirectory(path.resolve(__dirname, "../plugins"));
  core = PM.getCoreApi();
  PM.emitServerStartup({});
});
after(() => PM.emitServerShutdown({}));

let next = 9800;
function player(t) {
  const ch = { kind: "test", remoteAddress: "127.0.0.1", isOpen: () => true, send: () => true, close() {}, onData() {}, onError() {}, onClose() {} };
  const p = new Player(new PlayerSession(ch));
  p.setIndex(next++); p.setUsername("clog" + p.getIndex()); p.setRegistered(true); p.setAttribute("bot-skip-persistence", true);
  p.setLocation(new core.Location(4384, 5016, 0));
  const messages = [];
  p.sendMessage = (message) => messages.push(String(message));
  t.after(() => p.setRegistered(false));
  return { p, messages };
}

function itemsOf(name) {
  // Every item id the page logs, found through the per-item category query.
  const ids = [];
  for (let id = 0; id < 33000 && ids.length < 200; id++) {
    const request = { itemId: id, categories: [] };
    PM.emitCustomEvent("collection-log:categories-of", request);
    if (request.categories.some((category) => category.name === name)) ids.push(id);
  }
  return ids;
}

test("completing a page pays its tokens once", (t) => {
  const { p, messages } = player(t);
  const page = Rewards._test.allCategories().filter((category) => category.tab === "Bosses").sort((a, b) => a.size - b.size)[0];
  const [token, amount] = Rewards._test.categoryReward(page);
  assert.equal(token, 50014);
  for (const itemId of itemsOf(page.name)) PM.emitCustomEvent("collection-log:obtain", { player: p, itemId, ensure: true, silent: true });
  assert.ok(messages.some((m) => m.includes(`${page.name} complete`)), messages.join("\n"));
  const have = Number(p.getAttribute("rewards:boss-tokens")) || 0; // tokens are a balance
  assert.ok(have >= amount, `${have} >= ${amount}`);
});

test("a milestone is claimed once it's reached, and only once", (t) => {
  const { p } = player(t);
  assert.match(Rewards._test.claim(p, 0), /needs 25/);
  const ids = [];
  for (let id = 0; id < 33000 && ids.length < 25; id++) {
    const request = { itemId: id, categories: [] };
    PM.emitCustomEvent("collection-log:categories-of", request);
    if (request.categories.length) ids.push(id);
  }
  for (const itemId of ids) PM.emitCustomEvent("collection-log:obtain", { player: p, itemId, ensure: true, silent: true });
  const coins = p.getInventory().getAmount(995);
  const boxes = p.getInventory().getAmount(51003);
  assert.match(Rewards._test.claim(p, 0), /claimed!/);
  assert.equal(p.getInventory().getAmount(51003) - boxes, 2, "two rare mystery boxes");
  assert.equal(p.getInventory().getAmount(995), coins, "no coins: gold comes from money making");
  assert.match(Rewards._test.claim(p, 0), /already/);
});
