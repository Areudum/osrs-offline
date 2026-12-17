// Run after `yarn build`: node --test tests/idle-zuk.test.cjs
// Zuk-only Inferno runs (Idle World, custom; plugins/minigames/inferno/ZukOnly.Inferno.js): the
// Boss log's TzKal-Zuk Teleport and Idle go straight in at wave 69, Zuk with his own fight; a win is
// an Inferno completion (Infernal cape, TokKul, kill count) and unlocks the Infernal cape's gear lock;
// idling him away pays the same. While the autopilot's simulated fight runs, Zuk's own blows, sets and
// healers wait. A normal run is unchanged.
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

const ZUK = 7706;
const [INFERNAL_CAPE, TOKKUL, SHARK, TBOW, DRAGON_ARROW, ASSEMBLER, PRAYER_POTION] = [21295, 6529, 385, 20997, 11212, 22109, 2434];
const COMPLETION_TOKKUL = 16440;
const HOUR = 3_600_000;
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
  p.setIndex(next++); p.setUsername(`zuk${next}`); p.setRegistered(true); p.setAttribute("bot-skip-persistence", true);
  p.setLocation(new core.Location(2495, 5111, 0));
  for (const skill of core.Skill.values()) p.getSkillManager().setMaxLevel(skill, 99).setCurrentLevel(skill, 99, true);
  const messages = [];
  p.sendMessage = (message) => messages.push(String(message));
  p.messages = messages;
  p.setAttribute(GearLock.MIGRATED_ATTRIBUTE, true);
  t.after(() => p.setRegistered(false));
  return p;
}
/** A ranged setup: a twisted bow, dragon arrows, Ava's assembler, prayer potions and sharks. */
function ranger(t) {
  const p = player(t);
  const equipment = p.getEquipment();
  equipment.setItem(core.Equipment.WEAPON_SLOT, new core.Item(TBOW, 1));
  equipment.setItem(core.Equipment.AMMUNITION_SLOT, new core.Item(DRAGON_ARROW, 5000));
  equipment.setItem(core.Equipment.CAPE_SLOT, new core.Item(ASSEMBLER, 1));
  p.getBank(0).add(new core.Item(PRAYER_POTION, 500), true);
  p.getBank(0).add(new core.Item(SHARK, 2000), true);
  core.BonusManager.update(p);
  return p;
}
function spy(t, name, answer = null) {
  const heard = [];
  const emit = PM.emitCustomEvent;
  PM.emitCustomEvent = function (eventName, payload) {
    if (eventName === name) {
      heard.push(payload);
      if (answer) answer(payload);
    }
    return emit.apply(this, arguments);
  };
  t.after(() => { PM.emitCustomEvent = emit; });
  return heard;
}
const count = (p, monster) => { const r = { player: p, monster, total: null }; PM.emitCustomEvent("combat-achievements:count", r); return Number(r.total) || 0; };
const held = (p, id) => p.getInventory().getAmount(id) + (p.getBanks?.() ?? []).reduce((sum, tab) => sum + (tab?.getAmount?.(id) ?? 0), 0);
const locked = (p, itemId) => { const r = { player: p, itemId, locked: false, boss: null }; PM.emitCustomEvent("gear-locks:is-locked", r); return r.locked ? r.boss : null; };
const inArena = (p) => p.getLocation().getX() >= 2240 && p.getLocation().getX() <= 2303 && p.getLocation().getY() >= 5312 && p.getLocation().getY() <= 5375;
/** The NPCs of this player's run (its private copy of the arena). */
const runNpcs = (p, id) => [...core.World.getNpcs()].filter((npc) => npc && npc.getId() === id && npc.getPrivateArea?.() && npc.getPrivateArea?.() === p.getPrivateArea?.());

/** Ticks the game for this player `n` times. */
function ticker(t) {
  let cycle = 5000;
  t.mock.method(core.World, "getProcessCycle", () => cycle);
  return (p, n) => { for (let i = 0; i < n; i++) { cycle++; PM.emitPlayerProcess({ player: p }); } };
}

test("a Zuk-only run: wave 69 at once with Zuk and his glyph, no earlier waves; dying pays nothing", (t) => {
  const tick = ticker(t);
  const p = player(t);
  const request = { player: p, started: false };
  PM.emitCustomEvent("inferno:zuk-run", request);
  assert.equal(request.started, true);
  assert.ok(inArena(p), "in the Inferno");
  assert.equal(p.getAttribute("inferno:wave"), 69);
  assert.equal(p.getAttribute("inferno:zuk-only"), true);
  tick(p, 6);
  const [zuk] = runNpcs(p, ZUK);
  assert.ok(zuk, "Zuk spawned");
  assert.ok(p.messages.some((m) => m.includes("Wave: 69")));
  assert.equal(runNpcs(p, core.NpcIdentifiers.JAL_NIB).length, 0, "no nibblers");
  assert.equal(runNpcs(p, core.NpcIdentifiers.COL_00FFFF_ANCESTRAL_GLYPH_COL).length, 1, "the glyph");
  PM.emitCustomEvent("inferno:zuk-run", { player: p }); // already in one: nothing changes
  assert.equal(PM.emitPlayerDeath({ player: p }), true);
  assert.ok(!inArena(p), "out by TzHaar-Ket-Keh");
  assert.equal(held(p, TOKKUL), 0, "no TokKul for losing a Zuk-only run");
  assert.equal(p.getAttribute("inferno:zuk-only"), false);
});

