// Run after `yarn build`: node --test tests/idle-squad.test.cjs
// The Idle World's Squad (plugins/squad): who joins and when, levels, what each level opens, the
// signature moves, kills an hour with them, and the fights they stay out of (first kills, medals).
const assert = require("node:assert/strict");
const { before, after, test } = require("node:test");
const at = require("./helpers/idle-squad.cjs");

const { player, beat, medal, companion, bank, GRAARDOR, BOSS } = at;
const KEYS = ["brannock", "merewen", "tazhir"];
const BOW = { WEAPON_SLOT: 11235, AMMUNITION_SLOT: 11212, BODY_SLOT: 2503, LEG_SLOT: 2497 }; // dark bow, dragon arrows
const STAFF = { WEAPON_SLOT: 1381, BODY_SLOT: 4091, LEG_SLOT: 4093 }; // staff of air, mystic robes
let core;
let Roster;
let Fight;
let BossAway;
let Medals;
before(async () => {
  await at.start();
  ({ core, Roster, Fight, BossAway, Medals } = at);
});
after(at.stop);
const near = (actual, wanted, part, words) => assert.ok(Math.abs(actual - wanted) <= wanted * part, `${words}: ${actual}, not about ${wanted}`);
const ready = (t, options) => { const p = player(t, options); beat(p, BOSS); medal(p, BOSS, "silver"); return p; };
const rate = (p, options) => BossAway.estimate(p, GRAARDOR, options).killsPerHour;

test("a companion joins for a first tier II boss, a tier III boss that isn't a raid, and a raid", (t) => {
  const p = player(t);
  assert.equal(Roster.picks(p), 0);
  assert.equal(Roster.recruit(p, "merewen"), null, "nobody yet");
  beat(p, "Obor");
  assert.equal(Roster.picks(p), 0, "a tier I boss is not enough");
  beat(p, BOSS);
  beat(p, "Commander Zilyana");
  assert.equal(Roster.picks(p), 1, "one for tier II, however many are beaten");
  assert.equal(Roster.recruit(p, "merewen").name, "Merewen");
  assert.equal(Roster.recruit(p, "brannock"), null, "one a step");
  beat(p, "Theatre of Blood");
  assert.equal(Roster.picks(p), 1, "a raid is its own step, not the tier III one");
  beat(p, "Nex");
  assert.equal(Roster.picks(p), 2);
  assert.ok(Roster.recruit(p, "tazhir") && Roster.recruit(p, "brannock"));
  assert.equal(Roster.picks(p), 0);
  assert.deepEqual(Roster.membersOf(p).map(({ key }) => key), ["merewen", "tazhir", "brannock"], "in the order picked");
});

test("any raid difficulty is a raid; old kills count, trial kills don't", (t) => {
  const p = player(t);
  beat(p, "EM: Tombs of Amascut");
  assert.deepEqual(Roster.steps(p).filter(({ done }) => done).map(({ key }) => key), ["tier2", "raid"], "an entry raid is on the Boss log's tier II");
  const old = player(t);
  // An account from before gear locks: its kill counts are read once.
  at.PM.emitCustomEvent("combat-achievements:kill", { player: old, monster: BOSS, count: 3 });
  assert.equal(Roster.picks(old), 1);
  const trial = player(t);
  const { trials } = require("../plugins/idleworld/Trial.IdleWorld")._test;
  trials.set(trial, { boss: BOSS });
  t.after(() => trials.delete(trial));
  at.PM.emitCustomEvent("combat-achievements:kill-added", { player: trial, monster: BOSS, previous: 0, total: 1, idle: false });
  assert.equal(Roster.picks(trial), 0);
});

test("names can be changed, within reason", (t) => {
  const p = ready(t);
  const member = companion(p, "brannock", 1);
  assert.equal(Roster.rename(p, "brannock", "  old <col=1>bob!  "), "Old col1bob");
  assert.equal(member.name, "Old col1bob");
  assert.equal(Roster.rename(p, "brannock", "?"), null);
  assert.ok(Roster.rename(p, "brannock", "A very long name indeed").length <= 12);
});

