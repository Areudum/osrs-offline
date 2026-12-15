// Run after `yarn build`: node --test tests/idle-save-sync.test.cjs
// Time away is paid once when one character moves between two devices through the Idle World's
// save sync (web/idle/host/save-sync.js, against the fake GitHub of web/idle/tests/fake-github.cjs):
// only the device that takes over pays, from the save's own task; the device that gave way doesn't
// pay its own time away, and a save that already paid a task never pays it again
// (plugins/idle/Idle.plugin.js alreadyPaid, pendingTask).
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
const { createFakeGitHub, createDevice, createClock, FAKE_KEY } = require("../../web/idle/tests/fake-github.cjs");

const CHICKEN = 1173;
const MINUTE = 60_000;
const NAME = "synced";
let core;
before(async () => {
  await CachePipeline.initialize(path.resolve(__dirname, ".."));
  PM.loadFromDirectory(path.resolve(__dirname, "../plugins"));
  core = PM.getCoreApi();
  PM.emitServerStartup({});
});
after(() => PM.emitServerShutdown({}));

let next = 9700;
function player(t) {
  const ch = { kind: "test", remoteAddress: "127.0.0.1", isOpen: () => true, send: () => true, close() {}, onData() {}, onError() {}, onClose() {} };
  const p = new Player(new PlayerSession(ch));
  p.setIndex(next++); p.setUsername(NAME); p.setRegistered(true); p.setAttribute("bot-skip-persistence", true);
  p.setLocation(new core.Location(3233, 3295, 0));
  p.sendMessage = () => {};
  p.getBank(0).add(new core.Item(379, 1000), true); // lobsters: the chickens peck (FightSupplies.IdleWorld.js)
  t.after(() => { Idle._test.carried.delete(p); p.setRegistered(false); });
  return p;
}
const fightTask = (logoutAt) => ({ id: `t${logoutAt}`, logoutAt, span: 30 * MINUTE, xp: { Attack: 3000 }, items: {}, activity: "fighting (Attack)",
  kills: 40, taskKills: 0, slayerTask: null, damageTaken: 0, tokens: {}, killed: { [CHICKEN]: 40 } });

// A device's world loading and saving the character: the idle attributes and the Attack XP, as the save carries them.
const KEPT = ["idle:task", "idle:paid-tasks", "idle:paid-until", "idle:checkpoint"];
const attackXp = (p) => p.getSkillManager().getExperience(core.Skill.ATTACK);
function enter(t, device, { pending = null } = {}) {
  const save = device.save(NAME);
  const p = player(t);
  for (const key of KEPT) p.setAttribute(key, save.attributes[key]);
  p.getSkillManager().setExperience(core.Skill.ATTACK, save.skills.attack);
  globalThis.__idleWorldPending = pending;
  Idle._test.loggedIn({ player: p });
  globalThis.__idleWorldPending = null;
  return p;
}
function store(device, p) {
  const save = device.save(NAME);
  for (const key of KEPT) {
    const value = p.getAttribute(key);
    if (value === undefined || value === null) delete save.attributes[key];
    else save.attributes[key] = value;
  }
  save.skills.attack = attackXp(p);
  device.setSave(NAME, save);
}

test("one character on two devices: the time away is paid once, by the device that takes over", async (t) => {
  const clock = createClock(Date.now());
  const github = createFakeGitHub();
  const phone = createDevice({ label: "iPhone", github, clock, saves: { [NAME]: { username: NAME, skills: { attack: 50_000 }, attributes: {} } } });
  const browser = createDevice({ label: "Browser", github, clock });
  for (const d of [phone, browser]) { d.start(); d.sync.configure({ repo: github.repo, token: FAKE_KEY }); }

  // The phone is put away 20 minutes ago, fighting: its save holds the task, and its page keeps a copy.
  const awayTask = fightTask(Date.now() - 20 * MINUTE);
  const phonePlayer = enter(t, phone);
  phonePlayer.setAttribute("idle:task", awayTask);
  store(phone, phonePlayer);
  const phonePending = { username: NAME, task: awayTask };
  await phone.sync.open();
  await phone.sync.hidden();

  // The browser opens: it pulls the phone's save, takes the lease and pays the 20 minutes.
  assert.equal((await browser.sync.open()).result, "downloaded");
  const onBrowser = enter(t, browser);
  const paidXp = attackXp(onBrowser) - 50_000;
  assert.ok(paidXp > 0, `the browser paid the time away (${paidXp} xp)`);
  assert.equal(onBrowser.getAttribute("idle:task"), undefined);
  store(browser, onBrowser);
  assert.equal(await browser.sync.tick(), "uploaded");

  // The phone comes back to the front: the lease is gone, so its world is not told to pay its time away.
  const resumes = phone.sync.visible().then((ok) => { if (ok) Idle._test.resume(phonePlayer); return ok; });
  assert.equal(await resumes, false);
  assert.equal(attackXp(phonePlayer), 50_000, "the phone paid nothing");

  // "Play here" on the phone: it pulls the browser's save. Even with its own kept copy of the old
  // task handed to the world (as idle-host.js does at boot), nothing is paid twice.
  assert.equal((await phone.start().open()).result, "downloaded");
  const back = enter(t, phone, { pending: phonePending });
  assert.equal(attackXp(back), 50_000 + paidXp, "the same XP as the browser, nothing more");
  assert.equal(back.getAttribute("idle:task"), undefined);
});

test("a save carried to another device with a task it already paid doesn't pay it again", (t) => {
  const p = player(t);
  const task = fightTask(Date.now() - 30 * MINUTE);
  p.setAttribute("idle:task", task);
  p.setAttribute("idle:paid-tasks", [task.id]);
  p.setAttribute("idle:paid-until", task.logoutAt);
  const before = attackXp(p);
  Idle._test.loggedIn({ player: p });
  assert.equal(attackXp(p), before);
  assert.equal(p.getAttribute("idle:task"), undefined, "the stale task is dropped");

  const q = player(t);
  const older = fightTask(Date.now() - 40 * MINUTE);
  q.setAttribute("idle:task", { ...older, id: "unknown-id" });
  q.setAttribute("idle:paid-until", Date.now() - 30 * MINUTE); // a later task was paid already
  assert.equal(Idle._test.alreadyPaid(q, q.getAttribute("idle:task")), true);
  assert.equal(Idle._test.alreadyPaid(q, fightTask(Date.now() - 10 * MINUTE)), false, "a newer task still pays");
});
