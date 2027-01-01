// Run after `yarn build`: node --test tests/idle-active-bossing.test.cjs
// The Idle World's active-play bossing (custom): NPC Attack on left-click (Settings), auto-prayer
// (AutoPrayer.IdleWorld.js), Momentum (Momentum.IdleWorld.js) and the weekly bounties
// (Bounties.IdleWorld.js, BountyWindow.IdleWorld.js).
process.env.IDLE_WORLD = "1";
const assert = require("node:assert/strict");
const path = require("node:path");
const { before, after, test } = require("node:test");
const { flawsOf, partOf, press, SIZES, textsOf } = require("./helpers/kit-window.cjs");
require("../dist/Server").Server.installProductionPathResolver();
const { CachePipeline } = require("../dist/game/cache/CachePipeline");
const { PluginManager: PM } = require("../dist/plugins/PluginManager");
const { Player } = require("../dist/game/entity/impl/player/Player");
const { PlayerSession } = require("../dist/net/PlayerSession");
const Idle = require("../plugins/idle/Idle.plugin");

const HOUR = 3_600_000;
const VORKATH = 8061;
const [SHARK, DHCB, RUBY_BOLTS_E, ASSEMBLER, PRAYER_POTION, EXT_SUPER_ANTIFIRE, DIVINE_RANGING] = [385, 21012, 21944, 22109, 2434, 22209, 23733];
let core;
before(async () => {
  await CachePipeline.initialize(path.resolve(__dirname, ".."));
  PM.loadFromDirectory(path.resolve(__dirname, "../plugins"));
  core = PM.getCoreApi();
  PM.emitServerStartup({});
});
after(() => PM.emitServerShutdown({}));

let next = 9900;
function player(t, name = null) {
  const ch = { kind: "test", remoteAddress: "127.0.0.1", isOpen: () => true, send: () => true, close() {}, onData() {}, onError() {}, onClose() {} };
  const p = new Player(new PlayerSession(ch));
  p.setIndex(next++); p.setUsername(name ?? `active${next}`); p.setRegistered(true); p.setAttribute("bot-skip-persistence", true);
  p.setLocation(new core.Location(3233, 3295, 0));
  const messages = [];
  p.sendMessage = (message) => messages.push(String(message));
  p.messages = messages;
  t.after(() => p.setRegistered(false));
  return p;
}
const bank = (p, id, amount) => p.getBank(core.Bank.getTabForItem(p, id)).add(new core.Item(id, amount), true);
const inBank = (p, id) => (p.getBanks?.() ?? []).reduce((sum, tab) => sum + (tab?.getAmount?.(id) ?? 0), 0);
const held = (p, id) => p.getInventory().getAmount(id) + inBank(p, id);
const ask = (name, request) => { PM.emitCustomEvent(name, request); return request; };

function vorkathSetup(t) {
  const p = player(t);
  for (const skill of core.Skill.values()) p.getSkillManager().setMaxLevel(skill, 99).setCurrentLevel(skill, 99, true);
  const equipment = p.getEquipment();
  equipment.setItem(core.Equipment.WEAPON_SLOT, new core.Item(DHCB, 1));
  equipment.setItem(core.Equipment.AMMUNITION_SLOT, new core.Item(RUBY_BOLTS_E, 50000));
  equipment.setItem(core.Equipment.CAPE_SLOT, new core.Item(ASSEMBLER, 1));
  p.getInventory().adds(DIVINE_RANGING, 2);
  p.getInventory().adds(PRAYER_POTION, 4);
  p.getInventory().adds(EXT_SUPER_ANTIFIRE, 1);
  p.getInventory().adds(SHARK, 10);
  core.BonusManager.update(p);
  return p;
}
const vorkathNpc = () => new core.NPC(VORKATH, new core.Location(2272, 4065, 0));

// ---------------------------------------------------------------- tap to attack

test("the Idle World starts NPC 'Attack' on left-click, and keeps the player's own choice", (t) => {
  const p = player(t);
  PM.emitPlayerLogin({ player: p, username: p.getUsername() });
  assert.equal(p.getPacketSender().getVarp(1306), 2, "left-click where available: Attack on any monster, whatever its level");
  const chose = player(t);
  chose.setAttribute("settings:values", { "varp:1306": 0 });
  PM.emitPlayerLogin({ player: chose, username: chose.getUsername() });
  assert.equal(chose.getPacketSender().getVarp(1306), 0, "an explicit Settings choice wins");
});

// ---------------------------------------------------------------- auto-prayer

const AutoPrayer = require("../plugins/idleworld/AutoPrayer.IdleWorld");
const protections = (p) => {
  const P = core.PrayerHandler;
  return [P.PROTECT_FROM_MELEE, P.PROTECT_FROM_MISSILES, P.PROTECT_FROM_MAGIC].filter((prayer) => P.isActivated(p, prayer));
};

