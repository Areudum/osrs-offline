// Run after `yarn build`: node --test tests/idle-crash.test.cjs
// Picking up after the iPhone page crashed and reloaded (plugins/idle/Idle.plugin.js checkpoint and
// crashTask, plugins/idleworld/Autopilot.IdleWorld.js describe and resume).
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
const Autopilot = require("../plugins/idleworld/Autopilot.IdleWorld");

const CHICKEN = 1173;
const MINUTE = 60_000;
let core;
before(async () => {
  await CachePipeline.initialize(path.resolve(__dirname, ".."));
  PM.loadFromDirectory(path.resolve(__dirname, "../plugins"));
  core = PM.getCoreApi();
  PM.emitServerStartup({});
});
after(() => PM.emitServerShutdown({}));

let next = 9950;
function player(t) {
  const ch = { kind: "test", remoteAddress: "127.0.0.1", isOpen: () => true, send: () => true, close() {}, onData() {}, onError() {}, onClose() {} };
  const p = new Player(new PlayerSession(ch));
  p.setIndex(next++); p.setUsername(`crash${next}`); p.setRegistered(true); p.setAttribute("bot-skip-persistence", true);
  p.setLocation(new core.Location(3233, 3295, 0));
  p.sendMessage = () => {};
  t.after(() => { Autopilot._test.runs.delete(p); Idle._test.carried.delete(p); p.setRegistered(false); });
  return p;
}
const { RESUME_ATTRIBUTE } = Autopilot._test;
const fightTask = (logoutAt) => ({ id: `t${logoutAt}`, logoutAt, span: 30 * MINUTE, xp: { Attack: 3000 }, items: {}, activity: "fighting (Attack)",
  kills: 40, taskKills: 0, slayerTask: null, damageTaken: 0, tokens: {}, killed: { [CHICKEN]: 40 } });

test("an autopilot run is saved as plain data, and stopping it clears that", (t) => {
  const p = player(t);
  PM.emitCustomEvent("autopilot:fight", { player: p, npcId: CHICKEN });
  const saved = p.getAttribute(RESUME_ATTRIBUTE);
  assert.equal(saved.kind, "combat");
  assert.equal(saved.npcId, CHICKEN);
  assert.deepEqual(saved.anchor, { x: 3233, y: 3295, z: 0 });
  assert.doesNotThrow(() => JSON.stringify(saved), "nothing live in the save");
  PM.emitCustomEvent("autopilot:stop", { player: p, why: null });
  assert.equal(p.getAttribute(RESUME_ATTRIBUTE), null);
});

test("after a reload the run picks back up where it was; somewhere else it doesn't", (t) => {
  const p = player(t);
  p.setAttribute(RESUME_ATTRIBUTE, { kind: "combat", npcId: CHICKEN, name: "Chicken", anchor: { x: 3235, y: 3296, z: 0 } });
  assert.equal(Autopilot._test.resume(p), true);
  const run = Autopilot._test.runs.get(p);
  assert.equal(run.kind, "combat");
  assert.equal(run.npcId, CHICKEN);

  const q = player(t);
  q.setAttribute(RESUME_ATTRIBUTE, { kind: "combat", npcId: CHICKEN, name: "Chicken", anchor: { x: 3300, y: 3400, z: 0 } });
  assert.equal(Autopilot._test.resume(q), false, "the character isn't there any more");
  assert.equal(q.getAttribute(RESUME_ATTRIBUTE), null);
});

test("content that took the character away hands the run back with \"autopilot:resume\"", (t) => {
  const p = player(t);
  PM.emitCustomEvent("autopilot:fight", { player: p, npcId: CHICKEN });
  const saved = p.getAttribute(RESUME_ATTRIBUTE);
  PM.emitCustomEvent("autopilot:stop", { player: p, why: null }); // the Ghost Raid's trip
  assert.equal(Autopilot._test.runs.has(p), false);
  const event = { player: p, run: saved, resumed: false };
  PM.emitCustomEvent("autopilot:resume", event);
  assert.equal(event.resumed, true);
  assert.equal(Autopilot._test.runs.get(p)?.npcId, CHICKEN);
});

