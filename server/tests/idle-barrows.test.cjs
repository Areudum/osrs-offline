// Run after `yarn build`: node --test tests/idle-barrows.test.cjs
// Idling Barrows in the Idle World (custom): one idle kill is a full set of the six brothers on
// their mounds (plugins/minigames/barrows/Hills.Barrows.js). Its kill time, prayer and food are
// each brother's fight added up (plugins/idleworld/BossAway.IdleWorld.js), its loot is six hill
// kills' (their pieces and a chest common roll each), each set counts a chest, kill-time medals
// time a set, the Boss log idles it and the autopilot fights the brothers in turn.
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
const Medals = require("../plugins/idleworld/Medals.IdleWorld");
const BossAway = require("../plugins/idleworld/BossAway.IdleWorld");
const BossLog = require("../plugins/bossmastery/mastery/BossLog.BossMastery");
const Autopilot = require("../plugins/idleworld/Autopilot.IdleWorld");
const Barrows = require("../plugins/minigames/Barrows.plugin");

const HOUR = 3_600_000;
const [WHIP, NEITIZNOT, BANDOS_CHEST, BANDOS_TASSETS, AVERNIC, TORTURE, INFERNAL, PRIMORDIAL, BARROWS_GLOVES] = [4151, 10828, 11832, 11834, 22322, 19553, 21295, 13239, 7462];
const [SHARK, PRAYER_POTION] = [385, 2434];
const HILLS = { x: 3565, y: 3290, z: 0 };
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
  p.setIndex(next++); p.setUsername(`barrowsidle${next}`); p.setRegistered(true); p.setAttribute("bot-skip-persistence", true);
  p.setLocation(new core.Location(HILLS.x, HILLS.y, HILLS.z));
  const messages = [];
  p.sendMessage = (message) => messages.push(String(message));
  p.messages = messages;
  t.after(() => p.setRegistered(false));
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
const ask = (name, request) => { PM.emitCustomEvent(name, request); return request; };
const bank = (p, id, amount) => p.getBank(core.Bank.getTabForItem(p, id)).add(new core.Item(id, amount), true);
const count = (p, monster) => ask("combat-achievements:count", { player: p, monster, total: null }).total;
const chests = (p) => ask("collection-log:category-count", { player: p, category: "Barrows Chests", count: 0 }).count;
const plain = (text) => String(text).replace(/<[^>]*>/g, "").replace(/\s+/g, " ").trim();

/** A maxed melee character in good gear with a bank of prayer potions and sharks; Barrows unlocked (one chest) unless told not. */
function maxedMelee(t, { unlocked = true } = {}) {
  const p = player(t);
  for (const skill of core.Skill.values()) p.getSkillManager().setMaxLevel(skill, 99).setCurrentLevel(skill, 99, true);
  const slots = { WEAPON_SLOT: WHIP, HEAD_SLOT: NEITIZNOT, BODY_SLOT: BANDOS_CHEST, LEG_SLOT: BANDOS_TASSETS, SHIELD_SLOT: AVERNIC, AMULET_SLOT: TORTURE, CAPE_SLOT: INFERNAL, FEET_SLOT: PRIMORDIAL, HANDS_SLOT: BARROWS_GLOVES };
  for (const [slot, id] of Object.entries(slots)) p.getEquipment().setItem(core.Equipment[slot], new core.Item(id, 1));
  core.BonusManager.update(p);
  bank(p, PRAYER_POTION, 5000);
  bank(p, SHARK, 5000);
  Medals.migrate(p);
  if (unlocked) ask("barrows:count-chests", { player: p, amount: 1, total: null });
  return p;
}
const barrowsSet = () => BossAway.setOf("Barrows");
const barrowsSetIds = () => Barrows._test.BROTHERS.map((brother) => brother.npcId);
const awayTask = () => ({ logoutAt: Date.now() - 2 * HOUR, span: HOUR, xp: { Strength: 1 }, items: {}, activity: "fighting Barrows", kills: 12, taskKills: 0, damageTaken: 0,
  killed: {}, tokens: {}, boss: { npcId: barrowsSet().npcId, boss: "Barrows" } });

