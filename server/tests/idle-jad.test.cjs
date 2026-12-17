// Run after `yarn build`: node --test tests/idle-jad.test.cjs
// Jad-only Fight Cave runs (Idle World, custom; plugins/minigames/tzhaar/JadOnly.TzhaarFightCaves.js):
// the Boss log's TzTok-Jad Teleport and Idle go straight in at wave 63 with no healers ever; a win
// is a Fight Cave completion (Fire cape, Tokkul, kill count) and unlocks the Fire cape's gear lock;
// idling him away pays the same. A normal run still brings the Yt-HurKot.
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
const BossAway = require("../plugins/idleworld/BossAway.IdleWorld");
const BossLog = require("../plugins/bossmastery/mastery/BossLog.BossMastery");
const GearLock = require("../plugins/bossmastery/mastery/GearLock.BossMastery");
const Medals = require("../plugins/idleworld/Medals.IdleWorld");

const JAD = 3127;
const HURKOT = 3128;
const [FIRE_CAPE, TOKKUL, SHARK, DHCB, RUBY_BOLTS_E, ASSEMBLER, PRAYER_POTION] = [6570, 6529, 385, 21012, 21944, 22109, 2434];
const COMPLETION_TOKKUL = 63 * 64 + 4000;
const HOUR = 3_600_000;
const START_WAVE = "tzhaar:fight-cave-start-wave";
let core;
before(async () => {
  await CachePipeline.initialize(path.resolve(__dirname, ".."));
  PM.loadFromDirectory(path.resolve(__dirname, "../plugins"));
  core = PM.getCoreApi();
  PM.emitServerStartup({});
});
after(() => PM.emitServerShutdown({}));

let next = 9850;
function player(t) {
  const ch = { kind: "test", remoteAddress: "127.0.0.1", isOpen: () => true, send: () => true, close() {}, onData() {}, onError() {}, onClose() {} };
  const p = new Player(new PlayerSession(ch));
  p.setIndex(next++); p.setUsername(`jad${next}`); p.setRegistered(true); p.setAttribute("bot-skip-persistence", true);
  p.setLocation(new core.Location(2438, 5168, 0));
  for (const skill of core.Skill.values()) p.getSkillManager().setMaxLevel(skill, 99).setCurrentLevel(skill, 99, true);
  const messages = [];
  p.sendMessage = (message) => messages.push(String(message));
  p.messages = messages;
  p.setAttribute(GearLock.MIGRATED_ATTRIBUTE, true);
  t.after(() => p.setRegistered(false));
  return p;
}
/** A ranged setup: a dragon hunter crossbow, ruby bolts (e), Ava's assembler, prayer potions and sharks. */
function ranger(t) {
  const p = player(t);
  const equipment = p.getEquipment();
  equipment.setItem(core.Equipment.WEAPON_SLOT, new core.Item(DHCB, 1));
  equipment.setItem(core.Equipment.AMMUNITION_SLOT, new core.Item(RUBY_BOLTS_E, 5000));
  equipment.setItem(core.Equipment.CAPE_SLOT, new core.Item(ASSEMBLER, 1));
  p.getBank(0).add(new core.Item(PRAYER_POTION, 500), true);
  p.getBank(0).add(new core.Item(SHARK, 2000), true);
  core.BonusManager.update(p);
  return p;
}
function spy(t, name) {
  const heard = [];
  const emit = PM.emitCustomEvent;
  PM.emitCustomEvent = function (eventName, payload) {
    if (eventName === name) heard.push(payload);
    return emit.apply(this, arguments);
  };
  t.after(() => { PM.emitCustomEvent = emit; });
  return heard;
}
const count = (p, monster) => { const r = { player: p, monster, total: null }; PM.emitCustomEvent("combat-achievements:count", r); return Number(r.total) || 0; };
const held = (p, id) => p.getInventory().getAmount(id) + (p.getBanks?.() ?? []).reduce((sum, tab) => sum + (tab?.getAmount?.(id) ?? 0), 0);
const locked = (p, itemId) => { const r = { player: p, itemId, locked: false, boss: null }; PM.emitCustomEvent("gear-locks:is-locked", r); return r.locked ? r.boss : null; };
const inCave = (p) => p.getLocation().getX() >= 2368 && p.getLocation().getX() <= 2431 && p.getLocation().getY() >= 5056 && p.getLocation().getY() <= 5119;
/** The NPCs of this player's run (its private copy of the cave). */
const runNpcs = (p, id) => [...core.World.getNpcs()].filter((npc) => npc && npc.getId() === id && npc.getPrivateArea?.() === p.getPrivateArea?.() && npc.getPrivateArea?.());

