// Run after `yarn build`: node --test tests/slayer-teleporter.test.cjs
// The hub's Slayer teleporter finds a task's monsters in areas nobody has loaded yet (the spawn
// list, not just live NPCs), and the hub's Slayer master gives tasks by the player's levels.
const assert = require("node:assert/strict");
const path = require("node:path");
const { before, after, test } = require("node:test");
require("../dist/Server").Server.installProductionPathResolver();
const { CachePipeline } = require("../dist/game/cache/CachePipeline");
const { PluginManager: PM } = require("../dist/plugins/PluginManager");
const { Player } = require("../dist/game/entity/impl/player/Player");
const { PlayerSession } = require("../dist/net/PlayerSession");
const Teleporter = require("../plugins/slayerteleporter/SlayerTeleporter.plugin");

let core;
before(async () => {
  await CachePipeline.initialize(path.resolve(__dirname, ".."));
  PM.loadFromDirectory(path.resolve(__dirname, "../plugins"));
  core = PM.getCoreApi();
  PM.emitServerStartup({});
});
after(() => PM.emitServerShutdown({}));

let next = 9900;
function player(t) {
  const ch = { kind: "test", remoteAddress: "127.0.0.1", isOpen: () => true, send: () => true, close() {}, onData() {}, onError() {}, onClose() {} };
  const p = new Player(new PlayerSession(ch));
  p.setIndex(next++); p.setUsername("slt" + p.getIndex()); p.setRegistered(true); p.setAttribute("bot-skip-persistence", true);
  p.setLocation(new core.Location(4384, 5018, 0));
  p.setRights?.(core.PlayerRights.OWNER);
  const messages = [];
  p.sendMessage = (message) => messages.push(String(message));
  t.after(() => p.setRegistered(false));
  return { p, messages };
}

test("a kalphite task finds the Kalphite Lair though nobody has been there", (t) => {
  const { p } = player(t);
  require("../plugins/skills/slayer/Dev.Slayer").setTask({ player: p, parts: ["slayertask", "50", "kalphites"] });
  const task = { player: p, task: null };
  PM.emitCustomEvent("slayer:current-task", task);
  assert.ok(task.task, "the task is set");
  const places = Teleporter._test.taskPlaces(p);
  assert.ok(places.length > 0, "somewhere to go");
  const labels = places.map((place) => place.label).join("; ");
  assert.ok(places.some((place) => /kalphite/i.test(place.label)), labels);
  assert.ok(places.every((place) => /\(level \d+\)/.test(place.label)), "every line names its combat level: " + labels);
  assert.ok(new Set(places.map((place) => place.label.split(" (")[0])).size > 1, "different kalphites each get a line: " + labels);
});

test("the hub's Slayer master gives a low-level player Turael's tasks and a strong one Duradel's", (t) => {
  const Masters = require("../plugins/skills/slayer/Masters.Slayer");
  const hubNieve = core.NpcDefinition.forId(6797);
  const { p } = player(t);
  assert.ok(p.getSkillManager().getCombatLevel() < 20);
  const low = Masters._test?.masterFor?.(hubNieve, p);
  if (!low) return t.skip("masterFor not exported");
  assert.equal(low.names[0], "Turael");
  for (const skill of ["ATTACK", "STRENGTH", "DEFENCE", "HITPOINTS", "RANGED", "MAGIC", "PRAYER"]) {
    p.getSkillManager().setMaxLevel?.(core.Skill[skill], 99);
    p.getSkillManager().setCurrentLevel?.(core.Skill[skill], 99);
  }
  p.getSkillManager().setMaxLevel?.(core.Skill.SLAYER, 60);
  assert.equal(Masters._test.masterFor(hubNieve, p).names[0], "Duradel");
  assert.equal(Masters._test.masterFor(core.NpcDefinition.forId(403), p).names[0], "Vannaka", "the real Vannaka stays Vannaka");
});

test("the teleporter opens a window of places, the recommended one first, each with its facts and a Go button", (t) => {
  const { p } = player(t);
  require("../plugins/skills/slayer/Dev.Slayer").setTask({ player: p, parts: ["slayertask", "50", "kalphites"] });
  const places = Teleporter._test.recommend(p, Teleporter._test.taskPlaces(p));
  assert.ok(places.length > 1, "several places to choose from");
  assert.equal(places[0].recommended, true, "the first is the recommended one");
  assert.ok(places.slice(1).every((place) => !place.recommended), "only one is recommended");
  assert.ok(places[0].reasons.length > 0, "and it says why: " + places[0].reasons.join(", "));
  for (let i = 1; i < places.length; i++) assert.ok(places[i - 1].score >= places[i].score, "best first");
  Teleporter._test.shown.set(p, { places, taskName: "kalphites", count: 50 });
  const rows = Teleporter._test.rows(p);
  assert.equal(rows.length, places.length);
  assert.match(rows[0].name, /Recommended/);
  assert.ok(rows.every((row) => row.button === "Go"), "every place has a Go button");
  assert.ok(rows.every((row) => /spawn/.test(`${row.about} ${row.barText}`)), "every row says how many spawn there: " + rows.map((row) => `${row.about} ${row.barText}`).join(" | "));
  assert.ok(rows.some((row) => /HP \d+/.test(row.about)), "the monster's hitpoints are shown");
});
