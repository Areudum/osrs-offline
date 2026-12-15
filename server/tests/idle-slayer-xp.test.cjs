// Run after `yarn build`: node --test tests/idle-slayer-xp.test.cjs
// The Idle World's Slayer while away (plugins/idle/Idle.plugin.js slayerPayOut,
// plugins/idleworld/SlayerAway.IdleWorld.js): a long run that chains tasks pays Slayer XP for every
// task's kills (the monster's hitpoints a kill, as in OSRS, at the away share), none for the kills off
// task after the chain, and the Welcome back recap, its text and each task's completion message say so.
process.env.IDLE_WORLD = "1";
const assert = require("node:assert/strict");
const path = require("node:path");
const { before, after, test } = require("node:test");
require("../dist/Server").Server.installProductionPathResolver();
const { CachePipeline } = require("../dist/game/cache/CachePipeline");
const { PluginManager: PM } = require("../dist/plugins/PluginManager");
const { Player } = require("../dist/game/entity/impl/player/Player");
const { PlayerSession } = require("../dist/net/PlayerSession");
const { TaskManager } = require("../dist/game/task/TaskManager");

const SHARK = 385;
const HOUR = 3_600_000;
const REPORT_ATTRIBUTE = "idle:last-report";
let core;
before(async () => {
  await CachePipeline.initialize(path.resolve(__dirname, ".."));
  PM.loadFromDirectory(path.resolve(__dirname, "../plugins"));
  core = PM.getCoreApi();
  PM.emitServerStartup({});
});
after(() => PM.emitServerShutdown({}));

const Tasks = () => require("../plugins/skills/slayer/Tasks.Slayer");
const Data = () => require("../plugins/skills/slayer/Data.Slayer");
const SlayerAway = () => require("../plugins/idleworld/SlayerAway.IdleWorld");
const Recap = () => require("../plugins/idle/Recap.Idle");

let next = 9850;
function player(t) {
  const ch = { kind: "test", remoteAddress: "127.0.0.1", isOpen: () => true, send: () => true, close() {}, onData() {}, onError() {}, onClose() {} };
  const p = new Player(new PlayerSession(ch));
  p.setIndex(next++); p.setUsername(`slayerxp${next}`); p.setRegistered(true); p.setAttribute("bot-skip-persistence", true);
  p.setLocation(new core.Location(3233, 3295, 0));
  p.messages = [];
  p.sendMessage = (message) => p.messages.push(String(message));
  for (const skill of core.Skill.values()) p.getSkillManager().setMaxLevel(skill, 80, true);
  for (const skill of core.Skill.values()) p.getSkillManager().setLevel(skill, 80);
  p.getBank(0).add(new core.Item(SHARK, 2000), true); // food for every task: only the chain ends it
  t.after(() => p.setRegistered(false));
  return p;
}

/** A Slayer run left behind on a fresh task from Vannaka, as the idle task logging out saves. */
function slayerTask(p, awayMs) {
  Tasks().assign(p, Data().get().masters.get(2));
  const current = SlayerAway().currentTask(p);
  const npcId = SlayerAway().monsterFor(p).npcId;
  return { id: `slayer-xp-${p.getIndex()}`, activity: "doing your Slayer task", logoutAt: Date.now() - awayMs, span: 600_000,
    xp: { Attack: 1000, Slayer: 100 }, kills: 10, taskKills: 10, killed: { [npcId]: 10 },
    slayerTask: { taskId: current.taskId, master: current.master }, items: {}, tokens: {} };
}

/** The Slayer XP OSRS gives for these task kills (the monster's hitpoints each), at the away share. */
function expectedSlayerXp(tasks) {
  const share = SlayerAway().settings().xpShare;
  let total = 0;
  for (const entry of tasks) {
    const hitpoints = Number(core.NpcDefinition.forId(entry.npcId)?.getHitpoints?.());
    assert.ok(hitpoints > 0, `hitpoints of ${entry.monster}`);
    total += hitpoints * entry.kills * share;
  }
  return total;
}

const xpOf = (levels, name) => levels.find(([skill]) => skill === name)?.[1] ?? 0;

