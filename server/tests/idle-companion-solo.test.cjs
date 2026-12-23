// Run after `yarn build`: node --test tests/idle-companion-solo.test.cjs
// What the companion does alone (plugins/companion/companion/Solo.Companion.js): leaving when the player skills
// and coming back for a fight, kills from the clock paid once however often they're settled, supplies, the
// Slayer task; the player's own away runs with it beside them; the Welcome back recap; and the daily raid.
const assert = require("node:assert/strict");
const { before, after, test } = require("node:test");
const at = require("./helpers/idle-companion.cjs");

const { player, beat, medal, companion, bank, banked, GRAARDOR, BOSS } = at;
const [PRAYER, SHARK, BONES, DARK_BOW, DRAGON_ARROW] = [2434, 385, 526, 11235, 11212];
const HOUR = 3_600_000;
const START = 1_800_000_000_000;
let core;
let State;
let Solo;
let Raid;
let Tasks;
let SlayerAway;
const random = Math.random;
before(async () => {
  await at.start();
  ({ core, State, Solo, Raid } = at);
  Tasks = require("../plugins/skills/slayer/Tasks.Slayer");
  SlayerAway = require("../plugins/idleworld/SlayerAway.IdleWorld");
});
after(() => { Math.random = random; at.stop(); });
const ready = (t, { food = 5000, prayer = 2000, options } = {}) => {
  const p = player(t, options);
  beat(p, BOSS);
  medal(p, BOSS, "silver");
  if (prayer) bank(p, PRAYER, prayer);
  if (food) bank(p, SHARK, food);
  return p;
};
const doses = (p) => [2434, 139, 141, 143].reduce((sum, id, index) => sum + banked(p, id) * (4 - index), 0);
const count = (p, monster = BOSS) => { const request = { player: p, monster, total: null }; at.PM.emitCustomEvent("combat-achievements:count", request); return request.total ?? 0; };
const near = (actual, wanted, part, words) => assert.ok(Math.abs(actual - wanted) <= wanted * part, `${words}: ${actual}, not about ${wanted}`);
const train = (p, now, skill = "WOODCUTTING") => Solo.trained({ player: p, skill: core.Skill[skill], experience: 100 }, now);
/** A Slayer task of this many monsters, from Duradel or whoever gives it (abyssal demons unless named). */
function task(p, left = 100, name = /abyssal demon/i) {
  Tasks.clear(p);
  for (const master of [...require("../plugins/skills/slayer/Data.Slayer").get().masters.values()].reverse()) {
    for (const entry of master.tasks) {
      Tasks.assignPicked(p, master, entry, 0, left);
      const now = SlayerAway.currentTask(p);
      if (name.test(now?.name ?? "") && SlayerAway.monsterFor(p)) return { ...now, npcId: SlayerAway.monsterFor(p).npcId };
      Tasks.clear(p);
    }
  }
  throw new Error("no such task");
}

test("it leaves by itself when the player skills, from level 70, and comes back for a fight", (t) => {
  const p = ready(t);
  const one = companion(p, 69);
  train(p, START);
  Solo.consider(p, START);
  assert.equal(one.trip, null, "not before 70");
  one.xp = State.xpFor(70);
  Solo.consider(p, START + 90_000);
  assert.equal(one.trip, null, "nobody is skilling any more");
  for (const skill of ["ATTACK", "SLAYER", "HITPOINTS"]) train(p, START + 90_000, skill);
  Solo.consider(p, START + 90_000);
  assert.equal(one.trip, null, "fighting is no skilling");
  train(p, START + 100_000);
  Solo.hurt(p, START + 95_000);
  Solo.consider(p, START + 101_000);
  assert.equal(one.trip, null, "still in a fight");
  Solo.consider(p, START + 120_000);
  assert.equal(one.trip.boss, BOSS);
  assert.ok(p.said.some((line) => /sets off for General Graardor/.test(line)));
  // An hour of woodcutting later a boss is fought.
  Solo.fought(p, START + 120_000 + 2 * HOUR);
  assert.equal(one.trip, null);
  assert.match(one.last.why, /beside you/);
  near(one.last.kills, 14, 0.15, "two hours alone");
  State.stateOf(p).job = null;
  train(p, START + 10 * HOUR);
  Solo.consider(p, START + 10 * HOUR);
  assert.equal(one.trip, null, "told to stay");
});

