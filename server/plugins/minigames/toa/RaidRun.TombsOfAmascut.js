"use strict";

/**
 * Tombs of Amascut raid runs (Idle World, custom; not OSRS): the raid's side of
 * plugins/idleworld/RaidRuns.IdleWorld.js. A run is a raid of its own for one player: three path
 * bosses (Ba-Ba, Kephri, Akkha, Zebak; no puzzle rooms and no Nexus) one after another, then the
 * Wardens. Each room is the raid's own, with its mechanics, entered at its antechamber (its
 * teleport crystal starts the fight); Osmumten, after a path boss, takes the player on to the next
 * room instead of back to the Nexus (Raid.returnToNexus's `run.onward`).
 *
 * Scaling: the run is always raid level 150 with no invocations (Normal mode, so its completions
 * are the "Tombs of Amascut" kill count), and the tier then multiplies the monsters' hitpoints
 * through the raid's own hitpoint factor (`raid.hitpointScale`, so the Wardens' phases and Kephri's
 * last phase follow it too), and RaidRuns their hits; the raid's unblockable tile damage, which
 * names no attacker, takes the tier's factor here (Shared.setDamageScale). Entry is then about raid
 * level 30, Hard about 270 in hitpoints and 250 in damage: one scaling, not two.
 *
 * Each tick the run's room is followed (the raid area's process): a path boss's room completed gets
 * its boon ("raid-runs:room-cleared"). A death is the raid's own: with no attempts invocation a solo
 * wipe resets the room and puts the player back at its start ("raid-runs:died"); in the Wardens' last
 * phase that start is their first (the raid's own reset). The Wardens' fall completes the raid (its
 * kill count, the chest, gear lock and idling follow it) and the run ("raid-runs:completed", timed
 * from entering the first room); its chest's unique chance is the run's (Loot.rollRaidLoot, `run`).
 * A run earns no Combat Achievements (`tasksOff`, as the raid's developer skips).
 *
 * Away runs: the chest's own uniques, commons and tertiaries ("raid-runs:away-chest"), and
 * completions counted quietly as idle kills ("raid-runs:away-count"). The normal world is unchanged.
 */
const Shared = require("./Shared.TombsOfAmascut");
const Raid = require("./RaidState.TombsOfAmascut");
const Parties = require("./Parties.TombsOfAmascut");
const Loot = require("./Loot.TombsOfAmascut");
const { InvocationSettings } = require("./Invocations.TombsOfAmascut");
const IdleWorld = require("../../idleworld/IdleWorld");

const RAID_NAME = "Tombs of Amascut";
/** A run's raid level: Normal mode's start (Wiki: Normal 150-299). */
const RUN_RAID_LEVEL = 150;
const FINAL_ROOM = "WARDENS_P1";
const WARDEN_ROOMS = new Set(["WARDENS_P1", "WARDENS_P3"]);

/**
 * What the away estimate fights where the monster's own definition isn't it (Wardens.TombsOfAmascut.js's
 * numbers): `hitpoints` the base, `levelShare` how much of the raid level's +0.4% it takes, `divide`
 * damage passing n-fold (the core: five), `stats` replacing the definition's, `maxHit` the base max
 * hit an away fight takes from it before the raid's damage scaling.
 */
const ESTIMATE = {
  11789: { maxHit: 30 }, // Akkha: 55 is his special's cap, his attacks are about 30
  11751: { hitpoints: 260, defence: 100, bonuses: [70, 70, 70, 50, 20], maxHit: 15 }, // the obelisk; blades and balls hit
  11771: { hitpoints: 4500, levelShare: 0.25, divide: 5, stats: new Array(18).fill(0), maxHit: 1 }, // the core
  11762: { hitpoints: 880 }, // the last phase's Warden
};

let api;
/** player -> their run's raid, until they leave it. */
const running = new Map();

/** The run's settings: no invocations, at a fixed raid level. */
class RunSettings extends InvocationSettings {
  get raidLevel() {
    return RUN_RAID_LEVEL;
  }

  copy() {
    return new RunSettings(this.bitmaps, this.kcRequirement);
  }
}

/** A party of one that no lobby lists: what a raid needs of its lobby. */
function soloLobby(player) {
  return {
    players: [player], applicants: [], settings: new RunSettings(), raid: null,
    get leader() { return this.players[0] ?? null; },
    get leaderName() { return Shared.displayName(player); },
    isLeader: (other) => other === player,
    insideRaid() { return this.raid !== null; },
    leave(other) { this.players = this.players.filter((member) => member !== other); return true; },
    unlist() {},
  };
}

