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
  assert.equal(isActivityItem(10147, 200), true, "red salamanders caught are the product, though they're weapons");
  assert.equal(isActivityItem(10147, -1), false, "one wielded salamander put away is not");
  assert.equal(isActivityItem(DRAGON_AXE, 40, true), true, "a gathering formula's own product always counts");
});

test("a salamander hunt pays its salamanders into the bank, not only the XP", (t) => {
  const p = player(t);
  const hour = 3_600_000;
  const task = { logoutAt: Date.now() - 3 * hour, span: hour, xp: { Hunter: 60000 }, items: { 10147: 220 }, activity: "hunting" };
  const result = Idle._test.payOut(p, task);
  assert.ok(result, "paid out");
  const bank = (p.getBanks?.() ?? []).reduce((sum, tab) => sum + (tab?.getAmount?.(10147) ?? 0), 0);
  assert.ok(bank >= 200, `${bank} red salamanders banked`);
});

test("a run that swapped out a steel axe pays out the whole time away", (t) => {
  const p = player(t);
  const hour = 3_600_000;
  // An hour of yews with a steel axe banked mid-run, saved before the fix, then 12 hours away.
  const task = { logoutAt: Date.now() - 12 * hour, span: hour, xp: { Woodcutting: 100000 }, items: { [STEEL_AXE]: -1, [YEW_LOGS]: 300 }, activity: "chopping" };
  const result = Idle._test.payOut(p, task);
  assert.ok(result, "paid out");
  const bank = (p.getBanks?.() ?? []).reduce((sum, tab) => sum + (tab?.getAmount?.(YEW_LOGS) ?? 0), 0);
  // The falloff: 2h at 50%, 4h at 25%, 6h at 10% = 2.6 hours of play.
  assert.ok(Math.abs(bank - 300 * 2.6) <= 2, `12 hours away is worth 2.6 hours of logs, got ${bank}`);
  assert.ok(Math.abs(result.effective - 2.6 * hour) < 1000, `${result.effective / hour} hours`);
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

test("a combat run keeps a quarter of the PvM tokens its kills earned, and has no bonus tokens", (t) => {
  const p = player(t);
  const balance = (kind) => { const r = { player: p, kind, balance: 0 }; PM.emitCustomEvent("rewards:token-balance", r); return r.balance; };
  const before = { pvm: balance("pvm"), skilling: balance("skilling") };
  // A 10-minute run that earned 1,000 PvM tokens, then an hour away (half rate, 30 minutes of play):
  // 3,000 at the full rate, a quarter of it kept.
  const task = { logoutAt: Date.now() - hour, span: 10 * 60_000, xp: { Strength: 20000 }, items: {},
    activity: "fighting", kills: 20, taskKills: 0, damageTaken: 0, tokens: { pvm: 1000 } };
  const result = Idle._test.payOut(p, task);
  assert.equal(result.killTokens.pvm, 750);
  assert.equal(result.tokens, 0, "no bonus for a combat run");
  assert.equal(balance("pvm") - before.pvm, 750);
  assert.equal(balance("skilling"), before.skilling);
});

test("the falloff: the first 2 hours at half, the next 4 at a quarter, the rest at a tenth", () => {
  const { rateAt } = Idle._test;
  assert.equal(rateAt(0), 0.5);
  assert.equal(rateAt(1.99 * hour), 0.5);
  assert.equal(rateAt(2 * hour), 0.25);
  assert.equal(rateAt(5.9 * hour), 0.25);
  assert.equal(rateAt(6 * hour), 0.1);
  assert.equal(rateAt(11.9 * hour), 0.1);
});

test("custom items a run picked up (mystery boxes, loot keys) are never replayed", (t) => {
  const p = player(t);
  const bank = (id) => (p.getBanks?.() ?? []).reduce((sum, tab) => sum + (tab?.getAmount?.(id) ?? 0), 0);
  const task = { logoutAt: Date.now() - hour, span: 10 * 60_000, xp: { Strength: 20000 }, items: { 50040: 6, 50027: 4, 995: 3000 },
    activity: "fighting", kills: 20, taskKills: 0, damageTaken: 0 };
  Idle._test.payOut(p, task);
  assert.equal(bank(50040), 0, "no boxes");
  assert.equal(bank(50027), 0, "no keys");
  assert.ok(bank(995) >= 8990, "normal drops still come");
});

test("a Slayer task finished while away pays half the Slayer points", (t) => {
  const p = player(t);
  const State = require("../plugins/skills/slayer/State.Slayer");
  const points = () => State.varbit(p, "slayer_points");
  const finish = (multiplier) => {
    require("../plugins/skills/slayer/Dev.Slayer").setTask({ player: p, parts: ["slayertask", "5", "goblins"] });
    State.setVarbit(p, "slayer_tasks_completed", 9); // the 10th task: past any free tasks, streak bonus
    const before = points();
    PM.emitCustomEvent("slayer:idle-kills", { player: p, kills: 5, ...(multiplier === undefined ? {} : { pointsMultiplier: multiplier }) });
    return points() - before;
  };
  const full = finish(undefined);
  const half = finish(0.5);
  assert.ok(full > 0, "a task done by playing pays points");
  assert.equal(half, Math.floor(full / 2));
});

test("rested: time away gives bonus XP and tokens while you play, used up only while gaining XP", (t) => {
  const p = player(t);
  const { Rested } = Idle._test;
  p.setAttribute(Rested.RESTED_ATTRIBUTE, 0);
  assert.equal(Rested.earn(p, 20 * 60_000), 0, "a short break doesn't count");
  assert.equal(Math.round(Rested.earn(p, 6 * hour) / 60_000), 60, "10 minutes an hour");
  Rested.earn(p, 24 * hour);
  assert.equal(Rested.restedMs(p), 120 * 60_000, "capped at 2 hours");

  const paying = new Set();
  const xpHook = Rested.makeXpHook((player) => paying.has(player));
  const event = { player: p, skill: core.Skill.WOODCUTTING, experience: 100, allow: null, multiplier: 1 };
  xpHook(event);
  assert.equal(event.multiplier, 1.5, "+50% XP while rested");
  const tokens = { player: p, kind: "skilling", multiplier: 1 };
  Rested.tokenMultiplier((player) => paying.has(player))(tokens);
  assert.equal(tokens.multiplier, 1.5, "+50% tokens while rested");

  paying.add(p);
  const payout = { player: p, skill: core.Skill.WOODCUTTING, experience: 100, allow: null, multiplier: 1 };
  xpHook(payout);
  assert.equal(payout.multiplier, 1, "an idle payout never gets the bonus");
  paying.delete(p);

  p.setAttribute(Rested.RESTED_ATTRIBUTE, 1000);
  const later = { player: p, skill: core.Skill.WOODCUTTING, experience: 100, allow: null, multiplier: 1 };
  const realNow = Date.now;
  Date.now = () => realNow() + 30_000; // 30 seconds of play since the last drop
  try { xpHook(later); } finally { Date.now = realNow; }
  assert.equal(Rested.restedMs(p), 0, "used up while playing");
  const after = { player: p, skill: core.Skill.WOODCUTTING, experience: 100, allow: null, multiplier: 1 };
  xpHook(after);
  assert.equal(after.multiplier, 1, "no bonus once it's gone");
});

// Slayer XP only comes from kills on a task (OSRS): a run whose task ended before logging out, or
// that was swapped for another task while away, keeps its fighting XP but pays no Slayer XP.
test("idle pays no Slayer XP once the task the kills were for is gone or swapped", (t) => {
  const p = player(t);
  const slayerXp = () => p.getSkillManager().getExperience(core.Skill.SLAYER);
  const attackXp = () => p.getSkillManager().getExperience(core.Skill.ATTACK);
  const run = (extra = {}) => ({ logoutAt: Date.now() - 2 * hour, span: 10 * 60_000, xp: { Slayer: 1000, Attack: 4000 }, items: {},
    activity: "doing your Slayer task", kills: 20, taskKills: 20, damageTaken: 0, ...extra });

  // No task at all when logging back in (it was finished): fighting XP only.
  let slayerBefore = slayerXp();
  let attackBefore = attackXp();
  const noTask = Idle._test.payOut(p, run());
  assert.equal(slayerXp(), slayerBefore, "no Slayer XP without a task");
  assert.ok(attackXp() > attackBefore, "the fighting XP is still paid");
  assert.equal(noTask.slayer.kills, 0);

  // A different task than the one the kills were for: same again.
  require("../plugins/skills/slayer/Dev.Slayer").setTask({ player: p, parts: ["slayertask", "30", "goblins"] });
  const current = { player: p, task: null };
  PM.emitCustomEvent("slayer:current-task", current);
  slayerBefore = slayerXp();
  const swapped = Idle._test.payOut(p, run({ slayerTask: { master: current.task.master, taskId: current.task.taskId + 999 } }));
  assert.equal(slayerXp(), slayerBefore, "no Slayer XP for a task that was swapped");
  assert.equal(swapped.slayer.kills, 0);

  // The same task, still going: Slayer XP and kills count, up to the task's end.
  const same = Idle._test.payOut(p, run({ slayerTask: { master: current.task.master, taskId: current.task.taskId } }));
  assert.ok(slayerXp() > slayerBefore, "Slayer XP for the same task");
  assert.ok(same.slayer.kills > 0);
});