test("auto-prayer is off by default; on, it switches the protection prayer before each boss attack", (t) => {
  const p = vorkathSetup(t);
  const P = core.PrayerHandler;
  const npc = vorkathNpc();
  AutoPrayer._test.hitPrepare({ attacker: npc, target: p, combatType: core.CombatType.MAGIC });
  assert.deepEqual(protections(p), [], "off by default");
  assert.equal(ask("idleworld:auto-prayer", { player: p }).on, true);
  assert.match(p.messages.at(-1), /Auto-prayer on/);
  AutoPrayer._test.hitPrepare({ attacker: npc, target: p, combatType: core.CombatType.MAGIC });
  assert.deepEqual(protections(p), [P.PROTECT_FROM_MAGIC]);
  AutoPrayer._test.hitPrepare({ attacker: npc, target: p, combatType: core.CombatType.RANGED });
  assert.deepEqual(protections(p), [P.PROTECT_FROM_MISSILES], "switched for the next style");
  assert.ok(!P.isActivated(p, P.RIGOUR ?? -1), "never another prayer");
  // A non-boss doesn't count.
  const cow = new core.NPC(2790, new core.Location(3253, 3270, 0));
  AutoPrayer._test.hitPrepare({ attacker: cow, target: p, combatType: core.CombatType.MELEE });
  assert.deepEqual(protections(p), [P.PROTECT_FROM_MISSILES]);
  // No boss attack for a while: the prayer it turned on goes off.
  AutoPrayer._test.advance(20);
  AutoPrayer._test.playerTick({ player: p });
  assert.deepEqual(protections(p), []);
  assert.equal(ask("idleworld:auto-prayer", { player: p }).on, false);
  assert.match(p.messages.at(-1), /Auto-prayer off/);
});

test("auto-prayer needs the prayer's level and prayer points", (t) => {
  const p = vorkathSetup(t);
  AutoPrayer.set(p, true);
  p.getSkillManager().setMaxLevel(core.Skill.PRAYER, 40).setCurrentLevel(core.Skill.PRAYER, 40, true);
  assert.equal(AutoPrayer.attackComing(p, vorkathNpc(), "melee"), false, "Protect from Melee needs 43");
  assert.match(p.messages.at(-1), /needs Prayer 43/);
  assert.equal(AutoPrayer.attackComing(p, vorkathNpc(), "ranged"), true, "Protect from Missiles at 40");
  AutoPrayer.release(p);
  p.getSkillManager().setCurrentLevel(core.Skill.PRAYER, 0, true);
  assert.equal(AutoPrayer.attackComing(p, vorkathNpc(), "magic"), false, "no points");
  assert.deepEqual(protections(p), []);
});

test("knocked-out protection prayers: auto-prayer puts the right one back as soon as it can", (t) => {
  const p = vorkathSetup(t);
  const P = core.PrayerHandler;
  AutoPrayer.set(p, true);
  p.getCombat().getPrayerBlockTimer().start(3);
  const before = p.messages.length;
  assert.equal(AutoPrayer.attackComing(p, vorkathNpc(), "magic"), false);
  AutoPrayer._test.playerTick({ player: p });
  assert.deepEqual(protections(p), [], "not while they're out");
  assert.ok(!p.messages.slice(before).some((m) => /disabled/.test(m)), "no nagging about it");
  p.getCombat().getPrayerBlockTimer().stop();
  AutoPrayer._test.playerTick({ player: p });
  assert.deepEqual(protections(p), [P.PROTECT_FROM_MAGIC]);
});

test("a Boss trial fought with auto-prayer on counts as hinted (no Hard win)", (t) => {
  const p = vorkathSetup(t);
  const Trial = require("../plugins/idleworld/Trial.IdleWorld");
  p.setAttribute("boss-trial:hints-off", true);
  AutoPrayer.set(p, true);
  const npc = vorkathNpc();
  Trial._test.readied.set(p, "Vorkath");
  PM.emitCustomEvent("boss-trial:attack", { player: p, npc, claimed: false });
  const won = [];
  const emit = PM.emitCustomEvent;
  PM.emitCustomEvent = function (name, payload) { if (name === "bosstrial:won") won.push(payload.difficulty); return emit.apply(this, arguments); };
  t.after(() => { PM.emitCustomEvent = emit; });
  Trial._test.npcDied({ killer: p, npc });
  assert.deepEqual(won, ["normal"]);
});