test("Zuk's own fight stays: the Jal-Xil and Jal-Zek set, then JalTok-Jad at 480 and the Jal-MejJak at 240", (t) => {
  const tick = ticker(t);
  const p = player(t);
  PM.emitCustomEvent("inferno:zuk-run", { player: p });
  tick(p, 6);
  const [zuk] = runNpcs(p, ZUK);
  tick(p, 12 + 75);
  assert.equal(runNpcs(p, core.NpcIdentifiers.JAL_XIL_2).length, 1, "the ranger of the set");
  assert.equal(runNpcs(p, core.NpcIdentifiers.JAL_ZEK_2).length, 1, "the mager of the set");
  zuk.setHitpoints(470);
  tick(p, 2);
  assert.equal(runNpcs(p, core.NpcIdentifiers.JALTOK_JAD_2).length, 1, "the Jad");
  zuk.setHitpoints(230);
  tick(p, 2);
  assert.equal(runNpcs(p, core.NpcIdentifiers.JAL_MEJJAK).length, 4, "the healers");
  PM.emitPlayerLogout({ player: p });
});

test("beating Zuk on his own: the Infernal cape, the completion's TokKul, his kill count, and the Infernal cape's gear lock lifts", (t) => {
  const tick = ticker(t);
  const p = player(t);
  assert.equal(locked(p, INFERNAL_CAPE), "TzKal-Zuk", "the Infernal cape starts locked behind Zuk");
  const before = count(p, "TzKal-Zuk");
  PM.emitCustomEvent("inferno:zuk-run", { player: p });
  tick(p, 6);
  const [zuk] = runNpcs(p, ZUK);
  zuk.setHitpoints(0);
  tick(p, 12);
  assert.ok(!inArena(p), "out by TzHaar-Ket-Keh");
  assert.equal(count(p, "TzKal-Zuk"), before + 1, "Zuk's kill count (the Boss log's)");
  assert.equal(p.getAttribute("inferno:completions"), 1);
  assert.equal(held(p, INFERNAL_CAPE), 1);
  assert.equal(held(p, TOKKUL), COMPLETION_TOKKUL);
  assert.equal(GearLock.isBeaten(p, "TzKal-Zuk"), true);
  assert.equal(locked(p, INFERNAL_CAPE), null, "the Infernal cape can be worn");
  const row = BossLog.rows(p).find((card) => card.name === "TzKal-Zuk");
  assert.equal(row.kills, before + 1);
  assert.equal(row.locked, false, "one kill unlocks idling him");
});

test("the Boss log: TzKal-Zuk's Teleport and Idle start a Zuk-only run, and his idling numbers show", (t) => {
  const p = ranger(t);
  p.setAttribute("combat-achievements:kills", { "TzKal-Zuk": 1 });
  const { open, click, stateOf, C, uid } = BossLog._test;
  const boss = BossLog.BOSSES.find((entry) => entry.name === "TzKal-Zuk");
  assert.ok(boss, "TzKal-Zuk is in the Boss log");
  assert.equal(BossLog.idleNpcOf("TzKal-Zuk"), ZUK);
  const panel = BossLog.panelOf(p, boss);
  assert.equal(panel.unlocked, true);
  assert.equal(panel.plan?.canIdle, true, panel.description);
  assert.match(panel.description, /Kills an hour:/);
  assert.match(panel.medals ?? "", /Bronze|Silver|Gold|bronze|silver|gold/);
  const teleported = spy(t, "teleports:to-boss");
  const sought = spy(t, "autopilot:fight-boss");
  open({ player: p, boss: "TzKal-Zuk" });
  assert.equal(stateOf(p).selected, boss.key);
  click({ player: p, buttonId: uid(C.TELEPORT), opId: 1 });
  assert.equal(teleported.length, 1);
  assert.equal(teleported[0].found, true);
  assert.deepEqual(teleported[0].enter, { event: "inferno:zuk-run" });
  open({ player: p, boss: "TzKal-Zuk" });
  click({ player: p, buttonId: uid(C.IDLE), opId: 1 });
  assert.equal(sought.length, 1, "the autopilot is sent to Zuk");
  assert.equal(sought[0].npcId, ZUK);
  assert.equal(teleported.length, 2);
  assert.deepEqual(teleported[1].enter, { event: "inferno:zuk-run" });
  assert.deepEqual(Idle._test.leavingTask(p)?.boss, { npcId: ZUK, boss: "TzKal-Zuk" }, "safe to log out at once");
});

