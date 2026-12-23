// Run after `yarn build`: node --test tests/idle-raid-runs.test.cjs
// Raid runs in the Idle World (custom): a raid alone at a tier (Entry, Normal, Hard), three random
// room bosses from the raid's pool then its final boss, a boon after each room, safe deaths that
// reset the room, and a chest whose unique chance is fixed by the tier
// (plugins/idleworld/RaidRuns.IdleWorld.js, plugins/minigames/cox/RaidRun.ChambersOfXeric.js).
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
const GearLock = require("../plugins/bossmastery/mastery/GearLock.BossMastery");
const Raid = require("../plugins/minigames/cox/RaidState.ChambersOfXeric");
const Layout = require("../plugins/minigames/cox/Layout.ChambersOfXeric");
const Monsters = require("../plugins/minigames/cox/Monsters.ChambersOfXeric");
const Shared = require("../plugins/minigames/cox/Shared.ChambersOfXeric");

const COX = "Chambers of Xeric";
const HOUR = 3_600_000;
const POOL = RaidRuns.DATA.raids[COX].pool.map((room) => room.key);
const [WHIP, NEITIZNOT, BANDOS_CHEST, BANDOS_TASSETS, AVERNIC, TORTURE, INFERNAL, PRIMORDIAL, BARROWS_GLOVES] = [4151, 10828, 11832, 11834, 22322, 19553, 21295, 13239, 7462];
const [SHARK, PRAYER_POTION] = [385, 2434];
let core;
before(async () => {
  await CachePipeline.initialize(path.resolve(__dirname, ".."));
  PM.loadFromDirectory(path.resolve(__dirname, "../plugins"));
  core = PM.getCoreApi();
  PM.emitServerStartup({});
});
after(() => PM.emitServerShutdown({}));