test("auto-prayer leaves a boss no prayer stops alone (the Kraken), and there's no hint for it", (t) => {
  const p = vorkathSetup(t);
  AutoPrayer.set(p, true);
  const attack = (id) => PM.emitCombatHitPrepare({ attacker: new core.NPC(id, new core.Location(2272, 4065, 0)), target: p, combatType: core.CombatType.MAGIC });
  attack(494);
  assert.deepEqual(protections(p), []);
  attack(VORKATH);
  assert.deepEqual(protections(p), [core.PrayerHandler.PROTECT_FROM_MAGIC]);
});

test("the Nightmare's cursed attacks keep the shuffled prayer when they land", (t) => {
  const p = vorkathSetup(t);
  AutoPrayer.set(p, true);
  const PrayerHint = require("../plugins/idleworld/PrayerHint.IdleWorld");
  const Fight = require("../plugins/bosses/nightmare/Fight.Nightmare");
  const npc = new core.NPC(9425, new core.Location(3870, 9948, 0));
  // spawnSleeping marks her as saying each attack's prayer herself.
  const fight = Object.create((Fight.Fight ?? Fight).prototype);
  Object.assign(fight, { dream: { spawn: () => npc }, totems: [], players: () => [] });
  try { fight.spawnSleeping(); } catch { /* the rest of her arena isn't needed here */ }
  assert.equal(PrayerHint.tellsStyle(npc), true);
  PM.emitCustomEvent("boss-trial:attack-style", { player: p, npc, style: "ranged" }); // her melee, cursed
  assert.deepEqual(protections(p), [core.PrayerHandler.PROTECT_FROM_MISSILES]);
  PM.emitCombatHitPrepare({ attacker: npc, target: p, combatType: core.CombatType.MELEE });
  assert.deepEqual(protections(p), [core.PrayerHandler.PROTECT_FROM_MISSILES]);
});

// ---------------------------------------------------------------- Momentum

const Momentum = require("../plugins/idleworld/Momentum.IdleWorld");
const Autopilot = require("../plugins/idleworld/Autopilot.IdleWorld");

test("a boss kill you make yourself banks 1h of Momentum, up to 24h; the autopilot's kills bank none", (t) => {
  const p = vorkathSetup(t);
  assert.equal(Momentum.of(p, "Vorkath"), 0);
  Momentum._test.npcDied({ killer: p, npc: vorkathNpc() });
  assert.equal(Momentum.of(p, "Vorkath"), HOUR);
  assert.match(p.messages.at(-1), /Momentum: Vorkath 1h stored/);
  assert.equal(ask("idleworld:momentum", { player: p, boss: "Vorkath", ms: 0 }).ms, HOUR);
  for (let i = 0; i < 40; i++) Momentum._test.npcDied({ killer: p, npc: vorkathNpc() });
  assert.equal(Momentum.of(p, "Vorkath"), 24 * HOUR, "capped at 24 hours");
  const other = vorkathSetup(t);
  Autopilot._test.runs.set(other, { kind: "boss", name: "Vorkath" });
  t.after(() => Autopilot._test.runs.delete(other));
  Momentum._test.npcDied({ killer: other, npc: vorkathNpc() });
  assert.equal(Momentum.of(other, "Vorkath"), 0, "an autopilot kill is idling, not your own");
});

test("the autopilot's live boss fight uses Momentum tick by tick and hits 25% harder meanwhile", (t) => {
  const p = vorkathSetup(t);
  Momentum._test.setFor(p, "Vorkath", 1200);
  assert.equal(Momentum.liveTick(p, "Vorkath"), 1.25);
  assert.equal(Momentum.liveTick(p, "Vorkath"), 1.25);
  assert.equal(Momentum.liveTick(p, "Vorkath"), 1, "used up");
  assert.equal(Momentum.of(p, "Vorkath"), 0);
});

function awayRun(p) {
  p.setAttribute("boss-trial:unlocked", ["Vorkath"]);
  bank(p, SHARK, 20000);
  bank(p, PRAYER_POTION, 20000);
  bank(p, EXT_SUPER_ANTIFIRE, 2000);
  bank(p, DIVINE_RANGING, 2000);
  return { logoutAt: Date.now() - 2 * HOUR, span: HOUR, xp: { Ranged: 1 }, items: {}, activity: "fighting Vorkath", kills: 20, taskKills: 0, damageTaken: 0, killed: { [VORKATH]: 20 }, tokens: {}, boss: { npcId: VORKATH, boss: "Vorkath" } };
}

