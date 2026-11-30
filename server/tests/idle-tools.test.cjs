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

const TROUT = 333;
const PVM_TOKEN = 50015;
const hour = 3_600_000;

test("food isn't used up against a monster that barely hurts you; spent tokens never count", (t) => {
  const p = player(t);
  p.getInventory().adds(TROUT, 5);
  // A 10-minute combat run: 40 trout eaten for top-ups, 76 PvM tokens spent in a shop, little damage.
  const task = { logoutAt: Date.now() - hour, span: 10 * 60_000, xp: { Strength: 20000 }, items: { [TROUT]: -40, [PVM_TOKEN]: -76 },
    activity: "fighting", kills: 20, taskKills: 0, damageTaken: 5 };
  const result = Idle._test.payOut(p, task);
  assert.equal(result.stopped, null, String(result.stopped));
  assert.ok(result.elapsed >= hour - 1000, "the whole hour");
  assert.equal(p.getInventory().getAmount(TROUT), 5, "no trout eaten");
  assert.equal(result.used.size, 0);
});

test("food runs out against a monster that hurts: the run stops where you'd have died", (t) => {
  const p = player(t);
  p.getInventory().adds(TROUT, 10);
  const task = { logoutAt: Date.now() - hour, span: 10 * 60_000, xp: { Strength: 20000 }, items: { [TROUT]: -40 },
    activity: "fighting", kills: 20, taskKills: 0, damageTaken: 400 };
  const result = Idle._test.payOut(p, task);
  assert.match(String(result.stopped), /ran out of Trout.*nothing was lost/);
  assert.ok(result.elapsed < 10 * 60_000, "stopped within minutes");
});

test("a Slayer run counts down the task and stops when it's done", (t) => {
  const p = player(t);
  require("../plugins/skills/slayer/Dev.Slayer").setTask({ player: p, parts: ["slayertask", "30", "goblins"] });
  // 10 minutes, 20 task kills (2 a minute; 1 a minute at half rate): 30 kills take 30 minutes of 12 hours.
  const task = { logoutAt: Date.now() - 12 * hour, span: 10 * 60_000, xp: { Slayer: 1000, Attack: 4000 }, items: {},
    activity: "doing your Slayer task", kills: 20, taskKills: 20, damageTaken: 0 };
  const result = Idle._test.payOut(p, task);
  assert.equal(result.slayer.completed, true);
  assert.equal(result.slayer.kills, 30);
  assert.ok(Math.abs(result.elapsed - 30 * 60_000) < 60_000, `${result.elapsed / 60_000} minutes`);
  const current = { player: p, task: null };
  PM.emitCustomEvent("slayer:current-task", current);
  assert.equal(current.task, null, "the task is done");
});

test("lamp XP and one-off drops are never replayed; ::idleundo takes a payout back", (t) => {
  const { trainedXp, undoLast } = Idle._test;
  const session = {
    xp: new Map([["Woodcutting", 50000], ["Strength", 20000], ["Herblore", 3000]]),
    drops: new Map([["Woodcutting", 200], ["Strength", 1], ["Herblore", 3]]),
  };
  assert.deepEqual(trainedXp(session).map(([name]) => name), ["Woodcutting"], "a lamp in Strength and a few herbs aren't the activity");
  const p = player(t);
  const before = p.getSkillManager().getExperience(core.Skill.WOODCUTTING);
  const task = { logoutAt: Date.now() - hour, span: 10 * 60_000, xp: { Woodcutting: 10000 }, items: {}, activity: "chopping" };
  Idle._test.payOut(p, task);
  assert.ok(p.getSkillManager().getExperience(core.Skill.WOODCUTTING) > before);
  undoLast({ player: p });
  assert.equal(p.getSkillManager().getExperience(core.Skill.WOODCUTTING), before);
});

test("the payout report lists tokens earned while away, and ::inbox reopens it", (t) => {
  const p = player(t);
  const before = Idle._test.snapshot(p);
  const { PluginManager } = require("../dist/plugins/PluginManager");
  PluginManager.emitCustomEvent("rewards:give-token", { player: p, itemId: 50016, amount: 1234, handled: false });
  const lines = Idle._test.differences(p, before, Idle._test.snapshot(p));
  assert.ok(lines.some((line) => line.includes("+1,234 Skilling")), lines.join(" | "));
  p.setAttribute("idle:last-report", { at: Date.now(), lines: ["Woodcutting: +100 XP"] });
  assert.equal(Idle._test.inbox({ player: p }), true);
});

test("a combat run keeps paying the PvM tokens its kills earned, and its bonus in PvM tokens", (t) => {
  const p = player(t);
  const balance = (kind) => { const r = { player: p, kind, balance: 0 }; PM.emitCustomEvent("rewards:token-balance", r); return r.balance; };
  const before = { pvm: balance("pvm"), skilling: balance("skilling") };
  // A 10-minute run that earned 1,000 PvM tokens, then an hour away (half rate): 3,000 more, and a 3,000 PvM bonus.
  const task = { logoutAt: Date.now() - hour, span: 10 * 60_000, xp: { Strength: 20000 }, items: {},
    activity: "fighting", kills: 20, taskKills: 0, damageTaken: 0, tokens: { pvm: 1000 } };
  const result = Idle._test.payOut(p, task);
  assert.equal(result.killTokens.pvm, 3000);
  assert.equal(result.bonusKind, "PvM");
  assert.equal(balance("pvm") - before.pvm, 3000 + result.tokens);
  assert.ok(balance("skilling") - before.skilling < result.tokens, "the bonus isn't skilling tokens");
});
