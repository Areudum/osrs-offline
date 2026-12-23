// Run after `yarn build`: node --test tests/idle-squad-trips.test.cjs
// The Squad's own trips and raids (plugins/squad): where a companion may go, kills from the clock paid
// once however often they're settled, supplies, coming home, the player's own away run beside them,
// the Welcome back recap, and the raid a day.
const assert = require("node:assert/strict");
const { before, after, test } = require("node:test");
const at = require("./helpers/idle-squad.cjs");

const { player, beat, medal, companion, bank, banked, GRAARDOR, BOSS } = at;
const KEYS = ["brannock", "merewen", "tazhir"];
const [PRAYER, SHARK, BONES] = [2434, 385, 526];
const HOUR = 3_600_000;
const START = 1_800_000_000_000;
let core;
let Roster;
let Trips;
let Raid;
const random = Math.random;
before(async () => {
  await at.start();
  ({ core, Roster, Trips, Raid } = at);
});
after(() => { Math.random = random; at.stop(); });
/** A fixed sequence of drops, so two ways of settling can be compared by what they used. */
const ready = (t, { food = 5000, prayer = 2000, options } = {}) => {
  const p = player(t, options);
  beat(p, BOSS);
  medal(p, BOSS, "silver");
  if (prayer) bank(p, PRAYER, prayer);
  if (food) bank(p, SHARK, food);
  return p;
};
const doses = (p) => [2434, 139, 141, 143].reduce((sum, id, index) => sum + banked(p, id) * (4 - index), 0);
const count = (p) => { const request = { player: p, monster: BOSS, total: null }; at.PM.emitCustomEvent("combat-achievements:count", request); return request.total ?? 0; };
const near = (actual, wanted, part, words) => assert.ok(Math.abs(actual - wanted) <= wanted * part, `${words}: ${actual}, not about ${wanted}`);

