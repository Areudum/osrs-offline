// Run after `yarn build`: node --test tests/idle-away-fight-items.test.cjs
// An Idle World fight's time away pays only what its kills roll, at a believable kill rate
// (plugins/idle/Idle.plugin.js activityItems, pacedFight): never the items the bank gained while
// the run was measured (food bought at a shop, runes and ashes picked up) scaled by the hour.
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

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const [COINS, LOBSTER, DEATH_RUNE, VILE_ASHES, FIENDISH_ASHES] = [995, 379, 560, 25769, 25766];
const GREATER_DEMON = 2025;
// Rune and dragon at 75.
const GEAR = { WEAPON_SLOT: 4587, HEAD_SLOT: 1163, BODY_SLOT: 1127, LEG_SLOT: 1079, SHIELD_SLOT: 1201 };

let core;
let Idle;
let SlayerAway;
before(async () => {
  await CachePipeline.initialize(path.resolve(__dirname, ".."));
  new NpcDefinitionLoader().load();
  PM.loadFromDirectory(path.resolve(__dirname, "../plugins"));
  core = PM.getCoreApi();
  PM.emitServerStartup({});
  Idle = require("../plugins/idle/Idle.plugin")._test;
  SlayerAway = require("../plugins/idleworld/SlayerAway.IdleWorld");
});
after(() => PM.emitServerShutdown({}));

let next = 9700;
function player(t) {
  const ch = { kind: "test", remoteAddress: "127.0.0.1", isOpen: () => true, send: () => true, close() {}, onData() {}, onError() {}, onClose() {} };
  const p = new Player(new PlayerSession(ch));
  p.setIndex(next++); p.setUsername(`fightitems${next}`); p.setRegistered(true); p.setAttribute("bot-skip-persistence", true);
  p.setLocation(new core.Location(3233, 3295, 0));
  p.sendMessage = () => {};
  for (const skill of core.Skill.values()) p.getSkillManager().setMaxLevel(skill, 75).setCurrentLevel(skill, 75, true);
  for (const [slot, id] of Object.entries(GEAR)) p.getEquipment().setItem(core.Equipment[slot], new core.Item(id, 1));
  core.BonusManager.update(p);
  const realNow = Date.now;
  let clock = realNow();
  Date.now = () => clock;
  p.advance = (ms) => { clock += ms; };
  t.after(() => { Date.now = realNow; Idle.sessions.delete(p); p.setRegistered(false); });
  return p;
}
const bank = (p, id, amount) => p.getBank(core.Bank.getTabForItem(p, id)).add(new core.Item(id, amount), true);
const held = (p, id) => [p.getInventory(), ...p.getBanks()].reduce((sum, c) => sum + (c?.getAmount?.(id) ?? 0), 0);

/** A hit and its XP, as the autopilot's fight lands them (the measured run). */
function hit(p) {
  PM.emitCustomEvent("idle:fighting", { player: p });
  Idle.experienceGained({ player: p, skill: core.Skill.ATTACK, experience: 40 });
}
function kill(p) {
  const npc = new core.NPC(GREATER_DEMON, new core.Location(3240, 3295, 0));
  PM.emitNpcDeath({ killer: p, damagers: new Map([[p, 87]]), lastDamager: p, lastDamagerWeaponId: -1, npc, npcId: GREATER_DEMON, location: { x: 0, y: 0, z: 0 }, remains: null });
}
/** The shopping a bank trip does mid-run: food and runes bought, loot picked up and banked. */
function shop(p) {
  bank(p, LOBSTER, 300);
  bank(p, DEATH_RUNE, 100);
  bank(p, VILE_ASHES, 4);
  const coins = p.getBank(core.Bank.getTabForItem(p, COINS));
  coins.delete(COINS, 50_000);
}
/** Logs out with the run measured so far and pays `away` of time away. */
function away(p, ms) {
  const task = Idle.taskFrom(p, Idle.sessions.get(p));
  assert.ok(task, "the run keeps going away");
  task.logoutAt = Date.now();
  p.advance(ms);
  return { task, result: Idle.payOut(p, task) };
}

