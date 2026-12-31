// Run after `yarn build`: node --test tests/idle-raid-runs-tob.test.cjs
// Theatre of Blood raid runs in the Idle World (custom): the theatre alone at a tier (Entry, Normal,
// Hard), three random room bosses of Maiden, Bloat, Nylocas, Sotetseg and Xarpus in the order drawn,
// then Verzik Vitur; a boon after each room boss, deaths that restart the room, and a monumental chest
// whose unique chance is fixed by the tier (plugins/idleworld/RaidRuns.IdleWorld.js,
// plugins/minigames/tob/RaidRun.TheatreOfBlood.js). A completed run is a completion of the raid
// (kill count, gear lock, idling); away, one idle kill is one run (BossAway.IdleWorld.js's set bosses).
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
const Shared = require("../plugins/minigames/tob/Shared.TheatreOfBlood");
const Raid = require("../plugins/minigames/tob/RaidState.TheatreOfBlood");
const Rewards = require("../plugins/minigames/tob/Rewards.TheatreOfBlood");
const Stats = require("../plugins/minigames/tob/Stats.TheatreOfBlood");

const TOB = "Theatre of Blood";
const HOUR = 3_600_000;
const POOL = RaidRuns.DATA.raids[TOB].pool.map((room) => room.key);
const [SHARK, PRAYER_POTION, SUPER_COMBAT] = [385, 2434, 12695];
let core;
let I;
before(async () => {
  await CachePipeline.initialize(path.resolve(__dirname, ".."));
  PM.loadFromDirectory(path.resolve(__dirname, "../plugins"));
  core = PM.getCoreApi();
  I = core.ItemIdentifiers;
  PM.emitServerStartup({});
});
after(() => PM.emitServerShutdown({}));

let next = 9600;
/**
 * A character at Ver Sinhaza with prayer potions, sharks and super combats banked: maxed in
 * Torva with Osmumten's fang and an Avernic defender (the default), or `gear` and `level` for another.
 */