const emit = (name, player, extra = {}) => api.emitCustomEvent(name, { player, raid: RAID_NAME, ...extra });

/** "raid-runs:start": the run's raid, built, and the player into its first room's antechamber. */
function startRun(request) {
  if (request?.raid !== RAID_NAME || request.started || !IdleWorld.active()) return;
  const { player } = request;
  if (Raid.raidOf(player) || running.has(player)) {
    request.reason = "You are already in the Tombs of Amascut.";
    return;
  }
  if (Parties.currentParty(player)) {
    request.reason = "Leave your Tombs of Amascut party first.";
    return;
  }
  if (Loot.hasRewards(player)) {
    request.reason = "Claim your Tombs of Amascut rewards from the Rewards Niche in the lobby first.";
    return;
  }
  const lobby = soloLobby(player);
  const raid = new Raid.Raid(lobby, player);
  raid.tasksOff = true;
  raid.hitpointScale = Number(request.tierSettings?.hp) || 1;
  raid.run = {
    player, tier: request.tier, damage: Number(request.tierSettings?.damage) || 1,
    rooms: [...request.rooms.map((room) => room.key), FINAL_ROOM], uniqueChance: request.uniqueChance,
    chanceText: request.chanceText, index: -1, cleared: new Set(),
    onward: (who) => onward(raid, who),
  };
  running.set(player, raid);
  enter(raid, 0);
  request.started = true;
}

/** Into the run's room `index` (its antechamber), said as it begins. */
function enter(raid, index) {
  const run = raid.run;
  const { player } = run;
  run.index = index;
  if (!raid.enterRoom(player, run.rooms[index], { leaderOnly: false })) return false;
  emit("raid-runs:room-entered", player, { index });
  return true;
}

/** Osmumten after a path boss: on to the run's next room (a boon still to pick first). */
function onward(raid, player) {
  const run = raid.run;
  if (!run || player !== run.player) return false;
  // A run has no Nexus: Osmumten only ever takes its player on, once their room is done.
  const room = raid.roomFor(player);
  const index = run.rooms.indexOf(room?.key);
  if (index < 0 || index >= run.rooms.length - 1 || !room.isCompleted()) return true;
  const RaidRuns = require("../../idleworld/RaidRuns.IdleWorld");
  const choices = RaidRuns.runOf(player)?.choices ?? [];
  if (choices.length) {
    const boons = choices.map((id) => RaidRuns.DATA.boons.find((boon) => boon.id === id)).filter(Boolean);
    player.sendMessage("Pick your boon first.");
    api.sendMultiChatboxPrompt(player, `${room.def.boss} cleared: pick a boon`,
      ...boons.flatMap((boon) => [`${boon.name}: ${boon.text}`, () => RaidRuns.takeBoon(player, boon.id)]));
    return true;
  }
  enter(raid, index + 1);
  return true;
}

/**
 * Each tick in a run's raid: a death the raid has counted is said (the raid's own death handling
 * takes the event before anything else sees it), and a path boss's room done gets its boon.
 */
function followRun({ player }) {
  const raid = running.get(player);
  const run = raid?.run;
  if (!run || raid.over || Raid.raidOf(player) !== raid) return;
  const deaths = raid.member(player).deaths;
  if (deaths > (run.deaths ?? 0)) {
    run.deaths = deaths;
    died(raid, player);
  }
  if (run.index < 0 || run.index >= run.rooms.length - 1 || run.cleared.has(run.index)) return;
  const room = raid.rooms.get(run.rooms[run.index]);
  if (!room?.isCompleted() || room.destroyed) return;
  run.cleared.add(run.index);
  emit("raid-runs:room-cleared", player, { index: run.index });
  player.sendMessage(`Talk to Osmumten to go on to room ${run.index + 2}/${run.rooms.length}.`);
}

/** A death in a run: the raid's own wipe resets the room and puts the player back at its start. */
function died(raid, player) {
  const key = raid.roomFor(player)?.key;
  const index = WARDEN_ROOMS.has(key) ? raid.run.rooms.length - 1 : Math.max(0, raid.run.rooms.indexOf(key));
  emit("raid-runs:died", player, { index });
}

/** The Wardens fall: the run is complete, timed from entering its first room. */
function raidWon({ raid }) {
  if (!raid?.run) return;
  const ticks = raid.totalTicks > 0 ? raid.totalTicks : Shared.cycle() - raid.startCycle;
  emit("raid-runs:completed", raid.run.player, { ms: ticks * 600 });
}

/** Out of the tombs (left, teleported, logged out): the run is over. */
function left({ player }) {
  const raid = running.get(player);
  if (!raid) return;
  running.delete(player);
  emit("raid-runs:ended", player);
}