test("a boss fight or a kill of your task online calls it back; the trip so far is paid", (t) => {
  const p = ready(t);
  const one = companion(p, 80);
  Solo.send(p, Date.now() - HOUR);
  assert.ok(one.trip);
  State.stateOf(p).alone = false;
  at.PM.emitCustomEvent("boss-mastery:fight-start", { player: p, monster: BOSS, npc: null, trial: false });
  assert.equal(one.trip, null);
  assert.ok(one.last.kills > 4);
  const { npcId } = task(p);
  Solo.send(p, Date.now() - HOUR);
  const foe = new core.NPC(npcId, new core.Location(3233, 3296, 0));
  at.PM.emitCustomEvent("combat:hit-queued", { player: p, target: foe, hit: { getTotalDamage: () => 5 } });
  assert.equal(one.trip, null);
});

test("where it goes: the boss picked, else the hardest tier with a silver medal; why it stays home", (t) => {
  const p = ready(t);
  const one = companion(p, 70);
  assert.match(Solo.closed(p, "Vorkath"), /Beat it yourself/);
  beat(p, "Vorkath", "Obor", "Theatre of Blood");
  assert.match(Solo.closed(p, "Vorkath"), /silver medal/);
  medal(p, "Vorkath", "bronze");
  assert.match(Solo.closed(p, "Vorkath"), /silver medal/);
  medal(p, "Theatre of Blood", "gold");
  assert.match(Solo.closed(p, "Theatre of Blood"), /two of you/);
  medal(p, "Obor", "gold");
  assert.equal(Solo.target(p, one).boss, BOSS, "the hardest");
  Solo.setTarget(p, "Obor", START);
  assert.equal(Solo.target(p, one).boss, "Obor");
  assert.equal(Solo.send(p, START), null);
  Solo.setTarget(p, BOSS, START + HOUR);
  assert.equal(one.trip, null, "back to go elsewhere");
  companion(p, 70, { WEAPON_SLOT: DARK_BOW, AMMUNITION_SLOT: DRAGON_ARROW });
  assert.match(Solo.send(p, START), /out of/i, "a bow with no arrows in the bank");
  companion(p, 70, {});
  assert.match(Solo.send(p, START), /no weapon/);
  train(p, START);
  p.said.length = 0;
  Solo.consider(p, START);
  Solo.consider(p, START + 30_000);
  assert.equal(p.said.filter((line) => /stays home: Brannock has no weapon/.test(line)).length, 1, "said once");
});

test("clearly slower than the player alone until 99", (t) => {
  const p = ready(t);
  const own = at.BossAway.estimate(p, GRAARDOR, { team: null }).killsPerHour;
  const plan = (level, gear) => Solo.plan(p, companion(p, level, gear), GRAARDOR, { boss: BOSS }).killsPerHour;
  assert.ok(plan(70) < own * 0.75 && plan(70) > own * 0.3, `${plan(70)} against ${own}`);
  assert.ok(plan(99) > plan(98) * 1.1 && plan(99) < own);
});

test("the same time pays the same, settled once or every few seconds", (t) => {
  // Prayer restores among the drops would be used too: the same loot each time.
  Math.random = () => 0.999999;
  t.after(() => { Math.random = random; });
  const run = (steps) => {
    const p = ready(t);
    const one = companion(p, 70);
    const before_ = doses(p);
    assert.equal(Solo.send(p, START), null);
    for (let step = 1; step <= steps; step++) Solo.settle(p, START + (10 * HOUR * step) / steps);
    return { kills: one.trip.kills, xp: Math.round(one.xp), count: count(p), doses: before_ - doses(p) };
  };
  const once = run(1);
  const often = run(3600);
  near(once.kills, 67, 0.1, "about 7 an hour");
  assert.equal(once.kills, often.kills);
  assert.equal(once.count, once.kills, "each counts in the Boss log");
  assert.equal(often.count, once.count);
  assert.equal(once.xp, often.xp);
  // A mastery star on the way (50 kills) saves some supplies from then on.
  near(once.doses, often.doses, 0.015, "prayer doses");
  near(once.xp - Math.round(State.xpFor(70)), once.kills * State.xpPerKill(BOSS, GRAARDOR) / 2, 0.001, "half XP");
});

