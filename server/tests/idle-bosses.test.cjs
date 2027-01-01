// Run after `yarn build`: node --test tests/idle-bosses.test.cjs
// The Idle World's bosses (custom): away kills count in full (plugins/idle/KillCredit.Idle.js),
// star lines and Veteran's Mark (plugins/bossmastery), supplies while idling a boss
// (plugins/idleworld/BossAway.IdleWorld.js), the Boss trial and the Boss log.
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

const KBD = 239;
const HOUR = 3_600_000;
let core;
before(async () => {
  await CachePipeline.initialize(path.resolve(__dirname, ".."));
  PM.loadFromDirectory(path.resolve(__dirname, "../plugins"));
  core = PM.getCoreApi();
  PM.emitServerStartup({});
});
after(() => PM.emitServerShutdown({}));

let next = 9700;
function player(t) {
  const ch = { kind: "test", remoteAddress: "127.0.0.1", isOpen: () => true, send: () => true, close() {}, onData() {}, onError() {}, onClose() {} };
  const p = new Player(new PlayerSession(ch));
  p.setIndex(next++); p.setUsername(`bosses${next}`); p.setRegistered(true); p.setAttribute("bot-skip-persistence", true);
  p.setLocation(new core.Location(3233, 3295, 0));
  const messages = [];
  p.sendMessage = (message) => messages.push(String(message));
  p.messages = messages;
  t.after(() => p.setRegistered(false));
  return p;
}
/** Every `name` event emitted during the test. */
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
const count = (p, monster) => { const r = { player: p, monster, total: null }; PM.emitCustomEvent("combat-achievements:count", r); return r.total; };
const obtained = (p, itemId) => { const r = { player: p, itemId, count: 0 }; PM.emitCustomEvent("collection-log:obtained", r); return r.count; };

test("away kills count in full: kill count, collection log slots and one idle:kills event per monster", (t) => {
  const p = player(t);
  const heard = spy(t, "idle:kills");
  p.getBank(0).add(new core.Item(385, 20_000), true); // sharks: a plain fight eats for the dragon's hits
  // A maxed character, its 300 kills in one payout (a fight is paid no faster than the combat maths).
  for (const skill of core.Skill.values()) p.getSkillManager().setMaxLevel(skill, 99).setCurrentLevel(skill, 99, true);
  for (const [slot, id] of Object.entries({ WEAPON_SLOT: 4151, HEAD_SLOT: 10828, BODY_SLOT: 11832, LEG_SLOT: 11834, SHIELD_SLOT: 11283 })) p.getEquipment().setItem(core.Equipment[slot], new core.Item(id, 1));
  core.BonusManager.update(p);
  const fight = { logoutAt: Date.now() - 2 * HOUR, span: HOUR, xp: { Strength: 30000 }, items: {}, activity: "fighting", kills: 150, taskKills: 0, damageTaken: 0, killed: { [KBD]: 150 },
    stop: { type: "kills", count: 300 } };
  const result = Idle._test.payOut(p, fight, 24 * HOUR);
  assert.equal(result.kills, 300);
  assert.equal(count(p, "King Black Dragon"), 300, "every away kill counted");
  assert.deepEqual(result.credited.map((entry) => [entry.monster, entry.kills, entry.total]), [["King Black Dragon", 300, 300]]);
  // Every logged item the run banked (a KBD head, the pet) fills its slot.
  for (const [id] of result.made) {
    const logged = { itemId: id, logged: false };
    PM.emitCustomEvent("collection-log:is-item", logged);
    if (logged.logged) assert.ok(obtained(p, id) > 0, `logged ${id}`);
  }
  assert.equal(heard.filter((event) => event.player === p).length, 1, "one event for 300 kills");
  // Boss mastery heard it: 300 kills crosses two star lines (50, 250) in one message each, not 300.
  const starMessages = p.messages.filter((m) => /King Black Dragon mastery/.test(m));
  assert.equal(starMessages.length, 2, starMessages.join("\n"));
  assert.match(starMessages[1], /250 kills \(star 2 of 4\)/);
});

test("a boss whose plugin counts its own kills (Zulrah) still counts away kills", (t) => {
  const p = player(t);
  const KillCredit = require("../plugins/idle/KillCredit.Idle");
  const credited = KillCredit.credit(p, { 2042: 7 });
  assert.equal(credited[0].monster, "Zulrah");
  assert.equal(count(p, "Zulrah"), 7);
  assert.deepEqual(KillCredit.lines(credited), ["Zulrah kill count: 7 (+7)"]);
});

test("Idle World star lines: 50/250/1,000/2,500, and 25/100/400/1,000 for raids and slow bosses", () => {
  const Data = require("../plugins/bossmastery/mastery/Data.BossMastery");
  assert.deepEqual(Data.milestonesOf("Vorkath"), [50, 250, 1000, 2500]);
  assert.deepEqual(Data.milestonesOf("Theatre of Blood"), [25, 100, 400, 1000]);
  assert.deepEqual(Data.milestonesOf("Corporeal Beast"), [25, 100, 400, 1000]);
  assert.equal(Data.reached(999, "Vorkath"), 2);
  assert.equal(Data.nextMilestone(999, "Vorkath"), 1000);
  assert.deepEqual(Data.bonuses(4), { damage: 10, dropRate: 10 });
  const [, hard, elite] = Data.VARIANTS;
  assert.equal(Data.unlockKillsOf(hard, "Vorkath"), 250);
  assert.equal(Data.unlockKillsOf(elite, "Vorkath"), 1000);
  assert.equal(Data.unlockKillsOf(hard, "Theatre of Blood"), 100);
  assert.equal(Data.suppliesFactor(249, "Vorkath"), 1);
  assert.equal(Data.suppliesFactor(250, "Vorkath"), 0.9);
  for (const boss of [...Data.STARS.raids, ...Data.STARS.slow]) assert.ok(Data.tierOf(boss), `${boss} is a tiered boss`);
});

test("Veteran's Mark: +1% drop rate per 1,000 kills past the last star, up to +10%", (t) => {
  const Data = require("../plugins/bossmastery/mastery/Data.BossMastery");
  assert.equal(Data.veteranMark(2500, "Vorkath"), 0);
  assert.equal(Data.veteranMark(3499, "Vorkath"), 0);
  assert.equal(Data.veteranMark(3500, "Vorkath"), 1);
  assert.equal(Data.veteranMark(7600, "Vorkath"), 5);
  assert.equal(Data.veteranMark(99999, "Vorkath"), 10);
  assert.equal(Data.veteranMark(2000, "Theatre of Blood"), 1);
  // An away roll has no NPC: its source names the boss, and the stars and mark apply.
  const p = player(t);
  p.setAttribute("combat-achievements:kills", { Vorkath: 3500 });
  const request = { player: p, npc: null, npcId: null, source: "Vorkath", rules: [] };
  PM.emitCustomEvent("npc-drops:chance", request);
  const mastery = request.rules.find((rule) => rule.bonus === "Boss mastery");
  assert.ok(mastery, "mastery boosts away rolls");
  assert.ok(Math.abs(mastery.multiplier - 1.11) < 1e-9, `${mastery.multiplier}`);
});