function player(t, { level = 99, gear } = {}) {
  const ch = { kind: "test", remoteAddress: "127.0.0.1", isOpen: () => true, send: () => true, close() {}, onData() {}, onError() {}, onClose() {} };
  const p = new Player(new PlayerSession(ch));
  p.setIndex(next++); p.setUsername(`tobrun${next}`); p.setRegistered(true); p.setAttribute("bot-skip-persistence", true);
  p.setLocation(new core.Location(3667, 3219, 0));
  for (const skill of core.Skill.values()) p.getSkillManager().setMaxLevel(skill, level).setCurrentLevel(skill, level, true);
  for (const skill of [core.Skill.PRAYER, core.Skill.HITPOINTS]) p.getSkillManager().setMaxLevel(skill, Math.max(level, 77)).setCurrentLevel(skill, Math.max(level, 77), true);
  const slots = gear ?? {
    WEAPON_SLOT: I.OSMUMTENS_FANG, SHIELD_SLOT: I.AVERNIC_DEFENDER, HEAD_SLOT: I.TORVA_FULL_HELM, BODY_SLOT: I.TORVA_PLATEBODY, LEG_SLOT: I.TORVA_PLATELEGS,
    AMULET_SLOT: I.AMULET_OF_TORTURE, CAPE_SLOT: I.INFERNAL_CAPE, FEET_SLOT: I.PRIMORDIAL_BOOTS, HANDS_SLOT: I.FEROCIOUS_GLOVES, RING_SLOT: I.ULTOR_RING,
  };
  for (const [slot, id] of Object.entries(slots)) {
    assert.ok(Number.isInteger(id) && id > 0, `${slot}: ${id}`);
    p.getEquipment().setItem(core.Equipment[slot], new core.Item(id, 1));
  }
  core.BonusManager.update(p);
  WeaponInterfaceManager.assign(p);
  p.getBank(0).add(new core.Item(PRAYER_POTION, 2000), true);
  p.getBank(0).add(new core.Item(SHARK, 5000), true);
  p.getBank(0).add(new core.Item(SUPER_COMBAT, 500), true);
  p.setAttribute(GearLock.MIGRATED_ATTRIBUTE, true);
  Medals.migrate(p);
  const messages = [];
  p.sendMessage = (message) => messages.push(String(message));
  p.messages = messages;
  t.after(() => {
    const raid = Raid.raidOf(p);
    if (raid) {
      for (const member of [...raid.players]) raid.remove(member);
      raid.dispose();
    }
    RaidRuns._test.runs.delete(p);
    p.setRegistered(false);
  });
  // The raid is locked behind its quest (Quests.BossMastery.js).
  const known = { player: p };
  PM.emitCustomEvent("quests:admin", known);
  PM.emitCustomEvent("quests:admin", { player: p, action: "complete", key: known.quests.find((quest) => quest.name === "Priest in Peril").key });
  return p;
}
function ticker(t) {
  let cycle = 1000;
  t.mock.method(core.World, "getProcessCycle", () => cycle);
  return (p, n) => { for (let i = 0; i < n; i++) { cycle++; core.TaskManager.process(); PM.emitPlayerProcess({ player: p }); } };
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
const at = (p, tile) => p.getLocation().getX() === tile.x && p.getLocation().getY() === tile.y && p.getLocation().getZ() === (tile.z ?? 0);
/** Draws the pool's first entries in order: Maiden, Bloat, Nylocas. */
const firstThree = () => 0;
/** A run started at a tier, the player in its first room. */
function startRun(t, tier = "Normal", random = Math.random, options) {
  const tick = ticker(t);
  const p = player(t, options);
  const run = RaidRuns.start(p, TOB, tier, random);
  assert.ok(run, p.messages.join("\n"));
  tick(p, 3);
  const raid = Raid.raidOf(p);
  assert.ok(raid, "in the run's raid");
  assert.equal(raid.room.key, run.rooms[0].key, "the run's first room");
  assert.ok(at(p, raid.room.def.entrance), "at its entrance");
  return { p, run, raid, tick };
}
/** Into the room's fight, then won, as ::tobcomplete does; then on through its passage. */
function win(raid, p, tick) {
  const room = raid.room;
  room.enterFight?.(p, { x: p.getLocation().getX(), y: p.getLocation().getY(), face: 0 });
  room.start();
  for (const npc of [...room.npcs]) room.despawn(npc);
  room.complete();
  tick(p, 1);
  return room;
}
function onward(raid, p, tick) {
  raid.advance(p);
  tick(p, 3);
  return raid.room;
}

test("a run per tier: three different rooms from the pool in the order drawn, then Verzik Vitur, solo in Normal Mode", (t) => {
  for (const tier of ["Entry", "Normal", "Hard"]) {
    const { p, run, raid } = startRun(t, tier);
    assert.equal(run.tier, tier);
    assert.equal(run.rooms.length, 3);
    assert.equal(new Set(run.rooms.map((entry) => entry.key)).size, 3, "three different rooms");
    for (const entry of run.rooms) assert.ok(POOL.includes(entry.key), entry.key);
    assert.equal(run.final.name, "Verzik Vitur");
    assert.deepEqual(raid.route, [...run.rooms.map((entry) => entry.key), "VERZIK"]);
    assert.equal(raid.mode, "normal", "every tier is a Normal Mode raid");
    assert.equal(raid.size, 1, "solo");
    assert.equal(raid.run.uniqueChance, RaidRuns.uniqueChance(TOB, tier));
    assert.ok(p.messages.some((m) => plain(m).includes(`${TOB} run (${tier}):`) && plain(m).includes("then the Verzik Vitur")), p.messages.join("\n"));
    assert.ok(p.messages.some((m) => plain(m) === `Room 1/4: ${run.rooms[0].name}`), p.messages.join("\n"));
    assert.equal(RaidRuns.start(p, TOB, tier), null, "one run at a time");
  }
});

test("the pool is the five room bosses; random draws use them all, never twice in a run", () => {
  assert.deepEqual([...POOL].sort(), ["BLOAT", "MAIDEN", "NYLOCAS", "SOTETSEG", "XARPUS"]);
  const seen = new Set();
  for (let i = 0; i < 200; i++) {
    const rooms = RaidRuns._test.draw(RaidRuns.DATA.raids[TOB].pool, 3);
    assert.equal(new Set(rooms).size, 3);
    for (const entry of rooms) seen.add(entry.key);
  }
  assert.equal(seen.size, POOL.length);
});

test("tiers scale the monsters on a solo raid's 75%: Entry 70% hitpoints and damage, Hard 130% and 125%", (t) => {
  for (const [tier, factor] of [["Entry", 0.7], ["Normal", 1], ["Hard", 1.3]]) {
    const { p, raid } = startRun(t, tier, firstThree);
    assert.equal(raid.room.key, "MAIDEN");
    assert.equal(Shared.hitpointShare(raid), 0.75 * factor);
    raid.room.enterFight(p, { x: p.getLocation().getX(), y: p.getLocation().getY(), face: 0 });
    const maiden = raid.room.maiden;
    assert.ok(maiden, "the Maiden");
    assert.equal(maiden.getMaxHitpoints(), Math.floor(3500 * 0.75 * factor), tier);
    const hit = fakeHit(40, { isNpc: () => true });
    RaidRuns._test.damageTaken({ player: p, hit });
    assert.equal(hit.getTotalDamage(), Math.round(40 * { Entry: 0.7, Normal: 1, Hard: 1.25 }[tier]), tier);
  }
});

function fakeHit(damage, attacker) {
  let total = damage;
  return { getAttacker: () => attacker, getTotalDamage: () => total, setTotalDamage: (value) => { total = value; } };
}

test("each won room offers three boons; its passage leads to the run's next room, whatever the theatre's order", (t) => {
  // Drawn: Xarpus, Sotetseg, Nylocas (each the pool's last left), so the passages go backwards.
  const { p, run, raid, tick } = startRun(t, "Normal", () => 0.999);
  assert.deepEqual(run.rooms.map((entry) => entry.key), ["XARPUS", "SOTETSEG", "NYLOCAS"]);
  win(raid, p, tick);
  assert.equal(run.choices?.length, 3, "three boons on offer");
  assert.equal(RaidRuns.takeBoon(p, run.choices[0]), true);
  const second = onward(raid, p, tick);
  assert.equal(second.key, "SOTETSEG");
  assert.ok(at(p, Shared.ROOMS.SOTETSEG.entrance), "at Sotetseg's entrance");
  assert.ok(p.messages.some((m) => plain(m) === "Room 2/4: Sotetseg"), p.messages.join("\n"));
  win(raid, p, tick);
  assert.equal(run.choices?.length, 3);
  assert.ok(!run.choices.includes(run.boons[0]), "never one already kept");
  RaidRuns.takeBoon(p, run.choices[0]);
  assert.equal(onward(raid, p, tick).key, "NYLOCAS");
  assert.ok(p.messages.some((m) => plain(m) === "Room 3/4: Nylocas Vasilias"));
  win(raid, p, tick);
  RaidRuns.takeBoon(p, run.choices[0]);
  assert.equal(onward(raid, p, tick).key, "VERZIK");
  assert.ok(p.messages.some((m) => plain(m) === "Room 4/4: Verzik Vitur"));
  assert.equal(run.boons.length, 3, "a boon after each room boss");
  // No Combat Achievements in a run.
  const tasks = spy(t, "combat-achievements:complete");
  raid.completeTask("Perfect Xarpus");
  assert.equal(tasks.length, 0);
});

test("a death in a fight: the room restarts with its boss at full health, the player restored at its entrance, the run goes on", (t) => {
  const { p, run, raid, tick } = startRun(t, "Normal", firstThree);
  const room = raid.room;
  room.enterFight(p, { x: p.getLocation().getX(), y: p.getLocation().getY(), face: 0 });
  room.maiden.setHitpoints(100);
  p.setLocation(new core.Location(3190, 4447, 0));
  const sharks = p.getInventory().getAmount(SHARK);
  PM.emitPlayerDeath({ player: p, killer: null, itemsLost: false, handled: false });
  tick(p, 2);
  assert.equal(Raid.raidOf(p), raid, "still in the run");
  assert.notEqual(raid.room, room, "the room built afresh");
  assert.equal(raid.room.key, "MAIDEN");
  assert.ok(at(p, Shared.ROOMS.MAIDEN.entrance), "back at its entrance");
  assert.equal(raid.room.isStarted(), false, "the fight starts over");
  assert.ok(room.destroyed && !room.maiden?.isRegistered?.(), "the old room's Maiden is gone");
  raid.room.enterFight(p, { x: p.getLocation().getX(), y: p.getLocation().getY(), face: 0 });
  assert.equal(raid.room.maiden.getHitpoints(), raid.room.maiden.getMaxHitpoints(), "the room reset");
  assert.equal(raid.room.maiden.getMaxHitpoints(), Math.floor(3500 * 0.75));
  assert.equal(raid.member(p).jailed, false, "no jail");
  assert.equal(raid.over, false, "no wipe");
  assert.ok(RaidRuns.runOf(p) && !RaidRuns.runOf(p).finished, "the run goes on");
  assert.equal(p.getInventory().getAmount(SHARK), sharks);
  assert.ok(p.messages.some((m) => /wake at the start of The Maiden of Sugadinti/.test(plain(m))), p.messages.join("\n"));
  assert.equal(raid.run.entered, 0, "the same room");
  // A logout in a run is no death: nothing waits at the retrieval chest.
  raid.onLogout(p);
  assert.equal(p.getAttribute(Raid.ATTR_LOGOUT)?.fight, false);
  assert.equal(raid.over, true, "the run's raid is over");
  assert.equal(RaidRuns.runOf(p), null, "and the run with it");
  p.setAttribute(Raid.ATTR_LOGOUT, null);
});

test("resigning ends the run and its boons", (t) => {
  const { p, run, raid, tick } = startRun(t);
  run.boons.push("keen-eye");
  raid.leave(p, "Nice try.");
  tick(p, 3);
  assert.equal(RaidRuns.runOf(p), null);
  assert.equal(raid.over, true);
  const roll = { attacker: p, target: { isNpc: () => true }, attackRoll: 1000 };
  RaidRuns._test.attackRoll(roll);
  assert.equal(roll.attackRoll, 1000, "no boon outside a run");
});

test("a completed run: the Theatre of Blood count, ToB gear and idling unlocked, best tier and time, the medal, the chance said before the chest", (t) => {
  const { p, run, raid, tick } = startRun(t, "Hard");
  assert.equal(GearLock.isBeaten(p, TOB), false);
  assert.equal(ask("boss-trial:status", { player: p, boss: TOB, unlocked: true }).unlocked, false, "ToB idling starts locked");
  const before = count(p, TOB);
  for (let room = 0; room < 3; room++) {
    win(raid, p, tick);
    if (run.choices) RaidRuns.takeBoon(p, run.choices[0]);
    onward(raid, p, tick);
  }
  assert.equal(raid.room.key, "VERZIK");
  const completions = spy(t, "raid-runs:completed");
  const tasks = spy(t, "combat-achievements:complete");
  tick(p, 10);
  win(raid, p, tick);
  assert.equal(count(p, TOB), before + 1, "the Boss log's kill count");
  assert.equal(Stats.completionsOf(p, "normal"), 1, "a Normal Mode completion");
  assert.equal(Stats.completionsOf(p, "hard"), 0, "not Hard Mode's");
  assert.equal(GearLock.isBeaten(p, TOB), true, "ToB gear can be worn");
  assert.equal(ask("boss-trial:status", { player: p, boss: TOB, unlocked: null }).unlocked, true, "ToB can be idled");
  const record = RaidRuns.recordOf(p, TOB);
  assert.equal(record.tier, "Hard");
  assert.equal(record.ms, raid.overallTicks * 600);
  assert.ok(record.ms > 0);
  assert.equal(completions.length, 1);
  assert.equal(Medals.bestOf(p, TOB), record.ms, "timed for the medals");
  assert.equal(tasks.length, 0, "no Combat Achievements");
  assert.ok(!p.messages.some((m) => /Personal best|new personal best/.test(m)), "no theatre records for a run");
  assert.equal(run.finished, true);
  // The vault: the chance said, then the chest.
  p.messages.length = 0;
  onward(raid, p, tick);
  assert.equal(raid.room.key, "REWARDS");
  assert.ok(p.messages.some((m) => plain(m) === "Purple chance: 1 in 12.5 (Hard run)."), p.messages.join("\n"));
  assert.ok(Rewards.lootOf(p).length > 0, "the chest has loot");
});

test("unique chances: base 1 in 25; active Entry x1, Normal x1.5, Hard x2; idle by the best tier Entry x0.7, Normal x1, Hard x1.3", () => {
  assert.equal(RaidRuns.DATA.raids[TOB].baseUniqueChance, 25);
  assert.deepEqual(["Entry", "Normal", "Hard"].map((tier) => RaidRuns.uniqueChance(TOB, tier)), [25, 16.7, 12.5]);
  assert.deepEqual(["Entry", "Normal", "Hard"].map((tier) => RaidRuns.uniqueChance(TOB, tier, true)), [35.7, 25, 19.2]);
});

test("the vault's chest rolls a run's unique at its chance: 1 in 1 always purple, whatever the deaths", (t) => {
  const { p, raid, tick } = startRun(t);
  raid.run.uniqueChance = 1;
  raid.member(p).deaths = 3;
  for (let room = 0; room < 4; room++) {
    win(raid, p, tick);
    onward(raid, p, tick);
  }
  assert.equal(raid.room.key, "REWARDS");
  const uniques = Rewards.uniqueTable(I).map(([id]) => id);
  assert.ok(Rewards.lootOf(p).some((entry) => uniques.includes(entry.id)), JSON.stringify(Rewards.lootOf(p)));
});

/** Idling ToB unlocked by a completion. */
function unlocked(p) {
  p.setAttribute(Stats.ATTR_COMPLETIONS.normal, 1);
  PM.emitCustomEvent("combat-achievements:kill", { player: p, monster: TOB, count: 1 });
}

test("idling ToB: one idle kill is a run, three average pool rooms and Verzik's three phases, plus a walk to each room, at the medal speed", (t) => {
  const p = player(t);
  const set = BossAway.setOf(TOB);
  assert.ok(set, "ToB is a set boss in the Idle World");
  const data = RaidRuns.DATA.raids[TOB];
  assert.equal(set.members.length, data.pool.reduce((sum, entry) => sum + entry.npcs.length, 0) + data.final.npcs.length);
  const maiden = set.members.find((member) => member.npcId === 8360);
  assert.ok(Math.abs(maiden.weight - 3 / 5) < 1e-9, "a pool room is fought 3 runs in 5");
  assert.equal(BossLog.idleNpcOf(TOB), set.npcId);
  unlocked(p);
  const plan = BossAway.plan(p, set.npcId);
  assert.equal(plan.canIdle, true, plan.reason);
  const { fight } = plan;
  assert.equal(fight.set, true);
  const fights = fight.members.reduce((sum, member) => sum + member.fightTicks, 0);
  assert.ok(Math.abs(fight.fightTicks - fights) < 1e-6);
  assert.ok(fight.ticksPerKill >= fights + (4 * 30) / 0.6, "a walk into each room");
  // The fights are the theatre's solo hitpoints: Sotetseg's 3,000 (4,000 at 75%), not a 5-man's.
  assert.equal(set.members.find((member) => member.npcId === 8388).estimateFor(p).hitpoints, 3000);
  const sotetseg = fight.members.find((member) => member.npcId === 8388);
  const verzik = fight.members.filter((member) => [8370, 8372, 8374].includes(member.npcId));
  assert.equal(verzik.length, 3, "Verzik's three phases");
  // A maxed fang in Torva: 1-2 runs an hour at silver's 100%, 60% of that with no medal.
  assert.deepEqual([fight.speed.medal, fight.speed.percent], [null, 60], "no medal: 60%");
  const silver = fight.killsPerHour / 0.6;
  for (const member of fight.members) t.diagnostic(`${member.name}: ${(member.fightTicks / member.weight * 0.6).toFixed(0)}s per fight`);
  t.diagnostic(`maxed fang: ${silver.toFixed(2)} runs/h at silver, ${(fight.killsPerHour).toFixed(2)} with no medal (${(60 / silver).toFixed(0)} minutes a run at silver); Sotetseg ${(sotetseg.fightTicks / sotetseg.weight * 0.6).toFixed(0)}s; Verzik ${verzik.map((member) => (member.fightTicks * 0.6).toFixed(0)).join("/")}s`);
  assert.ok(silver > 1 && silver < 2, `${silver} runs an hour at silver`);
  const times = Medals.timesOf(TOB);
  assert.deepEqual([times.bronze, times.silver, times.gold], [20 * 60_000, 15 * 60_000, 11 * 60_000]);
  PM.emitCustomEvent("idle-medals:run-timed", { player: p, boss: TOB, ms: 10 * 60_000 });
  assert.equal(Medals.medalOf(p, TOB), "gold");
  const gold = BossAway.estimate(p, set.npcId);
  assert.ok(Math.abs(gold.killsPerHour - silver * 1.2) < 1e-9);
  assert.ok(plan.perHour.some((entry) => /Prayer potion/.test(entry.label)), JSON.stringify(plan.perHour));
});

test("idling ToB with a mid-level character (85s, whip and Bandos) is slower but still idles", (t) => {
  const p = player(t, {
    level: 85,
    gear: {
      WEAPON_SLOT: I.ABYSSAL_WHIP, SHIELD_SLOT: I.DRAGON_DEFENDER, HEAD_SLOT: I.HELM_OF_NEITIZNOT, BODY_SLOT: I.BANDOS_CHESTPLATE, LEG_SLOT: I.BANDOS_TASSETS,
      AMULET_SLOT: I.AMULET_OF_FURY, CAPE_SLOT: I.FIRE_CAPE, FEET_SLOT: I.DRAGON_BOOTS, HANDS_SLOT: I.BARROWS_GLOVES,
    },
  });
  unlocked(p);
  const set = BossAway.setOf(TOB);
  const plan = BossAway.plan(p, set.npcId);
  assert.equal(plan.canIdle, true, plan.reason);
  const silver = plan.fight.killsPerHour / 0.6;
  const maxedPlayer = player(t);
  unlocked(maxedPlayer);
  const maxed = BossAway.estimate(maxedPlayer, set.npcId).killsPerHour / 0.6;
  // The away estimate counts one hit a swing, so a scythe's second and third hits aren't in it.
  const scythePlayer = player(t, { gear: { WEAPON_SLOT: I.SCYTHE_OF_VITUR, HEAD_SLOT: I.TORVA_FULL_HELM, BODY_SLOT: I.TORVA_PLATEBODY, LEG_SLOT: I.TORVA_PLATELEGS, AMULET_SLOT: I.AMULET_OF_TORTURE, CAPE_SLOT: I.INFERNAL_CAPE, FEET_SLOT: I.PRIMORDIAL_BOOTS, HANDS_SLOT: I.FEROCIOUS_GLOVES, RING_SLOT: I.ULTOR_RING } });
  unlocked(scythePlayer);
  const scythe = BossAway.estimate(scythePlayer, set.npcId).killsPerHour / 0.6;
  t.diagnostic(`mid whip: ${silver.toFixed(2)} runs/h at silver (${plan.fight.killsPerHour.toFixed(2)} with no medal); maxed fang ${maxed.toFixed(2)}; maxed scythe ${scythe.toFixed(2)}`);
  assert.ok(silver > 0.2 && silver < maxed, `${silver} runs an hour at silver`);
});

test("an away ToB run: a chest each at the best tier's idle chance, counted as completions in the kill count and collection log", (t) => {
  const p = player(t);
  unlocked(p);
  p.setAttribute(RaidRuns.RECORDS_ATTRIBUTE, { [TOB]: { tier: "Hard", ms: 900_000 } });
  const chests = spy(t, "raid-runs:away-chest");
  const set = BossAway.setOf(TOB);
  const task = { logoutAt: Date.now() - 6 * HOUR, span: HOUR, xp: { Strength: 1 }, items: {}, activity: "fighting Theatre of Blood", kills: 1, taskKills: 0, damageTaken: 0, killed: {}, tokens: {}, boss: { npcId: set.npcId, boss: TOB } };
  const result = Idle._test.payOut(p, task, 6 * HOUR);
  assert.ok(result.kills > 0, result.stopped ?? "no runs");
  assert.equal(chests.length, 1);
  assert.ok(Math.abs(chests[0].uniqueChance - 25 / 1.3) < 0.1, `${chests[0].uniqueChance}`);
  assert.equal(chests[0].runs, result.kills);
  assert.equal(Stats.completionsOf(p, "normal"), 1 + result.kills, "completions");
  assert.equal(count(p, TOB), 1 + result.kills, "the Boss log's count");
  assert.ok(result.made.size > 0, "loot banked");
  const log = ask("collection-log:category-count", { player: p, category: TOB, count: 0 });
  assert.equal(log.count, 1 + result.kills, "the collection log's completions");
  assert.deepEqual(RaidRuns.recordOf(p, TOB), { tier: "Hard", ms: 900_000 }, "away runs set no best");
  assert.equal(Medals.bestOf(p, TOB), null);
  // An away chest at a sure chance is a unique; otherwise commons, noted.
  const uniques = Rewards.uniqueTable(I).map(([id]) => id);
  const loot = new Map();
  PM.emitCustomEvent("raid-runs:away-chest", { player: p, raid: TOB, runs: 1, uniqueChance: 1, loot });
  assert.ok([...loot.keys()].some((id) => uniques.includes(id)), JSON.stringify([...loot]));
  const commons = new Map();
  PM.emitCustomEvent("raid-runs:away-chest", { player: p, raid: TOB, runs: 20, uniqueChance: 1e9, loot: commons });
  assert.ok(commons.size >= 3 && ![...commons.keys()].some((id) => uniques.includes(id)), JSON.stringify([...commons]));
});

test("the Boss log: ToB shows the best run and the idle purple chance; Teleport is the tier choice; Idle starts an away run by the entrance", (t) => {
  const p = player(t);
  unlocked(p);
  p.setAttribute(RaidRuns.RECORDS_ATTRIBUTE, { [TOB]: { tier: "Normal", ms: 14 * 60_000 } });
  const boss = BossLog.BOSSES.find((entry) => entry.name === TOB);
  const panel = BossLog.panelOf(p, boss);
  assert.match(plain(panel.description), /Best run: Normal 14:00\. Idle purple chance: 1 in 25 \(Normal\)/);
  const locked = player(t);
  assert.match(plain(BossLog.panelOf(locked, boss).description), /Best run: none\. Purple 1\/25, 1\/16\.7, 1\/12\.5/);
  assert.equal(panel.plan?.canIdle, true, panel.plan?.reason);
  const { open, kit } = BossLog._test;
  open({ player: p, boss: TOB });
  const startBoss = spy(t, "idle:start-boss");
  const teleports = spy(t, "teleports:to-boss");
  press(kit, p, /^Idle$/);
  assert.equal(teleports[0]?.boss, TOB);
  assert.deepEqual([startBoss[0]?.npcId, startBoss[0]?.boss], [BossAway.setOf(TOB).npcId, TOB]);
  assert.deepEqual(require("../plugins/bossmastery/mastery/Data.BossMastery").DATA.enter[TOB], { event: "raid-runs:setup-tob" });
  // The developer command starts one at a tier.
  ticker(t);
  RaidRuns._test.raidRunCommand({ player: locked, parts: ["raidrun", "tob", "entry"] });
  assert.equal(RaidRuns.runOf(locked)?.tier, "Entry", "::raidrun tob entry starts a run");
});

test("outside the Idle World the Theatre is unchanged: no runs, no set, the theatre's own rooms and hitpoints", (t) => {
  process.env.IDLE_WORLD = "0";
  try {
    const p = player(t);
    assert.equal(RaidRuns.start(p, TOB, "Normal"), null);
    const request = { player: p, raid: TOB, tier: "Normal", tierSettings: { hp: 1.3 }, rooms: [{ key: "XARPUS" }], started: false };
    PM.emitCustomEvent("raid-runs:start", request);
    assert.equal(request.started, false);
    assert.equal(Raid.raidOf(p), null);
    assert.equal(BossAway.setOf(TOB), null);
    const party = { members: [p], mode: "normal", raid: null, isLeader: () => true, remove() {}, dispose() {} };
    const raid = new Raid.Raid(party);
    t.after(() => raid.dispose());
    assert.equal(raid.route, null);
    assert.equal(Shared.hitpointShare(raid), 0.75);
    assert.equal(raid.nextKey({ key: "MAIDEN", def: Shared.ROOMS.MAIDEN }), "BLOAT");
    assert.equal(raid.deathRestartsRoom, false);
  } finally {
    process.env.IDLE_WORLD = "1";
  }
});