test("Barrows is a set boss: the six brothers on their mounds, its run carrying Ahrim's id (Idle World only)", () => {
  const set = barrowsSet();
  assert.ok(set, "Barrows is a set boss");
  assert.deepEqual(set.members.map((member) => member.name),
    ["Ahrim the Blighted", "Dharok the Wretched", "Guthan the Infested", "Karil the Tainted", "Torag the Corrupted", "Verac the Defiled"]);
  assert.deepEqual(set.npcIds, Barrows._test.BROTHERS.map((brother) => brother.npcId));
  assert.equal(set.npcId, set.npcIds[0]);
  assert.equal(BossAway.setOf(set.npcIds[3])?.boss, "Barrows", "any brother's id is the set");
  assert.equal(BossAway.setOf("Vorkath"), null);
  assert.equal(BossLog.idleNpcOf("Barrows"), set.npcId, "the Boss log idles Barrows on the set");
  assert.equal(BossLog.npcOf("Barrows"), null, "its own NPC (cards, loot) is unchanged");
});

test("a maxed melee player can idle Barrows at 10-30 sets an hour, a set being the six fights and the walks", (t) => {
  const p = maxedMelee(t);
  Medals._test.record(p, "Barrows", Medals.timesOf("Barrows").silver); // 100% idle speed
  const plan = BossAway.plan(p, barrowsSet().npcId);
  assert.equal(plan.canIdle, true, plan.reason);
  const { fight } = plan;
  assert.equal(fight.set, true);
  assert.equal(fight.boss, "Barrows");
  assert.equal(fight.members.length, 6);
  assert.ok(fight.killsPerHour >= 10 && fight.killsPerHour <= 30, `${fight.killsPerHour} sets an hour`);
  const walk = (6 * BossAway.DATA.bosses.Barrows.set.walkSeconds) / 0.6;
  const fights = fight.members.reduce((sum, member) => sum + member.fightTicks, 0);
  assert.ok(Math.abs(fight.fightTicks - fights) < 1e-9, "the fights added up");
  assert.ok(fight.ticksPerKill >= fights + walk, "plus a walk to each brother");
  // Every brother's own fight, from his own stats.
  for (const member of fight.members) assert.ok(member.fightTicks > 0 && member.damagePerKill >= 0, member.name);
  // Supplies an hour: prayer potions, by the same rules as other bosses.
  const prayer = plan.perHour.find((entry) => /Prayer potion/.test(entry.label));
  assert.ok(prayer && prayer.perHour > 0, JSON.stringify(plan.perHour));
  assert.ok(plan.lastsMs > HOUR, "5,000 prayer potions last a while");
  // Without the right gear (no weapon, level 1 attack) it's slower, never faster.
  p.getSkillManager().setMaxLevel(core.Skill.STRENGTH, 50).setCurrentLevel(core.Skill.STRENGTH, 50, true);
  assert.ok(BossAway.plan(p, barrowsSet().npcId).fight.killsPerHour < fight.killsPerHour);
});

test("each brother has his own protection prayer: Magic for Ahrim, Missiles for Karil, Melee for the rest", (t) => {
  const p = maxedMelee(t);
  const supplies = BossAway.suppliesPerKill(p, barrowsSet().npcId);
  assert.deepEqual(supplies.protectBy, {
    "Ahrim the Blighted": "Protect from Magic", "Karil the Tainted": "Protect from Missiles", "Dharok the Wretched": "Protect from Melee",
    "Guthan the Infested": "Protect from Melee", "Torag the Corrupted": "Protect from Melee", "Verac the Defiled": "Protect from Melee",
  });
  assert.ok(supplies.prayers.includes("Piety"), supplies.prayers.join());
  assert.ok(supplies.prayerPoints > 0);
  // No prayer potions: no prayers, and the brothers' hits all land (food).
  const bare = maxedMelee(t);
  for (const tab of bare.getBanks()) tab?.delete?.(PRAYER_POTION, tab.getAmount(PRAYER_POTION));
  const unprayed = BossAway.suppliesPerKill(bare, barrowsSet().npcId);
  assert.equal(unprayed.prayerPoints, 0);
  assert.ok(Object.values(unprayed.protectBy).every((prayer) => prayer === null));
  assert.ok(unprayed.hitpoints >= supplies.hitpoints);
  // Too low a Prayer level for Protect from Melee (43) but not Magic (37): Ahrim only.
  const low = maxedMelee(t);
  low.getSkillManager().setMaxLevel(core.Skill.PRAYER, 40).setCurrentLevel(core.Skill.PRAYER, 40, true);
  const some = BossAway.suppliesPerKill(low, barrowsSet().npcId);
  assert.equal(some.protectBy["Ahrim the Blighted"], "Protect from Magic");
  assert.equal(some.protectBy["Karil the Tainted"], "Protect from Missiles");
  assert.equal(some.protectBy["Dharok the Wretched"], null);
});