test("99 takes about 300 hours of bossing together: 17 to 70, 46 to 80, 123 to 90; trips give half", (t) => {
  const p = ready(t);
  for (const boss of [BOSS, "Vorkath", "Zulrah", "Chambers of Xeric"]) {
    const npcId = at.Trips.npcOf(boss);
    const hours = (level) => ((Roster.xpFor(level) / Roster.xpPerKill(boss, npcId)) * Roster.parSeconds(boss, npcId)) / 3600;
    for (const [level, wanted] of [[70, 17], [80, 46], [90, 123], [99, 300]]) near(hours(level), wanted, 0.02, `${boss} to ${level}`);
  }
  const member = companion(p, "brannock", 1);
  Roster.addXp(p, member, Roster.xpFor(20));
  assert.equal(Roster.levelOf(member), 20);
  assert.ok(p.said.some((line) => /level 20/.test(line)) && p.said.some((line) => /Looter/.test(line)));
  Roster.addXp(p, member, 1e12);
  assert.equal(Roster.levelOf(member), 99);
});

test("kills an hour at General Graardor, by who is there", (t) => {
  // Boosted to the table's own starting point (15.3 an hour alone): the rest has to follow from it.
  const loot = Roster.DATA.loot.level;
  Roster.DATA.loot.level = 100; // the table has no Looter
  t.after(() => { Roster.DATA.loot.level = loot; });
  const with_ = (...levels) => {
    const p = ready(t);
    for (const skill of ["ATTACK", "STRENGTH"]) p.getSkillManager().setCurrentLevel(core.Skill[skill], 103, true);
    levels.forEach((level, index) => companion(p, KEYS[index], level));
    return rate(p);
  };
  const table = [[[], 15.3], [[1], 16.8], [[40], 18], [[99], 20], [[99, 99, 99], 24]];
  for (const [levels, wanted] of table) near(with_(...levels), wanted, 0.03, `with ${levels.join(", ") || "nobody"}`);
  const p = ready(t);
  bank(p, 2434, 2000);
  bank(p, 385, 5000);
  const trip = (level) => at.Trips.plan(p, companion(p, KEYS[0], level), BOSS).fight.killsPerHour;
  near(trip(70), 7, 0.1, "own trip at 70");
  near(trip(99), 12, 0.1, "own trip at 99");
});

test("Looter saves 10 seconds a kill once, never more than there is", (t) => {
  const p = ready(t);
  const [low, high] = [19, 20].map((level) => { Roster.stateOf(p).members = []; companion(p, KEYS[0], level); return BossAway.estimate(p, GRAARDOR); });
  near((low.ticksPerKill - low.fightTicks) - (high.ticksPerKill - high.fightTicks), 10 / 0.6, 0.001, "ticks saved");
  Roster.stateOf(p).members = [];
  for (const key of KEYS) companion(p, key, 90);
  const three = BossAway.estimate(p, GRAARDOR);
  near(three.ticksPerKill - three.fightTicks, high.ticksPerKill - high.fightTicks, 0.001, "three Looters save no more");
  const all = BossAway.estimate(p, GRAARDOR, { team: { fight: () => null, lootTicks: 1e6 } });
  assert.equal(all.ticksPerKill, all.fightTicks);
});

test("two at 60, three at 90: one too many swaps, and one on a trip is not there", (t) => {
  const p = ready(t);
  const [a, b, c] = [59, 60, 90].map((level, index) => companion(p, KEYS[index], level, at.MELEE, { beside: false }));
  const beside = () => Roster.besideOf(p).map(({ key }) => key);
  assert.equal(Roster.setBeside(p, a.key, true), null);
  assert.match(Roster.setBeside(p, b.key, true), /60/);
  assert.deepEqual(beside(), ["merewen"], "59 and 60: the new one takes the place");
  assert.equal(Roster.setBeside(p, c.key, true), null);
  assert.deepEqual(beside(), ["merewen", "tazhir"]);
  a.xp = Roster.xpFor(90);
  assert.match(Roster.setBeside(p, a.key, true), /90/, "60, 90, 90 is still a duo");
  assert.equal(beside().length, 2);
  b.xp = Roster.xpFor(90);
  for (const member of [a, b, c]) Roster.setBeside(p, member.key, true);
  assert.equal(beside().length, 3);
  a.trip = { boss: BOSS };
  assert.deepEqual(beside(), ["merewen", "tazhir"]);
  b.worn = {};
  assert.deepEqual(beside(), ["tazhir"], "no weapon, no fight");
});