test("1.5 hours at greater demons pays the rolled drops of a believable number of kills, never the lobsters bought", (t) => {
  const p = player(t);
  bank(p, COINS, 1_000_000);
  bank(p, LOBSTER, 500);
  // Three kills in 20 seconds (demons already hurt when the run started), with a shop trip's
  // purchases inside the measured window.
  for (let i = 0; i < 7; i += 1) {
    p.advance(3000);
    hit(p);
    if (i % 2 === 1) kill(p);
  }
  shop(p);
  p.advance(3000);
  hit(p);
  const lobstersBefore = held(p, LOBSTER);
  const deathBefore = held(p, DEATH_RUNE);
  const { task, result } = away(p, 90 * MINUTE);
  assert.ok(task.kills >= 3 && task.span < MINUTE, `${task.kills} kills in ${task.span} ms`);
  const most = SlayerAway.estimate(p, GREATER_DEMON).killsPerHour * 1.5;
  assert.ok(result.kills > 0 && result.kills <= Math.ceil(most), `${result.kills} kills; the maths gives ${most.toFixed(0)} in 1.5 hours`);
  assert.ok(result.kills >= 40 && result.kills <= 200, `${result.kills} kills in 1.5 hours`);
  assert.equal(result.made.get(VILE_ASHES), result.kills, "one vile ashes a kill");
  assert.ok((result.made.get(DEATH_RUNE) ?? 0) <= result.kills, `${result.made.get(DEATH_RUNE)} death runes`);
  assert.equal(result.made.get(LOBSTER) ?? 0, 0, "lobsters bought are never made");
  assert.ok(held(p, LOBSTER) <= lobstersBefore, `${held(p, LOBSTER)} lobsters (${lobstersBefore} before): eaten, never gained`);
  assert.equal(held(p, DEATH_RUNE), deathBefore + (result.made.get(DEATH_RUNE) ?? 0), "only the rolled death runes");
  // The check-in card says the same pace.
  const card = Idle.checkinOf(p, task);
  assert.ok(card.killsPerHour <= Math.ceil(most / 1.5), `card ${card.killsPerHour} kills an hour`);
  assert.equal(card.items.filter((item) => item.perHour > 0).length, 0, JSON.stringify(card.items));
  assert.equal(card.task, task, "the card hands back the task as saved");
});

test("a fight measured with no kill credited pays its XP but no items, whatever the bank gained", (t) => {
  const p = player(t);
  bank(p, COINS, 1_000_000);
  for (let i = 0; i < 20; i += 1) {
    p.advance(3000);
    hit(p);
  }
  shop(p);
  p.advance(3000);
  hit(p);
  const { task, result } = away(p, 90 * MINUTE);
  assert.equal(task.kills, 0);
  assert.equal(task.fighting, true);
  assert.equal(result.made.size, 0, JSON.stringify([...result.made]));
  assert.ok(result.levels.some(([name]) => name === "Attack"), "the fighting XP still pays");
});

test("a fight saved before tasks said so (combat XP, no kills) pays no items either", (t) => {
  const p = player(t);
  const task = { id: "old", logoutAt: Date.now(), span: MINUTE, xp: { Strength: 3000 }, items: { [LOBSTER]: 300, [DEATH_RUNE]: 100, [FIENDISH_ASHES]: 3 },
    activity: "fighting (Strength)", kills: 0, taskKills: 0, damageTaken: 0, tokens: {}, killed: {} };
  p.advance(90 * MINUTE);
  const result = Idle.payOut(p, task);
  assert.equal(result.made.size, 0, JSON.stringify([...result.made]));
});