test("nothing is paid twice: settled again, a clock set back, an old save, a crash", (t) => {
  const p = ready(t);
  const one = companion(p, 70);
  Solo.send(p, START);
  Solo.settle(p, START + 5 * HOUR);
  const { kills } = one.trip;
  assert.ok(kills > 25);
  for (const now of [START + 5 * HOUR, START + 2 * HOUR, START - 100 * HOUR, START + 5 * HOUR + 1]) Solo.settle(p, now);
  assert.equal(one.trip.kills, kills);
  assert.equal(count(p), kills);
  // The save has the bank and the trip together: read back, it goes on from the same moment.
  p.setAttribute(State.STATE_ATTRIBUTE, JSON.parse(JSON.stringify(p.getAttribute(State.STATE_ATTRIBUTE))));
  Solo.settle(p, START + 5 * HOUR);
  assert.equal(State.companionOf(p).trip.kills, kills);
  // A payout that breaks off half way has spent its time.
  const { ask } = State;
  State.ask = (name, request) => { if (name === "idle:plain-loot") throw new Error("crash"); return ask(name, request); };
  assert.throws(() => Solo.settle(p, START + 6 * HOUR), /crash/);
  State.ask = ask;
  Solo.settle(p, START + 6 * HOUR);
  assert.equal(count(p), kills);
});

test("24 hours at most, then home; all of it is in the player's bank and collection log", (t) => {
  const p = ready(t);
  const one = companion(p, 70);
  const logged = [];
  const { ask } = State;
  State.ask = (name, request) => { const answer = ask(name, request); if (name === "idle:plain-loot") logged.push(request); return answer; };
  t.after(() => { State.ask = ask; });
  Solo.send(p, START);
  Solo.settle(p, START + 90 * HOUR);
  assert.equal(one.trip, null);
  assert.match(one.news.stopped, /24 hours/);
  const { kills, made } = one.news;
  near(kills, 24 * 6.6, 0.1, "a day's kills");
  Solo.settle(p, START + 200 * HOUR);
  assert.equal(one.news.kills, kills);
  assert.ok(Object.keys(made).length > 3 && (made[BONES] ?? made[532]) > 0);
  for (const [id, amount] of Object.entries(made)) assert.ok(amount > 0 && banked(p, Number(id)) > 0, `banked ${id}`);
  assert.equal(logged.reduce((sum, request) => sum + request.kills, 0), kills, "rolled as the player's own away kills");
});

test("out of supplies it comes home and says why; only the bank's are used", (t) => {
  const p = ready(t, { prayer: 60 });
  p.getInventory().add(new core.Item(PRAYER, 5), false);
  p.getInventory().add(new core.Item(SHARK, 5), false);
  const one = companion(p, 70);
  const { kills: covers } = Solo.plan(p, one, GRAARDOR, { boss: BOSS });
  Solo.send(p, START);
  Solo.settle(p, START + 20 * HOUR);
  assert.equal(one.trip, null);
  assert.match(one.news.stopped, /Out of prayer/i);
  assert.equal(one.news.kills, covers);
  assert.ok(doses(p) < 20, `${doses(p)} doses left`);
  assert.equal(p.getInventory().getAmount(PRAYER), 5, "your own backpack stays yours");
  assert.equal(p.getInventory().getAmount(SHARK), 5);
  const none = ready(t, { food: 0, prayer: 0 });
  companion(none, 70);
  assert.match(Solo.send(none, START), /out of/);
});

test("alone too its bow uses the bank's arrows, and a powered staff its own charges", (t) => {
  const p = ready(t, { options: { level: 99 } });
  bank(p, DRAGON_ARROW, 100_000);
  const one = companion(p, 99, { WEAPON_SLOT: DARK_BOW, AMMUNITION_SLOT: DRAGON_ARROW });
  assert.equal(Solo.send(p, START), null);
  Solo.settle(p, START + 5 * HOUR);
  const { fight, supplies } = Solo.plan(p, one, GRAARDOR, { boss: BOSS });
  const [entry] = Object.values(supplies.items);
  near(100_000 - banked(p, DRAGON_ARROW), entry.amount * one.trip.kills, 0.01, "arrows");
  assert.equal(fight.loadout.style, "ranged");
  beat(p, "Kraken");
  const mage = companion(p, 99, { WEAPON_SLOT: 11907 });
  mage.items[11907].meta = { "trident-charges": 2500 };
  assert.equal(Solo.send(p, START), null);
  Solo.settle(p, START + 90 * HOUR);
  const [staff] = Object.values(mage.items);
  assert.ok(Number(staff.meta?.["trident-charges"] ?? 0) < 2500, `charges ${JSON.stringify(staff.meta)}`);
  assert.equal(mage.sets.magic[core.Equipment.WEAPON_SLOT], staff.id);
  assert.ok(mage.news.kills > 0);
});