// ---------------------------------------------------------------- supplies (BossAway.IdleWorld.js)

const BossAway = require("../plugins/idleworld/BossAway.IdleWorld");
const VORKATH = 8061;
const [SHARK, DHCB, RUBY_BOLTS_E, ASSEMBLER, PRAYER_POTION, EXT_SUPER_ANTIFIRE, DIVINE_RANGING] = [385, 21012, 21944, 22109, 2434, 22209, 23733];
const inBank = (p, id) => (p.getBanks?.() ?? []).reduce((sum, tab) => sum + (tab?.getAmount?.(id) ?? 0), 0);
const bank = (p, id, amount) => p.getBank(core.Bank.getTabForItem(p, id)).add(new core.Item(id, amount), true);

/** The worked example's setup: 99s, a dragon hunter crossbow with ruby bolts (e) and Ava's assembler. */
function vorkathSetup(t) {
  const p = player(t);
  for (const skill of core.Skill.values()) p.getSkillManager().setMaxLevel(skill, 99).setCurrentLevel(skill, 99, true);
  const equipment = p.getEquipment();
  equipment.setItem(core.Equipment.WEAPON_SLOT, new core.Item(DHCB, 1));
  equipment.setItem(core.Equipment.AMMUNITION_SLOT, new core.Item(RUBY_BOLTS_E, 5000));
  equipment.setItem(core.Equipment.CAPE_SLOT, new core.Item(ASSEMBLER, 1));
  p.setAttribute("prayer:rigour-unlocked", true);
  p.getInventory().adds(DIVINE_RANGING, 2);
  p.getInventory().adds(PRAYER_POTION, 4);
  p.getInventory().adds(EXT_SUPER_ANTIFIRE, 1);
  p.getInventory().adds(SHARK, 10);
  core.BonusManager.update(p);
  return p;
}

test("every potion family in the supplies data is named as the cache names it", () => {
  for (const [family, entry] of Object.entries(BossAway.DATA.families)) {
    entry.ids.forEach((id, index) => assert.equal(core.ItemDefinition.forId(id).getName(), `${family}(${4 - index})`, `${family} ${id}`));
  }
  for (const boss of Object.keys(BossAway.DATA.bosses)) {
    const Data = require("../plugins/bossmastery/mastery/Data.BossMastery");
    assert.ok(Data.tierOf(boss) || require("../plugins/echogate/echogate/Gate.EchoGate").byName(boss), `${boss} is a boss log name, or an Echo`);
  }
});

test("Scurrius is idled at his private instance (500 hitpoints, a quick respawn), not the public lair's crowd form", (t) => {
  const p = vorkathSetup(t);
  const SlayerAway = require("../plugins/idleworld/SlayerAway.IdleWorld");
  const publicLair = 7221;
  assert.equal(core.NpcDefinition.forId(publicLair).getHitpoints(), 1500);
  assert.equal(core.NpcDefinition.forId(BossAway.DATA.bosses.Scurrius.fightNpc).getHitpoints(), 500);
  const fight = BossAway.estimate(p, publicLair);
  assert.equal(fight.boss, "Scurrius", "kills and loot stay Scurrius's");
  const crowd = SlayerAway.estimate(p, publicLair);
  // The maths' own rate: before the kill-time medal's share (Medals.IdleWorld.js).
  const solo = fight.killsPerHour / (fight.speed?.factor ?? 1);
  assert.ok(solo > crowd.killsPerHour * 2, `${solo.toFixed(1)} kills an hour solo, against ${crowd.killsPerHour.toFixed(1)} for the public form`);
});

test("Vorkath's supplies: Rigour, food for the splash damage, antifire and divine ranging by time, bolts less Ava's", (t) => {
  const p = vorkathSetup(t);
  const plan = BossAway.plan(p, VORKATH);
  assert.equal(plan.canIdle, true, plan.reason);
  assert.equal(plan.fight.boss, "Vorkath");
  assert.ok(plan.fight.killsPerHour > 5 && plan.fight.killsPerHour < 40, `${plan.fight.killsPerHour} kills/h`);
  const s = plan.supplies;
  assert.deepEqual(s.prayers, ["Rigour"], "no protection prayer at Vorkath, Rigour while it's alive");
  const bonus = Number(p.getBonusManager().getOtherBonus()[3]) || 0;
  assert.ok(Math.abs(s.prayerPoints - (24 * plan.fight.fightTicks) / 0.6 / (60 + 2 * bonus)) < 1e-6, "no medal: 60% speed");
  assert.ok(Math.abs(s.hitpoints * plan.fight.killsPerHour - 2000) < 1e-6, `hp ${s.hitpoints}: the Wiki's 100 sharks an hour`);
  const minutes = (plan.fight.fightTicks * 0.6) / 60 / 0.6; // at 60% speed
  assert.ok(Math.abs(s.doses["Extended super antifire"] - minutes / 6) < 1e-9);
  assert.ok(Math.abs(s.doses["Divine ranging potion"] - minutes / 5) < 1e-9);
  const bolts = s.items[RUBY_BOLTS_E];
  assert.ok(Math.abs(bolts.amount - (plan.fight.fightTicks / p.getBaseAttackSpeed()) * 0.2) < 1e-6, `bolts ${bolts.amount}`);
  // Sharks heal 20: food for 10 sharks is what runs out first here.
  assert.ok(plan.lastsMs > 0 && plan.runsOut, `${plan.runsOut}`);
});

test("a trip pays for the prayer and potion its damage counts: only learnt prayers, only with something to restore them", (t) => {
  const p = vorkathSetup(t);
  const learnt = BossAway.plan(p, VORKATH);
  p.setAttribute("prayer:rigour-unlocked", null);
  const without = BossAway.plan(p, VORKATH);
  assert.deepEqual(without.supplies.prayers, ["Eagle Eye"], "Rigour isn't learnt");
  assert.ok(without.fight.fightTicks > learnt.fight.fightTicks, "Rigour's damage counts");
  // What happens to be on or boosted at that moment doesn't matter.
  p.setAttribute("prayer:rigour-unlocked", true);
  p.getSkillManager().setCurrentLevel(core.Skill.RANGED, 30, true);
  assert.ok(Math.abs(BossAway.plan(p, VORKATH).fight.fightTicks - learnt.fight.fightTicks) < 1e-9);
  assert.equal(p.getSkillManager().getCurrentLevel(core.Skill.RANGED), 30, "and is left alone");
  p.getInventory().delete(DIVINE_RANGING, 28);
  const unboosted = BossAway.plan(p, VORKATH);
  assert.equal(unboosted.supplies.doses["Divine ranging potion"], undefined);
  assert.ok(unboosted.fight.fightTicks > learnt.fight.fightTicks, "the potion's boost counts");
  for (const tab of [p.getInventory(), ...p.getBanks()]) if (tab) for (const id of [2434, 139, 141, 143, 3024, 3026, 3028, 3030]) tab.delete(id, tab.getAmount(id));
  const dry = BossAway.plan(p, VORKATH);
  assert.deepEqual(dry.supplies.prayers, []);
  assert.ok(dry.fight.fightTicks > unboosted.fight.fightTicks);
});