test("who may go where, and why not", (t) => {
  const p = ready(t);
  const member = companion(p, KEYS[0], 69);
  assert.match(Trips.send(p, member, BOSS, START), /level 70/);
  member.xp = Roster.xpFor(70);
  assert.match(Trips.send(p, member, "Commander Zilyana", START), /Beat it yourself/);
  beat(p, "Commander Zilyana", "Theatre of Blood");
  assert.match(Trips.send(p, member, "Commander Zilyana", START), /silver/);
  medal(p, "Commander Zilyana", "bronze");
  assert.match(Trips.send(p, member, "Commander Zilyana", START), /silver/);
  medal(p, "Theatre of Blood", "gold");
  assert.match(Trips.send(p, member, "Theatre of Blood", START), /together/);
  const { worn } = member;
  member.worn = { [core.Equipment.WEAPON_SLOT]: { id: 11235, amount: 1, meta: null } };
  assert.match(Trips.send(p, member, BOSS, START), /can't hurt/, "a bow with no arrows");
  member.worn = {};
  assert.match(Trips.send(p, member, BOSS, START), /no weapon/);
  member.worn = worn;
  assert.equal(Trips.send(p, member, BOSS, START), null);
  assert.match(Trips.send(p, member, BOSS, START), /already/);
  assert.equal(Roster.besideOf(p).length, 0, "not beside you meanwhile");
});

test("one on a trip, two at once from 90 each", (t) => {
  const p = ready(t);
  const [a, b, c] = [89, 90, 90].map((level, index) => companion(p, KEYS[index], level));
  assert.equal(Trips.send(p, a, BOSS, START), null);
  assert.match(Trips.send(p, b, BOSS, START), /level 90 each/);
  a.xp = Roster.xpFor(90);
  assert.equal(Trips.send(p, b, BOSS, START), null);
  assert.match(Trips.send(p, c, BOSS, START), /Two are on a trip/);
});

test("the same time pays the same, settled once or every few seconds", (t) => {
  // Prayer restores among the drops would be used too: the same loot each time.
  Math.random = () => 0.999999;
  t.after(() => { Math.random = random; });
  const run = (steps) => {
    const p = ready(t);
    const member = companion(p, KEYS[0], 70);
    const before_ = doses(p);
    assert.equal(Trips.send(p, member, BOSS, START), null);
    for (let step = 1; step <= steps; step++) Trips.settle(p, START + (10 * HOUR * step) / steps);
    return { kills: member.trip.kills, xp: Math.round(member.xp), count: count(p), doses: before_ - doses(p), progress: member.trip.progress };
  };
  const once = run(1);
  const often = run(3600);
  near(once.kills, 74, 0.1, "about 7 an hour");
  assert.equal(once.kills, often.kills);
  assert.equal(once.count, once.kills, "each counts in the Boss log");
  assert.equal(often.count, once.count);
  assert.equal(once.xp, often.xp);
  // A mastery star on the way (50 kills) saves some supplies from then on.
  near(once.doses, often.doses, 0.015, "prayer doses");
  near(once.xp - Math.round(Roster.xpFor(70)), once.kills * Roster.xpPerKill(BOSS, GRAARDOR) / 2, 0.001, "half XP");
});

test("nothing is paid twice: settled again, a clock set back, an old save, a crash", (t) => {
  const p = ready(t);
  const member = companion(p, KEYS[0], 70);
  Trips.send(p, member, BOSS, START);
  Trips.settle(p, START + 5 * HOUR);
  const { kills } = member.trip;
  assert.ok(kills > 30);
  Trips.settle(p, START + 5 * HOUR);
  Trips.settle(p, START + 2 * HOUR);
  Trips.settle(p, START - 100 * HOUR);
  assert.equal(member.trip.kills, kills);
  assert.equal(count(p), kills);
  Trips.settle(p, START + 5 * HOUR + 1);
  assert.equal(member.trip.kills, kills, "and the time since goes on from where it was");
  // The save has the bank and the trip together: read back, it goes on from the same moment.
  p.setAttribute(Roster.STATE_ATTRIBUTE, JSON.parse(JSON.stringify(p.getAttribute(Roster.STATE_ATTRIBUTE))));
  Trips.settle(p, START + 5 * HOUR);
  assert.equal(Roster.membersOf(p)[0].trip.kills, kills);
  // A payout that breaks off half way has spent its time.
  const { ask } = Roster;
  Roster.ask = (name, request) => { if (name === "idle:plain-loot") throw new Error("crash"); return ask(name, request); };
  assert.throws(() => Trips.settle(p, START + 6 * HOUR), /crash/);
  Roster.ask = ask;
  Trips.settle(p, START + 6 * HOUR);
  assert.equal(count(p), kills);
});

test("24 hours at most, then home with everything", (t) => {
  const p = ready(t);
  const member = companion(p, KEYS[0], 70);
  Trips.send(p, member, BOSS, START);
  Trips.settle(p, START + 90 * HOUR);
  assert.equal(member.trip, null);
  assert.match(member.news.stopped, /24 hours/);
  const kills = member.news.kills;
  near(kills, 24 * 7.6, 0.1, "a day's kills");
  Trips.settle(p, START + 200 * HOUR);
  assert.equal(member.news.kills, kills);
  assert.ok(banked(p, BONES) + Object.values(member.news.made).length > 0);
  for (const [id, amount] of Object.entries(member.news.made)) assert.ok(amount > 0 && banked(p, Number(id)) > 0, `banked ${id}`);
});

test("out of supplies it comes home with what it made; only the bank's are used", (t) => {
  const p = ready(t, { prayer: 60 });
  p.getInventory().add(new core.Item(PRAYER, 5), false);
  p.getInventory().add(new core.Item(SHARK, 5), false);
  const member = companion(p, KEYS[0], 70);
  const { kills: covers } = Trips.plan(p, member, BOSS);
  Trips.send(p, member, BOSS, START);
  Trips.settle(p, START + 20 * HOUR);
  assert.equal(member.trip, null);
  assert.match(member.news.stopped, /Out of prayer/i);
  assert.equal(member.news.kills, covers);
  assert.ok(doses(p) < 20, `${doses(p)} doses left`);
  assert.equal(p.getInventory().getAmount(PRAYER), 5, "your own backpack stays yours");
  assert.equal(p.getInventory().getAmount(SHARK), 5);
  const none = ready(t, { food: 0, prayer: 0 });
  const other = companion(none, KEYS[0], 70);
  assert.match(Trips.send(none, other, BOSS, START), /out of/);
});

test("its bow uses the bank's arrows", (t) => {
  const [DARK_BOW, DRAGON_ARROW] = [11235, 11212];
  const p = ready(t);
  const member = companion(p, KEYS[0], 99, { WEAPON_SLOT: DARK_BOW, AMMUNITION_SLOT: DRAGON_ARROW });
  assert.match(Trips.send(p, member, BOSS, START), /out of/i);
  bank(p, DRAGON_ARROW, 100_000);
  assert.equal(Trips.send(p, member, BOSS, START), null);
  Trips.settle(p, START + 5 * HOUR);
  const { fight, supplies } = Trips.plan(p, member, BOSS);
  const [entry] = Object.values(supplies.items);
  near(100_000 - banked(p, DRAGON_ARROW), entry.amount * member.trip.kills, 0.01, "arrows");
  assert.equal(fight.loadout.style, "ranged");
});

test("a powered staff on a trip burns its own charges", (t) => {
  const p = ready(t, { options: { level: 99 } });
  beat(p, "Kraken");
  const member = companion(p, KEYS[0], 99, { WEAPON_SLOT: 11907 });
  member.worn[core.Equipment.WEAPON_SLOT].meta = { "trident-charges": 2500 };
  const why = Trips.send(p, member, BOSS, START);
  if (why) return assert.fail(why);
  Trips.settle(p, START + 90 * HOUR);
  const { meta } = member.worn[core.Equipment.WEAPON_SLOT];
  const left = Number(meta?.["trident-charges"] ?? 0);
  assert.ok(left < 2500, `charges ${JSON.stringify(meta)}`);
  assert.ok(member.news.kills > 0);
});

test("the player is paid nothing for a trip: no XP, no idle measuring, no tokens", (t) => {
  const p = ready(t);
  const xp = () => core.Skill.values().map((skill) => p.getSkillManager().getExperience(skill));
  const before_ = JSON.stringify(xp());
  const member = companion(p, KEYS[0], 70);
  Trips.send(p, member, BOSS, START);
  Trips.settle(p, START + 10 * HOUR);
  assert.equal(JSON.stringify(xp()), before_);
  assert.ok(!at.Idle.sessions.get(p)?.items || !Object.keys(at.Idle.sessions.get(p).items).length);
});

test("your own away run uses the companions beside you, first at the bank, and the recap tells it all", (t) => {
  const p = ready(t);
  companion(p, KEYS[0], 90);
  const away = companion(p, KEYS[1], 90, at.MELEE, { beside: false });
  const now = Date.now();
  assert.equal(Trips.send(p, away, BOSS, now - 8 * HOUR), null);
  const alone = at.BossAway.estimate(p, GRAARDOR, { team: null }).killsPerHour;
  const task = { logoutAt: now - 8 * HOUR, span: HOUR, xp: { Attack: 10_000 }, items: {}, activity: `fighting ${BOSS}`, kills: 10, taskKills: 0, damageTaken: 0, killed: { [GRAARDOR]: 10 }, boss: { npcId: GRAARDOR, name: BOSS } };
  p.setAttribute("idle:task", task);
  at.Idle.loggedIn({ player: p });
  const [beside] = Roster.membersOf(p);
  assert.ok(beside.xp > Roster.xpFor(90), "XP for each of the run's kills");
  assert.equal(away.news, null, "told in the recap");
  assert.ok(away.trip.kills > 60);
  assert.ok(count(p) > away.trip.kills + 8 * alone * 0.9, `${count(p)} kills together`);
});

test("the recap has a section for each trip and what they dealt beside you, with no shares", (t) => {
  const p = ready(t);
  companion(p, KEYS[0], 90);
  const away = companion(p, KEYS[1], 90, at.MELEE, { beside: false });
  Trips.send(p, away, BOSS, START);
  Trips.settle(p, START + 30 * HOUR);
  const fight = at.BossAway.estimate(p, GRAARDOR);
  at.PM.emitCustomEvent("idle-boss:squad-paid", { player: p, boss: BOSS, fight, kills: 50, used: new Map() });
  const request = { player: p, squad: null };
  at.PM.emitCustomEvent("idle-world:squad-away", request);
  const { trips, beside, lines } = request.squad;
  assert.equal(trips.length, 1);
  assert.match(trips[0].about, /^\d+ kills$/);
  assert.equal(trips[0].best.length, 3);
  assert.match(trips[0].supplies, /Prayer potion|Shark/);
  assert.match(trips[0].stopped, /24 hours/);
  assert.match(beside[0].about, /^Brannock dealt [\d,]+ damage$/);
  const rows = at.Recap._test?.squadRows ? at.Recap._test.squadRows({ squad: request.squad }) : at.Recap.squadRows({ squad: request.squad });
  assert.equal(rows.length, 4);
  assert.ok(!/%/.test(JSON.stringify([rows, lines])));
  const again = { player: p, squad: null };
  at.PM.emitCustomEvent("idle-world:squad-away", again);
  assert.equal(again.squad, null, "told once");
});

test("a companion beside you that runs out of arrows leaves the rest of the run to you", (t) => {
  const [DARK_BOW, DRAGON_ARROW] = [11235, 11212];
  const p = ready(t);
  companion(p, KEYS[0], 99, { WEAPON_SLOT: DARK_BOW, AMMUNITION_SLOT: DRAGON_ARROW });
  const task = { logoutAt: 0, span: HOUR, xp: { Attack: 10_000 }, items: {}, activity: "x", kills: 10, taskKills: 0, damageTaken: 0, killed: { [GRAARDOR]: 10 }, boss: { npcId: GRAARDOR, name: BOSS } };
  const with_ = at.BossAway.estimate(p, GRAARDOR);
  const alone = at.BossAway.estimate(p, GRAARDOR, { team: null });
  const [entry] = [...with_.squad.parts[0].use.values()];
  bank(p, DRAGON_ARROW, Math.ceil(entry.perKill * 20));
  const result = at.Idle.payOut(p, task, 10 * HOUR);
  const wanted = 20 + (10 - 20 / with_.killsPerHour) * alone.killsPerHour;
  near(result.kills, wanted, 0.03, "20 kills together, the rest alone");
  assert.equal(banked(p, DRAGON_ARROW), 0);
  assert.equal(result.stopped, null, "your run goes on");
  assert.match(at.Fight.takeAwayNews(p)[0].name, /Brannock/);
});

test("without companions an away run is what it always was", (t) => {
  const task = { logoutAt: 0, span: HOUR, xp: { Attack: 10_000 }, items: {}, activity: "x", kills: 10, taskKills: 0, damageTaken: 0, killed: { [GRAARDOR]: 10 }, boss: { npcId: GRAARDOR, name: BOSS } };
  const p = ready(t);
  const fight = at.BossAway.estimate(p, GRAARDOR);
  const result = at.Idle.payOut(p, task, 10 * HOUR);
  assert.equal(result.kills, Math.floor(10 * fight.killsPerHour));
});

test("a raid a day when all three are 90, two at 99, only raids completed; the day turns at UTC midnight", (t) => {
  const p = ready(t);
  const raid = "Theatre of Blood";
  const members = [90, 90, 89].map((level, index) => companion(p, KEYS[index], level));
  const noon = Date.UTC(2027, 0, 5, 12);
  const DAY = 24 * HOUR;
  assert.match(Raid.run(p, raid, noon).why, /all three are level 90/);
  members[2].xp = Roster.xpFor(90);
  assert.match(Raid.run(p, raid, noon).why, /Complete a raid/);
  beat(p, raid);
  assert.deepEqual(Raid.raids(p), [{ raid, tier: "Normal" }]);
  assert.match(Raid.run(p, "Chambers of Xeric", noon).why, /yourself first/);
  const before_ = count(p);
  const { loot } = Raid.run(p, raid, noon);
  assert.ok(loot.length > 0);
  for (const [id, amount] of loot) assert.ok(banked(p, id) >= amount, `banked ${id}`);
  assert.equal(count(p), before_);
  assert.match(Raid.run(p, raid, noon + HOUR).why, /tomorrow/);
  assert.match(Raid.run(p, raid, noon - 3 * DAY).why, /tomorrow/, "a clock set back brings no more");
  assert.ok(Raid.run(p, raid, noon + 12 * HOUR).loot, "the next UTC day");
  for (const member of members) member.xp = Roster.xpFor(99);
  assert.ok(Raid.run(p, raid, noon + 5 * DAY).loot && Raid.run(p, raid, noon + 5 * DAY).loot);
  assert.match(Raid.run(p, raid, noon + 5 * DAY).why, /tomorrow/);
});

test("the raid goes by the hardest difficulty beaten", (t) => {
  const p = ready(t);
  KEYS.forEach((key) => companion(p, key, 90));
  const Runs = require("../plugins/idleworld/RaidRuns.IdleWorld");
  p.setAttribute(Runs.RECORDS_ATTRIBUTE, { "Chambers of Xeric": { tier: "Hard", ms: 1 } });
  assert.deepEqual(Raid.raids(p), [{ raid: "Chambers of Xeric", tier: "Hard" }]);
  const asked = [];
  const { ask } = Roster;
  Roster.ask = (name, request) => { asked.push([name, request]); return ask(name, request); };
  t.after(() => { Roster.ask = ask; });
  assert.ok(Raid.run(p, "Chambers of Xeric", START).loot.length > 0);
  const [, chest] = asked.find(([name]) => name === "raid-runs:away-chest");
  assert.equal(chest.runs, 1);
  assert.equal(chest.uniqueChance, Runs.uniqueChance("Chambers of Xeric", "Hard"));
});
