// Run after `yarn build`: node --test tests/idle-raid-runs-toa.test.cjs
// Tombs of Amascut raid runs in the Idle World (custom): the raid alone at a tier (Entry, Normal,
// Hard), three random path bosses (Ba-Ba, Kephri, Akkha, Zebak; no puzzles, no Nexus) then the
// Wardens, at raid level 150 with the tier on top; a boon after each path boss, Osmumten on to the
// next room, safe deaths that reset the room, and a chest whose unique chance is fixed by the tier
// (plugins/idleworld/RaidRuns.IdleWorld.js, plugins/minigames/toa/RaidRun.TombsOfAmascut.js).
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
const { AreaManager } = require("../dist/game/model/areas/AreaManager");
const { WeaponInterfaceManager } = require("../dist/game/content/combat/WeaponInterfaceManager");
const RaidRuns = require("../plugins/idleworld/RaidRuns.IdleWorld");
const BossAway = require("../plugins/idleworld/BossAway.IdleWorld");
const Medals = require("../plugins/idleworld/Medals.IdleWorld");
const Idle = require("../plugins/idle/Idle.plugin");
const BossLog = require("../plugins/bossmastery/mastery/BossLog.BossMastery");
const { press } = require("./helpers/kit-window.cjs");
const GearLock = require("../plugins/bossmastery/mastery/GearLock.BossMastery");
const Raid = require("../plugins/minigames/toa/RaidState.TombsOfAmascut");
const Shared = require("../plugins/minigames/toa/Shared.TombsOfAmascut");
const Loot = require("../plugins/minigames/toa/Loot.TombsOfAmascut");
const Run = require("../plugins/minigames/toa/RaidRun.TombsOfAmascut");

const TOA = "Tombs of Amascut";
const HOUR = 3_600_000;
const POOL = RaidRuns.DATA.raids[TOA].pool.map((room) => room.key);
const BOSS_OF = { APMEKEN_BOSS: "Ba-Ba", SCABARAS_BOSS: "Kephri", HET_BOSS: "Akkha", CRONDIS_BOSS: "Zebak" };
const ITEM = {
  FANG: 26219, SHADOW: 27275, TORVA_HELM: 26382, TORVA_BODY: 26384, TORVA_LEGS: 26386, MASORI_MASK: 27235, MASORI_BODY: 27238, MASORI_CHAPS: 27241,
  WHIP: 4151, NEITIZNOT: 10828, BANDOS_CHEST: 11832, BANDOS_TASSETS: 11834, DRAGON_DEFENDER: 12954, FURY: 6585, FIRE_CAPE: 6570,
  TORTURE: 19553, INFERNAL: 21295, PRIMORDIAL: 13239, FEROCIOUS: 22981, AVERNIC: 22322, BARROWS_GLOVES: 7462, DRAGON_BOOTS: 11840,
  RUNE_DEFENDER: 8850, CLIMBING_BOOTS: 3105,
};
const [SHARK, PRAYER_POTION] = [385, 2434];
let core;
before(async () => {
  await CachePipeline.initialize(path.resolve(__dirname, ".."));
  PM.loadFromDirectory(path.resolve(__dirname, "../plugins"));
  core = PM.getCoreApi();
  PM.emitServerStartup({});
});
after(() => PM.emitServerShutdown({}));

const MAXED_FANG = { WEAPON_SLOT: ITEM.FANG, HEAD_SLOT: ITEM.TORVA_HELM, BODY_SLOT: ITEM.TORVA_BODY, LEG_SLOT: ITEM.TORVA_LEGS, SHIELD_SLOT: ITEM.AVERNIC, AMULET_SLOT: ITEM.TORTURE, CAPE_SLOT: ITEM.INFERNAL, FEET_SLOT: ITEM.PRIMORDIAL, HANDS_SLOT: ITEM.FEROCIOUS };
const MID_WHIP = { WEAPON_SLOT: ITEM.WHIP, HEAD_SLOT: ITEM.NEITIZNOT, BODY_SLOT: ITEM.BANDOS_CHEST, LEG_SLOT: ITEM.BANDOS_TASSETS, SHIELD_SLOT: ITEM.DRAGON_DEFENDER, AMULET_SLOT: ITEM.FURY, CAPE_SLOT: ITEM.FIRE_CAPE, FEET_SLOT: ITEM.DRAGON_BOOTS, HANDS_SLOT: ITEM.BARROWS_GLOVES };