test("signature moves open at 40 and grow at 80; the best one for the boss is used, one a fight", (t) => {
  assert.equal(Fight.moveOf(39, "melee"), null);
  assert.deepEqual([40, 80].map((level) => Fight.moveOf(level, "melee").defence), [0.1, 0.2]);
  assert.deepEqual([40, 80].map((level) => Fight.moveOf(level, "magic").hits), [0.07, 0.15]);
  assert.deepEqual([40, 80].map((level) => Fight.moveOf(level, "ranged").everyTicks), [100, 50]);
  const p = ready(t);
  bank(p, 11212, 100_000);
  for (const [name, amount] of [["AIR_RUNE", 1e6], ["FIRE_RUNE", 1e6], ["DEATH_RUNE", 1e6], ["CHAOS_RUNE", 1e6], ["BLOOD_RUNE", 1e6]]) bank(p, core.ItemIdentifiers[name], amount);
  const moves = {};
  for (const [name, gear] of Object.entries({ melee: at.MELEE, ranged: BOW, magic: STAFF })) {
    Roster.stateOf(p).members = [];
    companion(p, KEYS[0], 80, gear);
    const fight = BossAway.estimate(p, GRAARDOR);
    assert.equal(fight.squad.parts[0].loadout.style, name);
    moves[name] = fight.squad.move.kind;
  }
  assert.deepEqual(moves, { melee: "sunder", ranged: "pierce", magic: "hex" });
  // All three there: whichever kills fastest, and it's no slower than any other one would be.
  Roster.stateOf(p).members = [];
  [at.MELEE, BOW, STAFF].forEach((gear, index) => companion(p, KEYS[index], 90, gear));
  const best = BossAway.estimate(p, GRAARDOR);
  const { moves: numbers } = Roster.DATA;
  const only = ["melee", "ranged", "magic"].map((style) => {
    const kept = { melee: numbers.melee, ranged: numbers.ranged, magic: numbers.magic };
    for (const other of Object.keys(kept)) if (other !== style) numbers[other] = null;
    try { const fight = BossAway.estimate(p, GRAARDOR); return { ticks: fight.fightTicks, kind: fight.squad.move?.kind }; } finally { Object.assign(numbers, kept); }
  });
  const fastest = only.reduce((a, b) => (b.ticks < a.ticks ? b : a));
  assert.equal(best.squad.move.kind, fastest.kind);
  assert.equal(best.fightTicks, fastest.ticks, "the moves don't add up");
});

test("Pierce takes a part of what's left, at most 20", () => {
  const move = { kind: "pierce", share: 0.05, max: 20, everyTicks: 100 };
  assert.deepEqual(Fight.lasting(200, 1, null), { ticks: 200, pierced: 0 });
  // 200: 10 taken, 100 dealt, 90 left: 4 taken, 86 to go.
  assert.deepEqual(Fight.lasting(200, 1, move), { ticks: 186, pierced: 14 });
  assert.equal(Fight.lasting(1000, 100, move).pierced, 20);
  assert.ok(Fight.lasting(100_000, 0.0001, move).ticks > 0, "ends whatever the numbers");
});

test("damage is split: your XP is for your part, and Sunder helps more than its share", (t) => {
  const p = ready(t);
  const alone = BossAway.estimate(p, GRAARDOR);
  companion(p, KEYS[0], 80);
  const fight = BossAway.estimate(p, GRAARDOR);
  const [part] = fight.squad.parts;
  const hitpoints = core.NpcDefinition.forId(GRAARDOR).getHitpoints();
  near(fight.xpPerKill.Attack / alone.xpPerKill.Attack, 1 - part.damage / hitpoints, 0.001, "XP by damage");
  assert.ok(fight.damagePerKill < alone.damagePerKill, "a shorter fight hurts less");
  assert.equal(rate(p, { team: null }), alone.killsPerHour, "asked without them");
});

test("a raid run and Barrows are worked out monster by monster", (t) => {
  const p = ready(t);
  for (const boss of ["Barrows", "Chambers of Xeric"]) {
    beat(p, boss);
    medal(p, boss, "silver");
    const npcId = at.Trips.npcOf(boss);
    Roster.stateOf(p).members = [];
    const alone = BossAway.estimate(p, npcId);
    companion(p, KEYS[0], 90);
    const fight = BossAway.estimate(p, npcId);
    assert.ok(alone.killsPerHour > 0 && fight.killsPerHour > alone.killsPerHour, boss);
    assert.ok(fight.squad.parts.length === 1 && fight.squad.parts[0].damage > 0, boss);
  }
});