/** A run's unblockable damage on its player follows the tier. */
function tileDamageScale(target) {
  const raid = running.get(target);
  return raid?.run && !raid.over ? raid.run.damage : 1;
}

/** "raid-runs:scale": a monster's stats on a solo raid at the run's level (as RaidState scales it). */
function scale(request) {
  if (request?.raid !== RAID_NAME || !request.player) return;
  const id = Number(request.npcId);
  const definition = Shared.core().NpcDefinition.forId(id);
  if (!definition) return;
  const own = ESTIMATE[id] ?? {};
  const level = RUN_RAID_LEVEL;
  const base = Number(own.hitpoints) || definition.getHitpoints();
  const hitpoints = Math.max(1, Math.round((base * (1 + 0.004 * level * (own.levelShare ?? 1))) / (own.divide ?? 1)));
  // The raid's accuracy and defence rolls rise by 1 + level / 250 (RaidState.scale): as levels.
  const roll = 1 + level / 250;
  const stats = own.stats ? [...own.stats] : [...definition.getStats()];
  if (own.defence != null) stats[2] = own.defence;
  if (own.bonuses) own.bonuses.forEach((bonus, index) => { stats[10 + index] = bonus; });
  if (!own.stats) for (const index of [0, 2, 3, 4]) stats[index] = Math.max(1, Math.round((stats[index] + 9) * roll - 9));
  const maxHit = Math.floor((Number(own.maxHit) || definition.getMaxHit()) * Math.min(2.5, 1 + 0.004 * level));
  request.scaled = { hitpoints, stats, maxHit };
}

const add = (loot, id, amount) => loot.set(id, (loot.get(id) ?? 0) + amount);

/**
 * "raid-runs:away-chest": `runs` chests (commons at `points`, raid level 150, deaths counted so no
 * kits): a unique at the run's chance in place of the commons, else the commons; the tertiaries
 * (thread, jewels, clue) and the pet as the chest rolls them.
 */
function awayChest(request) {
  const { raid, player, loot } = request ?? {};
  const runs = Math.floor(Number(request?.runs) || 0);
  if (raid !== RAID_NAME || !player || !(loot instanceof Map) || runs <= 0) return;
  const I = Shared.core().ItemIdentifiers;
  const chance = Math.max(1, Number(request.uniqueChance) || 1);
  const points = Number(request.points) || 0;
  const stand = {
    raidLevel: RUN_RAID_LEVEL, totalDeaths: 1, pathLevels: [0, 0, 0, 0], settings: { isActive: () => false },
    lootPoints: () => points,
  };
  for (let run = 0; run < runs; run++) {
    const unique = Math.random() * chance < 1;
    if (unique) add(loot, Loot.weightedPick(Loot.uniqueTable(I, RUN_RAID_LEVEL), (entry) => entry.weight).id, 1);
    for (const entry of Loot.rollPlayer(stand, player, unique)) add(loot, entry.id, entry.amount);
    if (Math.random() * 100 < Loot.petChancePercent(points, RUN_RAID_LEVEL)) add(loot, I.TUMEKENS_GUARDIAN, 1);
  }
}

/** "raid-runs:away-count": completions made away, counted quietly as idle kills (Normal mode's). */
function awayCount(request) {
  const { raid, player } = request ?? {};
  const amount = Math.floor(Number(request?.amount) || 0);
  if (raid !== RAID_NAME || !player || amount <= 0) return;
  const counts = Raid.killCounts(player);
  counts.normal += amount;
  player.setAttribute(Raid.ATTR_KILL_COUNTS, counts);
  api.emitCustomEvent("combat-achievements:kill", { player, monster: RAID_NAME, amount, count: counts.normal, idle: true });
  request.total = counts.normal;
}

module.exports = function registerToaRaidRuns(pluginApi) {
  api = pluginApi;
  Shared.bind(pluginApi);
  Shared.setDamageScale(tileDamageScale);
  Raid.onRaidArea("process", followRun);
  Raid.onRaidArea("leave", left);
  pluginApi.onCustomEvent("toa:raid-won", raidWon);
  pluginApi.onCustomEvent("raid-runs:start", startRun);
  pluginApi.onCustomEvent("raid-runs:scale", scale);
  pluginApi.onCustomEvent("raid-runs:away-chest", awayChest);
  pluginApi.onCustomEvent("raid-runs:away-count", awayCount);
};

Object.assign(module.exports, { startRun, onward, followRun, died, scale, awayChest, awayCount, running, RunSettings, RAID_NAME, RUN_RAID_LEVEL, ESTIMATE });