test("idling Zuk away: an estimate from your gear, medals, and each kill pays a completion", (t) => {
  const p = ranger(t);
  p.setAttribute("combat-achievements:kills", { "TzKal-Zuk": 1 });
  GearLock.beat(p, "TzKal-Zuk");
  const plan = BossAway.plan(p, ZUK);
  assert.equal(plan.canIdle, true, plan.reason);
  assert.equal(plan.fight.boss, "TzKal-Zuk");
  assert.ok(plan.fight.killsPerHour > 0 && plan.fight.killsPerHour < 20, `${plan.fight.killsPerHour}`);
  t.diagnostic(`Zuk: ${plan.fight.killsPerHour.toFixed(1)} kills an hour, ${(plan.fight.fightTicks*0.6/60).toFixed(1)} min fight, ${(plan.fight.ticksPerKill*0.6/60).toFixed(1)} min a kill, speed ${plan.fight.speed?.factor}, ${Math.round(plan.supplies.hitpoints)} HP of food a kill`);
  assert.deepEqual(plan.supplies.prayers.slice(0, 2), ["Protect from Missiles", "Protect from Magic"]);
  assert.ok(plan.supplies.hitpoints > 0, "food for the sets, the Jad and the healers");
  assert.ok(Medals.timesOf("TzKal-Zuk"), "Zuk has kill-time medals");
  Idle._test.startBoss({ player: p, npcId: ZUK, boss: "TzKal-Zuk" });
  const task = Idle._test.leavingTask(p);
  assert.ok(task?.boss);
  const result = Idle._test.payOut(p, { ...task, logoutAt: Date.now() - 4 * HOUR }, null);
  assert.ok(result.kills > 0, `paid ${result.kills} kills`);
  assert.equal(count(p, "TzKal-Zuk"), 1 + result.kills);
  assert.equal(held(p, INFERNAL_CAPE), result.kills, "an Infernal cape a kill");
  assert.equal(held(p, TOKKUL), result.kills * COMPLETION_TOKKUL);
});

test("the autopilot's simulated fight: Zuk's blows, set and healers wait, and each simulated kill pays a completion", (t) => {
  const tick = ticker(t);
  const p = player(t);
  spy(t, "autopilot:running", (request) => { if (request.player === p) request.run = { kind: "boss", name: "TzKal-Zuk" }; });
  PM.emitCustomEvent("inferno:zuk-run", { player: p });
  tick(p, 6);
  const [zuk] = runNpcs(p, ZUK);
  p.moveTo(new core.Location(2271, 5350, 0)); // out from behind the glyph
  const hitpoints = p.getHitpoints();
  zuk.setHitpoints(200);
  tick(p, 150);
  assert.equal(p.getHitpoints(), hitpoints, "Zuk never struck");
  for (const id of [core.NpcIdentifiers.JAL_XIL_2, core.NpcIdentifiers.JALTOK_JAD_2, core.NpcIdentifiers.JAL_MEJJAK]) {
    assert.equal(runNpcs(p, id).length, 0, `nothing summoned (${id})`);
  }
  zuk.setHitpoints(1200);
  PM.emitCustomEvent("idleworld:boss-kill", { player: p, npc: zuk, npcId: ZUK });
  assert.equal(count(p, "TzKal-Zuk"), 1);
  assert.equal(held(p, INFERNAL_CAPE), 1);
  assert.equal(held(p, TOKKUL), COMPLETION_TOKKUL);
  tick(p, 10);
  assert.ok(inArena(p), "still in the run");
});

test("a Zuk-only run logged out of is kept, and comes back with Zuk at once", (t) => {
  const tick = ticker(t);
  const p = player(t);
  PM.emitCustomEvent("inferno:zuk-run", { player: p });
  tick(p, 6);
  PM.emitPlayerLogout({ player: p });
  assert.equal(p.getAttribute("inferno:wave"), 69, "kept");
  assert.equal(p.getAttribute("inferno:zuk-only"), true);
  assert.equal(held(p, TOKKUL), 0);
  const q = player(t);
  q.setAttribute("inferno:wave", 69);
  q.setAttribute("inferno:zuk-only", true);
  q.setLocation(new core.Location(2271, 5356, 0));
  PM.emitPlayerLogin({ player: q, username: q.getUsername(), isNewAccount: false });
  assert.ok(inArena(q));
  tick(q, 1);
  assert.ok(runNpcs(q, ZUK)[0], "Zuk is there at once");
});

test("a normal run at Zuk's wave is unchanged: dying there pays the failed run's TokKul", (t) => {
  const tick = ticker(t);
  const p = player(t);
  p.setAttribute("inferno:wave", 69);
  p.setLocation(new core.Location(2271, 5344, 0));
  PM.emitPlayerLogin({ player: p, username: p.getUsername(), isNewAccount: false });
  assert.ok(inArena(p));
  assert.equal(p.getAttribute("inferno:zuk-only"), false);
  tick(p, 12);
  assert.ok(runNpcs(p, ZUK)[0], "Zuk");
  assert.equal(PM.emitPlayerDeath({ player: p }), true);
  assert.ok(held(p, TOKKUL) > 0, "TokKul for the 68 waves");
});
