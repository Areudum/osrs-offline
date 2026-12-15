// Run after `yarn build`: node --test tests/idle-fight-supplies.test.cjs
// Food, prayer and potions while fighting away in the Idle World (custom):
// plugins/idleworld/FightSupplies.IdleWorld.js, used by plain fights and Slayer task chains
// (plugins/idle/Idle.plugin.js payRun / slayerPayOut) and by the check-in card.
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

const HOUR = 3_600_000;
const [SHARK, LOBSTER, PRAYER_POTION, SUPER_COMBAT] = [385, 379, 2434, 12695];
const [ABYSSAL_DEMON, COW] = [415, 2790];
// Rune and dragon at 70; a whip, Bandos and a dragonfire shield at 99.
const MID = { WEAPON_SLOT: 4587, HEAD_SLOT: 1163, BODY_SLOT: 1127, LEG_SLOT: 1079, SHIELD_SLOT: 1201 };
const MAX = { WEAPON_SLOT: 4151, HEAD_SLOT: 10828, BODY_SLOT: 11832, LEG_SLOT: 11834, SHIELD_SLOT: 11283, AMULET_SLOT: 6585, CAPE_SLOT: 6570 };

let core;
let Idle;
let SlayerAway;
let FightSupplies;
before(async () => {
  await CachePipeline.initialize(path.resolve(__dirname, ".."));
  new NpcDefinitionLoader().load(); // the monsters' real max hits, speeds and bonuses
  PM.loadFromDirectory(path.resolve(__dirname, "../plugins"));
  core = PM.getCoreApi();
  PM.emitServerStartup({});
  Idle = require("../plugins/idle/Idle.plugin")._test;
  SlayerAway = require("../plugins/idleworld/SlayerAway.IdleWorld");
  FightSupplies = require("../plugins/idleworld/FightSupplies.IdleWorld");
});
after(() => PM.emitServerShutdown({}));

let next = 9300;
function player(t, level = 70, gear = MID) {
  const ch = { kind: "test", remoteAddress: "127.0.0.1", isOpen: () => true, send: () => true, close() {}, onData() {}, onError() {}, onClose() {} };
  const p = new Player(new PlayerSession(ch));
  p.setIndex(next++); p.setUsername(`supplies${next}`); p.setRegistered(true); p.setAttribute("bot-skip-persistence", true);
  p.setLocation(new core.Location(3233, 3295, 0));
  p.sendMessage = () => {};
  for (const skill of core.Skill.values()) p.getSkillManager().setMaxLevel(skill, level).setCurrentLevel(skill, level, true);
  for (const [slot, id] of Object.entries(gear)) p.getEquipment().setItem(core.Equipment[slot], new core.Item(id, 1));
  core.BonusManager.update(p);
  t.after(() => p.setRegistered(false));
  return p;
}
const bank = (p, id, amount) => p.getBank(core.Bank.getTabForItem(p, id)).add(new core.Item(id, amount), true);
const held = (p, id) => FightSupplies.held(p).get(id) ?? 0;

/** A plain fight measured at the maths' own pace. */
function fight(p, npcId) {
  const kph = SlayerAway.estimate(p, npcId).killsPerHour;
  return { activity: "fighting (Attack)", logoutAt: Date.now() - HOUR, span: HOUR, xp: { Attack: 4 * kph * 50 }, kills: kph, taskKills: 0,
    killed: { [npcId]: kph }, damageTaken: 0, items: {}, tokens: {} };
}

test("abyssal demons cost food at a believable rate, fewer for a maxed character", (t) => {
  const rate = (level, gear) => {
    const p = player(t, level, gear);
    bank(p, SHARK, 1000);
    const result = Idle.payOut(p, fight(p, ABYSSAL_DEMON), HOUR);
    assert.equal(result.stopped, null, result.stopped);
    assert.ok(result.kills > 0);
    return result.used.get(SHARK) ?? 0;
  };
  const mid = rate(70, MID);
  const max = rate(99, MAX);
  assert.ok(mid >= 15 && mid <= 60, `70s in rune: ${mid} sharks an hour`);
  assert.ok(max >= 5 && max < mid, `99s in Bandos: ${max} sharks an hour (70s: ${mid})`);
});

test("a monster your Hitpoints outpace costs nothing", (t) => {
  const p = player(t);
  bank(p, SHARK, 100);
  bank(p, PRAYER_POTION, 100);
  const result = Idle.payOut(p, fight(p, COW), 2 * HOUR);
  assert.ok(result.kills > 100);
  assert.equal(result.used.size, 0, JSON.stringify([...result.used]));
  assert.equal(result.stopped, null);
  assert.equal(held(p, SHARK), 100);
  const card = Idle.checkinOf(p, fight(p, COW));
  assert.equal(card.lastsMs, null, "nothing runs out");
});

test("running out of food stops the run with a reason (a death once eating); no food at all never starts", (t) => {
  const p = player(t);
  bank(p, SHARK, 5);
  const result = Idle.payOut(p, fight(p, ABYSSAL_DEMON), 6 * HOUR);
  assert.match(result.stopped, /^You ran out of food fighting Abyssal demon and died/);
  assert.equal(result.used.get(SHARK), 5);
  assert.ok(result.kills > 0 && result.elapsed < HOUR, `${result.kills} kills in ${result.elapsed} ms`);
  // The recap says why it stopped.
  const lines = [];
  p.sendMessage = (line) => lines.push(line);
  const q = player(t);
  const none = Idle.payOut(q, fight(q, ABYSSAL_DEMON), HOUR);
  assert.equal(none.kills, 0);
  assert.match(none.stopped, /You had no food, and Abyssal demon hits harder than your Hitpoints regenerate/);
  assert.ok(q.getEquipment().getItems().some((item) => item?.getId?.() === MID.WEAPON_SLOT), "nothing lost: it never fought");
});

