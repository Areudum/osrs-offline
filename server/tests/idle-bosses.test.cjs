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
    assert.ok(Data.tierOf(boss), `${boss} is a boss log name`);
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
  assert.ok(Math.abs(s.prayerPoints - (24 * plan.fight.fightTicks) / (60 + 2 * bonus)) < 1e-6);
  const regen = plan.fight.ticksPerKill / 100;
  assert.ok(Math.abs(s.hitpoints - (45 - regen)) < 1e-6, `hp ${s.hitpoints}`);
  const minutes = (plan.fight.fightTicks * 0.6) / 60;
  assert.ok(Math.abs(s.doses["Extended super antifire"] - minutes / 6) < 1e-9);
  assert.ok(Math.abs(s.doses["Divine ranging potion"] - minutes / 5) < 1e-9);
  const bolts = s.items[RUBY_BOLTS_E];
  assert.ok(Math.abs(bolts.amount - (plan.fight.fightTicks / p.getBaseAttackSpeed()) * 0.2) < 1e-6, `bolts ${bolts.amount}`);
  // Sharks heal 20: food for 10 sharks is what runs out first here.
  assert.ok(plan.lastsMs > 0 && plan.runsOut, `${plan.runsOut}`);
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
const vorkathNpc = () => new core.NPC(VORKATH, new core.Location(2272, 4065, 0));