let next = 9600;
/** A character by the Necropolis teleport, with prayer potions and sharks banked: maxed with the fang and Torva unless told. */
function player(t, { level = 99, gear = MAXED_FANG } = {}) {
  const ch = { kind: "test", remoteAddress: "127.0.0.1", isOpen: () => true, send: () => true, close() {}, onData() {}, onError() {}, onClose() {} };
  const p = new Player(new PlayerSession(ch));
  p.setIndex(next++); p.setUsername(`toarun${next}`); p.setRegistered(true); p.setAttribute("bot-skip-persistence", true);
  p.setLocation(new core.Location(3357, 2713, 0));
  for (const skill of core.Skill.values()) p.getSkillManager().setMaxLevel(skill, level).setCurrentLevel(skill, level, true);
  for (const [slot, id] of Object.entries(gear)) p.getEquipment().setItem(core.Equipment[slot], new core.Item(id, 1));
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
    Run.running.delete(p);
    RaidRuns._test.runs.delete(p);
    p.setRegistered(false);
  });
  // The raid is locked behind its quest (Quests.BossMastery.js).
  const known = { player: p };
  PM.emitCustomEvent("quests:admin", known);
  PM.emitCustomEvent("quests:admin", { player: p, action: "complete", key: known.quests.find((quest) => quest.name === "Beneath Cursed Sands").key });
  return p;
}
function ticker(t) {
  let cycle = 1000;
  t.mock.method(core.World, "getProcessCycle", () => cycle);
  return (p, n) => {
    for (let i = 0; i < n; i++) {
      cycle++;
      core.TaskManager.process();
      AreaManager.process(p);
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
/** A run started at a tier, the player faded into the first room's antechamber. */
function startRun(t, tier = "Normal") {
  const tick = ticker(t);
  const p = player(t);
  const run = RaidRuns.start(p, TOA, tier);
  assert.ok(run, p.messages.join("\n"));
  tick(p, 8);
  const raid = Raid.raidOf(p);
  assert.ok(raid, "in the run's raid");
  assert.equal(raid.roomFor(p)?.key, run.rooms[0].key);
  return { p, run, raid, tick };
}
/** Ends the player's room as ::toaskipboss does (the Wardens: their first room, then their last phase). */
function clear(raid, p, tick) {
  let room = raid.roomFor(p);
  if (!room.isStarted()) room.start();
  if (room.key === "WARDENS_P1") {
    room.toFinalPhase();
    tick(p, 6);
    room = raid.roomFor(p);
    assert.equal(room.key, "WARDENS_P3");
    room.start();
  }
  const enemies = [...room.npcs];
  room.complete();
  for (const npc of enemies) if (room.npcs.has(npc)) room.despawn(npc);
  tick(p, 1);
}
/** Osmumten after a path boss: on to the next room. */
function onward(raid, p, tick) {
  raid.returnToNexus(p);
  tick(p, 8);
}

test("a run per tier: three different path bosses, then the Wardens, at raid level 150 with no Combat Achievements", (t) => {
  for (const tier of ["Entry", "Normal", "Hard"]) {
    const { p, run, raid } = startRun(t, tier);
    assert.equal(run.tier, tier);
    assert.equal(run.rooms.length, 3);
    assert.equal(new Set(run.rooms.map((entry) => entry.key)).size, 3, "three different path bosses");
    for (const entry of run.rooms) assert.equal(entry.name, BOSS_OF[entry.key]);
    assert.equal(run.final.name, "Wardens");
    assert.deepEqual(raid.run.rooms, [...run.rooms.map((entry) => entry.key), "WARDENS_P1"]);
    assert.equal(raid.settings.raidLevel, 150);
    assert.equal(raid.settings.active().length, 0, "no invocations");
    assert.equal(raid.settings.permittedTeamDeaths(), -1, "unlimited attempts");
    assert.equal(Shared.modeName(raid.raidLevel), "Normal");
    assert.equal(raid.tasksOff, true);
    assert.equal(raid.original.size, 1, "solo");
    assert.equal(raid.run.uniqueChance, RaidRuns.uniqueChance(TOA, tier));
    assert.ok(p.messages.some((m) => plain(m).includes(`${TOA} run (${tier}):`) && plain(m).includes("then the Wardens")), p.messages.join("\n"));
    assert.ok(p.messages.some((m) => plain(m) === `Room 1/4: ${run.rooms[0].name}`), p.messages.join("\n"));
    assert.equal(RaidRuns.start(p, TOA, tier), null, "one run at a time");
  }
});

test("the pool is the four path bosses, no puzzles; every one turns up, never twice in a run", () => {
  assert.deepEqual([...POOL].sort(), ["APMEKEN_BOSS", "CRONDIS_BOSS", "HET_BOSS", "SCABARAS_BOSS"]);
  for (const key of POOL) assert.ok(Shared.ROOMS[key].boss && !Shared.ROOMS[key].puzzle, key);
  const seen = new Set();
  for (let i = 0; i < 200; i++) {
    const rooms = RaidRuns._test.draw(RaidRuns.DATA.raids[TOA].pool, 3);
    assert.equal(new Set(rooms).size, 3);
    for (const entry of rooms) seen.add(entry.key);
  }
  assert.equal(seen.size, 4);
});

test("tiers scale the raid: Entry 70% hitpoints and damage, Hard 130% and 125%, tile damage too", (t) => {
  const hitpoints = {};
  for (const tier of ["Entry", "Normal", "Hard"]) {
    const { p, raid } = startRun(t, tier);
    assert.equal(raid.hitpointScale, { Entry: 0.7, Normal: 1, Hard: 1.3 }[tier]);
    hitpoints[tier] = raid.hitpointFactor(0);
    // The raid's unblockable damage on the player follows the tier.
    const queue = p.getCombat().getHitQueue();
    Shared.damage(p, 40);
    assert.equal(queue.pendingDamage.at(-1).getDamage(), Math.trunc(40 * { Entry: 0.7, Normal: 1, Hard: 1.25 }[tier]), tier);
    queue.pendingDamage.length = 0;
  }
  assert.ok(Math.abs(hitpoints.Normal - 1.6) < 1e-9, "raid level 150: +60%");
  assert.ok(Math.abs(hitpoints.Entry - 1.6 * 0.7) < 1e-9 && Math.abs(hitpoints.Hard - 1.6 * 1.3) < 1e-9, JSON.stringify(hitpoints));
  // The monsters' hits on you (RaidRuns).
  for (const [tier, factor] of [["Entry", 0.7], ["Normal", 1], ["Hard", 1.25]]) {
    const { p } = startRun(t, tier);
    const hit = fakeHit(40, { isNpc: () => true });
    RaidRuns._test.damageTaken({ player: p, hit });
    assert.equal(hit.getTotalDamage(), Math.round(40 * factor), tier);
  }
});

function fakeHit(damage, attacker) {
  let total = damage;
  return { getAttacker: () => attacker, getTotalDamage: () => total, setTotalDamage: (value) => { total = value; } };
}

test("each path boss is the raid's own, scaled by the tier as it spawns", (t) => {
  const tick = ticker(t);
  POOL.forEach((key, index) => {
    const p = player(t);
    // The draw takes the pool entry at floor(random x left): this boss first.
    let first = true;
    const run = RaidRuns.start(p, TOA, "Hard", () => (first ? ((first = false), (index + 0.5) / POOL.length) : 0));
    assert.equal(run.rooms[0].key, key);
    tick(p, 8);
    const raid = Raid.raidOf(p);
    const room = raid.roomFor(p);
    assert.equal(room.key, key);
    room.useTeleportCrystal(p, true);
    tick(p, 3);
    const boss = [...room.npcs].find((npc) => npc.getDefinition()?.getName?.() === BOSS_OF[key]);
    assert.ok(boss, `${BOSS_OF[key]} is in the room`);
    // RaidState.scale: raid level 150 (+60%), then Hard's 130%, rounded to 10 above 300, 5 above 100.
    const expected = boss.getDefinition().getHitpoints() * 1.6 * 1.3;
    assert.ok(Math.abs(boss.getMaxHitpoints() - expected) <= 10, `${BOSS_OF[key]}: ${boss.getMaxHitpoints()} vs ${expected}`);
    raid.dispose();
  });
});

test("clearing a path boss offers three boons; Osmumten then takes you to the next room", (t) => {
  const { p, run, raid, tick } = startRun(t);
  clear(raid, p, tick);
  tick(p, 2);
  assert.equal(raid.run.cleared.has(0), true);
  assert.equal(run.choices?.length, 3, "three boons on offer");
  assert.ok(p.messages.some((m) => plain(m) === "Talk to Osmumten to go on to room 2/4."), p.messages.join("\n"));
  // Not on before the boon is picked.
  raid.returnToNexus(p);
  tick(p, 8);
  assert.equal(raid.roomFor(p).key, run.rooms[0].key, "the boon first");
  assert.ok(p.messages.some((m) => m === "Pick your boon first."));
  assert.equal(RaidRuns.takeBoon(p, run.choices[0]), true);
  onward(raid, p, tick);
  assert.equal(raid.roomFor(p).key, run.rooms[1].key);
  assert.equal(raid.rooms.has(run.rooms[0].key), false, "the room behind is gone");
  assert.ok(p.messages.some((m) => plain(m) === `Room 2/4: ${run.rooms[1].name}`), p.messages.join("\n"));
  assert.ok(Shared.inBox(p.getLocation(), { minX: 3520, maxX: 3967, minY: 5120, maxY: 5439 }), "in the tombs");
  assert.ok(p.getLocation().getDistance(Shared.loc(Shared.ROOMS[run.rooms[1].key].spawn)) <= 3, "at its antechamber");
  // Osmumten before the room is done does nothing.
  raid.returnToNexus(p);
  tick(p, 8);
  assert.equal(raid.roomFor(p).key, run.rooms[1].key);
});

test("a death in a room: back at its start, the room reset, the run goes on", (t) => {
  const { p, run, raid, tick } = startRun(t);
  const room = raid.roomFor(p);
  room.useTeleportCrystal(p, true);
  tick(p, 2);
  assert.equal(room.isStarted(), true, "the fight begun");
  const heard = spy(t, "raid-runs:died");
  PM.emitPlayerDeath({ player: p });
  tick(p, 12);
  assert.equal(heard.length, 1);
  assert.equal(heard[0].index, 0);
  const fresh = raid.roomFor(p);
  assert.equal(fresh.key, run.rooms[0].key);
  assert.equal(fresh.isStarted(), false, "the room reset");
  assert.equal(raid.member(p).ghost, false, "alive again");
  assert.ok(p.getLocation().getDistance(Shared.loc(Shared.ROOMS[run.rooms[0].key].spawn)) <= 3, "at the room's start");
  assert.ok(RaidRuns.runOf(p) && !RaidRuns.runOf(p).finished, "the run goes on");
  assert.ok(p.messages.some((m) => /wake at the start of/.test(m)), p.messages.join("\n"));
  assert.equal(Raid.raidOf(p), raid);
});

test("leaving ends the run and its boons", (t) => {
  const { p, run, raid, tick } = startRun(t);
  run.boons.push("keen-eye");
  raid.leave(p, { teleport: true });
  tick(p, 8);
  assert.equal(RaidRuns.runOf(p), null);
  assert.equal(Run.running.has(p), false);
  assert.equal(raid.over, true);
  const roll = { attacker: p, target: { isNpc: () => true }, attackRoll: 1000 };
  RaidRuns._test.attackRoll(roll);
  assert.equal(roll.attackRoll, 1000, "no boon outside a run");
  assert.equal(Shared.inTombs(p.getLocation()), false, "out of the tombs");
});

test("a completed run: the purple chance said, the ToA kill count, gear and idling unlocked, best tier and time, the medal", (t) => {
  const { p, run, raid, tick } = startRun(t, "Hard");
  assert.equal(GearLock.isBeaten(p, TOA), false);
  assert.equal(ask("boss-trial:status", { player: p, boss: TOA, unlocked: true }).unlocked, false, "ToA idling starts locked");
  const before = count(p, TOA);
  for (let index = 0; index < 3; index++) {
    assert.equal(raid.roomFor(p).key, run.rooms[index].key);
    clear(raid, p, tick);
    tick(p, 2);
    if (run.choices) RaidRuns.takeBoon(p, run.choices[0]);
    onward(raid, p, tick);
  }
  assert.equal(run.boons.length, 3, "a boon after each path boss");
  assert.equal(raid.roomFor(p).key, "WARDENS_P1");
  assert.ok(p.messages.some((m) => plain(m) === "Room 4/4: Wardens"), p.messages.join("\n"));
  const completions = spy(t, "raid-runs:completed");
  clear(raid, p, tick);
  tick(p, 3);
  assert.ok(raid.totalTicks > 0, "the raid is complete");
  assert.ok(p.messages.some((m) => plain(m) === "Purple chance: 1 in 12.5 (Hard run)."), p.messages.join("\n"));
  assert.equal(count(p, TOA), before + 1, "the Boss log's kill count");
  assert.equal(Raid.killCounts(p).normal, 1, "a Normal mode completion");
  assert.ok(p.messages.some((m) => plain(m) === "Your completed Tombs of Amascut count is: 1."), p.messages.join("\n"));
  assert.equal(GearLock.isBeaten(p, TOA), true, "ToA gear can be worn");
  assert.equal(ask("boss-trial:status", { player: p, boss: TOA, unlocked: null }).unlocked, true, "ToA can be idled");
  const record = RaidRuns.recordOf(p, TOA);
  assert.equal(record.tier, "Hard");
  assert.equal(record.ms, raid.totalTicks * 600);
  assert.equal(completions.length, 1);
  assert.equal(Medals.bestOf(p, TOA), record.ms, "timed for the medals");
  assert.ok(Loot.hasRewards(p), "the chest has loot");
  assert.ok(!p.messages.some((m) => /You have failed|Combat task/.test(plain(m))), "no Combat Achievements");
  // On to the chest, and out.
  raid.advance(p, true);
  tick(p, 8);
  assert.equal(raid.roomFor(p)?.key, "REWARD");
  raid.leave(p, { teleport: true });
  tick(p, 8);
  assert.equal(RaidRuns.runOf(p), null, "the run is over");
  assert.deepEqual(RaidRuns.recordOf(p, TOA), record);
});

test("unique chances: base 1 in 25; active Entry x1, Normal x1.5, Hard x2; idle by the best tier Entry x0.7, Normal x1, Hard x1.3", () => {
  assert.equal(RaidRuns.DATA.raids[TOA].baseUniqueChance, 25);
  assert.deepEqual(["Entry", "Normal", "Hard"].map((tier) => RaidRuns.uniqueChance(TOA, tier)), [25, 16.7, 12.5]);
  assert.deepEqual(["Entry", "Normal", "Hard"].map((tier) => RaidRuns.uniqueChance(TOA, tier, true)), [35.7, 25, 19.2]);
  // The source: the Wiki's 1% per 10,500 - 20 x 150 points, at a solo raid's 30,000 points.
  assert.equal(Math.round(100 / Loot.uniqueChancePercent(30000, 150)), 25);
});

test("the chest rolls a run's unique at its chance: 1 in 1 always purple, in the sarcophagus", (t) => {
  const { p, raid } = startRun(t);
  raid.run.uniqueChance = 1;
  raid.run.chanceText = "Purple chance: 1 in 1 (Normal run).";
  const unique = Loot.rollRaidLoot(raid);
  assert.equal(unique.uniqueWinner, p);
  assert.ok(Loot.uniqueTable(core.ItemIdentifiers, 150).some((entry) => entry.id === unique.uniqueId));
  assert.equal(Loot.sealedUnique(p), unique.uniqueId);
  assert.ok(p.messages.some((m) => plain(m) === "Purple chance: 1 in 1 (Normal run)."));
  // Never at 1 in a huge number (and the points formula has no say).
  Loot.destroyRewards(p);
  raid.run.uniqueChance = 1e12;
  raid.member(p).points = 64000;
  assert.equal(Loot.rollRaidLoot(raid).uniqueWinner, null);
});

/** Unlocked by a completion, as a run does. */
function unlock(p) {
  p.setAttribute(Raid.ATTR_KILL_COUNTS, { entry: 0, normal: 1, expert: 0 });
  PM.emitCustomEvent("combat-achievements:kill", { player: p, monster: TOA, count: 1 });
}

test("idling ToA: one idle kill is a run, three average path bosses and the Wardens, a walk to each room, at the medal speed", (t) => {
  const p = player(t);
  const set = BossAway.setOf(TOA);
  assert.ok(set, "ToA is a set boss in the Idle World");
  const raid = RaidRuns.DATA.raids[TOA];
  assert.equal(set.members.length, raid.pool.reduce((sum, entry) => sum + entry.npcs.length, 0) + raid.final.npcs.length);
  const baba = set.members.find((member) => member.npcId === 11778);
  assert.ok(Math.abs(baba.weight - 3 / 4) < 1e-9, "a path boss is fought 3 runs in 4");
  assert.equal(BossLog.idleNpcOf(TOA), set.npcId);
  unlock(p);
  const plan = BossAway.plan(p, set.npcId);
  assert.equal(plan.canIdle, true, plan.reason);
  const { fight } = plan;
  assert.equal(fight.set, true);
  const fights = fight.members.reduce((sum, member) => sum + member.fightTicks, 0);
  assert.ok(Math.abs(fight.fightTicks - fights) < 1e-6);
  assert.ok(fight.ticksPerKill >= fights + (4 * 45 + 300) / 0.6, "a walk into each room, and the chest and back in");
  // The fights are the raid's solo scaling at 150: Zebak's 580 hitpoints are 930.
  const scaled = ask("raid-runs:scale", { raid: TOA, npcId: 11730, player: p, scaled: null }).scaled;
  assert.equal(scaled.hitpoints, 928);
  const core = ask("raid-runs:scale", { raid: TOA, npcId: 11771, player: p, scaled: null }).scaled;
  assert.equal(core.hitpoints, Math.round((4500 * 1.15) / 5), "the core: a quarter of the scaling, damage five-fold");
  assert.deepEqual([fight.speed.medal, fight.speed.percent], [null, 60], "no medal: 60%");
  const silver = fight.killsPerHour / 0.6;
  t.diagnostic(`maxed (fang, Torva): ${silver.toFixed(2)} runs an hour at silver, ${fight.killsPerHour.toFixed(2)} without a medal; ${(fight.ticksPerKill * 0.6 / 60).toFixed(1)} min a run`);
  assert.ok(silver > 1 && silver < 2.2, `${silver} runs an hour at silver`);
  const times = Medals.timesOf(TOA);
  assert.deepEqual([times.bronze, times.silver, times.gold], [22 * 60_000, 16 * 60_000, 12 * 60_000]);
  PM.emitCustomEvent("idle-medals:run-timed", { player: p, boss: TOA, ms: 11 * 60_000 });
  assert.equal(Medals.medalOf(p, TOA), "gold");
  const gold = BossAway.estimate(p, set.npcId);
  assert.ok(Math.abs(gold.killsPerHour - (fight.killsPerHour / 0.6) * 1.2) < 1e-9);
  assert.ok(plan.perHour.some((entry) => /Prayer potion/.test(entry.label)), JSON.stringify(plan.perHour));
});

test("a mid character (80s, whip and Bandos) idles ToA slower than a maxed one", (t) => {
  const maxed = player(t);
  const mid = player(t, { level: 80, gear: MID_WHIP });
  for (const p of [maxed, mid]) unlock(p);
  const set = BossAway.setOf(TOA);
  const rate = (p) => BossAway.estimate(p, set.npcId).killsPerHour / 0.6;
  const [fast, slow] = [rate(maxed), rate(mid)];
  t.diagnostic(`at silver: maxed ${fast.toFixed(2)}, mid ${slow.toFixed(2)} runs an hour`);
  assert.ok(slow > 0.3 && slow < fast, `${slow} vs ${fast}`);
});

test("an away ToA run: a chest each at the best tier's idle chance, counted as completions in the kill count and collection log", (t) => {
  const p = player(t);
  unlock(p);
  p.setAttribute(RaidRuns.RECORDS_ATTRIBUTE, { [TOA]: { tier: "Hard", ms: 900_000 } });
  const chests = spy(t, "raid-runs:away-chest");
  const set = BossAway.setOf(TOA);
  const task = { logoutAt: Date.now() - 6 * HOUR, span: HOUR, xp: { Strength: 1 }, items: {}, activity: "fighting Tombs of Amascut", kills: 1, taskKills: 0, damageTaken: 0, killed: {}, tokens: {}, boss: { npcId: set.npcId, boss: TOA } };
  const result = Idle._test.payOut(p, task, 6 * HOUR);
  assert.ok(result.kills > 0, result.stopped ?? "no runs");
  assert.equal(chests.length, 1);
  assert.ok(Math.abs(chests[0].uniqueChance - 25 / 1.3) < 0.1, `${chests[0].uniqueChance}`);
  assert.equal(chests[0].runs, result.kills);
  assert.equal(chests[0].points, 12000);
  assert.equal(Raid.killCounts(p).normal, 1 + result.kills, "completions");
  assert.equal(count(p, TOA), 1 + result.kills, "the Boss log's count");
  assert.ok(result.made.size > 0, "loot banked");
  const log = ask("collection-log:category-count", { player: p, category: TOA, count: 0 });
  assert.equal(log.count, 1 + result.kills, "the collection log's completions (Normal)");
  assert.deepEqual(RaidRuns.recordOf(p, TOA), { tier: "Hard", ms: 900_000 }, "away runs set no best tier");
  assert.equal(Medals.bestOf(p, TOA), null, "nor a medal");
  // An away chest at a sure chance is a unique; commons otherwise, scaled by the points.
  const loot = new Map();
  PM.emitCustomEvent("raid-runs:away-chest", { player: p, raid: TOA, runs: 1, uniqueChance: 1, points: 12000, loot });
  const uniques = Loot.uniqueTable(core.ItemIdentifiers, 150).map((entry) => entry.id);
  assert.ok([...loot.keys()].some((id) => uniques.includes(id)), JSON.stringify([...loot]));
  const commons = new Map();
  PM.emitCustomEvent("raid-runs:away-chest", { player: p, raid: TOA, runs: 5, uniqueChance: 1e12, points: 12000, loot: commons });
  assert.ok(commons.size >= 3 && ![...commons.keys()].some((id) => uniques.includes(id)), JSON.stringify([...commons]));
});

test("the Boss log: ToA shows the best run, the idle purple chance; Teleport asks the tier, Idle starts an away run", (t) => {
  // Teleport's tier choice (the Boss log's `enter` event), each with its purple chance.
  const { MultiChatboxPrompt } = require("../dist/game/model/menu/MultiChatboxPrompt");
  const fresh = player(t);
  PM.emitCustomEvent(require("../plugins/bossmastery/mastery/Data.BossMastery").DATA.enter[TOA].event, { player: fresh });
  const pending = MultiChatboxPrompt.pendingPrompts.get(fresh);
  assert.deepEqual([pending?.title, pending?.options.map((option) => option.text)], [
    `${TOA} run: pick a tier`, ["Entry (purple 1 in 25)", "Normal (purple 1 in 16.7)", "Hard (purple 1 in 12.5)", "Not now."],
  ], fresh.messages.join("\n"));
  const p = player(t);
  unlock(p);
  p.setAttribute(RaidRuns.RECORDS_ATTRIBUTE, { [TOA]: { tier: "Normal", ms: 15 * 60_000 } });
  const boss = BossLog.BOSSES.find((entry) => entry.name === TOA);
  const panel = BossLog.panelOf(p, boss);
  assert.match(plain(panel.description), /Best run: Normal 15:00\. Idle purple chance: 1 in 25 \(Normal\)/);
  const locked = player(t);
  assert.match(plain(BossLog.panelOf(locked, boss).description), /Best run: none\. Purple 1\/25, 1\/16\.7, 1\/12\.5/);
  assert.equal(panel.plan?.canIdle, true, panel.plan?.reason);
  const { open, kit } = BossLog._test;
  open({ player: p, boss: TOA });
  const startBoss = spy(t, "idle:start-boss");
  const teleports = spy(t, "teleports:to-boss");
  press(kit, p, /^Idle$/);
  assert.equal(teleports[0]?.boss, TOA);
  assert.deepEqual([startBoss[0]?.npcId, startBoss[0]?.boss], [BossAway.setOf(TOA).npcId, TOA]);
  assert.deepEqual(require("../plugins/bossmastery/mastery/Data.BossMastery").DATA.enter[TOA], { event: "raid-runs:setup-toa" });
});

test("claim the last chest first; not from a party; outside the Idle World ToA is unchanged", (t) => {
  const p = player(t);
  Loot.setLoot(p, [{ id: 995, amount: 1 }]);
  assert.equal(RaidRuns.start(p, TOA, "Normal"), null);
  assert.ok(p.messages.some((m) => /Rewards Niche/.test(m)));
  Loot.setLoot(p, []);
  process.env.IDLE_WORLD = "0";
  try {
    const q = player(t);
    assert.equal(RaidRuns.start(q, TOA, "Normal"), null);
    const request = { player: q, raid: TOA, tier: "Normal", tierSettings: { hp: 1 }, rooms: [{ key: "HET_BOSS" }], started: false };
    PM.emitCustomEvent("raid-runs:start", request);
    assert.equal(request.started, false);
    assert.equal(Raid.raidOf(q), null);
    assert.equal(BossAway.setOf(TOA), null);
    Shared.damage(q, 0);
  } finally {
    process.env.IDLE_WORLD = "1";
  }
});
