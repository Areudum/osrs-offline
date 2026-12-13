// Run after `yarn build`: node --test tests/idle-recipe.test.cjs
// Idle World production while away is paid by recipe (plugins/idleworld/Recipe.IdleWorld.js): what
// each action used and made, at the action's own pace, never what the bank did (a Grand Exchange
// purchase, a deposit) or how long buying and walking took.
process.env.IDLE_WORLD = "1";
const assert = require("node:assert/strict");
const path = require("node:path");
const { before, after, test } = require("node:test");
require("../dist/Server").Server.installProductionPathResolver();
const { CachePipeline } = require("../dist/game/cache/CachePipeline");
const { PluginManager: PM } = require("../dist/plugins/PluginManager");
const { Player } = require("../dist/game/entity/impl/player/Player");
const { PlayerSession } = require("../dist/net/PlayerSession");
const Idle = require("../plugins/idle/Idle.plugin");

const [KNIFE, YEW_LOGS, YEW_LOGS_NOTED, YEW_LONGBOW_U] = [946, 1515, 1516, 66];
const HOUR = 3_600_000;
let core;
before(async () => {
  await CachePipeline.initialize(path.resolve(__dirname, ".."));
  PM.loadFromDirectory(path.resolve(__dirname, "../plugins"));
  core = PM.getCoreApi();
  PM.emitServerStartup({});
});
after(() => PM.emitServerShutdown({}));

let clock = Date.now();
const realNow = Date.now;
function player(t, name) {
  const ch = { kind: "test", remoteAddress: "127.0.0.1", isOpen: () => true, send: () => true, close() {}, onData() {}, onError() {}, onClose() {} };
  const p = new Player(new PlayerSession(ch));
  p.setIndex(9810); p.setUsername(name); p.setRegistered(true); p.setAttribute("bot-skip-persistence", true);
  p.setLocation(new core.Location(3222, 3218, 0));
  p.sendMessage = () => {};
  Date.now = () => clock;
  t.after(() => { Date.now = realNow; p.setRegistered(false); Idle._test.sessions.delete(p); });
  return p;
}
const banked = (p, id) => (p.getBanks?.() ?? []).reduce((sum, tab) => sum + (tab?.getAmount?.(id) ?? 0), 0);

/** One knife-on-log action 3 ticks after the last: a log out, a longbow (u) in, 75 XP. */
function cut(p) {
  clock += 1800;
  p.getInventory().delete(YEW_LOGS, 1);
  p.getInventory().add(new core.Item(YEW_LONGBOW_U, 1));
  Idle._test.experienceGained({ player: p, skill: core.Skill.FLETCHING, experience: 75 });
}

test("a fletching run pays its recipe at the action's pace; logs bought mid-run never count", (t) => {
  const p = player(t, "recipefletch");
  p.getInventory().add(new core.Item(KNIFE, 1));
  p.getInventory().add(new core.Item(YEW_LOGS, 20));
  cut(p);
  cut(p);
  assert.equal(Idle._test.leavingTask(p), null, "two actions aren't enough to know the recipe");
  for (let i = 0; i < 6; i++) cut(p);
  // A trip to the Grand Exchange: 4 minutes, 40,000 noted yew logs bought, then back to cutting.
  clock += 4 * 60_000;
  p.getInventory().add(new core.Item(YEW_LOGS_NOTED, 40_000));
  for (let i = 0; i < 6; i++) cut(p);
  const task = Idle._test.leavingTask(p);
  assert.ok(task?.recipe, "a recipe task");
  assert.equal(task.items[YEW_LOGS_NOTED], undefined, "the purchase isn't part of the run");
  const perHour = task.items[YEW_LONGBOW_U];
  // 1.8 s an action, plus a 6 s bank trip per 28 logs: about 1,800 an hour, not slowed by the trip.
  assert.ok(perHour > 1700 && perHour < 1900, `${Math.round(perHour)} longbows (u) an hour`);
  assert.equal(Math.round(-task.items[YEW_LOGS]), Math.round(perHour), "one log per bow");
  assert.ok(Math.abs(task.xp.Fletching - 75 * perHour) < 1, "75 XP each");

  // Away 3 hours with 1,000 yew logs in the bank: it makes 1,000 bows and stops, out of logs.
  p.getInventory().resetItems?.();
  for (const item of [...p.getInventory().getItems()]) if (item?.getId?.() > 0) p.getInventory().delete(item.getId(), item.getAmount());
  p.getBank(0).add(new core.Item(YEW_LOGS, 1000), true);
  const result = Idle._test.payOut(p, { ...task, logoutAt: clock - 3 * HOUR });
  assert.match(String(result.stopped), /ran out of Yew logs/);
  assert.equal(banked(p, YEW_LOGS), 0);
  assert.ok(banked(p, YEW_LONGBOW_U) >= 999, `${banked(p, YEW_LONGBOW_U)} longbows (u) banked`);
  assert.equal(banked(p, YEW_LOGS_NOTED) + banked(p, YEW_LOGS), 0, "no logs appear from nowhere");
});

test("a production run is safe to leave once its recipe is known", (t) => {
  const p = player(t, "recipebadge");
  p.getInventory().add(new core.Item(KNIFE, 1));
  p.getInventory().add(new core.Item(YEW_LOGS, 10));
  cut(p);
  cut(p);
  assert.equal(Idle._test.awayStatus(p), null);
  cut(p);
  cut(p);
  assert.equal(Idle._test.awayStatus(p), "fletching");
});
