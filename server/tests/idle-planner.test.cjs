// Run after `yarn build`: node --test tests/idle-planner.test.cjs
// The Idle World's planner (plugins/idle/Planner.Idle.js): queued steps pay out one after another
// at the full measured rate, each until its stop rule, its supplies or the time away runs out.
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

const [YEW_LOGS, SHARK, LOGS] = [1515, 385, 1511];
const HOUR = 3_600_000;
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
  p.setIndex(9801); p.setUsername("idleplanner"); p.setRegistered(true); p.setAttribute("bot-skip-persistence", true);
  p.setLocation(new core.Location(3222, 3218, 0));
  p.sendMessage = () => {};
  t.after(() => p.setRegistered(false));
  return p;
}
const banked = (p, id) => (p.getBanks?.() ?? []).reduce((sum, tab) => sum + (tab?.getAmount?.(id) ?? 0), 0) + p.getInventory().getAmount(id);
const bank = (p, id, n) => p.getBank(core.Bank.getTabForItem(p, id)).add(new core.Item(id, n), true);
const yews = { span: HOUR, xp: { Woodcutting: 20000 }, items: { [YEW_LOGS]: 100 }, activity: "chopping", kills: 0, taskKills: 0, damageTaken: 0 };
const fight = { span: HOUR, xp: { Strength: 30000 }, items: { [SHARK]: -60 }, activity: "fighting", kills: 30, taskKills: 0, damageTaken: 3000 };

function queue(p, entries) {
  const { Planner } = Idle._test;
  const value = { activities: entries.map(([id, task]) => ({ id, name: id, task })), queue: entries.map(([id, , stop]) => ({ activityId: id, stop })) };
  Planner.savePlan(p, value);
}

test("the Idle World pays every minute in full", () => {
  assert.equal(Idle._test.rateAt(0), 1);
  assert.equal(Idle._test.rateAt(20 * HOUR), 1);
});

test("a queue runs in order: a 1-hour step, then a fight until its sharks run out", (t) => {
  const p = player(t);
  bank(p, SHARK, 30); // half an hour of fighting
  queue(p, [["yews", yews, { type: "time", minutes: 60 }], ["fight", fight, { type: "supplies" }]]);
  const task = { ...Idle._test.leavingTask(p), logoutAt: Date.now() - 8 * HOUR };
  assert.equal(task.steps.length, 2);
  const result = Idle._test.payOutPlan(p, task);
  assert.ok(Math.abs(banked(p, YEW_LOGS) - 100) <= 1, `an hour of yews: ${banked(p, YEW_LOGS)}`);
  assert.equal(banked(p, SHARK), 0, "every shark eaten");
  assert.ok(Math.abs(result.elapsed - 1.5 * HOUR) < 60_000, `1.5 hours of work, got ${result.elapsed / HOUR}`);
  assert.equal(result.planSteps.length, 2);
  assert.match(result.planSteps[0], /plan finished/);
  assert.match(result.planSteps[1], /ran out of shark/i);
  assert.equal(Idle._test.Planner.plan(p).queue.length, 0, "both steps are done");
});

test("a step still going when you come back keeps the rest of its time", (t) => {
  const p = player(t);
  queue(p, [["yews", yews, { type: "time", minutes: 240 }]]);
  const task = { ...Idle._test.leavingTask(p), logoutAt: Date.now() - HOUR };
  const result = Idle._test.payOutPlan(p, task);
  assert.ok(Math.abs(result.elapsed - HOUR) < 60_000);
  const left = Idle._test.Planner.plan(p).queue;
  assert.equal(left.length, 1);
  assert.ok(Math.abs(left[0].stop.minutes - 180) <= 1, `3 hours left, got ${left[0].stop.minutes}`);
});

test("a kill stop ends the fight at that many kills", (t) => {
  const p = player(t);
  bank(p, SHARK, 1000);
  queue(p, [["fight", fight, { type: "kills", count: 45 }]]);
  const task = { ...Idle._test.leavingTask(p), logoutAt: Date.now() - 10 * HOUR };
  const result = Idle._test.payOutPlan(p, task);
  assert.ok(Math.abs(result.elapsed - 1.5 * HOUR) < 60_000, `45 kills at 30/h is 1.5 h, got ${result.elapsed / HOUR}`);
  assert.ok(Math.abs(banked(p, SHARK) - (1000 - 90)) <= 1, `sharks left: ${banked(p, SHARK)}`);
});

test("with nothing queued, leaving keeps the current activity until supplies run out", (t) => {
  const p = player(t);
  queue(p, []);
  assert.equal(Idle._test.leavingTask(p), null, "nothing measured, nothing queued");
});

test("going to the background saves the plan; coming back pays it with the player still on", (t) => {
  const p = player(t);
  queue(p, [["yews", yews, { type: "time", minutes: 60 }]]);
  Idle._test.suspend(p);
  const task = p.getAttribute("idle:task");
  assert.ok(task?.steps?.length === 1, "plan saved on suspend");
  p.setAttribute("idle:task", { ...task, logoutAt: Date.now() - 2 * HOUR });
  Idle._test.resume(p);
  assert.equal(p.getAttribute("idle:task"), undefined, "paid and cleared");
  assert.ok(Math.abs(banked(p, YEW_LOGS) - 100) <= 1, `an hour of yews: ${banked(p, YEW_LOGS)}`);
});