test("the player gets nothing for a trip but its loot: no XP, no idle measuring", (t) => {
  const p = ready(t);
  const xp = () => JSON.stringify(core.Skill.values().map((skill) => p.getSkillManager().getExperience(skill)));
  const before_ = xp();
  companion(p, 70);
  Solo.send(p, START);
  Solo.settle(p, START + 10 * HOUR);
  assert.equal(xp(), before_);
  assert.ok(!at.Idle.sessions.get(p)?.items || !Object.keys(at.Idle.sessions.get(p).items).length);
});

test("from 85 it can work on the player's Slayer task: kills and loot, no Slayer XP, and it ends with the task", (t) => {
  const p = ready(t);
  bank(p, SHARK, 20_000);
  const given = task(p, 60);
  const one = companion(p, 84);
  Solo.setJob(p, "slayer", START);
  assert.equal(Solo.jobOf(p), null, "not before 85");
  one.xp = State.xpFor(85);
  const xp = () => p.getSkillManager().getExperience(core.Skill.SLAYER);
  const before_ = xp();
  assert.equal(Solo.send(p, START), null);
  assert.equal(one.trip.boss, given.name);
  Solo.settle(p, START + 10 * 60_000);
  const { kills } = one.trip;
  assert.ok(kills > 3, `${kills}`);
  assert.equal(SlayerAway.currentTask(p).count, 60 - kills);
  Solo.settle(p, START + 20 * HOUR);
  assert.equal(one.trip, null);
  assert.equal(one.last.kills, 60, "no more than the task had");
  assert.match(one.last.why, /task is done/);
  assert.equal(SlayerAway.currentTask(p)?.count ?? 0, 0);
  assert.equal(xp(), before_);
  assert.ok(Object.keys(one.news.made).length > 0);
  assert.match(Solo.send(p, START + 21 * HOUR), /no Slayer task/);
  // A new task while it's out: it comes home, and none of the new one's kills are touched.
  task(p, 60);
  Solo.send(p, START + 22 * HOUR);
  one.trip.task = "0:0";
  const left = SlayerAway.currentTask(p).count;
  Solo.settle(p, START + 23 * HOUR);
  assert.deepEqual([one.trip, SlayerAway.currentTask(p).count], [null, left]);
});

// ---------------------------------------------------------------- beside the player while away

const bossTask = (more = {}) => ({ logoutAt: 0, span: HOUR, xp: { Attack: 10_000 }, items: {}, activity: `fighting ${BOSS}`, kills: 10, taskKills: 0, damageTaken: 0, killed: { [GRAARDOR]: 10 }, boss: { npcId: GRAARDOR, name: BOSS }, ...more });

test("your own away boss run has it beside you, and a trip it was on ends where you left", (t) => {
  const p = ready(t);
  const one = companion(p, 90);
  const now = Date.now();
  assert.equal(Solo.send(p, now - 9 * HOUR), null);
  State.stateOf(p).seenAt = now - 8 * HOUR;
  const alone = at.BossAway.estimate(p, GRAARDOR, { team: null }).killsPerHour;
  p.setAttribute("idle:task", bossTask({ logoutAt: now - 8 * HOUR }));
  at.Idle.loggedIn({ player: p });
  assert.equal(one.trip, null);
  near(one.last.kills, Solo.plan(p, one, GRAARDOR, { boss: BOSS }).killsPerHour, 0.25, "one hour alone, not nine");
  assert.ok(count(p) - one.last.kills > 8 * alone * 1.1, `${count(p)} kills together`);
});