test("nobody joins at a boss you haven't beaten, or on a Slayer task", (t) => {
  const p = player(t);
  companion(p, KEYS[0], 99);
  assert.equal(BossAway.estimate(p, GRAARDOR).squad, null);
  beat(p, BOSS);
  assert.ok(BossAway.estimate(p, GRAARDOR).squad);
  const Slayer = require("../plugins/idleworld/SlayerAway.IdleWorld");
  const before_ = Slayer.estimate(p, GRAARDOR).killsPerHour;
  Roster.stateOf(p).members = [];
  assert.equal(Slayer.estimate(p, GRAARDOR).killsPerHour, before_);
});

const emit = (name, event) => { at.PM.emitCustomEvent(name, event); return event; };
const start = (p, boss = BOSS) => emit("boss-mastery:fight-start", { player: p, monster: boss, npc: null, trial: false });
const helping = (p, boss = BOSS) => emit("squad:helping", { player: p, boss, start: false, helping: false }).helping;
const timed = (p, ms, boss = BOSS) => emit("boss-mastery:fight-timed", { player: p, monster: boss, ms, trial: false, previous: null });

test("the first kill and medal kills are fought alone; a kill with the squad never earns a medal", (t) => {
  const p = player(t);
  companion(p, KEYS[0], 50);
  start(p);
  assert.equal(helping(p), false);
  assert.ok(p.said.some((line) => /once you've beaten it/.test(line)), "says why");
  beat(p, BOSS);
  p.said.length = 0;
  start(p);
  assert.equal(helping(p), false, "Fight alone is on until gold");
  assert.ok(p.said.some((line) => /You fight alone.*medal/.test(line)));
  timed(p, Medals.timesOf(BOSS).bronze);
  assert.equal(Medals.medalOf(p, BOSS), "bronze", "alone, it counts");
  Roster.stateOf(p).alone = false;
  p.said.length = 0;
  start(p);
  assert.equal(helping(p), true);
  assert.ok(p.said.some((line) => /beside you.*can't earn a medal/.test(line)));
  Roster.stateOf(p).alone = true; // too late for this fight
  Roster.setBeside(p, KEYS[0], false);
  timed(p, Medals.timesOf(BOSS).gold);
  assert.equal(Medals.medalOf(p, BOSS), "bronze", "helped: no medal");
  start(p);
  timed(p, Medals.timesOf(BOSS).gold);
  assert.equal(Medals.medalOf(p, BOSS), "gold");
  Roster.setBeside(p, KEYS[0], true);
  start(p);
  assert.equal(helping(p), true, "nothing left to win: they join though Fight alone is on");
});

test("the autopilot brings the squad whatever the switch says", (t) => {
  const p = ready(t);
  companion(p, KEYS[0], 50);
  const { runs } = require("../plugins/idleworld/Autopilot.IdleWorld")._test;
  runs.set(p, { kind: "boss", name: BOSS });
  t.after(() => runs.delete(p));
  assert.equal(Fight.aloneFor(p, BOSS), null);
  runs.delete(p);
  assert.equal(Fight.aloneFor(p, BOSS), "medal");
});

test("a raid run is one fight, settled at its first room; its best time is only your own", (t) => {
  const p = ready(t);
  const raid = "Theatre of Blood";
  beat(p, raid);
  companion(p, KEYS[0], 50);
  Roster.stateOf(p).alone = false;
  const Runs = require("../plugins/idleworld/RaidRuns.IdleWorld");
  Runs._test.runs.set(p, { raid, tier: "Normal", tierSettings: {}, boons: [], rooms: [] });
  t.after(() => Runs._test.runs.delete(p));
  emit("raid-runs:room-entered", { player: p, raid, index: 0 });
  assert.equal(helping(p, raid), true);
  Roster.stateOf(p).alone = true;
  emit("raid-runs:room-entered", { player: p, raid, index: 1 });
  assert.equal(helping(p, raid), true, "the whole run");
  emit("raid-runs:completed", { player: p, raid, ms: 60_000 });
  assert.deepEqual(Runs.recordOf(p, raid), { tier: "Normal", ms: null });
  assert.equal(Medals.medalOf(p, raid), null);
});

test("a kill together gives each of them XP once, idle or not; a kill without them doesn't", (t) => {
  const p = ready(t);
  const member = companion(p, KEYS[0], 1);
  Roster.stateOf(p).alone = false;
  const foe = new core.NPC(GRAARDOR, new core.Location(3233, 3296, 0));
  const hit = { getTotalDamage: () => 5 };
  const kill = (total) => emit("combat-achievements:kill-added", { player: p, monster: BOSS, previous: total - 1, total, idle: false });
  kill(2);
  assert.equal(member.xp, 0, "no fight of theirs");
  start(p);
  emit("combat:hit-queued", { player: p, target: foe, hit });
  kill(3);
  const each = Roster.xpPerKill(BOSS, GRAARDOR);
  near(member.xp, each, 0.001, "one kill");
  kill(4);
  near(member.xp, each, 0.001, "the next kill needs a new fight");
  start(p);
  Roster.stateOf(p).alone = true;
  medal(p, BOSS, "gold");
  emit("boss-mastery:fight-start", { player: p, monster: BOSS, npc: null, trial: false });
});

test("beside you for real they hit what you hurt, at the pace the maths say", (t) => {
  const p = ready(t);
  companion(p, KEYS[0], 99);
  Roster.stateOf(p).alone = false;
  const foe = new core.NPC(GRAARDOR, new core.Location(3233, 3296, 0));
  foe.isRegistered = () => true;
  let dealt = 0;
  foe.getCombat().getHitQueue().addPendingDamage = (hits) => { dealt += hits.reduce((sum, one) => sum + one.getDamage(), 0); };
  let cycle = 1000;
  const real = core.World.getProcessCycle;
  core.World.getProcessCycle = () => cycle;
  t.after(() => { core.World.getProcessCycle = real; });
  Fight.process({ player: p });
  assert.equal(dealt, 0, "not before you've hurt it");
  start(p);
  const swing = () => emit("combat:hit-queued", { player: p, target: foe, hit: { getTotalDamage: () => 9 } });
  const ticks = 20_000;
  for (let tick = 0; tick < ticks; tick++, cycle++) {
    if (tick % 4 === 0) swing();
    Fight.process({ player: p });
  }
  const { squad, fightTicks } = BossAway.estimate(p, GRAARDOR);
  near(dealt / ticks, squad.parts[0].damage / fightTicks, 0.06, "damage a tick");
  const after_ = dealt;
  for (let tick = 0; tick < 50; tick++, cycle++) Fight.process({ player: p });
  const more = dealt;
  for (let tick = 0; tick < 200; tick++, cycle++) Fight.process({ player: p });
  assert.equal(dealt, more, "they stop when it can't be hurt");
  assert.ok(more - after_ < 200);
  assert.equal(Fight.active.size, 1);
  Fight.forget(p);
  assert.equal(Fight.active.size, 0);
});

test("the autopilot's fights go as fast as the away estimate says", (t) => {
  const BossFight = require("../plugins/idleworld/BossFight.IdleWorld");
  const times = [[], [99, 99, 99]].map((levels) => {
    const p = ready(t);
    levels.forEach((level, index) => companion(p, KEYS[index], level));
    p.getSkillManager().setMaxLevel(core.Skill.HITPOINTS, 9_999_999).setCurrentLevel(core.Skill.HITPOINTS, 9_999_999, true);
    const foe = new core.NPC(GRAARDOR, new core.Location(3233, 3296, 0));
    foe.isRegistered = () => true;
    foe.showHitsplat = () => {};
    const fight = BossFight.start(p, foe);
    const member = Roster.membersOf(p)[0];
    let kills = 0;
    let alive = 0;
    let up = false;
    for (let now = 0; kills < 60 && now < 60_000; now++) {
      BossFight.tick(p, fight, now);
      if (up && fight.bossHp <= 0) kills += 1;
      up = fight.bossHp > 0;
      if (up) alive += 1;
    }
    if (member) near(member.xp - Roster.xpFor(99), kills * Roster.xpPerKill(BOSS, GRAARDOR), 0.001, "XP a kill");
    return { ticks: alive / kills, wanted: BossAway.estimate(p, GRAARDOR).fightTicks };
  });
  near(times[1].ticks / times[0].ticks, times[1].wanted / times[0].wanted, 0.12, "how much shorter with three");
});