test("a gathering run picks back up without its old target and finds the next one itself", (t) => {
  const p = player(t);
  p.setAttribute(RESUME_ATTRIBUTE, { kind: "object", objectName: "Tree", name: "Tree", option: 1, anchor: { x: 3233, y: 3295, z: 0 } });
  assert.equal(Autopilot._test.resume(p), true);
  const run = Autopilot._test.runs.get(p);
  assert.equal(run.kind, "object");
  assert.equal(run.target, null);
});

test("each save checkpoints the run; a crash back within a minute pays nothing and keeps the run", (t) => {
  const p = player(t);
  Idle._test.carried.set(p, fightTask(Date.now() - 5 * MINUTE));
  Idle._test.checkpoint(p);
  const checkpointed = p.getAttribute(Idle._test.CHECKPOINT_ATTRIBUTE);
  assert.equal(checkpointed.activity, "fighting (Attack)");
  assert.ok(Date.now() - checkpointed.logoutAt < 1000, "stamped now");

  Idle._test.carried.delete(p);
  assert.equal(Idle._test.crashTask(p, checkpointed), null, "seconds later: too soon to pay");
  assert.ok(Idle._test.carried.has(p), "the run carries on");
});

test("a crash with the app gone for longer pays the checkpointed run, once", (t) => {
  const p = player(t);
  const old = fightTask(Date.now() - 20 * MINUTE);
  assert.equal(Idle._test.crashTask(p, old), old);
  p.setAttribute("idle:paid-until", old.logoutAt);
  assert.equal(Idle._test.crashTask(p, old), null, "already paid");
});

test("a task saved when the app went away wins over the older checkpoint", (t) => {
  const p = player(t);
  p.setAttribute(Idle._test.CHECKPOINT_ATTRIBUTE, fightTask(Date.now() - 30 * MINUTE));
  p.setAttribute("idle:task", fightTask(Date.now() - 20 * MINUTE));
  Idle._test.loggedIn({ player: p });
  assert.equal(p.getAttribute(Idle._test.CHECKPOINT_ATTRIBUTE), undefined, "the checkpoint is spent");
  assert.equal(p.getAttribute("idle:task"), undefined);
  assert.ok(Number(p.getAttribute("idle:paid-until")) >= Date.now() - 20 * MINUTE - 1000, "paid up to the later task");
});

test("a saved boss run picks back up only once the boss is unlocked for idling (killed for real once)", (t) => {
  const GRAARDOR = 2215;
  const anchor = { x: 2864, y: 5354, z: 2 };
  const npc = PM.spawnNpc({ id: GRAARDOR, x: anchor.x + 2, y: anchor.y, z: anchor.z, wanderRadius: 0 }, "IdleCrashTest");
  t.after(() => { core.World.getNpcs().remove(npc); core.World.getRemoveNPCQueue().splice(0); });
  const saved = { kind: "boss", npcId: GRAARDOR, name: "General Graardor", anchor };
  const locked = player(t);
  const messages = [];
  locked.sendMessage = (text) => messages.push(String(text));
  locked.setLocation(new core.Location(anchor.x, anchor.y, anchor.z));
  locked.setAttribute(RESUME_ATTRIBUTE, saved);
  assert.equal(Autopilot._test.resume(locked), false);
  assert.equal(locked.getAttribute(RESUME_ATTRIBUTE), null, "the locked run is dropped");
  assert.ok(messages.some((text) => /kill it yourself once/.test(text)), messages.join("\n"));

  const unlocked = player(t);
  unlocked.setLocation(new core.Location(anchor.x, anchor.y, anchor.z));
  unlocked.setAttribute("boss-trial:unlocked", ["General Graardor"]);
  unlocked.setAttribute(RESUME_ATTRIBUTE, saved);
  assert.equal(Autopilot._test.resume(unlocked), true);
  assert.equal(Autopilot._test.runs.get(unlocked).kind, "boss");
});
