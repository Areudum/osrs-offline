"use strict";
/**
 * Idling an Echo you have beaten yourself: a set boss (BossAway.IdleWorld.js, data/boss-supplies.json)
 * whose kill is every body of the fight in turn, with the Echo's own stats. It goes by NPC ids nothing
 * else uses (`runIds`), so a run of the normal boss stays the normal boss's. Each kill uses one orb.
 */
const Gate = require("./Gate.EchoGate");
const Actors = require("../../modes/echobosses/Actors.EchoBosses");
const Loot = require("../../modes/echobosses/Loot.EchoBosses");
const Progress = require("../../modes/echobosses/Progress.EchoBosses");

const ROLE_NAMES = { rex: "Dagannoth Rex", prime: "Dagannoth Prime", supreme: "Dagannoth Supreme", dawn: "Dawn", dusk: "Dusk", ground: "Kalphite Queen (ground)", air: "Kalphite Queen (flying)" };

let api;

const runNpcOf = (boss) => boss.runIds[0];

/** "echo-gate:members" { boss } -> members: the Echo's bodies, in the order they're fought. */
function members(request) {
  const boss = Gate.byName(request?.boss);
  if (!boss) return;
  request.members = boss.roles.map((role, index) => ({
    name: ROLE_NAMES[role] ?? boss.name, npcId: boss.runIds[index], settings: { protect: boss.protect[index] },
    estimateFor: () => {
      const { hitpoints, override } = Actors.combatOf(boss.key, role);
      return { hitpoints: Math.round(hitpoints * boss.hp), prepare: (npc) => npc.setCombatOverride?.(override) };
    },
  }));
}

/** "idle-boss:supplies": an orb a kill, which no relic or star saves. */
function supplies({ boss: name, supplies: used }) {
  const boss = Gate.byName(name);
  if (boss) used.items[boss.orb.id] = { id: boss.orb.id, amount: 1, kind: "ammo", fixed: true, label: "Echo orbs" };
}

function canIdle(request) {
  const boss = Gate.byName(request?.boss);
  if (!boss || !request.player) return;
  const reason = Gate.killsOf(request.player, boss) < 1 ? `Beat ${boss.name} yourself once before you idle it.` : null;
  if (!reason) return;
  request.allowed = false;
  request.reason = reason;
}

/** One kill's normal drops, the boss's own table. */
function normalDrops(player, boss) {
  if (boss.key === "corrupted-hunllef") {
    const Rewards = require("../../minigames/gauntlet/Rewards.Gauntlet");
    const reward = { mode: "corrupted", kind: "completed" };
    return Rewards.rollReward(reward, true, Math.random, Rewards.dropBoost(player, reward.mode, true)).map(({ id, amount }) => ({ itemId: id, amount }));
  }
  const drops = [];
  // One table each for the Queen's two forms and the Guardians' two bodies; three for the Kings.
  const roles = boss.key === "dagannoth-kings" ? boss.roles : boss.roles.slice(-1);
  for (const role of roles) {
    const request = { player, npcId: Actors.combatOf(boss.key, role).normalId, drops: [] };
    // The Guardians' table is their plugin's own, not the NPC's.
    if (boss.key === "grotesque-guardians") request.table = require("../../bosses/grotesqueguardians/Common.GrotesqueGuardians").data.drops;
    api.emitCustomEvent("npc-drops:roll-table", request);
    drops.push(...request.drops);
  }
  return drops;
}

/** "echo-gate:roll" { player, boss, sets, loot }: what `sets` away kills drop. */
function roll({ player, boss: name, sets, loot }) {
  const boss = Gate.byName(name);
  if (!boss || !player) return;
  const add = (itemId, amount) => { if (itemId >= 0 && amount > 0) loot.set(itemId, (loot.get(itemId) ?? 0) + amount); };
  Gate.whileAway(() => { for (let i = 0; i < sets; i++) for (const drop of normalDrops(player, boss)) add(drop.itemId, Number(drop.amount) || 1); });
  for (const [itemId, amount] of Loot.rollAway(player, boss.key, sets)) add(itemId, amount);
  add(Gate.DATA.shard.id, boss.shards * sets);
}

/** "echo-gate:count" { player, boss, amount } -> total. */
function count(request) {
  const boss = Gate.byName(request?.boss);
  if (boss) request.total = Progress.addAway(request.player, boss.key, request.amount);
}

/** Idle from the Boss log: to the normal boss's door, and the away run starts at once. Returns why not, or null. */
function idle(player, boss) {
  const reason = Gate.killsOf(player, boss) < 1 ? `Beat ${boss.name} yourself once before you idle it.` : null;
  if (reason) return reason;
  if (Gate.orbsOf(player, boss) < 1) return Gate.refusal(player, boss) ?? "You have no echo orbs for it.";
  const plan = require("../../idleworld/BossAway.IdleWorld").plan(player, runNpcOf(boss));
  if (!plan.canIdle) return plan.reason;
  if (plan.lastsKills < 1) return `Not enough ${plan.runsOut} for one kill: bank more first.`;
  Gate.ask("autopilot:stop", { player, why: null });
  Gate.ask("teleports:to-boss", { player, boss: require("../../bossmastery/mastery/Data.BossMastery").teleportName(boss.boss), found: false });
  Gate.ask("idle:start-boss", { player, npcId: runNpcOf(boss), boss: boss.name });
  return null;
}

function attach(pluginApi) {
  api = pluginApi;
  api.onCustomEvent("echo-gate:members", members);
  api.onCustomEvent("echo-gate:roll", roll);
  api.onCustomEvent("echo-gate:count", count);
  api.onCustomEvent("idle-boss:supplies", supplies);
  api.onCustomEvent("boss-trial:can-idle", canIdle);
}

module.exports = { attach, idle, runNpcOf, normalDrops, ROLE_NAMES };
