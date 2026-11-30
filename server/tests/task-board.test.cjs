// Run after `yarn build`: node --test tests/task-board.test.cjs
// Task board (custom): three daily and three weekly tasks, one per kind, advanced by what they track and paid
// on completion; the luck stat adds up every drop-rate boost. Real engine, every plugin loaded.
const assert = require("node:assert/strict");
const path = require("node:path");
const { before, after, test } = require("node:test");
require("../dist/Server").Server.installProductionPathResolver();
const { CachePipeline } = require("../dist/game/cache/CachePipeline");
const { PluginManager: PM } = require("../dist/plugins/PluginManager");
const { Player } = require("../dist/game/entity/impl/player/Player");
const { PlayerSession } = require("../dist/net/PlayerSession");
const Tasks = require("../plugins/taskboard/board/Tasks.TaskBoard");
const Luck = require("../plugins/taskboard/board/Luck.TaskBoard");

const [SKILLING, PVM, BOSS] = [50016, 50015, 50014];
let core;
before(async () => {
  await CachePipeline.initialize(path.resolve(__dirname, ".."));
  PM.loadFromDirectory(path.resolve(__dirname, "../plugins"));
  core = PM.getCoreApi();
  PM.emitServerStartup({});
});
after(() => PM.emitServerShutdown({}));

let next = 9600;
function player(t) {
  const ch = { kind: "test", remoteAddress: "127.0.0.1", isOpen: () => true, send: () => true, close() {}, onData() {}, onError() {}, onClose() {} };
  const p = new Player(new PlayerSession(ch));
  p.setIndex(next++); p.setUsername("tb" + p.getIndex()); p.setRegistered(true); p.setAttribute("bot-skip-persistence", true);
  p.setLocation(new core.Location(3222, 3218, 0));
  p.sendMessage = () => {};
  t.after(() => p.setRegistered(false));
  return p;
}
/** Sets the player's daily tasks to the given ones (weekly drawn as usual). */
function withDaily(p, tasks) {
  const state = Tasks.board(p);
  state.daily.tasks = tasks.map((task) => ({ minTier: 0, skill: null, progress: 0, done: false, ...task }));
  p.setAttribute("task-board:state", state);
}

test("a fresh board has one task of each kind per period", (t) => {
  const state = Tasks.board(player(t));
  for (const period of ["daily", "weekly"]) assert.deepEqual(state[period].tasks.map((task) => task.kind), ["skilling", "slayer", "bossing"]);
  assert.equal(state.daily.key, Tasks.periodKey("daily"));
});

test("weeks start on Monday", () => {
  assert.equal(Tasks.periodKey("weekly", new Date(2026, 10, 28)), "2026-11-23"); // a Saturday -> its Monday
  assert.equal(Tasks.periodKey("weekly", new Date(2026, 10, 23)), "2026-11-23");
});

test("a slayer task completes the daily slayer task and pays PvM tokens, a bronze loot key and coins", (t) => {
  const p = player(t);
  withDaily(p, [{ kind: "slayer", track: "slayer-task", amount: 1, name: "Complete a slayer task" }]);
  PM.emitCustomEvent("slayer:task-completed", { player: p, master: 0 });
  const task = Tasks.board(p).daily.tasks[0];
  assert.equal(task.done, true);
  // The first slayer task also finishes a Slayer achievement, which pays PvM tokens of its own.
  const Tracker = require("../plugins/achievements/achievements/Tracker.Achievements");
  const fromAchievements = [...Tracker.done(p)].map((key) => Tracker.ALL.find((entry) => entry.key === key))
    .map(Tracker.tokensOf).filter(([id]) => id === PVM).reduce((sum, [, amount]) => sum + amount, 0);
  assert.equal(p.getAttribute("rewards:pvm-tokens"), 5000 + fromAchievements, "PvM tokens go to the balance");
  assert.equal(p.getInventory().getAmount(PVM), 0);
  assert.equal(p.getInventory().getAmount(50027), 1);
  assert.equal(p.getInventory().getAmount(SKILLING), 0);
  assert.equal(p.getAttribute("progress:task-points"), 10, "a daily task pays 10 progress points, no coins");
});

test("boss tasks count kills of bosses at or above their tier", (t) => {
  const p = player(t);
  withDaily(p, [{ kind: "bossing", track: "boss", minTier: 2, amount: 2, name: "Kill 2 tier II+ bosses" }]);
  PM.emitCustomEvent("combat-achievements:kill", { player: p, monster: "Obor" }); // tier I: no
  PM.emitCustomEvent("combat-achievements:kill", { player: p, monster: "Vorkath" }); // tier II
  assert.equal(Tasks.board(p).daily.tasks[0].progress, 1);
  PM.emitCustomEvent("combat-achievements:kill", { player: p, monster: "Nex" }); // tier III
  assert.equal(Tasks.board(p).daily.tasks[0].done, true);
});

test("a reroll swaps an unfinished task for coins", (t) => {
  const p = player(t);
  withDaily(p, [{ kind: "slayer", track: "monster", amount: 150, name: "Kill 150 monsters" }]);
  assert.match(Tasks.reroll(p, "daily", 0), /costs 250,000 coins/);
  p.getInventory().add(new core.Item(995, 250_000));
  assert.match(Tasks.reroll(p, "daily", 0), /^New task: /);
  assert.equal(p.getInventory().getAmount(995), 0);
  assert.equal(Tasks.board(p).daily.tasks[0].kind, "slayer");
});

test("luck adds up the drop-rate talents", (t) => {
  const p = player(t);
  PM.emitCustomEvent("talents:set-extra", { player: p, extras: { is_this_thing_on: 3, task_treasure: 4 } });
  const api = { emitCustomEvent: (name, payload) => PM.emitCustomEvent(name, payload) };
  const { total, sources } = Luck.luckOf(api, p);
  assert.equal(total, 3);
  assert.ok(sources.some((source) => source.name.startsWith("Task Treasure") && source.percent === 4));
});