test("the away run's loot is rolled as made together, so clue scrolls come twice as often", (t) => {
  const p = ready(t);
  companion(p, 80);
  const more = () => { const rules = []; at.PM.emitCustomEvent("npc-drops:tertiary-chance", { player: p, npc: null, npcId: GRAARDOR, rules }); return rules.map(({ multiplier }) => multiplier); };
  const during = [];
  const real = p.getBank(0).add;
  p.getBank(0).add = function add(...args) { during.push(more()); return real.apply(this, args); };
  const result = at.Idle.payOut(p, bossTask(), 5 * HOUR);
  assert.ok(result.kills > 60);
  assert.ok(during.some(([multiplier]) => multiplier === 2), "while it's rolled and banked");
  assert.deepEqual(more(), [], "and not after");
});

test("out of arrows beside you, it leaves the rest of the run to you", (t) => {
  const p = ready(t);
  companion(p, 99, { WEAPON_SLOT: DARK_BOW, AMMUNITION_SLOT: DRAGON_ARROW });
  const with_ = at.BossAway.estimate(p, GRAARDOR);
  const alone = at.BossAway.estimate(p, GRAARDOR, { team: null });
  const [entry] = [...with_.companion.parts[0].use.values()];
  bank(p, DRAGON_ARROW, Math.ceil(entry.perKill * 20));
  const result = at.Idle.payOut(p, bossTask(), 10 * HOUR);
  const wanted = 20 + (10 - 20 / with_.killsPerHour) * alone.killsPerHour;
  near(result.kills, wanted, 0.03, "20 kills together, the rest alone");
  assert.ok(banked(p, DRAGON_ARROW) <= 1);
  assert.equal(result.stopped, null, "your run goes on");
  assert.equal(at.Fight.takeAwayNews(p).name, "Brannock");
});

test("without a companion an away run is what it always was", (t) => {
  const p = ready(t);
  const fight = at.BossAway.estimate(p, GRAARDOR);
  assert.equal(at.Idle.payOut(p, bossTask(), 10 * HOUR).kills, Math.floor(10 * fight.killsPerHour));
});

const slayerRun = (p, given) => ({ id: `task-${p.getIndex()}`, activity: "doing your Slayer task", logoutAt: Date.now() - HOUR, span: 600_000, xp: { Attack: 1000, Slayer: 100 }, kills: 10, taskKills: 10,
  killed: { [given.npcId]: 10 }, slayerTask: { taskId: given.taskId, master: given.master }, items: {}, tokens: {} });
const slayerFight = (p, npcId) => { const request = { player: p, npcId, fight: SlayerAway.estimate(p, npcId) }; at.PM.emitCustomEvent("idle-world:slayer-partner", request); return request.fight; };

test("from 30 it helps on Slayer tasks at half its power: faster kills, all the Slayer XP, less of the combat XP", (t) => {
  const p = ready(t);
  bank(p, SHARK, 20_000);
  const given = task(p, 200);
  companion(p, 29);
  assert.equal(slayerFight(p, given.npcId).partner, undefined);
  const one = companion(p, 30);
  const alone = SlayerAway.estimate(p, given.npcId);
  const fight = slayerFight(p, given.npcId);
  assert.ok(fight.killsPerHour > alone.killsPerHour * 1.03 && fight.killsPerHour < alone.killsPerHour * 1.3, `${alone.killsPerHour} to ${fight.killsPerHour}`);
  assert.equal(fight.xpPerKill.Slayer, alone.xpPerKill.Slayer);
  assert.ok(fight.xpPerKill.Hitpoints < alone.xpPerKill.Hitpoints);
  const xp = one.xp;
  const run = slayerRun(p, given);
  const result = at.Idle.payOut(p, run, HOUR);
  assert.equal(result.slayer.tasks[0].kills, Math.min(200, Math.floor(fight.killsPerHour + 1e-9)));
  assert.ok(one.xp > xp);
  assert.ok(at.Fight.takeAwayNews(p).damage > 0);
  assert.ok(SlayerAway.estimate(p, given.npcId).partner === undefined, "asked plainly it's the player alone");
});

test("on a task its arrows come from the bank; once they are gone the player goes on alone", (t) => {
  const p = ready(t);
  bank(p, SHARK, 20_000);
  const given = task(p, 200);
  companion(p, 60, { WEAPON_SLOT: DARK_BOW, AMMUNITION_SLOT: DRAGON_ARROW });
  const alone = SlayerAway.estimate(p, given.npcId).killsPerHour;
  const fight = slayerFight(p, given.npcId);
  const [entry] = [...fight.partner.companion.parts[0].use.values()];
  bank(p, DRAGON_ARROW, Math.ceil(entry.perKill * 30));
  const kills = at.Idle.payOut(p, slayerRun(p, given), HOUR).slayer.tasks[0].kills;
  near(kills, 30 + (1 - 30 / fight.killsPerHour) * alone, 0.04, "30 together");
  assert.ok(banked(p, DRAGON_ARROW) <= 1);
});