test("a long away Slayer run pays Slayer XP for every chained task's kills, and the recap lists it", (t) => {
  const Idle = require("../plugins/idle/Idle.plugin")._test;
  const p = player(t);
  const task = slayerTask(p, 24 * HOUR);
  const slayerBefore = p.getSkillManager().getExperience(core.Skill.SLAYER);
  const hitpointsBefore = p.getSkillManager().getExperience(core.Skill.HITPOINTS);
  const result = Idle.payOut(p, task, 24 * HOUR);

  const tasks = result.slayer.tasks;
  assert.equal(tasks.length, SlayerAway().tripChain(p), JSON.stringify(tasks));
  assert.ok(tasks.every((entry) => entry.completed && entry.kills > 0 && entry.kills === entry.total), JSON.stringify(tasks));
  assert.ok(result.slayer.offTask?.kills > 0, "the rest of the day is fought off task");

  // Each task's own Slayer XP: its kills times its monster's hitpoints, at the away share.
  for (const entry of tasks) assert.equal(entry.xp, Math.floor(expectedSlayerXp([entry])), `${entry.name}: ${JSON.stringify(entry)}`);
  // The run's: every task's, none for the kills off task; it's what the skill really gained.
  const expected = Math.floor(expectedSlayerXp(tasks) + 1e-6);
  assert.equal(xpOf(result.levels, "Slayer"), expected);
  assert.equal(p.getSkillManager().getExperience(core.Skill.SLAYER) - slayerBefore, expected, "the real Slayer XP rose by it");
  // The combat XP comes from every kill, on task and off.
  assert.ok(xpOf(result.levels, "Hitpoints") > 0);
  assert.equal(p.getSkillManager().getExperience(core.Skill.HITPOINTS) - hitpointsBefore, xpOf(result.levels, "Hitpoints"));

  // The recap: each task's row gives its Slayer XP, the Skills tab the total.
  const data = Recap().toData(result);
  const rows = Recap().summaryRows(data);
  // One row a task, in order (the same task can come up twice in a chain).
  const taskRows = rows.filter((candidate) => candidate.name.startsWith("Slayer: "));
  assert.equal(taskRows.length, tasks.length);
  for (const [index, entry] of tasks.entries()) {
    const row = taskRows[index];
    assert.equal(row.name, `Slayer: ${entry.name}`);
    assert.match(row.about, new RegExp(`\\+${entry.xp.toLocaleString("en-US")} Slayer XP`));
  }
  const skillRow = Recap().skillRows(p, data).find((row) => row.name.startsWith("Slayer"));
  assert.ok(skillRow, "a Slayer row on the Skills tab");
  assert.equal(skillRow.about, `+${expected.toLocaleString("en-US")} XP`);

  // Each completion message gives the task's own XP (it read 0 for away kills).
  const gained = p.messages.filter((message) => message.includes("You have completed your task!"));
  assert.equal(gained.length, tasks.length);
  gained.forEach((message, index) => assert.match(message, new RegExp(`You gained</col> ${tasks[index].xp.toLocaleString("en-US")} xp`), message));
});

test("logging in after a Slayer chain: the Welcome back text lists the Slayer XP of each task and in all", (t) => {
  const p = player(t);
  const task = slayerTask(p, 24 * HOUR);
  p.setAttribute("slayer:varps", JSON.parse(JSON.stringify(p.getAttribute("slayer:varps"))));
  p.setAttribute("idle:task", task);
  p.setAttribute(core.MOBILE_CLIENT_ATTRIBUTE, true); // straight into the world: no welcome screen to wait for
  const slayerBefore = p.getSkillManager().getExperience(core.Skill.SLAYER);
  PM.emitPlayerLogin({ player: p, username: p.getUsername(), isNewAccount: false });
  t.after(() => require("../plugins/idleworld/Autopilot.IdleWorld")._test.runs.delete(p));
  // The recap opens a couple of ticks after the login.
  for (let tick = 0; tick < 5 && !p.getAttribute(REPORT_ATTRIBUTE); tick += 1) TaskManager.process();
  const report = p.getAttribute(REPORT_ATTRIBUTE);
  assert.ok(report?.lines?.length, "the Welcome back recap was shown");
  const gained = p.getSkillManager().getExperience(core.Skill.SLAYER) - slayerBefore;
  assert.ok(gained > 0, "Slayer XP paid");
  assert.ok(report.lines.includes(`Slayer: +${gained.toLocaleString()} XP`), report.lines.join("\n"));
  const tasks = report.data.slayer.tasks;
  assert.ok(tasks.length > 1, "the chain moved on to more tasks");
  assert.ok(Math.abs(tasks.reduce((sum, entry) => sum + entry.xp, 0) - gained) < tasks.length, "the tasks' XP adds up to the run's");
  for (const entry of tasks) {
    assert.ok(report.lines.some((line) => line.includes(`${entry.name} (${entry.monster})`) && line.includes(`+${entry.xp.toLocaleString()} Slayer XP`)), `${entry.name}: ${report.lines.join("\n")}`);
  }
});

test("the recap's single Slayer task row gives the run's Slayer XP", () => {
  const rows = Recap().summaryRows({ away: HOUR, elapsed: HOUR, effective: HOUR, activity: "doing your Slayer task",
    levels: [["Attack", 20_000, 70, 71], ["Slayer", 1_234, 60, 60]], slayer: { kills: 40, left: 10, completed: false } });
  const row = rows.find((entry) => entry.name === "Slayer task");
  assert.equal(row.about, "10 kills to go, +1,234 Slayer XP");
});

test("outside the Idle World, a task finished away reports the Slayer XP the away kills paid", (t) => {
  process.env.IDLE_WORLD = "0";
  t.after(() => { process.env.IDLE_WORLD = "1"; });
  const Idle = require("../plugins/idle/Idle.plugin")._test;
  const p = player(t);
  const result = Idle.payOut(p, slayerTask(p, 24 * HOUR), 24 * HOUR);
  assert.equal(result.slayer.completed, true, JSON.stringify(result.slayer));
  const slayerXp = xpOf(result.levels, "Slayer");
  assert.ok(slayerXp > 0);
  const message = p.messages.find((line) => line.includes("You have completed your task!"));
  assert.match(message, new RegExp(`You gained</col> ${slayerXp.toLocaleString("en-US")} xp`), message);
  assert.match(Recap().summaryRows(Recap().toData(result)).find((row) => row.name === "Slayer task").about, new RegExp(`\\+${slayerXp.toLocaleString("en-US")} Slayer XP`));
});