test("the away payout runs its stored Momentum at +25% kill speed and uses it up; no bonus without it", (t) => {
  const plain = vorkathSetup(t);
  const BossAway = require("../plugins/idleworld/BossAway.IdleWorld");
  const task = awayRun(plain);
  const msPerKill = HOUR / BossAway.estimate(plain, VORKATH).killsPerHour; // before the trip drinks the potions carried
  const base = Idle._test.payOut(plain, task, 2 * HOUR);
  assert.equal(base.kills, Math.floor((2 * HOUR) / msPerKill + 1e-9), "no Momentum, no bonus");
  assert.equal(base.momentum, null);
  const boosted = vorkathSetup(t);
  Momentum._test.setFor(boosted, "Vorkath", HOUR);
  const result = Idle._test.payOut(boosted, awayRun(boosted), 2 * HOUR);
  assert.equal(result.kills, Math.floor((1.25 * HOUR + HOUR) / msPerKill + 1e-9), "the first hour at 1.25x");
  assert.ok(result.kills > base.kills);
  assert.equal(result.momentum.usedMs, HOUR);
  assert.equal(Momentum.of(boosted, "Vorkath"), 0, "used up");
  assert.match(Momentum.recapLine("Vorkath", result.momentum.usedMs, 0), /Momentum: 1h at \+25% kill speed on Vorkath, all used/);
  // More than the run: what the run covered is used, the rest stays.
  const rich = vorkathSetup(t);
  Momentum._test.setFor(rich, "Vorkath", 5 * HOUR);
  const long = Idle._test.payOut(rich, awayRun(rich), 2 * HOUR);
  assert.ok(long.momentum.usedMs <= 2 * HOUR && long.momentum.usedMs > 1.9 * HOUR, `${long.momentum.usedMs}`);
  assert.ok(Math.abs(Momentum.of(rich, "Vorkath") - (5 * HOUR - long.momentum.usedMs)) < 1);
  assert.equal(long.kills, Math.floor((2 * HOUR * 1.25) / msPerKill + 1e-9));
});

test("Momentum maths: kills in a span and the time kills take agree", () => {
  const msPerKill = 120_000;
  assert.equal(Momentum.killsIn(HOUR, msPerKill, 0), 30);
  assert.equal(Momentum.killsIn(HOUR, msPerKill, HOUR), 37);
  assert.equal(Momentum.killsIn(2 * HOUR, msPerKill, HOUR), 67);
  assert.equal(Momentum.timeFor(30, msPerKill, 0), HOUR);
  assert.equal(Momentum.timeFor(37.5, msPerKill, HOUR), HOUR);
  assert.equal(Momentum.timeFor(67.5, msPerKill, HOUR), 2 * HOUR);
});

test("the Boss log shows Momentum on the card and in the details", (t) => {
  const p = vorkathSetup(t);
  p.setAttribute("gear-locks:beaten", { Vorkath: 1 });
  Momentum._test.setFor(p, "Vorkath", 3 * HOUR);
  const BossLog = require("../plugins/bossmastery/mastery/BossLog.BossMastery");
  const boss = BossLog.BOSSES.find((entry) => entry.name === "Vorkath");
  assert.equal(BossLog.cardOf(p, boss).momentum, 3 * HOUR);
  assert.match(BossLog.panelOf(p, boss, false).status.join(" ").replace(/<[^>]*>/g, ""), /Momentum: 3h/);
});

// ---------------------------------------------------------------- weekly bounties

const Bounties = require("../plugins/idleworld/Bounties.IdleWorld");
const BountyWindow = require("../plugins/idleworld/BountyWindow.IdleWorld");
const all = () => true;
const MONDAY = Date.UTC(2026, 11, 14, 12); // Monday 14 December 2026, noon UTC

test("weeks start Monday 00:00: UTC, or the player's own clock in the browser build", () => {
  assert.equal(Bounties.weekOf(Date.UTC(2026, 11, 13, 23, 59), false).key, "2026-12-07");
  assert.equal(Bounties.weekOf(Date.UTC(2026, 11, 14, 0, 0), false).key, "2026-12-14");
  assert.equal(Bounties.weekOf(MONDAY, false).end, Date.UTC(2026, 11, 21));
  const tz = process.env.TZ;
  process.env.TZ = "America/New_York";
  try {
    // 03:00 UTC Monday is still Sunday evening in New York.
    assert.equal(Bounties.weekOf(Date.UTC(2026, 11, 14, 3), true).key, "2026-12-07");
    assert.equal(Bounties.weekOf(Date.UTC(2026, 11, 14, 6), true).key, "2026-12-14");
  } finally {
    if (tz === undefined) delete process.env.TZ; else process.env.TZ = tz;
  }
});