test("a task done at a boss is a boss fight: all of its power and its moves, once it's beaten", (t) => {
  const p = ready(t);
  companion(p, 40);
  const share = () => slayerFight(p, 5862).partner;
  assert.equal(share(), undefined, "Cerberus, not beaten yet");
  beat(p, "Cerberus");
  const { companion: side, boss } = share();
  assert.equal(boss, "Cerberus");
  assert.equal(side.moves.length, 1);
  assert.equal(side.parts[0].share, at.Gear.powerOf(State.companionOf(p), "melee"));
});

test("superior monsters come twice as often to a task's kill made together, live and away, from 65", (t) => {
  const p = ready(t);
  const given = task(p, 200);
  const Superiors = require("../plugins/skills/slayer/Superiors.Slayer");
  const one = companion(p, 65);
  const foe = new core.NPC(given.npcId, new core.Location(3233, 3296, 0));
  foe.isRegistered = () => true;
  const chance = () => Superiors.spawnRule(p, foe).chance;
  const plain = chance();
  at.PM.emitCustomEvent("combat:hit-queued", { player: p, target: foe, hit: { getTotalDamage: () => 5 } });
  assert.equal(chance(), plain / 2);
  one.xp = State.xpFor(64);
  assert.equal(chance(), plain);
  one.xp = State.xpFor(65);
  // Away: as many as online.
  const unlocked = Superiors.spawnRule;
  Superiors.spawnRule = (...given_) => ({ ...unlocked(...given_), unlocked: true });
  t.after(() => { Superiors.spawnRule = unlocked; });
  const fight = slayerFight(p, given.npcId);
  bank(p, SHARK, 1000);
  at.PM.emitCustomEvent("idle-world:slayer-partner-paid", { player: p, npcId: given.npcId, fight, kills: plain * 10, used: new Map() });
  const killed = {};
  at.Fight.awaySuperiors({ player: p, killed }, () => 0.999);
  const [amount] = Object.values(killed);
  assert.equal(amount, 20, "10 online alone");
  at.Fight.awaySuperiors({ player: p, killed }, () => 0);
  assert.equal(Object.values(killed)[0], 20, "once");
});

test("live on a task it hits what you hurt, and is paid once a kill", (t) => {
  const p = ready(t);
  const given = task(p, 200);
  const one = companion(p, 50);
  const foe = new core.NPC(given.npcId, new core.Location(3233, 3296, 0));
  foe.isRegistered = () => true;
  let dealt = 0;
  foe.getCombat().getHitQueue().addPendingDamage = (hits) => { dealt += hits.reduce((sum, one_) => sum + one_.getDamage(), 0); };
  let cycle = 1000;
  const real = core.World.getProcessCycle;
  core.World.getProcessCycle = () => cycle;
  t.after(() => { core.World.getProcessCycle = real; at.Fight.forget(p); });
  for (let tick = 0; tick < 400; tick++, cycle++) {
    if (tick % 4 === 0) at.PM.emitCustomEvent("combat:hit-queued", { player: p, target: foe, hit: { getTotalDamage: () => 9 } });
    at.Fight.process({ player: p });
  }
  assert.ok(dealt > 20, `${dealt}`);
  const { xp } = one;
  at.PM.emitCustomEvent("slayer:task-kill", { player: p, npc: foe });
  assert.ok(one.xp > xp);
  const paid = one.xp;
  at.PM.emitCustomEvent("slayer:task-kill", { player: p, npc: foe });
  assert.equal(one.xp, paid);
});

// ---------------------------------------------------------------- telling, and the raid