/** Ticks the game for this player `n` times. */
function ticker(t) {
  let cycle = 1000;
  t.mock.method(core.World, "getProcessCycle", () => cycle);
  return (p, n) => { for (let i = 0; i < n; i++) { cycle++; PM.emitPlayerProcess({ player: p }); } };
}

test("a Jad-only run: wave 63 at once, and no healers even with Jad under half his hitpoints", (t) => {
  const tick = ticker(t);
  const p = player(t);
  const request = { player: p, started: false };
  PM.emitCustomEvent("fight-caves:jad-run", request);
  assert.equal(request.started, true);
  assert.ok(inCave(p), "in the cave");
  assert.equal(p.getAttribute("tzhaar:fight-cave-wave"), 63);
  tick(p, 7);
  const [jad] = runNpcs(p, JAD);
  assert.ok(jad, "Jad spawned");
  assert.ok(p.messages.some((m) => m.includes("Wave: 63")));
  jad.setHitpoints(100);
  tick(p, 40);
  assert.equal(runNpcs(p, HURKOT).length, 0, "no Yt-HurKot");
  jad.setHitpoints(20);
  tick(p, 20);
  assert.equal(runNpcs(p, HURKOT).length, 0, "still no Yt-HurKot");
  // A logout goes straight through: a Jad-only run is one wave.
  assert.equal(PM.emitCanLogout(p), null, "nothing holds the logout");
  // Dying to him pays nothing for the 62 waves never fought.
  PM.emitCustomEvent("fight-caves:jad-run", { player: p }); // already in one: nothing changes
  assert.equal(PM.emitPlayerDeath({ player: p }), true);
  assert.ok(!inCave(p), "out at the exit");
  assert.equal(held(p, TOKKUL), 0, "no Tokkul for losing a Jad-only run");
});