test("three bounty bosses a week, the same for the same account and week, varied week to week", (t) => {
  const p = player(t, "bountyhunter");
  const one = Bounties.pick(p, "2026-12-14", 3, [], [], all);
  assert.equal(one.length, 3);
  assert.deepEqual(Bounties.pick(p, "2026-12-14", 3, [], [], all), one, "deterministic");
  const nextWeek = Bounties.pick(p, "2026-12-21", 3, one, [], all);
  assert.ok(nextWeek.every((boss) => !one.includes(boss)), "none of last week's");
  const someoneElse = player(t, "someoneelse");
  assert.notDeepEqual(Bounties.pick(someoneElse, "2026-12-14", 3, [], [], all), one);
  // Only the unlocked bosses; short of them, tier I bosses fill in.
  const Data = require("../plugins/bossmastery/mastery/Data.BossMastery");
  const few = Bounties.pick(p, "2026-12-14", 3, [], [], (boss) => boss === "Vorkath");
  assert.equal(few[0], "Vorkath");
  assert.ok(few.slice(1).every((boss) => Data.tierOf(boss).index === 0));
  assert.ok(Bounties.candidates().every((boss) => !Data.isRaid(boss)), "no raids");
});

function weekWith(p, bosses, now = MONDAY, extra = {}) {
  p.setAttribute(Bounties.ATTRIBUTE, { week: Bounties.weekOf(now, false).key, bosses: bosses.map((boss) => ({ boss, kills: 0 })), streak: 0, grandGiven: false, previous: [], chests: [], ...extra });
}
const own = (p, boss, now = MONDAY) => Bounties.ownKill({ player: p, boss }, now);

test("bounty progress counts your own kills only; five finish it, all of them give the Grand chest", (t) => {
  const p = vorkathSetup(t);
  weekWith(p, ["Vorkath", "Zulrah", "King Black Dragon"], Date.now());
  // The autopilot's simulated kill: nothing.
  Autopilot._test.runs.set(p, { kind: "boss", name: "Vorkath" });
  Momentum._test.npcDied({ killer: p, npc: vorkathNpc() });
  Autopilot._test.runs.delete(p);
  assert.equal(Bounties.load(p).bosses[0].kills, 0);
  // Kills paid while away: nothing.
  Idle._test.payOut(p, awayRun(p), HOUR);
  assert.equal(Bounties.load(p).bosses[0].kills, 0, "away kills don't count");
  // Your own kill.
  Momentum._test.npcDied({ killer: p, npc: vorkathNpc() });
  assert.equal(Bounties.load(p).bosses[0].kills, 1);
  assert.match(p.messages.join("\n"), /Weekly bounty: Vorkath 1\/5/);
  for (let i = 0; i < 6; i++) own(p, "Vorkath", Date.now());
  assert.equal(Bounties.load(p).bosses[0].kills, 5, "stops at 5");
  assert.deepEqual(Bounties.chests(p).map((chest) => [chest.kind, chest.boss]), [["bounty", "Vorkath"]]);
  assert.match(p.messages.join("\n"), /Weekly bounty done! Your Vorkath Bounty chest is waiting at the hub\./);
  for (const boss of ["Zulrah", "King Black Dragon"]) for (let i = 0; i < 5; i++) own(p, boss, Date.now());
  const kinds = Bounties.chests(p).map((chest) => chest.kind);
  assert.deepEqual(kinds, ["bounty", "bounty", "bounty", "grand"]);
  assert.deepEqual(Bounties.chests(p).at(-1).bosses, ["Vorkath", "Zulrah", "King Black Dragon"]);
  assert.match(p.messages.join("\n"), /Every weekly bounty done!/);
});

test("chest chances scale with a unique's value: min(20%, 3M / value), Grand min(50%, 15M / value)", () => {
  assert.equal(Bounties.oneIn(Bounties.chanceFor(1_200_000_000, 3_000_000, 0.2)), "1 in 400");
  assert.equal(Bounties.chanceFor(5_000_000, 3_000_000, 0.2), 0.2, "a cheap unique hits the cap");
  assert.equal(Bounties.oneIn(Bounties.chanceFor(1_200_000_000, 15_000_000, 0.5)), "1 in 80");
  assert.equal(Bounties.chanceFor(10_000_000, 15_000_000, 0.5), 0.5);
  // The weighted roll: the unique by its table weight, then its chance.
  const list = [{ itemId: 1, weight: 3, chance: 0.1 }, { itemId: 2, weight: 1, chance: 0.5 }];
  assert.ok(Math.abs(Bounties.overallChance(list) - (0.75 * 0.1 + 0.25 * 0.5)) < 1e-12);
  const rolls = [0.8, 0.4]; // picks the second (0.8 x 4 = 3.2 > 3), then lands under 0.5
  assert.equal(Bounties.rollUnique(list, () => rolls.shift()).itemId, 2);
  assert.equal(Bounties.rollUnique(list, () => 0.99), null);
});