test("bosses killed before trials stay unlocked; others can't be idled until their trial is won", (t) => {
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
  assert.match(result.stopped, /haven't unlocked idling Vorkath yet: win its Boss trial/);
});

test("a trial attempt: knocked out at the entrance with food back, and the damage stays on the boss", (t) => {
  const p = vorkathSetup(t);
  const npc = vorkathNpc();
  const request = { player: p, npc, claimed: false };
  PM.emitCustomEvent("boss-trial:attack", request);
  assert.equal(request.claimed, true, "a locked boss's attack is its trial");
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
  assert.equal(Trial.isUnlocked(p, "Vorkath"), true);
  assert.equal(p.getAttribute(Trial.STICKY_ATTRIBUTE) ?? null, null, "the damage is spent");
});

test("a locked boss attacking first is a trial attempt; a knock-out ends the boss's fight too", (t) => {
  const p = vorkathSetup(t);
  const npc = vorkathNpc();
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
  // Unlocked now; ready it from the Boss log with hints off.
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

test("the hub menu opens the Boss log in the Idle World", () => {
  const { panels } = require("../plugins/hubmenu/data/hub-menu.json");
  const panel = panels.find((entry) => entry.event === "boss-log:open");
  assert.ok(panel && panel.idleWorldOnly, "an Idle World hub panel");
});

test("the Boss log: a card per boss with its stars and lock, and an unlocked boss's idle numbers from your gear", (t) => {
  const p = vorkathSetup(t);
  p.setAttribute("combat-achievements:kills", { "King Black Dragon": 5, Vorkath: 260 });
  p.setAttribute("boss-trial:wins", { Vorkath: { normal: Date.now() } });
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
  assert.match(plain(zulrah.status), /Trial: locked: win its trial/);
  assert.match(plain(zulrah.idling), /^Win its trial first: attack it yourself/);
  const help = plain(BossLog._test.helpLines(p));
  assert.match(help, /2 stars: its Hard variant and fewer supplies\. 3: its Elite variant and trophy\. 4: a shiny pet/);
  assert.match(help, /base rates per kill, before drop-rate bonuses/);
});

test("the Boss log's layout: a grid of small cards, four across on a phone and more on a desktop, clear of its frame", () => {
  const phone = BossLog.layoutFor(406, 760);
  assert.equal(phone.columns, 4);
  assert.ok(phone.perPage >= 12, `${phone.perPage} cards a page on a phone`);
  const desktop = BossLog.layoutFor(800, 560);
  assert.ok(desktop.columns >= 6 && desktop.columns <= 8, `${desktop.columns} across on a desktop`);
  assert.ok(desktop.perPage >= 12, `${desktop.perPage} cards a page on a desktop`);
  assert.ok(desktop.details.height >= 200, "the details have room for the loot");
  for (const layout of [phone, desktop, BossLog.layoutFor()]) {
    const boxes = [...layout.cards, ...layout.tabs, layout.arrows.prev, layout.arrows.next, layout.details];
    for (const box of boxes) {
      assert.ok(box.x >= 8 && box.y >= 28 && box.x + box.width <= layout.width - 8 && box.y + box.height <= layout.height - 8, `${JSON.stringify(box)} is inside the frame of ${layout.width}x${layout.height}`);
    }
    for (let i = 1; i < layout.cards.length; i++) {
      const [a, b] = [layout.cards[i - 1], layout.cards[i]];
      assert.ok(b.x >= a.x + a.width || b.y >= a.y + a.height, "cards don't overlap");
    }
    assert.ok(layout.cards.at(-1).x + layout.cards.at(-1).width <= layout.arrows.next.x, "the next arrow is right of the cards");
    assert.ok(layout.cards[0].x >= layout.arrows.prev.x + layout.arrows.prev.width, "the previous arrow is left of the cards");
  }
});

test("the Boss log window: a page of cards with their models, tabs with totals, pages and a picked boss's details", (t) => {
  const p = vorkathSetup(t);
  const { open, click, resized, stateOf, part, C, uid } = BossLog._test;
  const sender = p.getPacketSender();
  const heads = [];
  const strings = new Map();
  const colours = new Map();
  const shown = new Map();
  sender.sendNpcHeadOnInterface = (npcId, target) => { heads.push([npcId, target]); return sender; };
  const sendString = sender.sendString.bind(sender);
  sender.sendString = (value, target) => { strings.set(target, String(value)); return sendString(value, target); };
  const sendColour = sender.sendInterfaceColour.bind(sender);
  sender.sendInterfaceColour = (target, colour) => { colours.set(target, colour); return sendColour(target, colour); };
  const sendState = sender.sendInterfaceDisplayState.bind(sender);
  sender.sendInterfaceDisplayState = (target, hidden) => { shown.set(target, !hidden); return sendState(target, hidden); };
  open({ player: p });
  assert.equal(p.getInterfaceId(), BossLog.GROUP_ID);
  // The client's report of the size it gave the window comes in as a plugin message (PhoneLayout.plugin.js).
  const PhoneLayout = require("../plugins/interface/PhoneLayout.plugin");
  const message = { player: p, channel: "custom-interface:size", data: { groupId: BossLog.GROUP_ID, width: 512, height: 524 }, handled: false };
  PhoneLayout._test.receive(message);
  assert.equal(message.handled, true);
  assert.deepEqual(stateOf(p).size, { width: 512, height: 524 });
  assert.equal(BossLog.layoutFor(512, 524).stacked, true, "a phone upright shows the details in the cards' place");
  const perPage = BossLog.perPage(p);
  assert.equal(perPage, 16);
  assert.ok(perPage >= 12);
  heads.length = 0;
  resized({ player: p, groupId: BossLog.GROUP_ID, width: 800, height: 560 });
  assert.equal(heads.length, BossLog.perPage(p), "a model on each card, drawn again for the new size");
  const firstTab = BossLog.BOSSES.filter((boss) => boss.tab === 0);
  assert.equal(strings.get(uid(part(0, "NAME"))), firstTab[0].name);
  assert.match(strings.get(uid(C.TAB_LABEL_START)).replace(/<[^>]*>/g, ""), /^Tier I +\d+\/\d+$/, "a tab shows its total");
  assert.match(strings.get(uid(C.TITLE)), /Pick a boss/);
  assert.equal(shown.get(uid(C.STATUS_TEXT)), false, "no details before a pick");
  // Next page, then the tab with Vorkath, then pick it: its details fill in and its edge turns gold.
  const pages = Math.ceil(firstTab.length / BossLog.perPage(p));
  if (pages > 1) {
    click({ player: p, buttonId: uid(C.NEXT), opId: 1 });
    assert.equal(stateOf(p).page, 1);
    assert.equal(strings.get(uid(part(0, "NAME"))), firstTab[BossLog.perPage(p)].name);
  }
  const vorkath = BossLog.BOSSES.find((boss) => boss.name === "Vorkath");
  click({ player: p, buttonId: uid(C.TAB_START + vorkath.tab), opId: 1 });
  assert.equal(stateOf(p).page, 0);
  const onTab = BossLog.BOSSES.filter((boss) => boss.tab === vorkath.tab);
  const index = onTab.indexOf(vorkath);
  while (stateOf(p).page !== Math.floor(index / BossLog.perPage(p))) click({ player: p, buttonId: uid(C.NEXT), opId: 1 });
  const slot = index % BossLog.perPage(p);
  heads.length = 0;
  click({ player: p, buttonId: uid(part(slot, "HIT")), opId: 1 });
  assert.equal(strings.get(uid(C.TITLE)), "Vorkath");
  assert.equal(shown.get(uid(C.STATUS_TEXT)), true);
  assert.match(strings.get(uid(C.STATUS_TEXT)), /Trial:/);
  assert.equal(shown.get(uid(part(slot, "LOCK"))), true, "Vorkath is locked: a padlock on its card");
  const gold = (((0xffd27a >> 19) & 31) << 10) | (((0xffd27a >> 11) & 31) << 5) | ((0xffd27a >> 3) & 31);
  assert.equal(colours.get(uid(part(slot, "EDGE"))), gold);
  // The help opens once, in place of the details, and closes again.
  click({ player: p, buttonId: uid(C.HELP), opId: 1 });
  assert.equal(stateOf(p).help, true);
  assert.match(strings.get(uid(C.NOTE)), /Stars/);
  click({ player: p, buttonId: uid(C.HELP), opId: 1 });
  assert.equal(stateOf(p).help, false);
  // Opened on a boss: straight to its card.
  open({ player: p, boss: "Zulrah" });
  assert.equal(strings.get(uid(C.TITLE)), "Zulrah");
  // A layout that doesn't fit the client's numbers is clamped to the smallest window.
  resized({ player: p, groupId: BossLog.GROUP_ID, width: Number.NaN, height: -5 });
  assert.deepEqual(stateOf(p).size, { width: 512, height: 334 });
  // A phone in landscape makes it narrower, left of the side panel; never narrower than 440.
  resized({ player: p, groupId: BossLog.GROUP_ID, width: 100, height: 334 });
  assert.equal(stateOf(p).size.width, 440);
  assert.equal(BossLog.layoutFor(503, 334).cards.at(-1).x + BossLog.layoutFor(503, 334).cards.at(-1).width <= 503 - 8 - 18, true, "the cards fit a narrow window");
});

test("the Boss log on a phone upright: a picked boss's details in the cards' place, Back and the tabs return to them", (t) => {
  const p = vorkathSetup(t);
  const { open, click, resized, stateOf, part, C, uid } = BossLog._test;
  const sender = p.getPacketSender();
  const shown = new Map();
  const sendState = sender.sendInterfaceDisplayState.bind(sender);
  sender.sendInterfaceDisplayState = (target, hidden) => { shown.set(target, !hidden); return sendState(target, hidden); };
  open({ player: p });
  resized({ player: p, groupId: BossLog.GROUP_ID, width: 512, height: 524 });
  assert.equal(shown.get(uid(part(0, "BOX"))), true, "cards first");
  assert.equal(shown.get(uid(C.DETAILS)), false);
  assert.equal(shown.get(uid(C.PROMPT)), true, "a prompt in the bottom bar");
  assert.equal(shown.get(uid(C.TRIAL)), false, "no Trial without a boss");
  click({ player: p, buttonId: uid(part(2, "HIT")), opId: 1 });
  assert.equal(shown.get(uid(part(0, "BOX"))), false, "the details take the cards' place");
  assert.equal(shown.get(uid(C.DETAILS)), true);
  assert.equal(shown.get(uid(C.BACK)), true);
  assert.equal(shown.get(uid(C.TRIAL)), true);
  assert.equal(shown.get(uid(C.NEXT)), false, "no page arrows over the details");
  click({ player: p, buttonId: uid(C.BACK), opId: 1 });
  assert.equal(stateOf(p).selected, null);
  assert.equal(shown.get(uid(part(0, "BOX"))), true, "Back: the cards again");
  assert.equal(shown.get(uid(C.DETAILS)), false);
  click({ player: p, buttonId: uid(C.HELP), opId: 1 });
  assert.equal(shown.get(uid(C.DETAILS)), true, "the help shows in the details panel");
  click({ player: p, buttonId: uid(C.TAB_START + 1), opId: 1 });
  assert.equal(stateOf(p).tab, 1);
  assert.equal(stateOf(p).help, false, "a tab goes back to the cards");
  assert.equal(shown.get(uid(part(0, "BOX"))), true);
});

test("the Boss log's other drops: rows with names where the view has room, else a strip of icons", (t) => {
  const p = vorkathSetup(t);
  const { layoutView, otherPart, C, uid } = BossLog._test;
  const Loot = require("../plugins/bossmastery/mastery/Loot.BossMastery");
  const lootApi = { core, emitCustomEvent: (name, payload) => PM.emitCustomEvent(name, payload) };
  const sender = p.getPacketSender();
  const strings = new Map();
  const sendString = sender.sendString.bind(sender);
  sender.sendString = (value, target) => { strings.set(target, String(value)); return sendString(value, target); };
  const viewOf = (name, view) => {
    const boss = BossLog.BOSSES.find((entry) => entry.name === name);
    const entries = layoutView(p, view, { panel: BossLog.panelOf(p, boss), loot: Loot.lootOf(lootApi, boss.name, BossLog.npcOf(boss.name)) });
    const box = (component) => entries.find((entry) => entry.startsWith(`${component},`))?.split(",").slice(1).map(Number);
    return { box, height: Number(strings.get(uid(C.CONTENT_HEIGHT))) };
  };
  // A phone upright, Scurrius (one unique): rows of icon, name and rate, all in view.
  const phone = BossLog.layoutFor(512, 524).view;
  const scurrius = viewOf("Scurrius", phone);
  assert.ok(scurrius.box(otherPart(0, "NAME"))[2] > 0, "named rows");
  assert.match(strings.get(uid(otherPart(0, "NAME"))), /<br>/);
  assert.ok(scurrius.height <= phone.height, `${scurrius.height} fits ${phone.height}`);
  // Kree'arra (eight uniques): the strip of other drops, still in view.
  const kree = viewOf("Kree'arra", phone);
  assert.equal(kree.box(otherPart(0, "NAME"))[2], 0, "a strip of icons");
  assert.equal(strings.get(uid(otherPart(0, "NAME"))), "", "the rows' names are cleared, not left under the strip");
  const raid = viewOf("Theatre of Blood", phone);
  assert.ok(raid.height <= phone.height);
  assert.equal(strings.get(uid(BossLog._test.uniquePart(0, "NAME"))), "", "a grid of uniques shows no names");
  assert.ok(kree.height <= phone.height, `${kree.height} fits ${phone.height}`);  const over = BossLog.BOSSES.map((boss) => [boss.name, viewOf(boss.name, phone).height]).filter(([, height]) => height > phone.height);
  assert.deepEqual(over, [], "every boss's details fit a phone upright without scrolling (a long list of uniques as a grid)");
});

test("the Boss log's details and loot fit their widgets for every boss, uniques first with their drop rates", (t) => {
  const p = vorkathSetup(t);
  const { width, wrap } = require("../plugins/interface/textFit");
  const Loot = require("../plugins/bossmastery/mastery/Loot.BossMastery");
  const { npcOf } = BossLog._test;
  const lootApi = { core, emitCustomEvent: (name, payload) => PM.emitCustomEvent(name, payload) };
  const card = BossLog.layoutFor(406, 760).cards[0];
  const noDrops = [];
  for (const boss of BossLog.BOSSES) {
    const panel = BossLog.panelOf(p, boss);
    assert.ok(width(panel.title, 496) <= 300, `${boss.name}'s title`);
    assert.ok(wrap(BossLog.cardOf(p, boss).name, card.width - 8).length <= 2, `${boss.name}'s card name fits two lines on a phone`);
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
  Trial.migrate(p);
  const { open, click, stateOf, part, C, uid } = BossLog._test;
  const sought = spy(t, "autopilot:fight-boss");
  const teleported = spy(t, "teleports:to-boss");
  open({ player: p, boss: "Vorkath" });
  const vorkath = BossLog.BOSSES.find((boss) => boss.name === "Vorkath");
  assert.equal(stateOf(p).selected, vorkath.key);
  click({ player: p, buttonId: uid(C.IDLE), opId: 1 });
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
  assert.ok(part); // the card parts stay exported
});

// ---------------------------------------------------------------- star rewards (Rewards.BossMastery.js)

const Rewards = require("../plugins/bossmastery/mastery/Rewards.BossMastery");
const SHINY_DYE = 50026;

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