test("beating Jad on his own: the Fire cape, the completion's Tokkul, his kill count, and the Fire cape's gear lock lifts", (t) => {
  const tick = ticker(t);
  const p = player(t);
  assert.equal(locked(p, FIRE_CAPE), "TzTok-Jad", "the Fire cape starts locked behind Jad");
  const before = count(p, "TzTok-Jad");
  const popups = spy(t, "notification:show");
  PM.emitCustomEvent("fight-caves:jad-run", { player: p });
  tick(p, 7);
  const [jad] = runNpcs(p, JAD);
  jad.setHitpoints(0);
  tick(p, 12);
  assert.ok(!inCave(p), "out at the exit");
  assert.equal(count(p, "TzTok-Jad"), before + 1, "Jad's kill count (the Boss log's)");
  assert.equal(held(p, FIRE_CAPE), 1);
  assert.equal(held(p, TOKKUL), COMPLETION_TOKKUL);
  assert.equal(runNpcs(p, HURKOT).length, 0);
  assert.equal(GearLock.isBeaten(p, "TzTok-Jad"), true);
  assert.equal(locked(p, FIRE_CAPE), null, "the Fire cape can be worn");
  assert.ok(p.messages.some((m) => /TzTok-Jad defeated: you can now wear its gear \(.*Fire cape/.test(m)), p.messages.join("\n"));
  assert.ok(popups.some((popup) => /gear unlocked!/.test(popup.title) && /Fire cape/.test(popup.text)), "the gear unlocked popup");
  const row = BossLog.rows(p).find((card) => card.name === "TzTok-Jad");
  assert.equal(row.kills, before + 1);
  assert.equal(row.locked, false, "one kill unlocks idling him");
});

test("the Boss log: TzTok-Jad's Teleport and Idle start a Jad-only run, and his idling numbers show", (t) => {
  const p = ranger(t);
  p.setAttribute("combat-achievements:kills", { "TzTok-Jad": 1 });
  const { open, click, stateOf, C, uid } = BossLog._test;
  const boss = BossLog.BOSSES.find((entry) => entry.name === "TzTok-Jad");
  assert.ok(boss, "TzTok-Jad is in the Boss log");
  assert.equal(BossLog.idleNpcOf("TzTok-Jad"), JAD);
  const panel = BossLog.panelOf(p, boss);
  assert.equal(panel.unlocked, true);
  assert.equal(panel.plan?.canIdle, true, panel.description);
  assert.match(panel.description, /Kills an hour:/);
  assert.match(panel.medals ?? "", /Bronze|Silver|Gold|bronze|silver|gold/);
  const teleported = spy(t, "teleports:to-boss");
  const sought = spy(t, "autopilot:fight-boss");
  open({ player: p, boss: "TzTok-Jad" });
  assert.equal(stateOf(p).selected, boss.key);
  click({ player: p, buttonId: uid(C.TELEPORT), opId: 1 });
  assert.equal(teleported.length, 1);
  assert.equal(teleported[0].found, true);
  assert.deepEqual(teleported[0].enter, { event: "fight-caves:jad-run" });
  open({ player: p, boss: "TzTok-Jad" });
  click({ player: p, buttonId: uid(C.IDLE), opId: 1 });
  assert.equal(sought.length, 1, "the autopilot is sent to Jad");
  assert.equal(sought[0].npcId, JAD);
  assert.equal(teleported.length, 2);
  assert.deepEqual(teleported[1].enter, { event: "fight-caves:jad-run" });
  assert.deepEqual(Idle._test.leavingTask(p)?.boss, { npcId: JAD, boss: "TzTok-Jad" }, "safe to log out at once");
});

test("idling Jad away: an estimate from your gear with both protection prayers, and each kill pays a completion", (t) => {
  const p = ranger(t);
  p.setAttribute("combat-achievements:kills", { "TzTok-Jad": 1 });
  GearLock.beat(p, "TzTok-Jad");
  const plan = BossAway.plan(p, JAD);
  assert.equal(plan.canIdle, true, plan.reason);
  assert.equal(plan.fight.boss, "TzTok-Jad");
  assert.ok(plan.fight.killsPerHour > 0 && plan.fight.killsPerHour < 60, `${plan.fight.killsPerHour}`);
  assert.deepEqual(plan.supplies.prayers.slice(0, 2), ["Protect from Missiles", "Protect from Magic"]);
  assert.ok(plan.supplies.prayerPoints > 0);
  assert.ok(Medals.timesOf("TzTok-Jad"), "Jad has kill-time medals");
  Idle._test.startBoss({ player: p, npcId: JAD, boss: "TzTok-Jad" });
  const task = Idle._test.leavingTask(p);
  assert.ok(task?.boss);
  const result = Idle._test.payOut(p, { ...task, logoutAt: Date.now() - 2 * HOUR }, null);
  assert.ok(result.kills > 0, `paid ${result.kills} kills`);
  assert.equal(count(p, "TzTok-Jad"), 1 + result.kills);
  assert.equal(held(p, FIRE_CAPE), result.kills, "a Fire cape a kill");
  assert.equal(held(p, TOKKUL), result.kills * COMPLETION_TOKKUL);
});

test("the autopilot's simulated Jad kill in a Jad-only run pays a completion and the run goes on", (t) => {
  const tick = ticker(t);
  const p = player(t);
  PM.emitCustomEvent("fight-caves:jad-run", { player: p });
  tick(p, 7);
  const [jad] = runNpcs(p, JAD);
  PM.emitCustomEvent("idleworld:boss-kill", { player: p, npc: jad, npcId: JAD });
  assert.equal(count(p, "TzTok-Jad"), 1);
  assert.equal(held(p, FIRE_CAPE), 1);
  assert.equal(held(p, TOKKUL), COMPLETION_TOKKUL);
  tick(p, 10);
  assert.ok(inCave(p), "still in the run");
  assert.equal(runNpcs(p, HURKOT).length, 0);
});

test("a Jad-only run logged out of comes back at the entrance with Jad at once, still with no healers", (t) => {
  const tick = ticker(t);
  const p = player(t);
  p.setAttribute("tzhaar:fight-cave-wave", 63);
  p.setAttribute("tzhaar:fight-cave-jad-only", true);
  p.setLocation(new core.Location(2400, 5088, 0));
  PM.emitPlayerLogin({ player: p, username: p.getUsername(), isNewAccount: false });
  assert.ok(inCave(p));
  tick(p, 1);
  const [jad] = runNpcs(p, JAD);
  assert.ok(jad, "Jad is there at once");
  jad.setHitpoints(50);
  tick(p, 20);
  assert.equal(runNpcs(p, HURKOT).length, 0);
});

test("a normal Fight Cave run still brings the healers when Jad drops under half", (t) => {
  const tick = ticker(t);
  const p = player(t);
  // A run resumed at wave 63 (a logout there): a normal run, not a Jad-only one.
  p.setAttribute("tzhaar:fight-cave-wave", 63);
  p.setAttribute(START_WAVE, null);
  p.setLocation(new core.Location(2400, 5088, 0));
  PM.emitPlayerLogin({ player: p, username: p.getUsername(), isNewAccount: false });
  assert.ok(inCave(p));
  tick(p, 7);
  const [jad] = runNpcs(p, JAD);
  assert.ok(jad, "Jad spawned");
  jad.setHitpoints(100);
  tick(p, 2);
  assert.equal(runNpcs(p, HURKOT).length, 4, "four Yt-HurKot");
});