test("Vorkath's uniques: no pet, each with its value's chance; the window shows them before opening", (t) => {
  const p = vorkathSetup(t);
  const list = Bounties.uniquesOf(p, "Vorkath");
  assert.ok(list.length >= 2, `${list.length} uniques`);
  const names = list.map((drop) => Bounties.itemName(drop.itemId));
  assert.ok(!names.some((name) => /vorki/i.test(name)), `no pet: ${names}`);
  for (const drop of list) assert.ok(drop.chance > 0 && drop.chance <= 0.2 && Math.abs(drop.chance - Math.min(0.2, 3e6 / drop.value)) < 1e-12);
  weekWith(p, ["Vorkath", "Zulrah", "King Black Dragon"], Date.now());
  BountyWindow.open({ player: p });
  press(BountyWindow.WINDOW, p, /^Vorkath$/);
  assert.equal(textsOf(BountyWindow.WINDOW, p).filter((line) => /^1 in \d/.test(line)).length, list.length, "chances on screen");
  assert.ok(partOf(BountyWindow.WINDOW, p, /^Any: 1 in/));
  assert.deepEqual(flawsOf(BountyWindow.WINDOW.sceneOf(p, SIZES.portrait)), []);
});

const points = (p) => ask("tasks:points-earned", { player: p, points: null }).points ?? 0;
const favour = (p) => ask("sacrifice:query", { player: p, balance: 0 }).balance ?? 0;

test("a Bounty chest pays its key, task points and favour, and its unique only on a winning roll", (t) => {
  const p = vorkathSetup(t);
  weekWith(p, ["Vorkath", "Zulrah", "King Black Dragon"], Date.now());
  for (let i = 0; i < 5; i++) own(p, "Vorkath", Date.now());
  const [chest] = Bounties.chests(p);
  const pay = Bounties.payOf(chest);
  assert.deepEqual(pay.keys, [[50028, 1]], "a silver key for tier II");
  assert.equal(pay.points, 100);
  const beforePoints = points(p);
  const beforeFavour = favour(p);
  const lost = Bounties.open(p, chest.index, null, () => 0.999999);
  assert.equal(lost.won, null);
  lost.deliver(p);
  assert.equal(held(p, 50028), 1);
  assert.equal(points(p) - beforePoints, 100);
  assert.equal(favour(p) - beforeFavour, 25000);
  assert.equal(Bounties.chests(p).length, 0, "opened once");
  assert.match(Bounties.open(p, 0), /no chest/);
  // A winning roll: the unique goes to you and the collection log.
  for (let i = 0; i < 5; i++) own(p, "Zulrah", Date.now());
  const zulrah = Bounties.chests(p).find((each) => each.boss === "Zulrah");
  const win = Bounties.open(p, zulrah.index, null, () => 0);
  assert.ok(win.won, "rolled 0: the first unique, and it lands");
  win.deliver(p);
  assert.equal(held(p, win.won.itemId), 1);
  assert.ok(ask("collection-log:obtained", { player: p, itemId: win.won.itemId, count: 0 }).count > 0);
});

test("the Grand chest rolls with 5x the budget for the boss you pick, aimed at a unique you don't own if you like", (t) => {
  const p = vorkathSetup(t);
  weekWith(p, ["Vorkath", "Zulrah", "King Black Dragon"], Date.now());
  for (const boss of ["Vorkath", "Zulrah", "King Black Dragon"]) for (let i = 0; i < 5; i++) own(p, boss, Date.now());
  const grand = Bounties.chests(p).find((chest) => chest.kind === "grand");
  assert.match(Bounties.open(p, grand.index, null), /Pick the bounty boss/);
  const roll = Bounties.rollOf(p, grand, { boss: "Vorkath" });
  for (const drop of roll.list) assert.ok(Math.abs(drop.chance - Math.min(0.5, 15e6 / drop.value)) < 1e-12);
  const target = roll.list.find((drop) => !drop.owned);
  const aimed = Bounties.rollOf(p, grand, { boss: "Vorkath", itemId: target.itemId });
  assert.deepEqual(aimed.list.map((drop) => drop.itemId), [target.itemId]);
  assert.equal(aimed.chance, target.chance);
  const pay = Bounties.payOf(grand);
  assert.equal(pay.points, 600);
  const result = Bounties.open(p, grand.index, { boss: "Vorkath", itemId: target.itemId }, () => 0);
  assert.equal(result.won.itemId, target.itemId);
  result.deliver(p);
  assert.equal(held(p, 50029), 2, "two gold keys");
});

// ---------------------------------------------------------------- the Bounty chest in the hub