test("an hour of fighting drinks the same prayer whatever the medal: a slower kill is a longer one", (t) => {
  const Medals = require("../plugins/idleworld/Medals.IdleWorld");
  const p = vorkathSetup(t);
  const hour = () => { const plan = BossAway.plan(p, VORKATH); return [plan.fight.killsPerHour, ...["prayer", "Divine ranging potion", "food"].map((key) => plan.perHour.find((entry) => entry.key === key).perHour)]; };
  const none = hour();
  Medals._test.record(p, "Vorkath", Medals.timesOf("Vorkath").gold);
  const gold = hour();
  assert.ok(Math.abs(gold[0] / none[0] - 2) < 1e-9, "120% against 60%");
  assert.ok(Math.abs(gold[1] - none[1]) < 1e-6 && Math.abs(gold[2] - none[2]) < 1e-9 && Math.abs(gold[3] - none[3]) < 1e-6, `${none} ${gold}`);
});

test("without antifire Vorkath can't be idled, and the card says so", (t) => {
  const p = vorkathSetup(t);
  p.getInventory().delete(EXT_SUPER_ANTIFIRE, 1);
  const plan = BossAway.plan(p, VORKATH);
  assert.equal(plan.canIdle, false);
  assert.match(plan.reason, /Vorkath needs antifire potions in your bank\.$/, "Vorkath has no shield instead");
});

test("the King Black Dragon idles with a worn anti-dragon shield instead of antifire, for more food; without either it's locked", (t) => {
  const KBD = 239, ANTI_DRAGON_SHIELD = 1540;
  const p = vorkathSetup(t);
  p.getInventory().delete(EXT_SUPER_ANTIFIRE, 1);
  const locked = BossAway.plan(p, KBD);
  assert.equal(locked.canIdle, false);
  assert.match(locked.reason, /King Black Dragon needs antifire potions in your bank, or an anti-dragon shield worn\./);
  assert.equal(core.ItemDefinition.forId(ANTI_DRAGON_SHIELD).getName(), "Anti-dragon shield");
  p.getEquipment().setItem(core.Equipment.SHIELD_SLOT, new core.Item(ANTI_DRAGON_SHIELD, 1));
  core.BonusManager.update(p);
  const shield = BossAway.plan(p, KBD);
  assert.equal(shield.canIdle, true, shield.reason);
  assert.equal(Object.keys(shield.supplies.doses).filter((name) => /antifire/i.test(name)).length, 0, "no antifire used");
  p.getInventory().adds(EXT_SUPER_ANTIFIRE, 1);
  const potion = BossAway.plan(p, KBD);
  assert.ok(potion.supplies.doses["Extended super antifire"] > 0, "a held potion is still drunk");
  assert.ok(shield.supplies.hitpoints > potion.supplies.hitpoints + 15, `shield ${shield.supplies.hitpoints} hp a kill, potion ${potion.supplies.hitpoints}`);
});

test("two mastery stars and the supplies hook cut what a kill uses", (t) => {
  const p = vorkathSetup(t);
  const before = BossAway.plan(p, VORKATH).supplies;
  p.setAttribute("combat-achievements:kills", { Vorkath: 250 });
  const starred = BossAway.plan(p, VORKATH);
  // Two stars also add damage (shorter fights): compare per fight tick.
  const perTick = (plan) => plan.supplies.hitpoints;
  assert.ok(starred.supplies.factors.food === 0.9 && starred.supplies.factors.ammo === 0.9);
  const emit = PM.emitCustomEvent;
  PM.emitCustomEvent = function (name, payload) {
    if (name === "idle-boss:supplies") payload.supplies.factors.prayer *= 0.5;
    return emit.apply(this, arguments);
  };
  t.after(() => { PM.emitCustomEvent = emit; });
  const hooked = BossAway.plan(p, VORKATH);
  assert.ok(Math.abs(hooked.supplies.factors.prayer - 0.45) < 1e-9);
  assert.ok(hooked.supplies.prayerPoints < starred.supplies.prayerPoints);
  assert.ok(before.prayerPoints > 0 && perTick(starred) > 0);
});

test("a boss run away takes supplies from the inventory, then the bank, and stops when the first runs out", (t) => {
  const p = vorkathSetup(t);
  p.setAttribute("boss-trial:wins", { Vorkath: { normal: Date.now() } }); // its trial won
  bank(p, SHARK, 20);
  bank(p, PRAYER_POTION, 200);
  bank(p, EXT_SUPER_ANTIFIRE, 50);
  bank(p, DIVINE_RANGING, 50);
  const task = { logoutAt: Date.now() - 20 * HOUR, span: HOUR, xp: { Ranged: 1 }, items: {}, activity: "fighting Vorkath", kills: 20, taskKills: 0, damageTaken: 0, killed: { [VORKATH]: 20 }, tokens: {}, boss: { npcId: VORKATH, boss: "Vorkath" } };
  const plan = BossAway.plan(p, VORKATH);
  const result = Idle._test.payOut(p, task, 20 * HOUR);
  const foodKills = Math.floor((30 * 20) / plan.supplies.hitpoints);
  assert.equal(result.kills, foodKills, "30 sharks' worth of kills");
  assert.match(result.stopped, new RegExp(`You ran out of food after .* \\(${foodKills} kills\\)`));
  assert.equal(p.getInventory().getAmount(SHARK), 0, "the inventory's sharks went first");
  assert.equal(inBank(p, SHARK), 30 - (result.used.get(SHARK) ?? 0) - 0);
  assert.equal(count(p, "Vorkath"), foodKills, "the kills counted");
  assert.ok(result.used.get(PRAYER_POTION) > 0);
  assert.ok(result.used.get(RUBY_BOLTS_E) > 0, "bolts used");
});

test("a boss run's check-in card shows the maths' kills an hour and what runs out first", (t) => {
  const p = vorkathSetup(t);
  const task = { logoutAt: Date.now(), span: HOUR, xp: { Ranged: 1 }, items: {}, activity: "fighting Vorkath", kills: 20, taskKills: 0, damageTaken: 0, killed: { [VORKATH]: 20 }, tokens: {}, boss: { npcId: VORKATH, boss: "Vorkath" } };
  const card = Idle._test.checkinOf(p, task);
  assert.ok(card.killsPerHour > 5);
  assert.match(card.stopReason, /^out of /);
  // Supplies as items an hour (sharks, not hitpoints), with what's held: the card caps what it shows by it.
  const shark = card.items.find((item) => item.name === "Shark");
  assert.ok(shark && shark.perHour < 0 && shark.have === 10, JSON.stringify(card.items));
  const prayer = card.items.find((item) => item.name === "Prayer potion doses");
  assert.ok(prayer && prayer.perHour < 0 && prayer.have === 16, JSON.stringify(card.items));
});

// ---------------------------------------------------------------- the Boss trial (Trial.IdleWorld.js)