test("an away Barrows run: sets by the maths, loot only the brothers' pieces and the chest's common table, a chest per set", (t) => {
  const p = maxedMelee(t);
  const before = { chests: chests(p), kills: count(p, "Barrows") };
  assert.equal(before.chests, 1);
  const fight = BossAway.estimate(p, barrowsSet().npcId);
  const result = Idle._test.payOut(p, awayTask(), 3 * HOUR);
  assert.ok(result.kills > 0, result.stopped ?? "no sets");
  assert.equal(result.kills, Math.floor((3 * HOUR) / (HOUR / fight.killsPerHour) + 1e-9), "sets by the maths");
  assert.equal(chests(p), before.chests + result.kills, "a Barrows chest per set (collection log)");
  assert.equal(count(p, "Barrows"), before.kills + result.kills, "and the Boss log kill count");
  assert.deepEqual(result.credited.map((entry) => [entry.monster, entry.kills, entry.total]), [["Barrows", result.kills, before.kills + result.kills]]);
  assert.ok(!p.messages.some((m) => /Barrows chest count is/.test(m)), "no chat line per set while away");
  // Only the brothers' own pieces, the chest's common table and its elite clue.
  const I = core.ItemIdentifiers;
  const allowed = new Set([...Barrows._test.EQUIPMENT, I.COINS, I.MIND_RUNE, I.CHAOS_RUNE, I.DEATH_RUNE, I.BLOOD_RUNE, I.BOLT_RACK, I.LOOP_HALF_OF_KEY, I.TOOTH_HALF_OF_KEY, I.DRAGON_MED_HELM]);
  assert.ok(result.made.size > 0, "loot banked");
  for (const [id] of result.made) {
    const name = core.ItemDefinition.forId(id)?.getName?.() ?? "";
    assert.ok(allowed.has(id) || /clue scroll \(elite\)|scroll box \(elite\)/i.test(name), `${id} ${name}`);
  }
  // Six common rolls a set: coins show up in most of them.
  assert.ok((result.made.get(I.COINS) ?? 0) > 0);
  // Supplies used: prayer potions; the recap says Barrows with its set count.
  assert.ok((result.used.get(PRAYER_POTION) ?? 0) + (result.used.get(141) ?? 0) + (result.used.get(139) ?? 0) + (result.used.get(143) ?? 0) > 0, "prayer potions drunk");
  assert.match(result.activity, /Barrows/);
  const KillCredit = require("../plugins/idle/KillCredit.Idle");
  assert.deepEqual(KillCredit.lines(result.credited), [`Barrows kill count: ${(before.kills + result.kills).toLocaleString("en-US")} (+${result.kills})`], "the recap's line");
});

test("an away Barrows run is capped by the first supply to run out, and needs Barrows unlocked", (t) => {
  const p = maxedMelee(t);
  for (const tab of p.getBanks()) tab?.delete?.(PRAYER_POTION, tab.getAmount(PRAYER_POTION));
  bank(p, PRAYER_POTION, 3);
  const result = Idle._test.payOut(p, awayTask(), 10 * HOUR);
  assert.match(result.stopped ?? "", /ran out of Prayer potion .*sets\)/);
  assert.ok(result.kills >= 0 && result.kills < 5, `${result.kills}`);
  const locked = maxedMelee(t, { unlocked: false });
  const none = Idle._test.payOut(locked, awayTask(), 3 * HOUR);
  assert.equal(none.kills, 0);
  assert.match(none.stopped ?? "", /Barrows/);
});