const BountyChest = require("../plugins/idleworld/BountyChest.IdleWorld");
const RollWindow = require("../plugins/interface/rollWindow");
const GAUNTLET_CHEST = 35988; // The Gauntlet's Reward Chest: the Bounty chest's look
const chestObject = () => core.ObjectManager.objectsAt(BountyChest.location()).find((object) => object.getId() === BountyChest.CHEST.id);
const atChest = (p) => {
  p.setLocation(BountyChest.landing());
  return p;
};
const clickChest = (p, clickType) => {
  const object = chestObject();
  const spot = BountyChest.location();
  return PM.emitObjectInteraction({ player: p, object, objectId: object.getId(), location: { x: spot.getX(), y: spot.getY(), z: spot.getZ() }, clickType, handled: false });
};
const finishRoll = () => { for (let tick = 0; tick <= RollWindow.SPIN_TICKS + 1; tick++) core.TaskManager.process(); };
/** The strings the window sends while `run` runs. */

test("the Bounty chest stands in the hub (Idle World): its own loc with the Gauntlet chest's look, Open and Check", () => {
  const object = chestObject();
  assert.ok(object, "placed by the hub");
  const definition = object.getDefinition();
  assert.equal(definition.getName(), "Bounty chest");
  assert.deepEqual(definition.getInteractions().slice(0, 2), ["Open", "Check"]);
  assert.deepEqual(core.CacheDefinitions.getObject(BountyChest.CHEST.id).models, core.CacheDefinitions.getObject(GAUNTLET_CHEST).models);
  assert.equal(core.ObjectDefinition.forId(GAUNTLET_CHEST).getName(), "Reward Chest", "the Gauntlet's chest is unchanged");
  const hub = require("../plugins/world/data/edgeville-hub.json");
  const lootChest = hub.objects.find((entry) => entry.name === "Loot chest");
  const spot = BountyChest.location();
  assert.ok(Math.max(Math.abs(spot.getX() - lootChest.x), Math.abs(spot.getY() - lootChest.y)) <= 3, "near the Loot chest");
});

