// Run after `yarn build`: node --test tests/idle-away-cannon.test.cjs
// The dwarf multicannon in the Idle World (custom, plugins/idleworld/CannonAway.IdleWorld.js): a
// cannon standing at the fight you left (or carried along a Slayer chain) fires while you're away by
// the live cannon's rules - restricted areas, immune monsters, singles only at what fights you - for
// 2 Ranged XP a damage and a ball a shot, granite first; out of balls the fight goes on without it.
// A plain fight's measured cannon is never counted twice. The cannon survives the app closing in the
// Idle World (not in the normal world), and the autopilot reloads, repairs and picks it up.
process.env.IDLE_WORLD = "1";
const assert = require("node:assert/strict");
const path = require("node:path");
const { before, after, test } = require("node:test");
require("../dist/Server").Server.installProductionPathResolver();
const { CachePipeline } = require("../dist/game/cache/CachePipeline");
const { NpcDefinitionLoader } = require("../dist/game/definition/loader/impl/NpcDefinitionLoader");
const { PluginManager: PM } = require("../dist/plugins/PluginManager");
const { Player } = require("../dist/game/entity/impl/player/Player");
const { PlayerSession } = require("../dist/net/PlayerSession");
const { WeaponInterfaceManager } = require("../dist/game/content/combat/WeaponInterfaceManager");
const { World } = require("../dist/game/World");

const HOUR = 3_600_000;
const MINUTE = 60_000;
const [RUNE_KNIFE, SHARK, PRAYER_POTION, STEEL, GRANITE] = [868, 385, 2434, 2, 21728];
/** The Kalphite Lair's multi-combat cave (KalphiteCave area), where a cannon may stand. */
const MULTI = [3300, 9500, 0];
/** Lumbridge: single combat, no restriction. */
const SINGLE = [3233, 3295, 0];
/** By Skotizo: "An ancient power won't let you set up a cannon here." */
const RESTRICTED = [1684, 10000, 0];

let core;
let Idle;
let SlayerAway;
let CannonAway;
let Cannon;
let Decay;
let Autopilot;
before(async () => {
  await CachePipeline.initialize(path.resolve(__dirname, ".."));
  new NpcDefinitionLoader().load();
  PM.loadFromDirectory(path.resolve(__dirname, "../plugins"));
  core = PM.getCoreApi();
  PM.emitServerStartup({});
  Idle = require("../plugins/idle/Idle.plugin")._test;
  SlayerAway = require("../plugins/idleworld/SlayerAway.IdleWorld");
  CannonAway = require("../plugins/idleworld/CannonAway.IdleWorld");
  Cannon = require("../plugins/items/dwarfcannon/Common.DwarfCannon");
  Decay = require("../plugins/items/dwarfcannon/Decay.DwarfCannon");
  Autopilot = require("../plugins/idleworld/Autopilot.IdleWorld")._test;
});
after(() => PM.emitServerShutdown({}));

const loc = ([x, y, z]) => new core.Location(x, y, z);
let next = 7300;
function player(t, at = MULTI, { knives = 50000, food = 5000 } = {}) {
  const ch = { kind: "test", remoteAddress: "127.0.0.1", isOpen: () => true, send: () => true, close() {}, onData() {}, onError() {}, onClose() {} };
  const p = new Player(new PlayerSession(ch));
  p.setIndex(next++); p.setUsername(`cannonaway${next}`); p.setRegistered(true); p.setAttribute("bot-skip-persistence", true);
  p.setLocation(loc(at));
  for (const skill of core.Skill.values()) p.getSkillManager().setMaxLevel(skill, 99).setCurrentLevel(skill, 99, true);
  p.getEquipment().setItem(core.Equipment.WEAPON_SLOT, new core.Item(RUNE_KNIFE, knives));
  core.BonusManager.update(p);
  WeaponInterfaceManager.assign(p);
  bank(p, PRAYER_POTION, 2000);
  if (food) bank(p, SHARK, food);
  try {
    const GearLock = require("../plugins/bossmastery/mastery/GearLock.BossMastery");
    p.setAttribute(GearLock.MIGRATED_ATTRIBUTE, true);
    require("../plugins/idleworld/Medals.IdleWorld").migrate(p);
  } catch { /* older trees */ }
  p.sendMessage = () => {};
  t.after(() => {
    const cannon = Cannon.cannonOf(p);
    if (cannon) Cannon.forget(cannon);
    p.setRegistered(false);
  });
  return p;
}
const bank = (p, id, amount) => p.getBank(core.Bank.getTabForItem(p, id)).add(new core.Item(id, amount), true);
const held = (p, id) => [p.getInventory(), ...p.getBanks()].reduce((sum, c) => sum + (c?.getAmount?.(id) ?? 0), 0);
const xpOf = (result, name) => result.levels.find(([skill]) => skill === name)?.[1] ?? 0;