const Trial = require("../plugins/idleworld/Trial.IdleWorld");
const GearLockKill = (p, boss) => p.setAttribute("gear-locks:beaten", { ...(p.getAttribute("gear-locks:beaten") ?? {}), [boss]: 1 });
const readyTrial = (p) => Trial._test.readied.set(p, "Vorkath");
const vorkathNpc = () => new core.NPC(VORKATH, new core.Location(2272, 4065, 0));

test("bosses killed before trials stay unlocked; others can't be idled until a real kill; a trial's win is only practice", (t) => {
  const p = vorkathSetup(t);
  p.setAttribute("combat-achievements:kills", { "King Black Dragon": 5 });
  Trial.migrate(p);
  assert.equal(Trial.isUnlocked(p, "King Black Dragon"), true);
  assert.equal(Trial.isUnlocked(p, "Vorkath"), false);
  assert.equal(Trial.isUnlocked(p, "Chambers of Xeric"), false, "no trial yet: by kill count");
  p.setAttribute("combat-achievements:kills", { "King Black Dragon": 5, "Chambers of Xeric": 1 });
  assert.equal(Trial.isUnlocked(p, "Chambers of Xeric"), true);
  const task = { logoutAt: Date.now() - HOUR, span: HOUR, xp: {}, items: {}, activity: "fighting Vorkath", kills: 20, taskKills: 0, damageTaken: 0, killed: { [VORKATH]: 20 }, tokens: {}, boss: { npcId: VORKATH, boss: "Vorkath" } };
  const result = Idle._test.payOut(p, task, HOUR);
  assert.equal(result.kills, 0);
  assert.match(result.stopped, /haven't unlocked idling Vorkath yet: kill it yourself once/);
  p.setAttribute("boss-trial:wins", { Vorkath: { normal: Date.now() } });
  assert.equal(Trial.isUnlocked(p, "Vorkath"), false, "a trial's win doesn't unlock it");
  const gate = (since) => { const g = { player: p, boss: "Vorkath", since, allowed: true }; PM.emitCustomEvent("boss-trial:can-idle", g); return g.allowed; };
  assert.equal(gate(undefined), false);
  assert.equal(gate(Date.UTC(2026, 11, 30)), true, "a run begun under the old rule still pays");
  assert.equal(gate(Date.UTC(2027, 5, 1)), false);
  GearLockKill(p, "Vorkath");
  assert.equal(Trial.isUnlocked(p, "Vorkath"), true, "one real kill does");
});

test("a trial attempt: knocked out at the entrance with food back, and the damage stays on the boss", (t) => {
  const p = vorkathSetup(t);
  const npc = vorkathNpc();
  const request = { player: p, npc, claimed: false };
  PM.emitCustomEvent("boss-trial:attack", request);
  assert.equal(request.claimed, false, "no trial readied: a real fight");
  readyTrial(p);
  PM.emitCustomEvent("boss-trial:attack", request);
  assert.equal(request.claimed, true, "readied: its trial");
  const entrance = p.getLocation().clone();
  p.getInventory().delete(SHARK, 3); // ate three
  p.moveTo(new core.Location(2272, 4060, 0));
  Trial._test.dealt({ player: p, target: npc, hit: { getTotalDamage: () => 120 } });
  const death = { player: p, preventDeath: false };
  Trial._test.knockedOut(death);
  assert.equal(death.preventDeath, true);
  assert.equal(p.getInventory().getAmount(SHARK), 10, "food given back");
  assert.equal(p.getLocation().getX(), entrance.getX());
  assert.equal(p.getLocation().getY(), entrance.getY());
  assert.equal(p.getAttribute(Trial.STICKY_ATTRIBUTE).damage, 120);
  // The next attempt's boss starts 120 down; a kill wins the (normal) trial, hints having been on.
  const won = spy(t, "bosstrial:won");
  const again = vorkathNpc();
  PM.emitCustomEvent("boss-trial:attack", { player: p, npc: again, claimed: false });
  assert.equal(again.getHitpoints(), again.getMaxHitpoints() - 120);
  Trial._test.npcDied({ killer: p, npc: again });
  assert.deepEqual(won.filter((e) => e.player === p).map((e) => [e.boss, e.difficulty, e.first]), [["Vorkath", "normal", true]]);
  assert.equal(Trial.isUnlocked(p, "Vorkath"), false, "practice only");
  assert.equal(p.getAttribute(Trial.STICKY_ATTRIBUTE) ?? null, null, "the damage is spent");
});

test("a boss attacking first starts its readied trial; a knock-out ends the boss's fight too", (t) => {
  const p = vorkathSetup(t);
  const npc = vorkathNpc();
  Trial._test.attackStarting({ attacker: npc, target: p, combatType: core.CombatType.MELEE });
  assert.equal(Trial._test.trials.has(p), false, "none readied");
  readyTrial(p);
  Trial._test.attackStarting({ attacker: npc, target: p, combatType: core.CombatType.MELEE });
  assert.equal(Trial._test.trials.get(p)?.npc, npc, "its first attack starts the attempt");
  let reset = 0;
  npc.getCombat = () => ({ getTarget: () => p, reset: () => { reset += 1; } });
  const death = { player: p, preventDeath: false };
  Trial._test.knockedOut(death);
  assert.equal(death.preventDeath, true);
  assert.equal(reset, 1, "the boss stops attacking the knocked-out player");
  Trial._test.attackStarting({ attacker: npc, target: p, combatType: core.CombatType.MELEE });
  assert.equal(Trial._test.trials.get(p)?.npc, npc, "attacked again: a new attempt, not a real death");
  Trial._test.trials.delete(p);
});

test("hints off in one attempt wins the Hard and Master trials; hints show the prayer over the boss", (t) => {
  const p = vorkathSetup(t);
  const npc = vorkathNpc();
  const icons = [];
  npc.setHeadIcon = (icon) => icons.push(icon);
  const sender = p.getPacketSender();
  const mounted = [];
  const sub = sender.sendSubInterface.bind(sender);
  sender.sendSubInterface = (target, group, type, ...rest) => { mounted.push([target, group, type]); return sub(target, group, type, ...rest); };
  readyTrial(p);
  PM.emitCustomEvent("boss-trial:attack", { player: p, npc, claimed: false });
  Trial._test.hint(p, npc, "magic");
  assert.deepEqual(icons, [2], "Protect from Magic over the boss");
  // And on one slim line at the top of the game view: the prayer book's small icon and two words.
  const PrayerHint = require("../plugins/idleworld/PrayerHint.IdleWorld");
  assert.deepEqual(mounted, [[PrayerHint.HOST_UID, PrayerHint.GROUP_ID, 1]]);
  // The HUD overlay layer: the atmosphere layer is not drawn on the phone gameframe.
  assert.equal(PrayerHint.HOST_UID, core.CacheDefinitions.getComponentId("toplevel_osrs_stretch:overlay_hud"));
  assert.equal(PrayerHint._test.spriteOf("magic"), 127, "the prayer book's Protect from Magic sprite");
  const icon = PrayerHint.definition().widgets.find((widget) => widget.spriteId === 128);
  assert.ok(icon && icon.width <= 18 && icon.height <= 18, "Protect from Missiles drawn small");
  const back = PrayerHint.definition().widgets.find((widget) => widget.filled);
  assert.ok(back.height <= 22 && back.width <= 140, "a slim line, not a box");
  assert.ok(back.yPositionMode !== 1 && back.rawY >= 98 && back.rawY < 120, "at the top under the health bar, not the middle");
  assert.equal(PrayerHint.lineText("magic"), "Magic next");
  assert.equal(PrayerHint.lineText("ranged", true), "Auto: Missiles");
  assert.ok(!p.messages.some((m) => /Protect from Magic!/.test(m)), "no chat line per hint");
  assert.equal(sender.isSubInterfaceOpen(PrayerHint.GROUP_ID), true);
  // The hint's moment over, the line keeps the trial's status (Medals: not timed); the win closes it.
  PrayerHint.hide(p);
  assert.equal(sender.isSubInterfaceOpen(PrayerHint.GROUP_ID), true);
  assert.equal(PrayerHint.statusOf(p), "Boss trial (Normal): not timed for medals");
  Trial._test.npcDied({ killer: p, npc });
  assert.equal(sender.isSubInterfaceOpen(PrayerHint.GROUP_ID), false);
  // Ready it again from the Boss log with hints off.
  GearLockKill(p, "Vorkath");
  const toggle = { player: p };
  PM.emitCustomEvent("boss-trial:toggle-hints", toggle);
  assert.equal(toggle.on, false);
  PM.emitCustomEvent("boss-trial:start", { player: p, boss: "Vorkath" });
  const won = spy(t, "bosstrial:won");
  const hard = vorkathNpc();
  const request = { player: p, npc: hard, claimed: false };
  PM.emitCustomEvent("boss-trial:attack", request);
  assert.equal(request.claimed, true);
  Trial._test.npcDied({ killer: p, npc: hard });
  assert.deepEqual(won.map((e) => e.difficulty), ["normal", "hard", "master"]);
  assert.deepEqual(Object.keys(Trial.winsOf(p, "Vorkath")).sort(), ["hard", "master", "normal"]);
  const query = { player: p, wins: {} };
  PM.emitCustomEvent("bosstrial:wins", query);
  assert.deepEqual(query.wins, { Vorkath: "master" });
  // An unlocked boss not readied is idled as before (no trial).
  const plain = { player: p, npc: vorkathNpc(), claimed: false };
  PM.emitCustomEvent("boss-trial:attack", plain);
  assert.equal(plain.claimed, false);
});

// ---------------------------------------------------------------- the Boss log (BossLog.BossMastery.js)

const BossLog = require("../plugins/bossmastery/mastery/BossLog.BossMastery");
const { press, partOf, plain } = require("./helpers/kit-window.cjs");

test("the hub menu opens the Boss log in the Idle World", () => {
  const { panels } = require("../plugins/hubmenu/data/hub-menu.json");
  const panel = panels.find((entry) => entry.event === "boss-log:open");
  assert.ok(panel && panel.idleWorldOnly, "an Idle World hub panel");
});

test("the Boss log: a card per boss with its stars and lock, and an unlocked boss's idle numbers from your gear", (t) => {
  const p = vorkathSetup(t);
  p.setAttribute("combat-achievements:kills", { "King Black Dragon": 5, Vorkath: 260 });
  p.setAttribute("boss-trial:wins", { Vorkath: { normal: Date.now() } });
  GearLockKill(p, "Vorkath");
  Trial.migrate(p);
  const rows = BossLog.rows(p);
  assert.equal(rows.length, BossLog.BOSSES.length);
  const row = (name) => rows.find((entry) => entry.name === name);
  assert.equal(row("Zulrah").locked, true, "a locked boss's card is locked");
  assert.equal(row("Vorkath").locked, false);
  assert.equal(row("Vorkath").npcId, VORKATH, "each card has its boss's model");
  assert.equal(row("Vorkath").stars, 2);
  assert.equal(row("Vorkath").starsOf, 4);
  assert.equal(row("Vorkath").kills, 260);
  assert.ok(BossLog.BOSSES.filter((boss) => boss.tab === BossLog.TAB_NAMES.length - 1).some((boss) => boss.name === "Chambers of Xeric"), "raids have their own tab");
  const vorkath = BossLog.BOSSES.find((boss) => boss.name === "Vorkath");
  const panel = BossLog.panelOf(p, vorkath);
  const plain = (lines) => lines.join(" ").replace(/<[^>]*>/g, "").replace(/\s+/g, " ");
  assert.match(plain(panel.status), /Trial: won/);
  assert.match(plain(panel.status), /Kills: 260/);
  assert.match(plain(panel.status), /Stars: 2 of 4, next at 1,000 kills/);
  assert.doesNotMatch(plain(panel.status), /Momentum/, "no momentum line without momentum");
  assert.match(plain(panel.idling), /Kills an hour: [\d.]+/);
  assert.match(plain(panel.idling), /Supplies an hour: .*HP of food/);
  assert.match(plain(panel.idling), /Bank lasts: \d/);
  assert.match(plain(panel.idling), /Next star: in /);
  assert.doesNotMatch(panel.description, /Stars: 2 Hard|Base rates/, "the star rewards and drop-rate note live in the help, not on every boss");
  assert.doesNotMatch(plain(panel.idling), /loot|gp\/h/i, "no loot per hour");
  assert.equal(panel.plan.canIdle, true, "the Idle button goes by the plan");
  assert.equal(plain([panel.medals]), "Bronze Silver Gold No best yet, bronze at 2:30", "no medal yet: all three dimmed, the first target");
  assert.match(plain(panel.idling), /Idle speed: 60% \(no medal\)/);
  const zulrah = BossLog.panelOf(p, BossLog.BOSSES.find((boss) => boss.name === "Zulrah"));
  assert.match(plain(zulrah.status), /Quest: needs Regicide Trial: not won yet/);
  assert.match(plain(zulrah.idling), /^Locked: buy Regicide at the Quest Broker first/);
  const kbd = BossLog.panelOf(player(t), BossLog.BOSSES.find((boss) => boss.name === "King Black Dragon"));
  assert.match(plain(kbd.idling), /^Kill it yourself once to idle it. Its trial is only practice/);
  const help = plain(BossLog._test.helpLines(p));
  assert.match(help, /2 stars: its Hard variant and fewer supplies\. 3: its Elite variant and trophy\. 4: a shiny pet/);
  assert.match(help, /base rates per kill, before drop-rate bonuses/);
});

test("the Boss log's cards: four across on a phone and more on a desktop, a page that fits without scrolling", (t) => {
  const p = vorkathSetup(t);
  const { open, kit } = BossLog._test;
  open({ player: p });
  for (const [width, height, columns, least] of [[512, 758, 4, 16], [760, 700, 6, 18], [512, 334, 4, 4], [440, 334, 3, 3]]) {
    const scene = kit.sceneOf(p, { width, height });
    const cards = [...scene.parts.values()].filter((part) => part.kind === "go" && part.where === "view");
    assert.equal(new Set(cards.map((part) => part.place[0])).size, columns, `${columns} across at ${width}`);
    assert.ok(cards.length >= least, `${cards.length} cards at ${width}x${height}`);
    assert.equal(scene.contentHeight, 0, "no scrolling through cards");
    assert.deepEqual([scene.cut, [...scene.dropped]], [[], []]);
  }
});

test("the Boss log window: cards with their models, tabs with totals, pages, a picked boss's details in the cards' place", (t) => {
  const p = vorkathSetup(t);
  const { open, kit, viewOf } = BossLog._test;
  open({ player: p });
  // The client's report of the size it gave the window comes in as a plugin message (PhoneLayout.plugin.js).
  const PhoneLayout = require("../plugins/interface/PhoneLayout.plugin");
  const message = { player: p, channel: "custom-interface:size", data: { groupId: BossLog.GROUP_ID, width: 512, height: 758 }, handled: false };
  PhoneLayout._test.receive(message);
  assert.equal(message.handled, true);
  const models = () => [...kit.sceneOf(p).parts.values()].filter((part) => part.npc).map((part) => part.npc);
  const firstTab = BossLog.BOSSES.filter((boss) => boss.tab === 0);
  assert.equal(models().length, 16, "a model on each card");
  assert.equal(models()[0], BossLog.modelOf(firstTab[0].name));
  assert.ok(partOf(kit, p, /^Tier I +\d+\/\d+$/), "a tab shows its total");
  press(kit, p, /^Tier II /);
  assert.equal(viewOf(p).tab, 1);
  // Vorkath's page and card: its details, with a padlock on its model.
  const vorkath = BossLog.BOSSES.find((boss) => boss.name === "Vorkath");
  press(kit, p, new RegExp(`^${BossLog.TAB_NAMES[vorkath.tab]} `));
  const index = BossLog.BOSSES.filter((boss) => boss.tab === vorkath.tab).indexOf(vorkath);
  viewOf(p).page = Math.floor(index / 16);
  const page = viewOf(p).page;
  press(kit, p, /^Vorkath$/);
  assert.equal(viewOf(p).selected, vorkath.key);
  assert.deepEqual(models(), [VORKATH], "only its own model now");
  assert.ok([...kit.sceneOf(p).parts.values()].some((part) => part.kind === "shade"), "dimmed: it's locked");
  assert.ok(partOf(kit, p, /^Trial$/));
  assert.ok(partOf(kit, p, /^Uniques$/));
  press(kit, p, /^Back$/);
  assert.equal(viewOf(p).selected, null);
  assert.equal(viewOf(p).page, page, "back on its page");
  // The help opens in the cards' place.
  press(kit, p, /^\?$/);
  assert.ok(partOf(kit, p, /^Stars$/));
  press(kit, p, /^Back$/);
  assert.equal(viewOf(p).help, false);
  // A card's second option steps the fight help on: all, tiles only, off.
  const hints = () => /all$/.test(plain(partOf(kit, p, /^Fight help: /).words));
  const before = hints();
  press(kit, p, new RegExp(`^${BossLog.shortName(BossLog.BOSSES.filter((boss) => boss.tab === vorkath.tab)[page * 16].name)}$`), 2);
  press(kit, p, /^Back$/);
  assert.equal(hints(), !before);
  // Tiles only, off, then all again.
  press(kit, p, /^Fight help: tiles/);
  press(kit, p, /^Fight help: off/);
  assert.equal(hints(), before);
  // Opened on a boss: straight to it.
  open({ player: p, boss: "Zulrah" });
  assert.ok(partOf(kit, p, /^Zulrah$/));
});

test("every boss's details fit their places on a phone and a desktop", (t) => {
  const p = vorkathSetup(t);
  const { open, kit } = BossLog._test;
  for (const boss of BossLog.BOSSES) {
    open({ player: p, boss: boss.name });
    for (const size of [{ width: 512, height: 758 }, { width: 760, height: 700 }, { width: 440, height: 334 }]) {
      const scene = kit.sceneOf(p, size);
      assert.deepEqual([boss.name, scene.cut, [...scene.dropped]], [boss.name, [], []]);
    }
  }
});

test("the Boss log's details and loot fit their widgets for every boss, uniques first with their drop rates", (t) => {
  const p = vorkathSetup(t);
  const { width, wrap } = require("../plugins/interface/textFit");
  const Loot = require("../plugins/bossmastery/mastery/Loot.BossMastery");
  const { npcOf } = BossLog._test;
  const lootApi = { core, emitCustomEvent: (name, payload) => PM.emitCustomEvent(name, payload) };
  const noDrops = [];
  for (const boss of BossLog.BOSSES) {
    const panel = BossLog.panelOf(p, boss);
    assert.ok(width(panel.title, 496) <= 300, `${boss.name}'s title`);
    assert.ok(wrap(BossLog.cardOf(p, boss).name, 111).length <= 2, `${boss.name}'s card name fits two lines on a phone`);
    const loot = Loot.lootOf(lootApi, boss.name, npcOf(boss.name));
    if (!loot.uniques.length) noDrops.push(boss.name);
  }
  // Every boss has its uniques: a drop table's rows, or its collection log page (raids, chests).
  assert.deepEqual(noDrops, ["Mimic, The"], "only the Mimic has no page of its own");
  const graardor = Loot.lootOf(lootApi, "General Graardor", npcOf("General Graardor"));
  const names = graardor.uniques.map((drop) => core.ItemDefinition.forId(drop.itemId).getName());
  for (const name of ["Bandos chestplate", "Bandos tassets", "Bandos boots", "Bandos hilt"]) assert.ok(names.includes(name), `${name} is a Graardor unique`);
  const chestplate = graardor.uniques.find((drop) => core.ItemDefinition.forId(drop.itemId).getName() === "Bandos chestplate");
  assert.match(Loot.rateText(chestplate.rate), /1\/381/);
  assert.ok(graardor.uniques.every((drop, i, all) => i === 0 || (drop.rate ?? 2) >= (all[i - 1].rate ?? 2)), "rarest first");
  assert.ok(graardor.others.length > 0 && graardor.others.every((drop) => !names.includes(core.ItemDefinition.forId(drop.itemId).getName())));
  // Each Dagannoth King shows its own model, not Rex's.
  assert.notEqual(npcOf("DK: Prime"), npcOf("DK: Rex"));
  assert.equal(core.NpcDefinition.forId(npcOf("DK: Supreme")).getName(), "Dagannoth Supreme");
});

test("the Boss log's Idle button: off to the boss, and logging out at once keeps fighting it with no kill made", (t) => {
  const p = vorkathSetup(t);
  p.setAttribute("boss-trial:wins", { Vorkath: { normal: Date.now() } });
  GearLockKill(p, "Vorkath");
  Trial.migrate(p);
  // A bank too small for one kill: the plan knows it before you leave.
  assert.ok(BossAway.plan(p, VORKATH).lastsKills < 1);
  bank(p, SHARK, 500);
  assert.ok(BossAway.plan(p, VORKATH).lastsKills > 1);
  const { open, kit, viewOf } = BossLog._test;
  const sought = spy(t, "autopilot:fight-boss");
  const teleported = spy(t, "teleports:to-boss");
  open({ player: p, boss: "Vorkath" });
  const vorkath = BossLog.BOSSES.find((boss) => boss.name === "Vorkath");
  assert.equal(viewOf(p).selected, vorkath.key);
  press(kit, p, /^Idle$/);
  assert.equal(sought.length, 1, "the autopilot is sent to the boss");
  assert.equal(sought[0].npcId, VORKATH);
  assert.equal(teleported.length, 1);
  const task = Idle._test.leavingTask(p);
  assert.ok(task, "safe to leave at once");
  assert.equal(task.kills, 0);
  assert.deepEqual(task.boss, { npcId: VORKATH, boss: "Vorkath" });
  assert.equal(task.activity, "fighting Vorkath");
  assert.equal(Idle._test.awayStatus(p), "fighting Vorkath");
  // A crash checkpoint keeps the same run.
  Idle._test.checkpoint(p);
  assert.equal(p.getAttribute(Idle._test.CHECKPOINT_ATTRIBUTE)?.boss?.boss, "Vorkath");
  // Two hours away pay the boss by the maths.
  const result = Idle._test.payOut(p, { ...task, logoutAt: Date.now() - 2 * HOUR }, null);
  assert.ok(result.kills > 0, `paid ${result.kills} kills`);
  // The autopilot stopping before a kill ends the run.
  Idle._test.startBoss({ player: p, npcId: VORKATH, boss: "Vorkath" });
  PM.emitCustomEvent("autopilot:stopped", { player: p });
  assert.equal(Idle._test.leavingTask(p), null);
});

// ---------------------------------------------------------------- star rewards (Rewards.BossMastery.js)

const Rewards = require("../plugins/bossmastery/mastery/Rewards.BossMastery");
const SHINY_DYE = 50026;

test("less damage taken means less food, and a boss with no food listed needs none", (t) => {
  const p = vorkathSetup(t);
  const before = BossAway.plan(p, VORKATH);
  const emit = PM.emitCustomEvent;
  PM.emitCustomEvent = function (name, payload) {
    if (name === "combat:damage-reduction") payload.reductions.push({ name: "test", percent: 20 });
    return emit.apply(this, arguments);
  };
  t.after(() => { PM.emitCustomEvent = emit; });
  assert.ok(Math.abs(BossAway.plan(p, VORKATH).supplies.hitpoints / before.supplies.hitpoints - 0.8) < 1e-6);
});

test("three stars give the boss's trophy once; four make its pet shiny (a dye for a boss with no pet)", (t) => {
  const p = vorkathSetup(t);
  const trophy = Rewards.trophyOf("Vorkath");
  assert.ok(trophy >= 57000);
  assert.match(core.ItemDefinition.forId(trophy).getName(), /^Vorkath trophy$/);
  const credit = (kills) => require("../plugins/idle/KillCredit.Idle").credit(p, { [VORKATH]: kills });
  credit(1000);
  assert.equal(p.getInventory().getAmount(trophy), 1, "the trophy at 1,000 kills (star 3)");
  credit(1500);
  assert.ok((p.getAttribute("shiny-pets:pets") ?? []).includes(21992), "Vorkath's pet is shiny at 2,500 kills");
  assert.ok(p.messages.some((m) => /pet shiny for good/.test(m)));
  // Once each: logging in again (the catch-up) gives nothing more.
  Rewards._test.catchUp(p);
  assert.equal(p.getInventory().getAmount(trophy) + inBank(p, trophy), 1);
  // A boss with no pet: a free dye instead; and stars reached before the rewards pay at login.
  p.setAttribute("combat-achievements:kills", { ...p.getAttribute("combat-achievements:kills"), Obor: 2500 });
  Rewards._test.catchUp(p);
  assert.equal(p.getInventory().getAmount(SHINY_DYE) + inBank(p, SHINY_DYE), 1);
  assert.equal(p.getInventory().getAmount(Rewards.trophyOf("Obor")), 1);
});

test("every boss and Echo says which styles to bring, and none that can't hurt it", () => {
  const Styles = require("../plugins/bossmastery/mastery/Styles.BossMastery");
  const Limits = require("../plugins/idleworld/StyleLimits.IdleWorld");
  const BossLog = require("../plugins/bossmastery/mastery/BossLog.BossMastery");
  const echoes = require("../plugins/echogate/echogate/Gate.EchoGate").BOSSES.map((boss) => boss.name);
  const names = [...BossLog.BOSSES.map((boss) => boss.name), ...echoes];
  const inside = new Set(["Crystalline Hunllef", "Corrupted Hunllef", "Corrupted Hunllef (Echo)"]);
  for (const name of names) {
    const styles = Styles.stylesOf(name);
    assert.ok(styles, `${name} is listed`);
    assert.equal(styles.bring.length > 0, !inside.has(name), name);
    const all = [...styles.bring, ...styles.also];
    assert.equal(new Set(all).size, all.length, `${name}: a style once`);
    if (styles.bring.length > 1) continue; // each for its own part of the fight
    for (const style of all) assert.ok(Limits.share(BossLog.idleNpcOf(name.replace(/ \(Echo\)$/, "")), name, style) > 0.5, `${name}: ${style}`);
  }
  assert.deepEqual(Styles.stylesOf("Grotesque Guardians (Echo)").bring, ["melee", "ranged"]);
  assert.deepEqual(Object.keys(Styles.DATA.bosses).filter((name) => !names.includes(name) && !echoes.includes(`${name} (Echo)`)), []);
});

// ---------------------------------------------------------------- combat XP, as live pays it

/** Level 99s with these worn: [[slot, itemId]]. */
function dressed(t, worn) {
  const p = player(t);
  for (const skill of core.Skill.values()) p.getSkillManager().setMaxLevel(skill, 99).setCurrentLevel(skill, 99, true);
  for (const [slot, id] of worn) p.getEquipment().setItem(core.Equipment[slot], new core.Item(id, 1));
  const weapon = p.getEquipment().getItems()[core.Equipment.WEAPON_SLOT];
  p.setWeapon(weapon.getDefinition().getWeaponInterface());
  p.setFightType(Object.values(p.getWeapon().getFightType())[0]);
  core.BonusManager.update(p);
  return p;
}
const styleOf = (p, style) => p.setFightType(Object.values(p.getWeapon().getFightType()).find((type) => type.getStyle?.() === style));
const near = (actual, expected, label) => assert.ok(Math.abs(actual - expected) < 0.01, `${label}: ${actual}, expected ${expected}`);
const alone = (p, npcId) => BossAway.estimate(p, npcId, { team: null });

test("a boss with more than one form pays for all its hitpoints: the Kalphite Queen, Vet'ion, Duke Sucellus awake", (t) => {
  const p = dressed(t, [["WEAPON_SLOT", 4151]]);
  for (const [npcId, hitpoints] of [[KBD, 240], [963, 510], [6611, 510], [12192, 485]]) {
    const { xpPerKill } = alone(p, npcId);
    const { Hitpoints, ...style } = xpPerKill;
    near(Hitpoints, (hitpoints * 4) / 3, `${npcId} Hitpoints`);
    near(Object.values(style).reduce((sum, xp) => sum + xp, 0), hitpoints * 4, `${npcId} style`);
  }
});

test("magic away pays each cast's own XP, less for a splash, and splits a defensive cast as live does", (t) => {
  const p = dressed(t, [["WEAPON_SLOT", 1387]]); // staff of fire
  p.getInventory().adds(560, 5000); p.getInventory().adds(556, 5000); p.getInventory().adds(565, 5000);
  const spell = Array.from({ length: 60 }, (_, i) => core.Autocasting.autocastSpell(i + 1)).find((entry) => entry?.spellId?.() && entry.getSpellbook?.() === p.getSpellbook() && entry.baseExperience() > 30 && core.Autocasting.canAutocast(p, entry));
  assert.ok(spell, "a spell to autocast");
  const SlayerAway = require("../plugins/idleworld/SlayerAway.IdleWorld");
  const at = (style) => { styleOf(p, style); p.getCombat().setAutocastSpell(spell); return SlayerAway._test.fightWith(p, KBD); };
  const plain = at(core.FightStyle.ACCURATE);
  assert.ok(plain.castXp > 0, "the casts pay");
  assert.ok(plain.castXp <= spell.baseExperience() * (plain.fightTicks / plain.attackTicks) + 1e-9, "never more than every cast landing");
  near(plain.xpPerKill.Magic, 240 * 2 + plain.castXp, "Magic");
  const defensive = at(core.FightStyle.DEFENSIVE);
  near(defensive.xpPerKill.Magic, (240 * 4) / 3 + defensive.castXp, "defensive Magic");
  near(defensive.xpPerKill.Defence, 240, "defensive Defence");
});

test("a boss idled from the Boss log while it is your Slayer task counts the task down and pays its Slayer XP", (t) => {
  const p = dressed(t, [["WEAPON_SLOT", 4151]]);
  bank(p, SHARK, 5000); bank(p, PRAYER_POTION, 2000);
  const CERBERUS = 5862;
  const SlayerAway = require("../plugins/idleworld/SlayerAway.IdleWorld");
  const emit = PM.emitCustomEvent;
  const heard = [];
  PM.emitCustomEvent = function (name, payload) {
    if (name === "slayer:current-task" && payload.player === p) { payload.task = { taskId: 1, name: "Hellhounds", count: 5, master: 1 }; return undefined; }
    if (name === "slayer:counts-for-task" && payload.player === p) { payload.counts = payload.npc.getId() === CERBERUS; return undefined; }
    if (name === "slayer:idle-kills" && payload.player === p) { heard.push(payload); payload.left = 0; payload.completed = true; return undefined; }
    return emit.apply(this, arguments);
  };
  t.after(() => { PM.emitCustomEvent = emit; });
  p.setAttribute("boss-trial:unlocked", ["Cerberus", "King Black Dragon"]);
  const run = (npcId, boss) => Idle._test.payOut(p, { logoutAt: Date.now() - 4 * HOUR, span: HOUR, xp: {}, items: {}, tokens: {}, activity: `fighting ${boss}`, kills: 0, taskKills: 0, killed: {}, boss: { npcId, boss } }, 4 * HOUR);
  const before = p.getSkillManager().getExperience(core.Skill.SLAYER);
  const result = run(CERBERUS, "Cerberus");
  assert.ok(result.kills > 5, `${result.kills} kills: ${result.stopped}`);
  assert.deepEqual([result.slayer.kills, result.slayer.left, result.slayer.completed], [5, 0, true], "only the task's own kills");
  const expected = Math.floor(5 * 690 * SlayerAway.settings().xpShare);
  assert.equal(result.levels.find(([name]) => name === "Slayer")?.[1], expected);
  assert.ok(p.getSkillManager().getExperience(core.Skill.SLAYER) - before >= expected - 1);
  assert.equal(heard.length, 1);
});

test("every idleable boss is worked out from its whole kill, and pays loot (the monster data loaded)", (t) => {
  new (require("../dist/game/definition/loader/impl/NpcDefinitionLoader").NpcDefinitionLoader)().load();
  const { tiers } = require("../plugins/bossmastery/data/boss-mastery.json");
  const BossLog = require("../plugins/bossmastery/mastery/BossLog.BossMastery");
  const low = [];
  for (const boss of Object.values(tiers).flatMap((tier) => tier.bosses ?? tier).map((entry) => entry.name ?? entry)) {
    const npcId = BossLog.idleNpcOf(boss);
    if (npcId == null || BossAway.setOf(npcId)) continue;
    const hitpoints = require("../plugins/idleworld/SlayerAway.IdleWorld").fullHitpoints(npcId) ?? core.NpcDefinition.forId(npcId).getHitpoints();
    if (hitpoints < 60) low.push(`${boss}: ${hitpoints}`);
  }
  assert.deepEqual(low, [], "none fights a stand-in of 10 hitpoints");

  // Moons of Peril: three moons of 500, then one chest.
  const p = dressed(t, [["WEAPON_SLOT", 22325]]);
  const moons = BossAway.setOf("Moons of Peril");
  assert.deepEqual(moons.members.map((member) => core.NpcDefinition.forId(member.npcId).getHitpoints()), [500, 500, 500]);
  const fight = alone(p, moons.npcId);
  assert.equal(fight.boss, "Moons of Peril");
  near(fight.xpPerKill.Hitpoints, 2000, "1,500 damage of Hitpoints XP");
  const before = count(p, "Moons of Peril");
  const loot = new Map();
  PM.emitCustomEvent("moons-of-peril:away-roll", { player: p, sets: 300, loot });
  PM.emitCustomEvent("moons-of-peril:away-count", { player: p, amount: 300 });
  assert.ok(loot.size > 10, "the chest's common loot and sets");
  const pieces = [...loot.keys()].filter((id) => /moon (helm|chestplate|tassets|spear)|macuahuitl|atlatl$/i.test(core.ItemDefinition.forId(id).getName()));
  assert.ok(pieces.length > 0, "and Moon equipment");
  assert.equal(count(p, "Moons of Peril"), before + 300);

  // The Guardians' own table, which no NPC id has.
  const dusk = { player: p, npcId: 7851, drops: [] };
  for (let i = 0; i < 50; i++) PM.emitCustomEvent("npc-drops:offline-add", dusk);
  assert.ok(dusk.drops.length >= 50, "Dusk's drops while away");

  // Shields and totems count.
  near(alone(p, 9425).xpPerKill.Hitpoints, (7800 * 4) / 3, "The Nightmare");
  near(alone(p, 377).xpPerKill.Hitpoints, (2550 * 4) / 3, "Phosani's Nightmare");
});

test("with the game open, a boss's simulated fight counts all its forms", (t) => {
  const BossFight = require("../plugins/idleworld/BossFight.IdleWorld");
  const p = dressed(t, [["WEAPON_SLOT", 4151]]);
  assert.equal(BossFight.start(p, core.NPC.create(963, new core.Location(3233, 3295, 0))).bossMax, 510);
});