test("the recap has a section for its trip and what it dealt beside you, told once", (t) => {
  const p = ready(t);
  companion(p, 90);
  Solo.send(p, START);
  Solo.settle(p, START + 30 * HOUR);
  const fight = at.BossAway.estimate(p, GRAARDOR);
  at.PM.emitCustomEvent("idle-boss:companion-paid", { player: p, boss: BOSS, fight, kills: 50, used: new Map() });
  const request = { player: p, companion: null };
  at.PM.emitCustomEvent("idle-world:companion-away", request);
  const { trips, beside, lines } = request.companion;
  assert.equal(trips.length, 1);
  assert.match(trips[0].about, /^\d+ kills$/);
  assert.equal(trips[0].best.length, 3);
  assert.match(trips[0].supplies, /Prayer potion|Shark/);
  assert.match(trips[0].stopped, /24 hours/);
  assert.match(beside[0].about, /^Brannock dealt [\d,]+ damage$/);
  const rows = at.Recap.companionRows({ companion: request.companion });
  assert.ok(rows.length >= 3);
  assert.ok(!/%|squad/i.test(JSON.stringify([rows, lines])));
  const again = { player: p, companion: null };
  at.PM.emitCustomEvent("idle-world:companion-away", again);
  assert.equal(again.companion, null, "told once");
});

test("logging out while skilling sends it off; the clock pays it at the next login, once", (t) => {
  const p = ready(t);
  const one = companion(p, 80);
  train(p, Date.now());
  at.Plugin._test.loggedOut({ player: p });
  assert.ok(one.trip, "it left with the player");
  assert.equal(at.BossAway.estimate(p, GRAARDOR).companion !== undefined, true);
  Solo.advance(p, 3 * HOUR);
  at.Plugin._test.loggedIn({ player: p });
  const request = { player: p, companion: null };
  at.Plugin._test.away(request);
  assert.ok(request.companion.trips[0].made.length > 0);
  const made = count(p);
  assert.ok(made >= 15 && made <= 24, `${made}`);
  at.Plugin._test.away({ player: p });
  assert.equal(count(p), made);
});

test("a raid a day from 90, two at 99, only raids completed; the day turns at UTC midnight", (t) => {
  const p = ready(t);
  const raid = "Theatre of Blood";
  const one = companion(p, 89);
  const noon = Date.UTC(2027, 0, 5, 12);
  const DAY = 24 * HOUR;
  assert.match(Raid.run(p, raid, noon).why, /level 90/);
  one.xp = State.xpFor(90);
  assert.match(Raid.run(p, raid, noon).why, /Complete a raid/);
  beat(p, raid);
  assert.deepEqual(Raid.raids(p), [{ raid, tier: "Normal" }]);
  assert.match(Raid.run(p, "Chambers of Xeric", noon).why, /yourself first/);
  const before_ = count(p, raid);
  const { loot } = Raid.run(p, raid, noon);
  assert.ok(loot.length > 0);
  for (const [id, amount] of loot) assert.ok(banked(p, id) >= amount, `banked ${id}`);
  assert.equal(count(p, raid), before_, "no completion");
  assert.match(Raid.run(p, raid, noon + HOUR).why, /tomorrow/);
  assert.match(Raid.run(p, raid, noon - 3 * DAY).why, /tomorrow/, "a clock set back brings no more");
  assert.ok(Raid.run(p, raid, noon + 12 * HOUR).loot, "the next UTC day");
  one.xp = State.xpFor(99);
  assert.ok(Raid.run(p, raid, noon + 5 * DAY).loot && Raid.run(p, raid, noon + 5 * DAY).loot);
  assert.match(Raid.run(p, raid, noon + 5 * DAY).why, /tomorrow/);
});

test("the raid goes by the hardest difficulty beaten", (t) => {
  const p = ready(t);
  companion(p, 90);
  const Runs = require("../plugins/idleworld/RaidRuns.IdleWorld");
  p.setAttribute(Runs.RECORDS_ATTRIBUTE, { "Chambers of Xeric": { tier: "Hard", ms: 1 } });
  assert.deepEqual(Raid.raids(p), [{ raid: "Chambers of Xeric", tier: "Hard" }]);
  const asked = [];
  const { ask } = State;
  State.ask = (name, request) => { asked.push([name, request]); return ask(name, request); };
  t.after(() => { State.ask = ask; });
  assert.ok(Raid.run(p, "Chambers of Xeric", START).loot.length > 0);
  const [, chest] = asked.find(([name]) => name === "raid-runs:away-chest");
  assert.equal(chest.runs, 1);
  assert.equal(chest.uniqueChance, Runs.uniqueChance("Chambers of Xeric", "Hard"));
});