/** A whole cannon, fired, standing where `p` is (as saved over a restart: the away maths read either). */
function cannonHere(p, { steel = 0, granite = 0, fired = true } = {}) {
  const at = p.getLocation();
  p.setAttribute(Cannon.STATE_ATTRIBUTE, { kind: "plain", x: at.getX() - 1, y: at.getY() - 1, z: at.getZ(), stage: 4, steel, granite, ...(fired ? { fired: true } : {}) });
}

function slayerTask(p, master = 2, count = 0) {
  const Tasks = require("../plugins/skills/slayer/Tasks.Slayer");
  const Data = require("../plugins/skills/slayer/Data.Slayer");
  // A fixed task (the assignment is random), so every run tests the same monster.
  const random = Math.random;
  Math.random = () => 0.05;
  try {
    Tasks.assign(p, Data.get().masters.get(master));
  } finally {
    Math.random = random;
  }
  // A long task, so a test's time away never finishes it.
  if (count > 0) require("../plugins/skills/slayer/State.Slayer").setVarp(p, "slayer_count", count);
  const current = SlayerAway.currentTask(p);
  const npcId = SlayerAway.monsterFor(p).npcId;
  return {
    id: `s${p.getIndex()}`, activity: "doing your Slayer task", logoutAt: Date.now() - HOUR, span: 600_000,
    xp: { Ranged: 1000, Slayer: 100 }, kills: 10, taskKills: 10, killed: { [npcId]: 10 },
    slayerTask: { taskId: current.taskId, master: current.master }, items: {}, tokens: {},
  };
}

function plainFight(p, npcId, extra = {}) {
  const fight = SlayerAway.estimate(p, npcId);
  const kph = fight.killsPerHour;
  return {
    id: `f${p.getIndex()}`, activity: "fighting (Ranged)", logoutAt: Date.now() - HOUR, span: HOUR,
    xp: { Ranged: 4 * kph * fight.hitpoints, Hitpoints: (4 / 3) * kph * fight.hitpoints },
    kills: kph, taskKills: 0, killed: { [npcId]: kph }, damageTaken: 0, items: {}, tokens: {}, fighting: true, ...extra,
  };
}

function npcNamed(name) {
  for (let id = 0; id < 15000; id++) if (core.NpcDefinition.forId(id)?.getName?.() === name) return id;
  throw new Error(name);
}

test("a Slayer task with a cannon at an allowed multi spot: faster kills, cannon Ranged XP, a ball a shot", (t) => {
  // The same character and task, without and then with the cannon.
  const withCannon = player(t);
  withCannon.getInventory().add(new core.Item(STEEL, 20000), false);
  const task = slayerTask(withCannon, 2, 1000);
  const plain = Idle.payOut(withCannon, task, 5 * MINUTE);
  cannonHere(withCannon);
  const npcId = Number(Object.keys(task.killed)[0]);
  const fired = CannonAway.apply(withCannon, npcId, SlayerAway.estimate(withCannon, npcId), withCannon.getLocation()).fight;
  assert.ok(fired.cannon, "the cannon fires here");
  assert.equal(fired.cannon.multi, true, "the Kalphite cave is multi-combat");
  const result = Idle.payOut(withCannon, task, 5 * MINUTE);
  assert.ok(result.kills > plain.kills * 1.2, `faster: ${result.kills} vs ${plain.kills} kills`);
  assert.ok(xpOf(result, "Ranged") > xpOf(plain, "Ranged"), `cannon Ranged XP: ${xpOf(result, "Ranged")} vs ${xpOf(plain, "Ranged")}`);
  const balls = result.used.get(STEEL) ?? 0;
  const shots = result.kills * fired.cannon.shotsPerKill;
  assert.ok(Math.abs(balls - shots) <= Math.max(3, shots * 0.1), `balls ${balls} vs shots ${shots.toFixed(1)}`);
  assert.equal(plain.used.get(STEEL) ?? 0, 0, "no cannon: no balls");
  assert.ok(result.notes.some((note) => /^Cannon: [\d,]+ steel cannonballs, \+[\d,]+ Ranged XP$/.test(note)), JSON.stringify(result.notes));
});