test("Barrows medals: times for a full set (6:00, 4:00, 2:30), and the medal sets the idle speed", (t) => {
  const times = Medals.timesOf("Barrows");
  assert.deepEqual([times.bronze, times.silver, times.gold], [360_000, 240_000, 150_000]);
  const p = maxedMelee(t);
  const none = BossAway.estimate(p, barrowsSet().npcId);
  assert.deepEqual([none.speed.medal, none.speed.percent], [null, 60]);
  // A full set killed on the hills by hand, in 2:20.4 (234 ticks): gold.
  ask("barrows:hill-set-timed", { player: p, ms: 140_400 });
  assert.equal(Medals.medalOf(p, "Barrows"), "gold");
  assert.ok(p.messages.some((m) => /Gold medal for Barrows/.test(m)), p.messages.join("\n"));
  const gold = BossAway.estimate(p, barrowsSet().npcId);
  assert.ok(Math.abs(gold.killsPerHour - (none.killsPerHour / 0.6) * 1.2) < 1e-9, `${gold.killsPerHour} vs ${none.killsPerHour}`);
  assert.equal(gold.ticksPerKill, none.ticksPerKill);
  assert.match(Medals.boardLine(p, "Barrows"), /Best 2:20.4/);
  assert.ok(p.messages.some((m) => /Barrows set time: 2:20.4/.test(m)), "the set time is said");
});

test("the hills time a set from the first hit with none of it killed to the sixth kill", (t) => {
  const p = maxedMelee(t);
  const Hills = Barrows._test.Hills;
  const started = spy(t, "barrows:hill-set-start");
  const timed = spy(t, "barrows:hill-set-timed");
  const brothers = Barrows._test.BROTHERS;
  const hill = (index) => ({ getId: () => brothers[index].npcId, getUniqueKey: () => `${Hills.UNIQUE_PREFIX}${index}:0` });
  p.setAttribute(Hills.SET_ATTRIBUTE, 0);
  Hills.brotherHit({ player: p, target: hill(0) });
  assert.equal(started.length, 1);
  Hills.brotherHit({ player: p, target: hill(1) });
  assert.equal(started.length, 1, "one start a set");
  const killer = Object.assign(p, { getAsPlayer: () => p });
  for (let index = 0; index < 6; index++) Hills.brotherKilled({ npc: hill(index), killer });
  assert.equal(timed.length, 1);
  assert.ok(timed[0].ms >= 0);
  // A set half done before a relog (no timer) isn't timed.
  p.setAttribute(Hills.SET_ATTRIBUTE, 0b000111);
  Hills.brotherHit({ player: p, target: hill(3) });
  for (let index = 3; index < 6; index++) Hills.brotherKilled({ npc: hill(index), killer });
  assert.equal(timed.length, 1, "not timed");
  // A set the autopilot fought doesn't count for medals.
  const pilot = maxedMelee(t);
  Autopilot._test.runs.set(pilot, { kind: "combat", boss: "Barrows", name: "Barrows", phase: "run" });
  t.after(() => Autopilot._test.runs.delete(pilot));
  ask("barrows:hill-set-timed", { player: pilot, ms: 100_000 });
  assert.equal(Medals.medalOf(pilot, "Barrows"), null);
});

test("the Boss log: unlocked Barrows shows sets an hour, supplies and an enabled Idle button that starts a set run", (t) => {
  const p = maxedMelee(t);
  const boss = BossLog.BOSSES.find((entry) => entry.name === "Barrows");
  const panel = BossLog.panelOf(p, boss);
  assert.equal(panel.unlocked, true);
  assert.equal(panel.plan?.canIdle, true, panel.plan?.reason);
  const text = plain(panel.description);
  assert.match(text, /Sets an hour: \d+\.\d/);
  assert.match(text, /Supplies an hour: [\d,]+ prayer points/);
  assert.match(text, /Idle speed: 60% \(no medal\)/);
  assert.ok(panel.medals, "a medals line");
  // Locked (no chest yet): no plan, says what unlocks it.
  const locked = BossLog.panelOf(maxedMelee(t, { unlocked: false }), boss);
  assert.equal(locked.unlocked, false);
  assert.match(plain(locked.description), /kill all six brothers once/);
  // The window: the Idle button shows, not greyed out.
  const { open, click, C, uid } = BossLog._test;
  const sender = p.getPacketSender();
  const shown = new Map();
  const colours = new Map();
  const sendState = sender.sendInterfaceDisplayState.bind(sender);
  sender.sendInterfaceDisplayState = (target, hidden) => { shown.set(target, !hidden); return sendState(target, hidden); };
  const sendColour = sender.sendInterfaceColour.bind(sender);
  sender.sendInterfaceColour = (target, colour) => { colours.set(target, colour); return sendColour(target, colour); };
  open({ player: p, boss: "Barrows" });
  assert.equal(shown.get(uid(C.IDLE)), true, "the Idle button shows");
  assert.ok(colours.has(uid(C.IDLE)) && colours.get(uid(C.IDLE)) !== BossLog.COLOR.locked, "and isn't greyed out");
  // Clicked: the autopilot is sent to the set, the run is a Barrows boss run, the teleport goes.
  const fightBoss = spy(t, "autopilot:fight-boss");
  const startBoss = spy(t, "idle:start-boss");
  const teleports = spy(t, "teleports:to-boss");
  click({ player: p, buttonId: uid(C.IDLE), opId: 1 });
  assert.equal(fightBoss.length, 1, p.messages.join("\n"));
  assert.equal(fightBoss[0].npcId, barrowsSet().npcId);
  assert.equal(fightBoss[0].started, true);
  assert.equal(teleports[0]?.boss, "Barrows");
  assert.equal(teleports[0]?.found, true);
  assert.deepEqual([startBoss[0]?.npcId, startBoss[0]?.boss], [barrowsSet().npcId, "Barrows"]);
  assert.equal(Autopilot._test.seeking.get(p)?.set?.boss, "Barrows", "the autopilot looks for the brothers");
  const task = Idle._test.leavingTask(p);
  assert.deepEqual(task?.boss, { npcId: barrowsSet().npcId, boss: "Barrows" }, "safe to leave at once");
  Autopilot._test.seeking.delete(p);
});