let next = 9300;
/** A maxed melee character in good gear by the Chambers' entrance, with prayer potions and sharks banked. */
/** A crossbow in the backpack: melee can't reach the Olm's head and right claw. */
function bow(p) {
  p.getInventory().add(new core.Item(9185, 1), false);
  p.getInventory().add(new core.Item(9144, 5000), false);
}
function player(t) {
  const ch = { kind: "test", remoteAddress: "127.0.0.1", isOpen: () => true, send: () => true, close() {}, onData() {}, onError() {}, onClose() {} };
  const p = new Player(new PlayerSession(ch));
  p.setIndex(next++); p.setUsername(`raidrun${next}`); p.setRegistered(true); p.setAttribute("bot-skip-persistence", true);
  p.setLocation(new core.Location(1234, 3566, 0));
  for (const skill of core.Skill.values()) p.getSkillManager().setMaxLevel(skill, 99).setCurrentLevel(skill, 99, true);
  const slots = { WEAPON_SLOT: WHIP, HEAD_SLOT: NEITIZNOT, BODY_SLOT: BANDOS_CHEST, LEG_SLOT: BANDOS_TASSETS, SHIELD_SLOT: AVERNIC, AMULET_SLOT: TORTURE, CAPE_SLOT: INFERNAL, FEET_SLOT: PRIMORDIAL, HANDS_SLOT: BARROWS_GLOVES };
  for (const [slot, id] of Object.entries(slots)) p.getEquipment().setItem(core.Equipment[slot], new core.Item(id, 1));
  core.BonusManager.update(p);
  // As equipping does in game: the whip's own styles (slash), not an unarmed punch's crush.
  WeaponInterfaceManager.assign(p);
  p.getBank(0).add(new core.Item(PRAYER_POTION, 2000), true);
  p.getBank(0).add(new core.Item(SHARK, 5000), true);
  p.setAttribute(GearLock.MIGRATED_ATTRIBUTE, true);
  Medals.migrate(p);
  const messages = [];
  p.sendMessage = (message) => messages.push(String(message));
  p.messages = messages;
  const notices = [];
  const sender = p.getPacketSender();
  const typed = sender.sendTypedMessage.bind(sender);
  sender.sendTypedMessage = (type, text) => { notices.push(String(text)); return typed(type, text); };
  p.notices = notices;
  t.after(() => {
    const raid = Raid.raidOf(p);
    if (raid) raid.destroy("test");
    RaidRuns._test.runs.delete(p);
    p.setRegistered(false);
  });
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
const room = (raid, key) => raid.rooms.find((entry) => entry.key === key && entry.record.gridX !== undefined);
/** Into a room, as through its passage: a tile near its middle. */
function walkInto(p, raid, entry) {
  const centre = raid.map.tile(entry.record.gridX * 32 + 16, entry.record.gridY * 32 + 16, entry.record.plane);
  p.setLocation(raid.map.landing(centre));
}
/** A run started at a tier, the raid built and begun. */
function startRun(t, tier = "Normal") {
  const tick = ticker(t);
  const p = player(t);
  const run = RaidRuns.start(p, COX, tier);
  assert.ok(run, p.messages.join("\n"));
  tick(p, 8);
  const raid = Raid.raidOf(p);
  assert.ok(raid, "in the run's raid");
  assert.equal(raid.stage, Raid.STAGE.STARTED, "the raid begins as the player lands");
  return { p, run, raid, tick };
}
/** Clears a room the way ::coxclear does, then lets the run notice. */
function clear(raid, entry, p, tick) {
  if (entry.devFinish) entry.devFinish(p);
  else { entry.cleanup(); entry.clearExit(); }
  tick(p, 1);
}

test("a run per tier: three different rooms from the pool, then the Great Olm, on one floor", (t) => {
  for (const tier of ["Entry", "Normal", "Hard"]) {
    const { p, run, raid } = startRun(t, tier);
    assert.equal(run.tier, tier);
    assert.equal(run.rooms.length, 3);
    assert.equal(new Set(run.rooms.map((entry) => entry.key)).size, 3, "three different rooms");
    for (const entry of run.rooms) assert.ok(POOL.includes(entry.key), entry.key);
    assert.equal(run.final.name, "Great Olm");
    assert.deepEqual(raid.layout.floors.length, 1);
    assert.deepEqual(raid.rooms.map((entry) => entry.key), ["RAID_START", ...run.rooms.map((entry) => entry.key), "FLOOR_END_DOWNSTAIRS", "OLM"]);
    assert.equal(raid.run.uniqueChance, RaidRuns.uniqueChance(COX, tier));
    assert.equal(raid.scale, 1, "solo");
    assert.ok(p.messages.some((m) => plain(m).includes(`${COX} run (${tier}):`) && plain(m).includes("then the Great Olm")), p.messages.join("\n"));
    assert.equal(RaidRuns.start(p, COX, tier), null, "one run at a time");
  }
});

test("the pool leaves the puzzles and Guardians out; any three rooms lay out on the run's floor", () => {
  assert.deepEqual(POOL.sort(), ["DARK_ALTAR_ROOM", "LIZARDMEN_SHAMAN", "MUTTADILES", "TEKTON", "VANGUARD", "VASA_NISTIRIO", "VESPULA"]);
  for (const key of ["ICE_DEMON", "CREATURE_KEEPER", "DEATHLY_ROOM", "CRAB_PUZZLE", "GUARDIANS"]) assert.ok(!POOL.includes(key), key);
  const layout = Layout.runLayout(["TEKTON", "VASA_NISTIRIO", "VESPULA"]);
  const size = Layout.sizeOf(layout);
  assert.ok(size.width <= 16 && size.height <= 8, JSON.stringify(size));
  const tiles = layout.floors[0].map((chunk) => `${chunk.x},${chunk.y}`);
  assert.equal(new Set(tiles).size, tiles.length, "no two rooms on one spot");
  assert.equal(layout.floors[0].at(-1).variant, 1, "the last floor's hole: down to the Olm");
  // Random draws: every pool room turns up, never twice in one run.
  const seen = new Set();
  for (let i = 0; i < 200; i++) {
    const rooms = RaidRuns._test.draw(RaidRuns.DATA.raids[COX].pool, 3);
    assert.equal(new Set(rooms).size, 3);
    for (const entry of rooms) seen.add(entry.key);
  }
  assert.equal(seen.size, POOL.length);
});

test("tiers scale the monsters: Entry 70% hitpoints and damage, Hard 130% and 125%", (t) => {
  const hitpoints = {};
  for (const tier of ["Entry", "Normal", "Hard"]) {
    const { raid } = startRun(t, tier);
    const npc = [...raid.rooms.flatMap((entry) => [...entry.npcs])].find((each) => Monsters.scale(each.getId(), raid.scaling) && !Monsters.ID.OLM_HEAD.has(each.getId()));
    assert.ok(npc, "a scaled room monster");
    const solo = Monsters.scale(npc.getId(), raid.scaling).hitpoints;
    hitpoints[tier] = npc.getMaxHitpoints() / solo;
    assert.equal(npc.getHitpoints(), npc.getMaxHitpoints());
  }
  assert.ok(Math.abs(hitpoints.Entry - 0.7) < 0.02 && hitpoints.Normal === 1 && Math.abs(hitpoints.Hard - 1.3) < 0.02, JSON.stringify(hitpoints));
  // Their hits on you.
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

test("walking into each room says which it is; clearing it offers three boons, one is kept and works", (t) => {
  const { p, run, raid, tick } = startRun(t);
  const first = room(raid, run.rooms[0].key);
  walkInto(p, raid, first);
  tick(p, 1);
  assert.ok(p.messages.some((m) => plain(m) === `Room 1/4: ${run.rooms[0].name}`), p.messages.join("\n"));
  assert.ok(raid.run.entered === 0 && raid.respawn.equals(p.getLocation()), "the room's start is the respawn");
  clear(raid, first, p, tick);
  tick(p, 2);
  assert.equal(run.choices?.length, 3, "three boons on offer");
  assert.equal(new Set(run.choices).size, 3);
  // Reckless Pact, if offered, else whichever: take Reckless Pact by forcing it onto the offer.
  run.choices = ["reckless-pact", ...run.choices.slice(1)];
  assert.equal(RaidRuns.takeBoon(p, "reckless-pact"), true);
  assert.equal(RaidRuns.takeBoon(p, "keen-eye"), false, "only from the offer, once");
  assert.ok(p.messages.some((m) => /Boon: Reckless Pact/.test(m)));
  // Its effect: +25% damage dealt, +25% taken (on top of the tier's 100%).
  const npc = { isNpc: () => true, getHitpoints: () => 200, getMaxHitpoints: () => 200 };
  let rolled = 40;
  const damage = { getDamage: () => rolled, setDamage: (value) => { rolled = value; } };
  RaidRuns._test.damageDealt({ attacker: p, target: npc, damage, accurate: true });
  assert.equal(rolled, 50);
  const hit = fakeHit(40, npc);
  RaidRuns._test.damageTaken({ player: p, hit });
  assert.equal(hit.getTotalDamage(), 50);
  p.messages.length = 0;
  RaidRuns._test.boonsCommand({ player: p });
  assert.match(plain(p.messages.at(-1)), /Chambers of Xeric run \(Normal\): Reckless Pact \(\+25% damage dealt, \+25% taken\)/);
  // The next room, and its boon offer: never one already kept. Second Breath restores a quarter as it starts.
  run.boons.push("second-breath");
  p.getSkillManager().setCurrentLevel(core.Skill.HITPOINTS, 50, true);
  const second = room(raid, run.rooms[1].key);
  walkInto(p, raid, second);
  tick(p, 1);
  assert.equal(p.getHitpoints(), 75, "Second Breath: 25 of 99");
  run.boons.pop();
  assert.ok(p.messages.some((m) => plain(m) === `Room 2/4: ${run.rooms[1].name}`), p.messages.join("\n"));
  clear(raid, second, p, tick);
  tick(p, 2);
  assert.ok(!run.choices.includes("reckless-pact"));
  // Keen Eye: +15% on the attack roll; Still Devotion: prayer drains at half.
  run.boons.push("keen-eye", "still-devotion");
  const roll = { attacker: p, target: npc, attackRoll: 1000 };
  RaidRuns._test.attackRoll(roll);
  assert.equal(roll.attackRoll, 1150);
  assert.equal(RaidRuns._test.prayerDrain(p, 12), 6);
});

test("a death in a room: back at its start, the room starts over (the dead come back, its objects and timers reset), the run goes on (Ember of Defiance saves one)", (t) => {
  const { p, run, raid, tick } = startRun(t);
  const first = room(raid, run.rooms[0].key);
  walkInto(p, raid, first);
  tick(p, 1);
  const start = p.getLocation().clone();
  const spawned = [...first.npcs].filter((npc) => npc.isRegistered());
  assert.ok(spawned.length, "the room has monsters");
  // One killed outright, the rest hurt; a loc dropped mid-fight; a timer of the room's still pending.
  const [killed, ...hurt] = spawned;
  first.removeNpc(killed);
  for (const npc of hurt) npc.setHitpoints(Math.max(1, Math.floor(npc.getMaxHitpoints() / 3)));
  const debris = new core.GameObject(30032, start.clone().add(1, 1), 10, 0, raid.map);
  core.ObjectManager.register(debris, true);
  let fired = false;
  Shared.later(first.raid, 5, () => { fired = true; });
  const exit = first.exitCrystal ?? null;
  p.setLocation(start.clone().add(2, 2));
  const items = p.getInventory().getAmount(SHARK);
  PM.emitPlayerDeath({ player: p });
  tick(p, 1);
  assert.ok(p.getLocation().equals(start), "back at the room's start");
  const fresh = room(raid, run.rooms[0].key);
  assert.notEqual(fresh, first, "the room is loaded afresh");
  assert.equal(raid.rooms.filter((entry) => entry === first).length, 0);
  for (const npc of spawned) assert.equal(npc.isRegistered(), false, "the old monsters are gone");
  const back = [...fresh.npcs].filter((npc) => npc.isRegistered());
  // As many as the room began with (a woken room may show them in another form).
  assert.equal(back.length, spawned.length, "every monster back, the killed one too");
  for (const npc of back) assert.equal(npc.getHitpoints(), npc.getMaxHitpoints(), `at full health (${fresh.key} ${npc.getId()})`);
  tick(p, 5);
  assert.equal(fired, false, "the old room's timers are cancelled");
  assert.ok(!core.World.getObjects().includes(debris), "what the fight left is cleared");
  if (exit) {
    const at = fresh.exitCrystal?.getLocation();
    assert.ok(at?.equals(exit.getLocation()), "the exit crystal is back");
    const crystals = core.World.getObjects().filter((object) => object.getPrivateArea?.() === raid.map && object.getLocation().equals(at) && object.getType() === 10);
    assert.equal(crystals.length, 1, "once");
  }
  assert.equal(Raid.unwrap(fresh.raid), raid, "the fresh room's handle is on the same raid");
  assert.equal(Raid.raidOf(p), raid, "still in the run");
  assert.ok(RaidRuns.runOf(p) && !RaidRuns.runOf(p).finished, "the run goes on");
  assert.equal(p.getInventory().getAmount(SHARK), items);
  assert.ok(p.messages.some((m) => /wake at the start of/.test(m)));
  // The room works on: its tick runs with the fresh state.
  walkInto(p, raid, fresh);
  tick(p, 3);
  // Ember of Defiance: the first death after it is survived at 1 HP.
  run.boons.push("ember-of-defiance");
  const first1 = { player: p, preventDeath: false };
  RaidRuns._test.cheatDeath(first1);
  assert.equal(first1.preventDeath, true);
  assert.equal(p.getHitpoints(), 1);
  const second = { player: p, preventDeath: false };
  RaidRuns._test.cheatDeath(second);
  assert.equal(second.preventDeath, false, "once a run");
});

/** A run whose rooms are Tekton, Vasa Nistirio and the Vanguards (the pool's first three). */
function fixedRun(t, tier) {
  const tick = ticker(t);
  const p = player(t);
  const run = RaidRuns.start(p, COX, tier, () => 0);
  assert.ok(run, p.messages.join("\n"));
  assert.deepEqual(run.rooms.map((entry) => entry.key), ["TEKTON", "VASA_NISTIRIO", "VANGUARD"]);
  tick(p, 8);
  const raid = Raid.raidOf(p);
  assert.equal(raid.stage, Raid.STAGE.STARTED);
  return { p, run, raid, tick };
}

/** The Olm risen with the player in its chamber; ticks until its first attack has set its rotation's wait. */
function riseOlm(p, raid, tick) {
  p.setLocation(raid.map.olmCentre.clone());
  tick(p, 1);
  raid.olmRoom.rise();
  tick(p, 8);
  assert.ok(raid.olmRoom.head?.isRegistered(), "the Olm is up");
  return raid.olmRoom;
}

test("dying to the Great Olm restarts its fight: its parts and locs gone, risen again from scratch", (t) => {
  const { p, raid, tick } = fixedRun(t, "Normal");
  const olm = riseOlm(p, raid, tick);
  const parts = [olm.head, olm.leftClaw, olm.rightClaw];
  const placed = Object.values(olm.objects);
  olm.phase = 2;
  PM.emitPlayerDeath({ player: p });
  tick(p, 2);
  const fresh = raid.olmRoom;
  assert.notEqual(fresh, olm, "a fresh Olm");
  assert.equal(fresh.risen, false, "not risen");
  assert.equal(fresh.phase, 1, "from the first phase");
  for (const npc of parts) assert.equal(npc.isRegistered(), false, "its parts are gone");
  for (const object of placed) assert.ok(!core.World.getObjects().includes(object), "its risen locs are gone");
  assert.equal(raid.roomAt(raid.map.olmCentre), fresh);
  // And it rises again as at the start.
  const again = riseOlm(p, raid, tick);
  assert.equal(again, fresh);
  assert.ok(RaidRuns.runOf(p) && !RaidRuns.runOf(p).finished, "the run goes on");
});

test("tiers tune the rooms' timings: Entry slower warnings and cooldowns, Hard a quicker Olm, Tekton and Vasa", (t) => {
  const expect = {
    Entry: { olmStep: 6, phaseOneIn: 3, sphereOneIn: 20, burst: 8, tektonFirst: 14, tektonAfter: 24, sparks: 6, crystal: [99, 101], siphon: 3 },
    Normal: { olmStep: 4, phaseOneIn: 3, sphereOneIn: 20, burst: 5, tektonFirst: 9, tektonAfter: 16, sparks: 4, crystal: [66, 67], siphon: 2 },
    Hard: { olmStep: 3, phaseOneIn: 2, sphereOneIn: 12, burst: 5, tektonFirst: 6, tektonAfter: 11, sparks: 3, crystal: [50, 50], siphon: 2 },
  };
  for (const [tier, want] of Object.entries(expect)) {
    const { p, raid, tick } = fixedRun(t, tier);
    const tekton = room(raid, "TEKTON");
    const vasa = room(raid, "VASA_NISTIRIO");
    // Read through a room's own handle on the raid, as the rooms do.
    assert.equal(Shared.tuned(tekton.raid, "tektonSparkTicks", 4), want.sparks, tier);
    assert.equal(Shared.tuned(vasa.raid, "vasaSiphonTicks", 2), want.siphon, tier);
    assert.equal(Shared.tuned(raid.olmRoom.raid, "olmPhaseAttackOneIn", 3), want.phaseOneIn, tier);
    assert.equal(Shared.tuned(raid.olmRoom.raid, "olmSphereOneIn", 20), want.sphereOneIn, tier);
    tekton.plant();
    assert.equal(tekton.swingLimit, want.tektonFirst, `${tier}: Tekton's swings before the anvil`);
    tekton.repaired = true;
    tekton.plant();
    assert.equal(tekton.swingLimit, want.tektonAfter, `${tier}: after a repair`);
    vasa.timer = undefined;
    vasa.chooseCrystal();
    assert.ok(vasa.timer >= want.crystal[0] && vasa.timer <= want.crystal[1], `${tier}: Vasa's crystal timer ${vasa.timer}`);
    const olm = riseOlm(p, raid, tick);
    olm.crystalBurst();
    assert.equal([...olm.clusters.values()][0]?.ticks, want.burst, `${tier}: Crystal Burst's warning`);
    olm.attackWait = 1;
    olm.transitioning = false;
    tick(p, 1);
    assert.equal(olm.attackWait, want.olmStep, `${tier}: the Olm's rotation step`);
    assert.equal(raid.challenge, false, `${tier}: never a Challenge Mode raid`);
  }
});

test("leaving ends the run and its boons", (t) => {
  const { p, run, raid, tick } = startRun(t);
  run.boons.push("keen-eye");
  raid.leave(p);
  tick(p, 3);
  assert.equal(RaidRuns.runOf(p), null);
  const roll = { attacker: p, target: { isNpc: () => true }, attackRoll: 1000 };
  RaidRuns._test.attackRoll(roll);
  assert.equal(roll.attackRoll, 1000, "no boon outside a run");
});

test("a completed run: the purple chance said, the raid's kill count, CoX gear and idling unlocked, best tier and time, the medal", (t) => {
  const { p, run, raid, tick } = startRun(t, "Hard");
  assert.equal(GearLock.isBeaten(p, COX), false);
  assert.equal(ask("boss-trial:status", { player: p, boss: COX, unlocked: true }).unlocked, false, "CoX idling starts locked");
  const before = count(p, COX);
  for (const entry of run.rooms) {
    const at = room(raid, entry.key);
    walkInto(p, raid, at);
    tick(p, 1);
    clear(raid, at, p, tick);
    tick(p, 2);
    if (run.choices) RaidRuns.takeBoon(p, run.choices[0]);
  }
  assert.equal(run.boons.length, 3, "a boon after each room boss");
  p.setLocation(raid.map.olmTile(3232, 5740));
  tick(p, 1);
  assert.ok(p.messages.some((m) => plain(m) === "Room 4/4: Great Olm"));
  const completions = spy(t, "raid-runs:completed");
  raid.olmRoom.devFinish();
  tick(p, 5);
  assert.equal(raid.completed, true);
  assert.ok(p.notices.some((m) => plain(m) === "Purple chance: 1 in 15 (Hard run)."), p.notices.join("\n"));
  assert.equal(count(p, COX), before + 1, "the Boss log's kill count");
  assert.equal(Number(p.getAttribute(Shared.ATTR.KILLS)), 1, "a completion of the raid");
  assert.equal(GearLock.isBeaten(p, COX), true, "CoX gear can be worn");
  assert.equal(ask("boss-trial:status", { player: p, boss: COX, unlocked: null }).unlocked, true, "CoX can be idled");
  const record = RaidRuns.recordOf(p, COX);
  assert.equal(record.tier, "Hard");
  assert.equal(record.ms, raid.duration * 600);
  assert.equal(completions.length, 1);
  assert.equal(Medals.bestOf(p, COX), record.ms, "timed for the medals");
  assert.ok(raid.rewards?.get(p.getUsername())?.length > 0, "the chest has loot");
  // A worse later run keeps the best tier.
  RaidRuns._test.runs.set(p, { raid: COX, tier: "Entry", boons: [], finished: false, rooms: run.rooms, final: run.final, tierSettings: {} });
  PM.emitCustomEvent("raid-runs:completed", { player: p, raid: COX, ms: record.ms + 60_000 });
  assert.deepEqual(RaidRuns.recordOf(p, COX), record);
  assert.equal(raid.devAssisted, true, "no Combat Achievements for a run");
});

test("unique chances: base 1 in 30; active Entry x1, Normal x1.5, Hard x2; idle by the best tier Entry x0.7, Normal x1, Hard x1.3", () => {
  assert.equal(RaidRuns.DATA.raids[COX].baseUniqueChance, 30);
  assert.deepEqual(["Entry", "Normal", "Hard"].map((tier) => RaidRuns.uniqueChance(COX, tier)), [30, 20, 15]);
  assert.deepEqual(["Entry", "Normal", "Hard"].map((tier) => RaidRuns.uniqueChance(COX, tier, true)), [42.9, 30, 23.1]);
});

test("the chest rolls a run's unique at its chance: 1 in 1 always purple", (t) => {
  const { p, run, raid, tick } = startRun(t);
  raid.run.uniqueChance = 1;
  p.setLocation(raid.map.olmTile(3232, 5740));
  raid.olmRoom.devFinish();
  tick(p, 5);
  const loot = raid.rewards.get(p.getUsername()).map((entry) => entry.id);
  const Rewards = require("../plugins/minigames/cox/Rewards.ChambersOfXeric");
  assert.ok(loot.some((id) => Rewards.UNIQUES.some((entry) => entry.id === id)), JSON.stringify(loot));
  assert.equal(run.finished, true);
});

test("idling CoX: one idle kill is a run, three average pool rooms and the Olm, plus a walk to each room, at the medal speed", (t) => {
  const p = player(t);
  bow(p);
  const set = BossAway.setOf(COX);
  assert.ok(set, "CoX is a set boss in the Idle World");
  const raid = RaidRuns.DATA.raids[COX];
  assert.equal(set.members.length, raid.pool.reduce((sum, entry) => sum + entry.npcs.length, 0) + raid.final.npcs.length);
  const tekton = set.members.find((member) => member.npcId === 7540);
  assert.ok(Math.abs(tekton.weight - 3 / 7) < 1e-9, "a pool room is fought 3 runs in 7");
  assert.equal(BossLog.idleNpcOf(COX), set.npcId);
  const whip = player(t);
  assert.match(BossAway.plan(whip, set.npcId).reason, /can't hurt Great Olm.* Melee can't reach/, "a whip alone can't finish it");
  // Unlocked by a completion.
  p.setAttribute(Shared.ATTR.KILLS, 1);
  PM.emitCustomEvent("combat-achievements:kill", { player: p, monster: COX, count: 1 });
  const plan = BossAway.plan(p, set.npcId);
  assert.equal(plan.canIdle, true, plan.reason);
  const { fight } = plan;
  assert.equal(fight.set, true);
  const fights = fight.members.reduce((sum, member) => sum + member.fightTicks, 0);
  assert.ok(Math.abs(fight.fightTicks - fights) < 1e-6);
  assert.ok(fight.ticksPerKill >= fights + (4 * 30) / 0.6, "a walk into each room");
  // The fights are the raid's solo scaling: Tekton's 300 hitpoints at 126 combat, not his cache 10.
  const tektonFight = fight.members.find((member) => member.npcId === 7540);
  assert.ok(tektonFight.fightTicks / tekton.weight > 20, `Tekton lasts ${tektonFight.fightTicks / tekton.weight} ticks`);
  // A maxed whip, with a crossbow for what melee can't reach.
  assert.deepEqual([fight.speed.medal, fight.speed.percent], [null, 60], "no medal: 60%");
  assert.ok(fight.killsPerHour > 0.6 && fight.killsPerHour < 1.2, `${fight.killsPerHour} runs an hour with no medal`);
  const silver = fight.killsPerHour / 0.6;
  assert.ok(silver > 1 && silver < 2, `${silver} runs an hour at silver`);
  const times = Medals.timesOf(COX);
  assert.deepEqual([times.bronze, times.silver, times.gold], [22 * 60_000, 16 * 60_000, 12 * 60_000]);
  PM.emitCustomEvent("idle-medals:run-timed", { player: p, boss: COX, ms: 11 * 60_000 });
  assert.equal(Medals.medalOf(p, COX), "gold");
  const gold = BossAway.estimate(p, set.npcId);
  assert.ok(Math.abs(gold.killsPerHour - (fight.killsPerHour / 0.6) * 1.2) < 1e-9);
  assert.ok(plan.perHour.some((entry) => /Prayer potion/.test(entry.label)), JSON.stringify(plan.perHour));
});

test("an away CoX run: a chest each at the best tier's idle chance, counted as completions in the kill count and collection log", (t) => {
  const p = player(t);
  bow(p);
  p.setAttribute(Shared.ATTR.KILLS, 1);
  PM.emitCustomEvent("combat-achievements:kill", { player: p, monster: COX, count: 1 });
  p.setAttribute(RaidRuns.RECORDS_ATTRIBUTE, { [COX]: { tier: "Hard", ms: 900_000 } });
  const chests = spy(t, "raid-runs:away-chest");
  const set = BossAway.setOf(COX);
  const task = { logoutAt: Date.now() - 6 * HOUR, span: HOUR, xp: { Strength: 1 }, items: {}, activity: "fighting Chambers of Xeric", kills: 1, taskKills: 0, damageTaken: 0, killed: {}, tokens: {}, boss: { npcId: set.npcId, boss: COX } };
  const result = Idle._test.payOut(p, task, 6 * HOUR);
  assert.ok(result.kills > 0, result.stopped ?? "no runs");
  assert.equal(chests.length, 1);
  assert.ok(Math.abs(chests[0].uniqueChance - 30 / 1.3) < 0.1, `${chests[0].uniqueChance}`);
  assert.equal(chests[0].runs, result.kills);
  assert.equal(Number(p.getAttribute(Shared.ATTR.KILLS)), 1 + result.kills, "completions");
  assert.equal(count(p, COX), 1 + result.kills, "the Boss log's count");
  assert.ok(result.made.size > 0, "loot banked");
  const log = ask("collection-log:category-count", { player: p, category: COX, count: 0 });
  assert.equal(log.extraCounts?.[0], 1 + result.kills, "the collection log's completions");
  // Away runs set no best tier or medal.
  assert.deepEqual(RaidRuns.recordOf(p, COX), { tier: "Hard", ms: 900_000 });
  assert.equal(Medals.bestOf(p, COX), null);
  // An away chest at a sure chance is a unique.
  const loot = new Map();
  PM.emitCustomEvent("raid-runs:away-chest", { player: p, raid: COX, runs: 1, uniqueChance: 1, points: 20000, loot });
  const Rewards = require("../plugins/minigames/cox/Rewards.ChambersOfXeric");
  assert.ok([...loot.keys()].some((id) => Rewards.UNIQUES.some((entry) => entry.id === id)));
});

test("the Boss log: CoX shows the best run, the idle purple chance, and Idle starts an away run by the entrance", (t) => {
  const p = player(t);
  bow(p);
  p.setAttribute(Shared.ATTR.KILLS, 1);
  PM.emitCustomEvent("combat-achievements:kill", { player: p, monster: COX, count: 1 });
  p.setAttribute(RaidRuns.RECORDS_ATTRIBUTE, { [COX]: { tier: "Normal", ms: 15 * 60_000 } });
  const boss = BossLog.BOSSES.find((entry) => entry.name === COX);
  const panel = BossLog.panelOf(p, boss);
  const text = plain(panel.description);
  assert.match(text, /Best run: Normal 15:00\. Idle purple chance: 1 in 30 \(Normal\)/);
  const locked = player(t);
  assert.match(plain(BossLog.panelOf(locked, boss).description), /Best run: none\. Purple 1\/30, 1\/20, 1\/15/);
  assert.equal(panel.plan?.canIdle, true, panel.plan?.reason);
  // Unlocked, with its plan and the run's lines, the details still fit a phone upright without scrolling.
  const { layoutView, gearOf, open, click, C, uid } = BossLog._test;
  const Loot = require("../plugins/bossmastery/mastery/Loot.BossMastery");
  const strings = new Map();
  const sender = p.getPacketSender();
  const sendString = sender.sendString.bind(sender);
  sender.sendString = (value, target) => { strings.set(target, String(value)); return sendString(value, target); };
  const phone = BossLog.layoutFor(512, 524).view;
  layoutView(p, phone, { panel, loot: Loot.lootOf({ core, emitCustomEvent: (name, payload) => PM.emitCustomEvent(name, payload) }, COX, BossLog.npcOf(COX)), gear: gearOf(p, COX) });
  assert.ok(Number(strings.get(uid(C.CONTENT_HEIGHT))) <= phone.height, `${strings.get(uid(C.CONTENT_HEIGHT))} > ${phone.height}`);
  open({ player: p, boss: COX });
  const fightBoss = spy(t, "autopilot:fight-boss");
  const startBoss = spy(t, "idle:start-boss");
  const teleports = spy(t, "teleports:to-boss");
  click({ player: p, buttonId: uid(C.IDLE), opId: 1 });
  assert.equal(fightBoss.length, 0, "no autopilot needed");
  assert.equal(teleports[0]?.boss, COX);
  assert.deepEqual([startBoss[0]?.npcId, startBoss[0]?.boss], [BossAway.setOf(COX).npcId, COX]);
  const task = Idle._test.leavingTask(p);
  assert.deepEqual(task?.boss, { npcId: BossAway.setOf(COX).npcId, boss: COX }, "safe to leave at once");
  // Teleport asks for the tier.
  assert.deepEqual(require("../plugins/bossmastery/mastery/Data.BossMastery").DATA.enter[COX], { event: "raid-runs:setup-cox" });
});

test("outside the Idle World CoX is unchanged: no runs, no set, the normal layouts", (t) => {
  process.env.IDLE_WORLD = "0";
  try {
    const p = player(t);
    assert.equal(RaidRuns.start(p, COX, "Normal"), null);
    const request = { player: p, raid: COX, tier: "Normal", tierSettings: { hp: 1 }, rooms: [{ key: "TEKTON" }], started: false };
    PM.emitCustomEvent("raid-runs:start", request);
    assert.equal(request.started, false);
    assert.equal(Raid.raidOf(p), null);
    assert.equal(BossAway.setOf(COX), null);
    const layout = Layout.forPool(Shared.LAYOUT_POOL.SMALL, false);
    assert.equal(layout.floors.length, 2, "a normal raid's two floors");
    assert.equal(layout.run, undefined);
  } finally {
    process.env.IDLE_WORLD = "1";
  }
});