test("granite balls go first: from the cannon, the inventory, then the bank; steel after", (t) => {
  const p = player(t);
  cannonHere(p, { granite: 10, steel: 5 });
  p.getInventory().add(new core.Item(GRANITE, 40), false);
  bank(p, GRANITE, 50);
  p.getInventory().add(new core.Item(STEEL, 20000), false);
  const result = Idle.payOut(p, slayerTask(p), 30 * MINUTE);
  assert.equal(result.used.get(GRANITE), 100, "every granite ball");
  assert.ok((result.used.get(STEEL) ?? 0) > 0, "then steel");
  assert.equal(held(p, GRANITE), 0);
  const saved = p.getAttribute(Cannon.STATE_ATTRIBUTE);
  if (saved) assert.equal(saved.granite, 0, "the cannon's own granite first");
});

test("no cannon at a restricted spot, at an immune monster, unfired, or without balls", (t) => {
  const restricted = player(t, RESTRICTED);
  restricted.getInventory().add(new core.Item(STEEL, 5000), false);
  cannonHere(restricted);
  const task = slayerTask(restricted);
  const result = Idle.payOut(restricted, task, 5 * MINUTE);
  assert.equal(result.used.get(STEEL) ?? 0, 0, "a restricted spot fires nothing");
  assert.ok(result.notes.some((note) => /^Cannon not allowed here/.test(note)), JSON.stringify(result.notes));
  const card = Idle.checkinOf(restricted, { ...task, logoutAt: Date.now() });
  assert.match(card.cannon ?? "", /^Cannon not allowed here/);

  const p = player(t, MULTI);
  p.getInventory().add(new core.Item(STEEL, 5000), false);
  cannonHere(p);
  const kurask = npcNamed("Kurask");
  const immune = CannonAway.apply(p, kurask, SlayerAway.estimate(p, kurask), p.getLocation());
  assert.equal(immune.fight.cannon, undefined);
  assert.match(immune.refusal ?? "", /can't hit Kurask/);

  const unfired = player(t, MULTI);
  unfired.getInventory().add(new core.Item(STEEL, 5000), false);
  cannonHere(unfired, { fired: false });
  assert.equal(CannonAway.plan(unfired).standing, null, "set up but never fired: not counted");

  const empty = player(t, MULTI);
  cannonHere(empty);
  const hob = Number(Object.keys(slayerTask(empty).killed)[0]);
  assert.equal(CannonAway.apply(empty, hob, SlayerAway.estimate(empty, hob), empty.getLocation()).fight.cannon, undefined, "no balls anywhere");
});

test("single combat: one target a rotation; multi: two (the documented density)", (t) => {
  const single = player(t, SINGLE);
  single.getInventory().add(new core.Item(STEEL, 5000), false);
  const multi = player(t, MULTI);
  multi.getInventory().add(new core.Item(STEEL, 5000), false);
  const giant = npcNamed("Hill Giant");
  const a = CannonAway.apply(single, giant, SlayerAway.estimate(single, giant), single.getLocation()).fight;
  const b = CannonAway.apply(multi, giant, SlayerAway.estimate(multi, giant), multi.getLocation()).fight;
  assert.equal(a.cannon.multi, false);
  assert.equal(b.cannon.multi, true);
  assert.ok(Math.abs(a.cannon.shotsPerKill / a.fightTicks - 1 / 8) < 1e-9, "single: a shot every 8 ticks of the fight");
  assert.ok(Math.abs(b.cannon.shotsPerKill / b.fightTicks - 2 / 8) < 1e-9, "multi: two");
  assert.ok(b.killsPerHour > a.killsPerHour, "more shots, faster kills");
  // Damage: up to 30 a hit, capped by the monster's hitpoints; 2 Ranged XP a damage.
  near(a.cannon.perHit, CannonAway.meanHit(30, a.hitpoints), 1e-9, "steel mean hit");
  near(a.cannon.xpPerKill, 2 * a.cannon.shotsPerKill * a.cannon.hitChance * a.cannon.perHit, 1e-6, "cannon XP a kill");
  assert.equal(CannonAway.meanHit(30, 10), (55 + 20 * 10) / 31, "overkill capped");
});

function near(actual, expected, tolerance, label) {
  assert.ok(Math.abs(actual - expected) <= tolerance, `${label}: ${actual} vs ${expected}`);
}

test("out of cannonballs, the fight goes on without the cannon", (t) => {
  const p = player(t);
  const task = slayerTask(p, 2, 1000);
  const base = Idle.payOut(p, task, 20 * MINUTE);
  p.getInventory().add(new core.Item(STEEL, 40), false);
  cannonHere(p);
  const result = Idle.payOut(p, task, 20 * MINUTE);
  assert.equal(result.used.get(STEEL), 40, "every ball");
  assert.doesNotMatch(result.stopped ?? "", /cannonball/i, "the run doesn't stop on them");
  assert.ok(result.notes.some((note) => /without the cannon/.test(note)), JSON.stringify(result.notes));
  assert.ok(result.kills >= base.kills, `${result.kills} kills with 40 balls, ${base.kills} without`);
  assert.ok(Math.abs(result.elapsed - base.elapsed) < MINUTE, "the same time away");
});

test("a plain fight: measured cannonballs and the measured cannon's kills and XP aren't counted twice", (t) => {
  const p = player(t, SINGLE);
  p.getInventory().add(new core.Item(STEEL, 5000), false);
  const giant = npcNamed("Hill Giant");
  const fight = SlayerAway.estimate(p, giant);
  // Measured with a cannon doing half the damage: its kills, its XP (2 a damage) and 300 balls.
  const own = plainFight(p, giant);
  const cannonDamage = own.kills * fight.hitpoints;
  const measured = plainFight(p, giant, {
    kills: own.kills * 2, killed: { [giant]: own.kills * 2 }, items: { [STEEL]: -300 },
    xp: { Ranged: own.xp.Ranged + 2 * cannonDamage, Hitpoints: own.xp.Hitpoints }, cannon: { damage: cannonDamage, xp: 2 * cannonDamage },
  });
  const result = Idle.payOut(p, measured, HOUR);
  assert.equal(result.used.get(STEEL) ?? 0, 0, "no cannon standing now: no balls, measured or modelled");
  near(result.kills, own.kills, own.kills * 0.05 + 2, "kills: your own share");
  near(xpOf(result, "Ranged"), own.xp.Ranged, own.xp.Ranged * 0.05, "Ranged XP: your own");
  // The same fight with the cannon standing: it fires by its maths.
  const q = player(t, SINGLE);
  q.getInventory().add(new core.Item(STEEL, 5000), false);
  cannonHere(q);
  const fired = Idle.payOut(q, measured, HOUR);
  assert.ok(fired.kills > result.kills, `${fired.kills} vs ${result.kills}`);
  assert.ok((fired.used.get(STEEL) ?? 0) > 300, "balls by the maths");
  assert.ok(xpOf(fired, "Ranged") > xpOf(result, "Ranged"));
  const card = Idle.checkinOf(q, { ...measured, logoutAt: Date.now() });
  assert.match(card.cannon ?? "", /^Cannon: [\d,]+ steel cannonballs\/h, \+[\d,]+ Ranged XP\/h$/);
  assert.ok(card.items.some((item) => item.name === "cannonballs" && item.perHour < 0), JSON.stringify(card.items));
});

test("the cannon survives the app closing in the Idle World, not in the normal world; it ages only while you're on", (t) => {
  core.RegionManager.loadMapFiles?.(SINGLE[0], SINGLE[1]);
  const p = player(t, SINGLE);
  const at = p.getLocation();
  p.setAttribute(Cannon.STATE_ATTRIBUTE, { kind: "plain", x: at.getX() + 2, y: at.getY() + 2, z: 0, stage: 4, steel: 12, granite: 3, fired: true, age: 700 });
  Decay.reattach({ player: p });
  const cannon = Cannon.cannonOf(p);
  assert.ok(cannon, "back where it stood");
  assert.equal(cannon.sw.getX(), at.getX() + 2);
  assert.deepEqual([cannon.steel, cannon.granite, cannon.fired], [12, 3, true]);
  assert.ok(cannon.age >= 700 && cannon.age <= 701, `its age kept: ${cannon.age}`);
  assert.equal(p.getAttribute(Cannon.LOST_ATTRIBUTE) ?? null, null, "not lost to Nulodion");
  const age = cannon.age;
  Decay.detach({ player: p });
  Decay.tick(cannon);
  assert.equal(cannon.age, age, "no decay while away");
  assert.equal(p.getAttribute(Cannon.STATE_ATTRIBUTE).age, age, "its age saved at logout");
  cannon.player = p;
  Decay.tick(cannon);
  assert.equal(cannon.age, age + 1);
  Cannon.forget(cannon);

  const q = player(t, SINGLE);
  q.setAttribute(Cannon.STATE_ATTRIBUTE, { kind: "plain", x: at.getX() + 6, y: at.getY(), z: 0, stage: 4, steel: 12, granite: 0, fired: true });
  process.env.IDLE_WORLD = "0";
  try {
    Decay.reattach({ player: q });
  } finally {
    process.env.IDLE_WORLD = "1";
  }
  assert.equal(Cannon.cannonOf(q), null, "the normal world: lost");
  assert.deepEqual(q.getAttribute(Cannon.LOST_ATTRIBUTE), { kind: "plain", stage: 4, steel: 12, granite: 0 });
});

test("the autopilot fires, reloads and repairs the cannon by its fight, and picks it up when it leaves", (t) => {
  core.RegionManager.loadMapFiles?.(SINGLE[0], SINGLE[1]);
  const p = player(t, SINGLE);
  const at = p.getLocation();
  p.setAttribute(Cannon.STATE_ATTRIBUTE, { kind: "plain", x: at.getX() + 2, y: at.getY() + 2, z: 0, stage: 4, steel: 0, granite: 0, fired: true });
  Decay.reattach({ player: p });
  const cannon = Cannon.cannonOf(p);
  p.getInventory().add(new core.Item(STEEL, 100), false);
  const chicken = npcNamed("Chicken");
  const run = { kind: "combat", npcId: chicken, name: "Chicken", anchor: { x: at.getX(), y: at.getY(), z: 0 } };
  Autopilot.runs.set(p, { ...run, setup: new Map(), phase: "run", lastXpTick: 0, lastClick: 0, lastEat: 0 });
  const live = Autopilot.runs.get(p);
  Autopilot.fight(p, live);
  assert.equal(cannon.steel, 30, "loaded from the inventory");
  assert.equal(cannon.firing, true, "and firing");
  assert.equal(p.getInventory().getAmount(STEEL), 70);
  // Out of balls: reloaded.
  cannon.steel = 0;
  cannon.firing = false;
  live.cannonCheck = -100;
  Autopilot.fight(p, live);
  assert.equal(cannon.steel, 30);
  // Broken: repaired.
  Decay.breakDown(cannon);
  live.cannonCheck = -100;
  Autopilot.fight(p, live);
  assert.equal(cannon.broken, false, "repaired");
  assert.equal(cannon.age, 0);
  // The autopilot leaving the spot (the Boss log, out of food...): picked up, parts and balls back.
  PM.createApi("CannonAwayTest").emitCustomEvent("autopilot:stop", { player: p, why: null });
  assert.equal(Cannon.cannonOf(p), null, "picked up");
  for (const part of Cannon.KINDS.plain.parts) assert.ok(p.getInventory().contains(part));
  assert.ok(p.getInventory().getAmount(STEEL) >= 100 - 30 - 30 + 30, "its balls back");
});

test("a Slayer chain takes a standing cannon along and hands it back in the inventory", (t) => {
  const p = player(t);
  p.getInventory().add(new core.Item(STEEL, 20000), false);
  cannonHere(p, { steel: 20 });
  const result = Idle.payOut(p, slayerTask(p), 12 * HOUR);
  if ((result.slayer?.tasks?.length ?? 0) > 1) {
    assert.equal(p.getAttribute(Cannon.STATE_ATTRIBUTE) ?? null, null, "no cannon left standing");
    for (const part of Cannon.KINDS.plain.parts) assert.ok(held(p, part) >= 1, `part ${part} back`);
    assert.ok(result.notes.some((note) => /went along the Slayer chain/.test(note)), JSON.stringify(result.notes));
  }
});
