// Run after `yarn build`: node --test tests/idle-raid-runs-tfa.test.cjs
// Fractured Archive raid runs in the Idle World (custom): the Archive alone at a tier (Entry,
// Normal, Hard), three random boss rooms then Ocellus, a boon after each room, deaths that rebuild
// the room, and a vault chest whose unique chance is fixed by the tier
// (plugins/idleworld/RaidRuns.IdleWorld.js, plugins/minigames/tfa/RaidRun.FracturedArchive.js).
// A completed run is a completion of the raid (kill count, gear lock, idling); away, one idle kill
// is one run (BossAway.IdleWorld.js's set bosses).
process.env.IDLE_WORLD = "1";
const assert = require("node:assert/strict");
const path = require("node:path");
const { before, after, test } = require("node:test");
require("../dist/Server").Server.installProductionPathResolver();
const { CachePipeline } = require("../dist/game/cache/CachePipeline");
const { PluginManager: PM } = require("../dist/plugins/PluginManager");
const { Player } = require("../dist/game/entity/impl/player/Player");
const { PlayerSession } = require("../dist/net/PlayerSession");
const { WeaponInterfaceManager } = require("../dist/game/content/combat/WeaponInterfaceManager");
const RaidRuns = require("../plugins/idleworld/RaidRuns.IdleWorld");
const BossAway = require("../plugins/idleworld/BossAway.IdleWorld");
const Medals = require("../plugins/idleworld/Medals.IdleWorld");
const Idle = require("../plugins/idle/Idle.plugin");
const BossLog = require("../plugins/bossmastery/mastery/BossLog.BossMastery");
const { press } = require("./helpers/kit-window.cjs");
const GearLock = require("../plugins/bossmastery/mastery/GearLock.BossMastery");
const GearLocks = require("../plugins/bossmastery/mastery/GearLocks.BossMastery");
const Raid = require("../plugins/minigames/tfa/RaidState.FracturedArchive");
const Records = require("../plugins/minigames/tfa/Records.FracturedArchive");
const Vault = require("../plugins/minigames/tfa/Vault.FracturedArchive");
const Shared = require("../plugins/minigames/tfa/Shared.FracturedArchive");
const Parties = require("../plugins/minigames/tfa/Parties.FracturedArchive");
const Xarth = require("../plugins/minigames/tfa/Xarth.FracturedArchive");

const TFA = "Fractured Archive, The";
const HOUR = 3_600_000;
const POOL = RaidRuns.DATA.raids[TFA].pool.map((room) => room.key);
const [WHIP, NEITIZNOT, BANDOS_CHEST, BANDOS_TASSETS, AVERNIC, TORTURE, INFERNAL, PRIMORDIAL, BARROWS_GLOVES] = [4151, 10828, 11832, 11834, 22322, 19553, 21295, 13239, 7462];
const [SHARK, PRAYER_POTION] = [385, 2434];
const ITEM = { ASCENSION_CROSSBOWS: 34681, RONDACHE: 34719, OBLIGATOR: 34717, ZORYAS_TOME: 34727 };
/** Xarth, then Dreadnoth, then Ezekiel: draws at 0.9 take the last of what is left. */
const XARTH_FIRST = () => 0.9;
let core;
before(async () => {
  await CachePipeline.initialize(path.resolve(__dirname, ".."));
  PM.loadFromDirectory(path.resolve(__dirname, "../plugins"));
  core = PM.getCoreApi();
  PM.emitServerStartup({});
});
after(() => PM.emitServerShutdown({}));