test("protection prayer: prayer potions drain instead of food, then food once the doses are out", (t) => {
  const p = player(t, 99, MAX);
  bank(p, SHARK, 1000);
  bank(p, PRAYER_POTION, 1000);
  const task = fight(p, ABYSSAL_DEMON);
  const m = FightSupplies.model(p, ABYSSAL_DEMON, SlayerAway.estimate(p, ABYSSAL_DEMON), task.span / task.kills);
  assert.equal(m.protect.name, "Protect from Melee");
  const result = Idle.payOut(p, task, HOUR);
  assert.equal(result.used.get(SHARK) ?? 0, 0, "protected: no food");
  // 12 drain a tick against 60 + 2 x prayer bonus, 31 points a dose at 99 Prayer; the recap counts 4-dose potions.
  const doses = (m.protect.pointsPerKill * result.kills) / 31;
  const potions = result.used.get(PRAYER_POTION) ?? 0;
  assert.ok(Math.abs(potions * 4 - doses) <= 4, `${potions} potions for ${doses.toFixed(1)} doses`);
  assert.ok(potions >= 3 && potions <= 15, `${potions} prayer potions an hour`);
  assert.equal([...result.used.keys()].filter((id) => [139, 141, 143].includes(id)).length, 0, "split potions still count as 4-dose ones");
  const left = [2434, 139, 141, 143].reduce((sum, id, index) => sum + held(p, id) * (4 - index), 0);
  assert.ok(Math.abs(4000 - left - doses) < 1.5, `${4000 - left} doses gone from the bank`);
  // 2 doses left: they go first, then food.
  const q = player(t, 99, MAX);
  bank(q, SHARK, 1000);
  bank(q, 141, 1); // Prayer potion(2)
  const short = Idle.payOut(q, fight(q, ABYSSAL_DEMON), HOUR);
  assert.equal(held(q, 141), 0);
  assert.ok((short.used.get(SHARK) ?? 0) > 0, "food after the prayer");
  // Without the Prayer level, no protection.
  const r = player(t, 99, MAX);
  r.getSkillManager().setMaxLevel(core.Skill.PRAYER, 40).setCurrentLevel(core.Skill.PRAYER, 40, true);
  assert.equal(FightSupplies.model(r, ABYSSAL_DEMON, SlayerAway.estimate(r, ABYSSAL_DEMON)).protect, null);
});

test("a boosting potion carried is drunk by dose time; one only in the bank is not", (t) => {
  const p = player(t, 99, MAX);
  bank(p, SHARK, 1000);
  p.getInventory().add(new core.Item(SUPER_COMBAT, 2));
  bank(p, SUPER_COMBAT, 50);
  const result = Idle.payOut(p, fight(p, ABYSSAL_DEMON), HOUR);
  const used = result.used.get(SUPER_COMBAT) ?? 0;
  assert.ok(used >= 1 && used <= 4, `${used} super combats an hour (a dose per 5 minutes of fighting)`);
  const q = player(t, 99, MAX);
  bank(q, SHARK, 1000);
  bank(q, SUPER_COMBAT, 50);
  assert.equal(Idle.payOut(q, fight(q, ABYSSAL_DEMON), HOUR).used.get(SUPER_COMBAT) ?? 0, 0);
});

test("a Slayer chain eats and drinks through its tasks; the check-in card says what and how long", (t) => {
  const { Tasks, Data } = { Tasks: require("../plugins/skills/slayer/Tasks.Slayer"), Data: require("../plugins/skills/slayer/Data.Slayer") };
  const p = player(t, 60, MID); // 60s in rune: Vannaka's monsters hurt
  bank(p, LOBSTER, 5000);
  Tasks.assign(p, Data.get().masters.get(4)); // Vannaka's, then 15 fire giants (the next ones are his picks)
  require("../plugins/skills/slayer/Dev.Slayer").setTask({ player: p, parts: ["slayertask", "15", "fire giants"] });
  const current = SlayerAway.currentTask(p);
  const npcId = SlayerAway.monsterFor(p).npcId;
  const task = { activity: "doing your Slayer task", logoutAt: Date.now(), span: 600_000, xp: { Attack: 1000, Slayer: 100 }, kills: 10, taskKills: 10,
    killed: { [npcId]: 10 }, slayerTask: { taskId: current.taskId, master: current.master }, items: {}, tokens: {} };
  const card = Idle.checkinOf(p, task);
  const lobsters = card.items.find((item) => item.name === "Lobster");
  assert.ok(lobsters && lobsters.perHour < 0 && lobsters.have === 5000, JSON.stringify(card.items));
  assert.ok(card.lastsMs > 0 && card.stopReason === "out of food", `${card.lastsMs} ${card.stopReason}`);
  const before = held(p, LOBSTER);
  const result = Idle.payOut(p, task, 24 * HOUR);
  assert.ok(result.slayer.tasks.length >= 2, `${result.stopped} ${JSON.stringify(result.slayer.tasks)}`);
  const eaten = result.used.get(LOBSTER) ?? 0;
  assert.ok(eaten > 0, "food eaten");
  assert.equal(held(p, LOBSTER), before - eaten + (result.made.get(LOBSTER) ?? 0), "out of the bank (less any dropped as loot)");
  // Every task's monster hurt: the chain ate past what the first task alone would.
  const first = result.slayer.tasks[0];
  const m = FightSupplies.model(p, npcId, SlayerAway.estimate(p, npcId));
  assert.ok(eaten > (first.kills * m.hpPerKill) / 12, `${eaten} lobsters over ${result.slayer.tasks.length} tasks`);
});