test("a crash and reload pays the run once: the checkpoint, then nothing at the next login", (t) => {
  const p = player(t);
  bank(p, LOBSTER, 500);
  const task = { id: "crashed", logoutAt: Date.now(), span: 10 * MINUTE, xp: { Attack: 3000 }, items: { [LOBSTER]: 300 }, activity: "fighting (Attack)",
    kills: 8, taskKills: 0, damageTaken: 0, tokens: {}, killed: { [GREATER_DEMON]: 8 }, fighting: true };
  p.setAttribute(Idle.CHECKPOINT_ATTRIBUTE, task);
  p.advance(90 * MINUTE);
  const ashes = () => held(p, VILE_ASHES);
  Idle.loggedIn({ player: p });
  const paid = ashes();
  assert.ok(paid > 0 && paid <= 200, `${paid} ashes`);
  assert.ok(held(p, LOBSTER) <= 500, "no lobsters made");
  // The page hands the same task back at the next boot, and the save still holds the checkpoint.
  p.setAttribute(Idle.CHECKPOINT_ATTRIBUTE, task);
  globalThis.__idleWorldPending = { username: p.getUsername(), task };
  p.advance(MINUTE * 5);
  Idle.loggedIn({ player: p });
  assert.equal(ashes(), paid, "paid once");
  globalThis.__idleWorldPending = null;
});

/** An hour away after 15 minutes of fighting that made `kills` kills. */
function hourAfter(p, npcId, kills, extra = {}) {
  bank(p, LOBSTER, 20000);
  return Idle.payOut(p, {
    id: "slow", logoutAt: Date.now() - HOUR, span: 15 * MINUTE, activity: "fighting (Attack)", fighting: true, items: {}, tokens: {},
    kills, taskKills: 0, killed: { [npcId]: kills }, damageTaken: 0, xp: { Attack: kills * 9999, Hitpoints: kills * 9999 }, ...extra,
  });
}

test("a slow start doesn't slow the trip: the world's own monsters go by the gear's maths, XP too", (t) => {
  const p = player(t);
  const maths = SlayerAway.estimate(p, GREATER_DEMON);
  const slow = hourAfter(p, GREATER_DEMON, 5, { spawned: [GREATER_DEMON] });
  assert.ok(Math.abs(slow.kills - maths.killsPerHour) < 2, `${slow.kills} kills for ${maths.killsPerHour} an hour`);
  const attack = slow.levels.find(([name]) => name === "Attack")[1];
  assert.ok(Math.abs(attack / (maths.killsPerHour * maths.xpPerKill.Attack) - 1) < 0.02, `${attack} Attack XP`);
});

test("a monster that doesn't come back by itself keeps the measured pace", (t) => {
  assert.equal(hourAfter(player(t), GREATER_DEMON, 5).kills, 20);
});

test("forged gear makes the trip faster", (t) => {
  const p = player(t);
  const wear = (id) => { p.getEquipment().setItem(core.Equipment.WEAPON_SLOT, new core.Item(id, 1)); core.BonusManager.update(p); };
  wear(4151);
  const plain = SlayerAway.estimate(p, GREATER_DEMON).killsPerHour;
  const forge = require("../plugins/forge/forge/Items.Forge");
  wear(forge.itemId(forge.ITEMS.find((item) => item.id === 4151), 5));
  assert.ok(SlayerAway.estimate(p, GREATER_DEMON).killsPerHour > plain * 1.05);
});

test("the Abyss's outer ring is multi-combat", () => {
  assert.equal(core.Wilderness.isMulti(3063, 4824, 0), true);
});

test("where one fight at a time is allowed, the autopilot fights the monster that got to you first", (t) => {
  const p = player(t);
  const Autopilot = require("../plugins/idleworld/Autopilot.IdleWorld")._test;
  const at = p.getLocation();
  const npc = (dx) => { const n = new core.NPC(GREATER_DEMON, new core.Location(at.getX() + dx, at.getY(), 0)); n.setRegistered(true); n.setHitpoints(80); return n; };
  const wanted = npc(3);
  const attacker = npc(1);
  const run = { kind: "combat", npcId: GREATER_DEMON, name: "Greater demon", anchor: { x: at.getX(), y: at.getY(), z: 0 } };
  p.getCombat().setTarget(wanted);
  attacker.getCombat().setTarget(p);
  p.getCombat().setUnderAttack(attacker);
  Autopilot.fight(p, run);
  assert.equal(p.getCombat().getTarget(), attacker);
});