let next = 9600;
/** A maxed melee character in good gear in the Archive's lobby, with prayer potions and sharks banked. */
function player(t) {
  const ch = { kind: "test", remoteAddress: "127.0.0.1", isOpen: () => true, send: () => true, close() {}, onData() {}, onError() {}, onClose() {} };
  const p = new Player(new PlayerSession(ch));
  p.setIndex(next++); p.setUsername(`tfarun${next}`); p.setRegistered(true); p.setAttribute("bot-skip-persistence", true);
  p.setLocation(new core.Location(4127, 5508, 0));
  for (const skill of core.Skill.values()) p.getSkillManager().setMaxLevel(skill, 99).setCurrentLevel(skill, 99, true);
  const slots = { WEAPON_SLOT: WHIP, HEAD_SLOT: NEITIZNOT, BODY_SLOT: BANDOS_CHEST, LEG_SLOT: BANDOS_TASSETS, SHIELD_SLOT: AVERNIC, AMULET_SLOT: TORTURE, CAPE_SLOT: INFERNAL, FEET_SLOT: PRIMORDIAL, HANDS_SLOT: BARROWS_GLOVES };
  for (const [slot, id] of Object.entries(slots)) p.getEquipment().setItem(core.Equipment[slot], new core.Item(id, 1));
  core.BonusManager.update(p);
  WeaponInterfaceManager.assign(p);
  p.getBank(0).add(new core.Item(PRAYER_POTION, 2000), true);
  p.getBank(0).add(new core.Item(SHARK, 5000), true);
  p.setAttribute(GearLock.MIGRATED_ATTRIBUTE, true);
  Medals.migrate(p);
  const messages = [];
  p.sendMessage = (message) => messages.push(String(message));
  p.messages = messages;
  t.after(() => {
    const raid = Raid.raidOf(p);
    if (raid) raid.dispose();
    Parties.partyOf(p)?.disband();
    RaidRuns._test.runs.delete(p);
    p.setRegistered(false);
  });
  // The raid is locked behind its quest (Quests.BossMastery.js).
  const known = { player: p };
  PM.emitCustomEvent("quests:admin", known);
  PM.emitCustomEvent("quests:admin", { player: p, action: "complete", key: known.quests.find((quest) => quest.name === "While Guthix Sleeps").key });
  return p;
}
function ticker(t) {
  let cycle = 1000;
  t.mock.method(core.World, "getProcessCycle", () => cycle);
  return (p, n) => {
    for (let i = 0; i < n; i++) {
      cycle++;
      core.TaskManager.process();
      Raid.raidOf(p)?.processOnce();
      PM.emitPlayerProcess({ player: p });
    }
  };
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
const ask = (name, request) => { PM.emitCustomEvent(name, request); return request; };
const count = (p, monster) => Number(ask("combat-achievements:count", { player: p, monster, total: null }).total) || 0;
const plain = (text) => String(text).replace(/<[^>]*>/g, "").replace(/\s+/g, " ").trim();

/** A run started at a tier, the player in its first room. */
function startRun(t, tier = "Normal", random = XARTH_FIRST) {
  const tick = ticker(t);
  const p = player(t);
  const run = RaidRuns.start(p, TFA, tier, random);
  assert.ok(run, p.messages.join("\n"));
  tick(p, 6);
  const raid = Raid.raidOf(p);
  assert.ok(raid, "in the run's raid");
  assert.equal(raid.room.key, run.rooms[0].key, "in the first room");
  assert.equal(raid.member(p).roomKey, run.rooms[0].key);
  return { p, run, raid, tick };
}
/** The Navigator's Follow, as clicked. */
function follow(p, navigator) {
  const actions = navigator.getCurrentDefinition().getActions();
  const event = { player: p, npc: navigator, clickType: actions.indexOf("Follow") + 1, handled: false };
  return PM.emitNpcInteraction(event);
}
/** Wins the room the player is in (as ::tfacomplete), takes the first boon, and follows the Navigator on. */
function winRoom(raid, p, tick, run) {
  const room = raid.room;
  if (!room.isStarted()) room.start();
  room.complete();
  tick(p, 4);
  if (run.choices) RaidRuns.takeBoon(p, run.choices[0]);
  assert.ok(room.navigator, `${room.key}: the Alliance Navigator`);
  assert.equal(follow(p, room.navigator), true, "Follow leads on");
  tick(p, 7);
}

test("a run per tier: three different boss rooms from the pool, then Ocellus, alone in the Archive", (t) => {
  for (const tier of ["Entry", "Normal", "Hard"]) {
    const { p, run, raid } = startRun(t, tier, Math.random);
    assert.equal(run.tier, tier);
    assert.equal(run.rooms.length, 3);
    assert.equal(new Set(run.rooms.map((entry) => entry.key)).size, 3, "three different rooms");
    for (const entry of run.rooms) assert.ok(POOL.includes(entry.key), entry.key);
    assert.equal(run.final.name, "Ocellus");
    assert.deepEqual(raid.run.keys, run.rooms.map((entry) => entry.key));
    assert.equal(raid.run.uniqueChance, RaidRuns.uniqueChance(TFA, tier));
    assert.equal(raid.players.length, 1, "solo");
    assert.equal(raid.partySize(), 2, "scaled as the Archive scales one player (as two)");
    assert.equal(raid.hpScale, 0.5 * RaidRuns.DATA.raids[TFA].tiers[tier].hp);
    assert.ok(p.messages.some((m) => plain(m).includes(`The Fractured Archive run (${tier}):`) && plain(m).includes(", then Ocellus.")), p.messages.join("\n"));
    assert.ok(p.messages.some((m) => plain(m) === `Room 1/4: ${run.rooms[0].name}`), p.messages.join("\n"));
    assert.ok(RaidRuns.start(p, TFA, tier) === null, "one run at a time");
  }
});

test("the pool is the Archive's five boss rooms; every one turns up, never twice in a run", () => {
  assert.deepEqual([...POOL].sort(), ["BORK", "DREADNOTH", "EZEKIEL", "GUARDIAN", "XARTH"]);
  const seen = new Set();
  for (let i = 0; i < 200; i++) {
    const rooms = RaidRuns._test.draw(RaidRuns.DATA.raids[TFA].pool, 3);
    assert.equal(new Set(rooms).size, 3);
    for (const entry of rooms) seen.add(entry.key);
  }
  assert.equal(seen.size, POOL.length);
});

test("a party member can't start a run; a run's party is the player's own", (t) => {
  const p = player(t);
  const other = player(t);
  const party = Parties.create(p);
  party.members.push(other);
  assert.ok(RaidRuns.start(p, TFA, "Normal") === null);
  assert.ok(p.messages.some((m) => /on your own: leave your party first/.test(m)), p.messages.join("\n"));
  party.disband();
});

test("tiers scale the bosses: half the duo's hitpoints, then Entry 70%, Hard 130%; their hits 70% and 125%", (t) => {
  const duo = Xarth.HITPOINTS[2];
  for (const [tier, factor] of [["Entry", 0.7], ["Normal", 1], ["Hard", 1.3]]) {
    const { raid } = startRun(t, tier);
    const room = raid.room;
    assert.equal(room.key, "XARTH");
    room.start();
    assert.equal(room.boss.getMaxHitpoints(), Math.round(duo * 0.5 * factor), tier);
    assert.equal(room.boss.getHitpoints(), room.boss.getMaxHitpoints());
  }
  for (const [tier, factor] of [["Entry", 0.7], ["Normal", 1], ["Hard", 1.25]]) {
    const { p } = startRun(t, tier);
    let total = 40;
    const hit = { getAttacker: () => ({ isNpc: () => true }), getTotalDamage: () => total, setTotalDamage: (value) => { total = value; } };
    RaidRuns._test.damageTaken({ player: p, hit });
    assert.equal(total, Math.round(40 * factor), tier);
  }
});

test("each room: its name, a boon once won, and the Navigator on to the next; the Guardian's room gets a Navigator too", (t) => {
  const { p, run, raid, tick } = startRun(t, "Normal", () => 0);
  assert.deepEqual(run.rooms.map((entry) => entry.key), ["GUARDIAN", "BORK", "EZEKIEL"]);
  const guardian = raid.room;
  guardian.start();
  guardian.complete();
  tick(p, 4);
  assert.equal(run.choices?.length, 3, "three boons on offer");
  assert.ok(guardian.navigator, "a Navigator for the Guardian's room");
  assert.equal(RaidRuns.takeBoon(p, run.choices[0]), true);
  assert.equal(follow(p, guardian.navigator), true);
  tick(p, 7);
  assert.equal(raid.room.key, "BORK", "on to the run's second room, not the Nexus");
  assert.equal(raid.member(p).roomKey, "BORK");
  assert.ok(p.messages.some((m) => plain(m) === "Room 2/4: Bork and the Smorks"), p.messages.join("\n"));
  assert.ok(!raid.rooms.has("HUB"));
});

test("a death in a challenge: the room built again, back at its start, the run goes on with its items", (t) => {
  const { p, run, raid, tick } = startRun(t);
  const room = raid.room;
  room.start();
  room.boss.setHitpoints(100);
  p.setLocation(Shared.loc({ x: 4190, y: 5535, z: 0 }));
  const sharks = p.getInventory().getAmount(SHARK);
  const equipped = p.getEquipment().getItems().filter((item) => item && item.getId() > 0).length;
  const died = spy(t, "raid-runs:died");
  PM.emitPlayerDeath({ player: p, handled: false });
  tick(p, 1);
  const fresh = raid.room;
  assert.ok(fresh !== room, "a new room");
  assert.equal(room.destroyed, true);
  assert.equal(fresh.key, "XARTH");
  assert.equal(fresh.isStarted(), false, "waiting to be started again");
  assert.equal(raid.member(p).dead, false, "no spectating");
  assert.ok(p.getLocation().equals(Shared.loc(fresh.def.arrival)), `${p.getLocation()}`);
  assert.ok(Raid.raidOf(p) === raid, "still in the run");
  assert.ok(RaidRuns.runOf(p) && !RaidRuns.runOf(p).finished, "the run goes on");
  assert.equal(died[0]?.index, 0);
  assert.ok(p.messages.some((m) => /wake at the start of Xarth's room/.test(plain(m))), p.messages.join("\n"));
  assert.equal(p.getInventory().getAmount(SHARK), sharks);
  assert.equal(p.getEquipment().getItems().filter((item) => item && item.getId() > 0).length, equipped, "nothing lost");
  fresh.start();
  assert.equal(fresh.boss.getHitpoints(), fresh.boss.getMaxHitpoints(), "the boss back at full");
  assert.equal(run.rooms[0].key, "XARTH");
});

test("teleporting out or logging out ends the run, items kept", (t) => {
  const { p, raid, tick } = startRun(t);
  assert.equal(raid.area.canTeleport(p), true, "a run may be left by teleport");
  raid.room.start();
  // A teleport: out of the Archive's area, far away.
  raid.area.leave(p, false);
  p.setLocation(new core.Location(3222, 3218, 0));
  tick(p, 2);
  assert.ok(Raid.raidOf(p) === null, "out of the raid");
  assert.ok(RaidRuns.runOf(p) === null, "the run is over");
  assert.ok(p.messages.some((m) => plain(m) === "Your run of The Fractured Archive has ended."), p.messages.join("\n"));
  const second = startRun(t);
  second.raid.room.start();
  second.raid.onLogout(second.p);
  assert.ok(RaidRuns.runOf(second.p) === null);
  assert.equal(second.p.getAttribute(Raid.ATTR_LOGOUT)?.fight, false, "no items lost on the next login");
});

test("a completed run: Ocellus' fall counts the raid, unlocks its gear and idling, records the best, and the vault says its chance", (t) => {
  const { p, run, raid, tick } = startRun(t, "Hard");
  assert.equal(GearLock.isBeaten(p, TFA), false);
  assert.equal(ask("boss-trial:status", { player: p, boss: TFA, unlocked: true }).unlocked, false, "idling starts locked");
  const before = count(p, TFA);
  const completionsBefore = Records.completionsOf(p);
  for (let i = 0; i < 3; i++) {
    assert.equal(raid.room.key, run.rooms[i].key);
    winRoom(raid, p, tick, run);
  }
  assert.equal(run.boons.length, 3, "a boon after each room boss");
  assert.equal(raid.room.key, "OCELLUS");
  assert.ok(p.messages.some((m) => plain(m) === "Room 4/4: Ocellus"), p.messages.join("\n"));
  const completions = spy(t, "raid-runs:completed");
  const ocellus = raid.room;
  ocellus.start();
  tick(p, 3);
  ocellus.fall();
  tick(p, 2);
  assert.equal(completions.length, 1);
  assert.equal(count(p, TFA), before + 1, "the Boss log's kill count");
  assert.equal(Records.completionsOf(p), completionsBefore + 1, "an Alliance record completion (the collection log's count)");
  assert.equal(GearLock.isBeaten(p, TFA), true, "its gear can be worn");
  assert.equal(ask("boss-trial:status", { player: p, boss: TFA, unlocked: null }).unlocked, true, "it can be idled");
  const record = RaidRuns.recordOf(p, TFA);
  assert.equal(record.tier, "Hard");
  assert.equal(record.ms, completions[0].ms);
  assert.ok(record.ms > 0);
  assert.equal(Medals.bestOf(p, TFA), record.ms, "timed for the medals");
  assert.equal(RaidRuns.runOf(p).finished, true);
  // The vault: the chance said, then the chest.
  raid.moveTo(p, "VAULT");
  tick(p, 6);
  assert.ok(p.messages.some((m) => plain(m) === "Purple chance: 1 in 12.5 (Hard run)."), p.messages.join("\n"));
  assert.ok(raid.room.loot.get(p.getUsername())?.entries.length > 0, "the chest has loot");
  // Out through the Rift: the run is over, quietly.
  raid.leaveFinished(p);
  tick(p, 4);
  assert.ok(RaidRuns.runOf(p) === null);
  assert.ok(!p.messages.some((m) => /run has ended/.test(m)));
});

test("unique chances: base 1 in 25 (the docs' 4%); active Entry x1, Normal x1.5, Hard x2; idle Entry x0.7, Normal x1, Hard x1.3", () => {
  assert.equal(RaidRuns.DATA.raids[TFA].baseUniqueChance, 25);
  assert.equal(Vault.LOOT.uniqueChance, 0.04);
  assert.deepEqual(["Entry", "Normal", "Hard"].map((tier) => RaidRuns.uniqueChance(TFA, tier)), [25, 16.7, 12.5]);
  assert.deepEqual(["Entry", "Normal", "Hard"].map((tier) => RaidRuns.uniqueChance(TFA, tier, true)), [35.7, 25, 19.2]);
});

test("the vault rolls a run's unique at its chance: 1 in 1 always purple", (t) => {
  const { p, raid, tick } = startRun(t);
  raid.run.uniqueChance = 1;
  raid.moveTo(p, "VAULT");
  tick(p, 6);
  const loot = raid.room.loot.get(p.getUsername());
  assert.ok(loot.unique, JSON.stringify(loot.entries));
  const uniques = Vault.LOOT.uniques.map(([name]) => Shared.named("obj", name));
  assert.ok(loot.entries.some((entry) => uniques.includes(entry.id)));
});

test("the gear lock: the Archive's uniques, the Ascension crossbows among them, are locked behind it", () => {
  for (const id of Object.values(ITEM)) assert.ok(GearLocks.bossesOf(id).includes(TFA), `${id} -> ${GearLocks.bossesOf(id)}`);
  assert.ok(GearLocks.gearOf(TFA).length >= 4);
});

test("idling the Archive: one idle kill is a run, three average rooms and Ocellus, plus a walk to each, at the medal speed", (t) => {
  const p = player(t);
  const set = BossAway.setOf(TFA);
  assert.ok(set, "the Archive is a set boss in the Idle World");
  const raid = RaidRuns.DATA.raids[TFA];
  assert.equal(set.members.length, raid.pool.reduce((sum, entry) => sum + entry.npcs.length, 0) + raid.final.npcs.length);
  const xarth = set.members.find((member) => member.npcId === 16684);
  assert.ok(Math.abs(xarth.weight - 3 / 5) < 1e-9, "a pool room is fought 3 runs in 5");
  assert.equal(BossLog.idleNpcOf(TFA), set.npcId);
  // The fights are the run's: Xarth at half the duo's 2,700, not his cache 2,600.
  assert.equal(xarth.estimateFor(p).hitpoints, 1350);
  PM.emitCustomEvent("combat-achievements:kill", { player: p, monster: TFA });
  const plan = BossAway.plan(p, set.npcId);
  assert.equal(plan.canIdle, true, plan.reason);
  const { fight } = plan;
  assert.equal(fight.set, true);
  assert.ok(fight.ticksPerKill >= fight.fightTicks + (4 * 30) / 0.6, "a walk into each room");
  assert.deepEqual([fight.speed.medal, fight.speed.percent], [null, 60], "no medal: 60%");
  const silver = fight.killsPerHour / 0.6;
  console.log(`[tfa idle] maxed whip: ${fight.killsPerHour.toFixed(2)} runs/h no medal, ${silver.toFixed(2)} silver, ${(silver * 1.2).toFixed(2)} gold; ${Math.round(fight.ticksPerKill * 0.6 / 60)} min a run at 100%`);
  assert.ok(silver > 1 && silver < 2, `${silver} runs an hour at silver`);
  const times = Medals.timesOf(TFA);
  assert.deepEqual([times.bronze, times.silver, times.gold], [22 * 60_000, 16 * 60_000, 12 * 60_000]);
  PM.emitCustomEvent("idle-medals:run-timed", { player: p, boss: TFA, ms: 11 * 60_000 });
  assert.equal(Medals.medalOf(p, TFA), "gold");
  assert.ok(plan.perHour.some((entry) => /Prayer potion/.test(entry.label)), JSON.stringify(plan.perHour));
});

test("an away run: a vault chest each at the best tier's idle chance, counted as completions in the kill count and collection log", (t) => {
  const p = player(t);
  PM.emitCustomEvent("combat-achievements:kill", { player: p, monster: TFA });
  p.setAttribute(RaidRuns.RECORDS_ATTRIBUTE, { [TFA]: { tier: "Hard", ms: 900_000 } });
  const chests = spy(t, "raid-runs:away-chest");
  const set = BossAway.setOf(TFA);
  const task = { logoutAt: Date.now() - 6 * HOUR, span: HOUR, xp: { Strength: 1 }, items: {}, activity: "fighting the Fractured Archive", kills: 1, taskKills: 0, damageTaken: 0, killed: {}, tokens: {}, boss: { npcId: set.npcId, boss: TFA } };
  const result = Idle._test.payOut(p, task, 6 * HOUR);
  assert.ok(result.kills > 0, result.stopped ?? "no runs");
  assert.equal(chests.length, 1);
  assert.ok(Math.abs(chests[0].uniqueChance - 25 / 1.3) < 0.1, `${chests[0].uniqueChance}`);
  assert.equal(chests[0].runs, result.kills);
  assert.equal(count(p, TFA), 1 + result.kills, "the Boss log's count");
  assert.equal(Records.completionsOf(p), result.kills, "Alliance record completions");
  assert.ok(result.made.size > 0, "loot banked");
  const log = ask("collection-log:category-count", { player: p, category: "The Fractured Archive", count: 0 });
  assert.equal(log.count, result.kills, "the collection log's completions");
  assert.deepEqual(RaidRuns.recordOf(p, TFA), { tier: "Hard", ms: 900_000 });
  assert.equal(Medals.bestOf(p, TFA), null, "away runs set no medal");
  const loot = new Map();
  PM.emitCustomEvent("raid-runs:away-chest", { player: p, raid: TFA, runs: 1, uniqueChance: 1, loot });
  const uniques = Vault.LOOT.uniques.map(([name]) => Shared.named("obj", name));
  assert.ok([...loot.keys()].some((id) => uniques.includes(id)), JSON.stringify([...loot]));
});

test("the Boss log: the Archive is a raid with Ocellus' model, its best run and idle chance, Teleport asks the tier and Idle starts an away run", (t) => {
  const p = player(t);
  PM.emitCustomEvent("combat-achievements:kill", { player: p, monster: TFA });
  p.setAttribute(RaidRuns.RECORDS_ATTRIBUTE, { [TFA]: { tier: "Normal", ms: 15 * 60_000 } });
  const boss = BossLog.BOSSES.find((entry) => entry.name === TFA);
  assert.ok(boss, "in the Boss log");
  assert.equal(BossLog.modelOf(TFA), 16674);
  assert.equal(BossLog.shortName(TFA), "The Fractured Archive");
  const panel = BossLog.panelOf(p, boss);
  assert.match(plain(panel.description), /Best run: Normal 15:00\. Idle purple chance: 1 in 25 \(Normal\)/);
  const locked = player(t);
  assert.match(plain(BossLog.panelOf(locked, boss).description), /Best run: none\. Purple 1\/25, 1\/16\.7, 1\/12\.5/);
  assert.equal(panel.plan?.canIdle, true, panel.plan?.reason);
  const { open, kit } = BossLog._test;
  open({ player: p, boss: TFA });
  const startBoss = spy(t, "idle:start-boss");
  const teleports = spy(t, "teleports:to-boss");
  press(kit, p, /^Idle$/);
  assert.equal(teleports[0]?.boss, "The Fractured Archive", "the teleport list's name");
  assert.equal(teleports[0]?.found, true, "the teleport list has the Archive's kill count");
  assert.deepEqual([startBoss[0]?.npcId, startBoss[0]?.boss], [BossAway.setOf(TFA).npcId, TFA]);
  assert.deepEqual(require("../plugins/bossmastery/mastery/Data.BossMastery").DATA.enter[TFA], { event: "raid-runs:setup-tfa" });
});

test("outside the Idle World the Archive is unchanged: no runs, no set, its own unique chance", (t) => {
  process.env.IDLE_WORLD = "0";
  try {
    const p = player(t);
    assert.ok(RaidRuns.start(p, TFA, "Normal") === null);
    const request = { player: p, raid: TFA, tier: "Normal", tierSettings: { hp: 1 }, rooms: [{ key: "XARTH" }], started: false };
    PM.emitCustomEvent("raid-runs:start", request);
    assert.equal(request.started, false);
    assert.ok(Raid.raidOf(p) === null);
    assert.equal(BossAway.setOf(TFA), null);
  } finally {
    process.env.IDLE_WORLD = "1";
  }
});
