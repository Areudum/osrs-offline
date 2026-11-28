// Run after `yarn build`: node --test tests/idle-tools.test.cjs
// Idle mode (custom): a run's one-off item changes (a tool swapped, banked or picked up) are not the
// activity, so a 12-hour payout never stops on "You ran out of Steel axe" or multiplies a tool.
const assert = require("node:assert/strict");
const path = require("node:path");
const { before, after, test } = require("node:test");
require("../dist/Server").Server.installProductionPathResolver();
const { CachePipeline } = require("../dist/game/cache/CachePipeline");
const { PluginManager: PM } = require("../dist/plugins/PluginManager");
const { Player } = require("../dist/game/entity/impl/player/Player");
const { PlayerSession } = require("../dist/net/PlayerSession");
const Idle = require("../plugins/idle/Idle.plugin");

const [STEEL_AXE, DRAGON_AXE, YEW_LOGS, BRONZE_ARROW, SHARK] = [1353, 6739, 1515, 882, 385];
let core;
before(async () => {
  await CachePipeline.initialize(path.resolve(__dirname, ".."));
  PM.loadFromDirectory(path.resolve(__dirname, "../plugins"));
  core = PM.getCoreApi();
  PM.emitServerStartup({});
});
after(() => PM.emitServerShutdown({}));

function player(t) {
  const ch = { kind: "test", remoteAddress: "127.0.0.1", isOpen: () => true, send: () => true, close() {}, onData() {}, onError() {}, onClose() {} };
  const p = new Player(new PlayerSession(ch));
  p.setIndex(9800); p.setUsername("idletools"); p.setRegistered(true); p.setAttribute("bot-skip-persistence", true);
  p.setLocation(new core.Location(3222, 3218, 0));
  p.sendMessage = () => {};
  t.after(() => p.setRegistered(false));
  return p;
}

test("tools and one-offs aren't the activity; logs and arrows are", () => {
  const { isActivityItem } = Idle._test;
  assert.equal(isActivityItem(STEEL_AXE, -1), false, "a steel axe swapped out");
  assert.equal(isActivityItem(DRAGON_AXE, 1), false, "a dragon axe picked up");
  assert.equal(isActivityItem(SHARK, -1), false, "one fish eaten");
  assert.equal(isActivityItem(YEW_LOGS, 120), true);
  assert.equal(isActivityItem(BRONZE_ARROW, 300), true, "stackable gear can be the product");
});

test("a run that swapped out a steel axe pays out the whole time away", (t) => {
  const p = player(t);
  const hour = 3_600_000;
  // An hour of yews with a steel axe banked mid-run, saved before the fix, then 12 hours away.
  const task = { logoutAt: Date.now() - 12 * hour, span: hour, xp: { Woodcutting: 100000 }, items: { [STEEL_AXE]: -1, [YEW_LOGS]: 300 }, activity: "chopping" };
  const result = Idle._test.payOut(p, task);
  assert.ok(result, "paid out");
  const bank = (p.getBanks?.() ?? []).reduce((sum, tab) => sum + (tab?.getAmount?.(YEW_LOGS) ?? 0), 0);
  assert.ok(bank >= 300 * 12 * 0.5 - 2, `12 hours of logs at half rate, got ${bank}`);
  assert.ok(!String(result.stopped ?? "").includes("Steel axe"), String(result.stopped));
});