test("the autopilot fights the brothers in turn: the nearest alive one not killed this set, then a new set", (t) => {
  const p = maxedMelee(t);
  const set = barrowsSet();
  const fields = Autopilot._test.setRun(set);
  assert.ok(fields.radius >= 12 && fields.anchor, JSON.stringify(fields));
  // Every brother's mound is in the run's reach.
  for (const member of set.members) {
    assert.ok(Math.max(Math.abs(member.surface.x - fields.anchor.x), Math.abs(member.surface.y - fields.anchor.y)) <= fields.radius, member.name);
  }
  const run = { kind: "combat", npcId: set.npcId, name: "Barrows", anchor: fields.anchor, radius: fields.radius, npcIds: set.npcIds, boss: "Barrows", done: new Set(), area: null };
  const fought = [];
  for (let i = 0; i < 6; i++) {
    const npc = Autopilot._test.nextNpc(p, run);
    assert.ok(npc, `a brother to fight (${i})`);
    assert.ok(set.npcIds.includes(npc.getId()));
    assert.ok(!fought.includes(npc.getId()), "not one already killed this set");
    // Nearest first among those left.
    const here = p.getLocation();
    const others = core.World.getNpcsNear(here, fields.radius * 2, null)
      .filter((other) => set.npcIds.includes(other.getId()) && !run.done.has(other.getId()) && other.getHitpoints() > 0);
    assert.ok(others.every((other) => here.getDistance(other.getLocation()) >= here.getDistance(npc.getLocation())));
    fought.push(npc.getId());
    run.done.add(npc.getId());
    p.setLocation(npc.getLocation().clone());
  }
  assert.deepEqual([...fought].sort(), [...set.npcIds].sort(), "all six, each once");
  const again = Autopilot._test.nextNpc(p, run);
  assert.ok(again && run.done.size === 0, "all six down: a new set");
  // A brother the run was fighting, dead: he joins this set's killed; one still alive doesn't.
  run.target = { getId: () => set.npcIds[2], getHitpoints: () => 0, isRegistered: () => true };
  Autopilot._test.setKilled(run);
  assert.deepEqual([...run.done], [set.npcIds[2]]);
  run.target = { getId: () => set.npcIds[4], getHitpoints: () => 50, isRegistered: () => true, isDyingFunction: () => false };
  Autopilot._test.setKilled(run);
  assert.deepEqual([...run.done], [set.npcIds[2]]);
  // The run's description keeps the set across a reload.
  assert.deepEqual(Autopilot._test.describe(run).npcIds, set.npcIds);
});

test("outside the Idle World nothing changes: Barrows is no set boss", () => {
  process.env.IDLE_WORLD = "0";
  try {
    assert.equal(BossAway.setOf("Barrows"), null);
    assert.equal(BossAway.setOf(barrowsSetIds()[0]), null);
    assert.equal(BossLog.idleNpcOf("Barrows"), null);
  } finally {
    process.env.IDLE_WORLD = "1";
  }
});