test("Open at the Bounty chest opens a waiting chest once, with the open-chest animation and its chance", (t) => {
  const p = atChest(vorkathSetup(t));
  const animations = [];
  p.performAnimation = (animation) => animations.push(animation.getId?.() ?? animation.id);
  weekWith(p, ["Vorkath", "Zulrah", "King Black Dragon"], Date.now());
  for (let i = 0; i < 5; i++) own(p, "Vorkath", Date.now());
  assert.equal(Bounties.chests(p).length, 1);
  assert.equal(clickChest(p, 1), true, "Open is handled");
  assert.equal(RollWindow.isRolling(p), true, "the reveal spins");
  assert.equal(Bounties.chests(p).length, 0, "taken off the list");
  assert.deepEqual(animations, [536], "human_openchest");
  assert.match(p.messages.join("\n"), /You open your Vorkath Bounty chest: unique roll 1 in \d/);
  finishRoll();
  assert.equal(held(p, 50028), 1, "the silver key, paid at the reveal");
  // Again: nothing waits now, and nothing more is paid.
  p.messages.length = 0;
  clickChest(p, 1);
  finishRoll();
  assert.equal(held(p, 50028), 1, "paid once");
  assert.match(p.messages.join("\n"), /No bounty chest is waiting\. This week's bounties: Vorkath 5\/5 \(opened\), Zulrah 0\/5, King Black Dragon 0\/5\./);
});

test("Open with nothing waiting gives this week's bounties and the window; Check opens the window", (t) => {
  const p = atChest(player(t));
  weekWith(p, ["Vorkath", "Zulrah", "King Black Dragon"], Date.now());
  for (let i = 0; i < 2; i++) own(p, "Zulrah", Date.now());
  clickChest(p, 1);
  assert.match(p.messages.join("\n"), /No bounty chest is waiting\. This week's bounties: Vorkath 0\/5, Zulrah 2\/5, King Black Dragon 0\/5\./);
  assert.equal(p.getInterfaceId(), BountyWindow.GROUP_ID);
  p.setInterfaceId(-1);
  clickChest(p, 2);
  assert.equal(p.getInterfaceId(), BountyWindow.GROUP_ID, "Check");
});

test("the window no longer opens chests away from the Bounty chest: its button takes you there", (t) => {
  const p = vorkathSetup(t); // in Varrock
  weekWith(p, ["Vorkath", "Zulrah", "King Black Dragon"], Date.now());
  for (let i = 0; i < 5; i++) own(p, "Vorkath", Date.now());
  BountyWindow.open({ player: p });
  press(BountyWindow.WINDOW, p, /^To chest \(1\)$/);
  assert.equal(Bounties.chests(p).length, 1, "still waiting");
  assert.equal(RollWindow.isRolling(p), false);
  // At the chest the same button opens it.
  atChest(p);
  BountyWindow.open({ player: p });
  press(BountyWindow.WINDOW, p, /^Open chest \(1\)$/);
  assert.equal(Bounties.chests(p).length, 0, "opened at the chest");
  finishRoll();
});

test("the Grand chest at the Bounty chest: Open shows its choice, the pick and chance, then rolls it", (t) => {
  const p = atChest(vorkathSetup(t));
  weekWith(p, ["Vorkath", "Zulrah", "King Black Dragon"], Date.now());
  for (const boss of ["Vorkath", "Zulrah", "King Black Dragon"]) for (let i = 0; i < 5; i++) own(p, boss, Date.now());
  for (let i = 0; i < 3; i++) { clickChest(p, 1); finishRoll(); }
  assert.deepEqual(Bounties.chests(p).map((chest) => chest.kind), ["grand"]);
  clickChest(p, 1);
  assert.equal(p.getInterfaceId(), BountyWindow.GROUP_ID, "the window, on the Grand chest's choice");
  assert.equal(Bounties.chests(p).length, 1, "not rolled before a boss is picked");
  press(BountyWindow.WINDOW, p, /^Vorkath$/);
  assert.ok(partOf(BountyWindow.WINDOW, p, /^Any: 1 in/), "the chance shows before rolling");
  assert.deepEqual(flawsOf(BountyWindow.WINDOW.sceneOf(p, SIZES.portrait)), []);
  const gold = held(p, 50029);
  press(BountyWindow.WINDOW, p, /^Open chest \(1\)$/);
  assert.equal(Bounties.chests(p).length, 0);
  assert.match(p.messages.join("\n"), /You open your Grand bounty chest: unique roll 1 in/);
  finishRoll();
  assert.equal(held(p, 50029) - gold, 2, "the Grand chest's two gold keys");
});

test("streak: each unbroken full week adds 10% task points, up to +50%; a missed week ends it; a new week rolls over", (t) => {
  const p = player(t, "streaker");
  let week = MONDAY;
  const finishWeek = (now) => {
    const view = Bounties.refresh(p, now, { local: false, unlocked: all });
    for (const entry of view.bosses) for (let i = 0; i < 5; i++) own(p, entry.boss, now);
  };
  // Week rollover keeps chests and starts fresh bosses.
  const first = Bounties.refresh(p, week, { local: false, unlocked: all });
  assert.equal(first.streak, 0);
  for (let i = 0; i < 7; i++) {
    finishWeek(week);
    week += 7 * 24 * HOUR;
    const view = Bounties.refresh(p, week, { local: false, unlocked: all });
    assert.equal(view.streak, i + 1);
    assert.ok(view.bosses.every((entry) => entry.kills === 0), "fresh bounties");
  }
  assert.equal(Bounties.streakBonus(7), 0.5, "capped at +50%");
  finishWeek(week);
  const chest = Bounties.chests(p).at(-2);
  assert.equal(chest.bonus, 0.5);
  assert.equal(Bounties.payOf(chest).points, Math.round(Bounties.DATA.relicPoints[chest.tier] * 1.5));
  assert.ok(Bounties.chests(p).length > 8, "unopened chests wait past the week");
  // A week skipped: the streak is gone.
  week += 14 * 24 * HOUR;
  assert.equal(Bounties.refresh(p, week, { local: false, unlocked: all }).streak, 0);
  // A week not finished: gone too.
  own(p, Bounties.load(p).bosses[0].boss, week);
  week += 7 * 24 * HOUR;
  assert.equal(Bounties.refresh(p, week, { local: false, unlocked: all }).streak, 0);
});

test("Bounty Hunter (Sacrifice) adds a fourth bounty boss, and the Grand chest needs all four", (t) => {
  const p = player(t, "hunter4");
  assert.equal(Bounties.refresh(p, MONDAY, { local: false, unlocked: all }).bosses.length, 3);
  p.setAttribute("sacrifice:lifetime", 600_000);
  p.setAttribute("sacrifice:boons", { "bounty-hunter": 1 });
  const view = Bounties.refresh(p, MONDAY, { local: false, unlocked: all });
  assert.equal(view.bosses.length, 4, "joins this week at once");
  for (const entry of view.bosses.slice(0, 3)) for (let i = 0; i < 5; i++) own(p, entry.boss);
  assert.ok(!Bounties.chests(p).some((chest) => chest.kind === "grand"));
  for (let i = 0; i < 5; i++) own(p, view.bosses[3].boss);
  assert.ok(Bounties.chests(p).some((chest) => chest.kind === "grand"));
});

test("the hub menu has Weekly bounties and Auto-prayer", () => {
  const file = require.resolve("../plugins/hubmenu/HubMenu.plugin");
  const names = require(file).rows().map((row) => row.name);
  assert.ok(names.includes("Weekly bounties"));
  assert.ok(names.includes("Auto-prayer"));
});
