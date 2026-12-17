"use strict";

/**
 * Chambers of Xeric raid runs (Idle World, custom; not OSRS): the raid's side of
 * plugins/idleworld/RaidRuns.IdleWorld.js. A run is a raid of its own for one player: the first
 * room, the run's three combat rooms one after another on a single floor (Layout.runLayout), then
 * the hole down to the Great Olm. The rooms are the raid's own, with their mechanics, scaled solo as
 * a raid is; the tier then multiplies the monsters' hitpoints as they spawn (`tierSettings.hp`),
 * and RaidRuns their hits. The raid starts as the player lands. Points still come from damage (the
 * chest's commons go by them), but the chest's unique chance is the run's (Rewards.generate, `run`).
 *
 * Each tick the run's room is followed: walking into a room boss's room makes that room's start the
 * respawn and says so ("raid-runs:room-entered"), and a room whose encounter is done
 * ("raid-runs:room-cleared") gets its boon. A death is the raid's safe death, back at that start,
 * and the room the player died in starts over (resetRoom): its monsters, the dead ones too, come
 * back at full health, its objects go back to how the raid began (each room's own scenery, crystals
 * and the like), and its encounter is loaded afresh, so its phases restart; dying to the Great Olm
 * restarts its fight from before the barrier. Every room of a run keeps its own handle on the raid
 * (RaidState.roomHandle), so the old room's pending timers are cancelled with it. A room already
 * cleared is left as it is.
 *
 * The tier's `mechanics` (data/raid-runs.json) tune the rooms' own timings through Shared.tuned:
 * Entry gives longer telegraphs and cooldowns (the Olm's rotation, Crystal Burst, its bombs and Swap;
 * Tekton's trips to his anvil and his sparks; Vasa's crystal timer and siphon), Hard quickens the
 * Olm's rotation and throws its phase attacks and spheres more often, sends Tekton to his anvil
 * sooner with faster sparks and shortens Vasa's crystal timer. These change timings only, never the
 * monsters' stats, so they add to the tier's hitpoints and damage without scaling twice, and the raid
 * stays a normal one (no Challenge Mode kill count). The Olm's completion is the raid's
 * (its kill count, the chest, gear lock and idling follow it); a run earns no Combat Achievements
 * (`devAssisted`, as the raid's developer commands), nor a raid personal best.
 *
 * Away runs: the chest's own uniques and commons ("raid-runs:away-chest"), and completions counted
 * quietly as idle kills ("raid-runs:away-count"). The normal world is unchanged.
 */
const Shared = require("./Shared.ChambersOfXeric");
const CoxMap = require("./Map.ChambersOfXeric");
const Raid = require("./RaidState.ChambersOfXeric");
const Layout = require("./Layout.ChambersOfXeric");
const Monsters = require("./Monsters.ChambersOfXeric");
const Rewards = require("./Rewards.ChambersOfXeric");
const IdleWorld = require("../../idleworld/IdleWorld");

const RAID_NAME = "Chambers of Xeric";
/** The raid is built 3 ticks after entering (RaidState BUILD_DELAY); it starts once the player is in. */
const START_TICKS = 5;
const ITEM = { OLMLET: 20851, ELITE_CLUE: 12073 };
const OLMLET_CHANCE = 53;
const CLUE_CHANCE = 12;

let api;

/** A party of one, which only a run's raid uses: its layout is the run's rooms. */
function soloParty(player, rooms) {
  const leader = player.getUsername();
  return {
    leader, challenge: false, layout: Shared.LAYOUT_POOL.SMALL, layoutPool: Shared.LAYOUT_POOL.SMALL, scaling: 0, raid: null,
    layoutOverride: () => Layout.runLayout(rooms),
    isLeader: (other) => other?.getUsername?.().toLowerCase() === leader.toLowerCase(),
    channel: () => null,
    members: () => [player],
    isAdvertised: () => false,
    isLocked: () => true,
  };
}

/** "raid-runs:start": the run's raid, built and entered; it starts as the player lands. */
function startRun(request) {
  if (request?.raid !== RAID_NAME || request.started || !IdleWorld.active()) return;
  const { player } = request;
  if (Raid.raidOf(player) || player.getAttribute(Shared.ATTR.INSIDE)) {
    request.reason = "You are already in the Chambers of Xeric.";
    return;
  }
  const keys = request.rooms.map((room) => room.key);
  const party = soloParty(player, keys);
  const raid = new Raid.Raid(party);
  party.raid = raid;
  raid.devAssisted = true;
  raid.run = {
    player, tier: request.tier, hp: Number(request.tierSettings?.hp) || 1, rooms: keys,
    mechanics: { ...(request.tierSettings?.mechanics ?? {}) },
    uniqueChance: request.uniqueChance, chanceText: request.chanceText, entered: -1, cleared: new Set(),
    snapshots: new Map(),
  };
  raid.enter(player);
  // Built at once (the map is new): each room gets its own handle on the raid.
  for (const room of raid.rooms) handOut(raid, room);
  Shared.later(raid, START_TICKS, () => {
    if (raid.destroyed || raid.stage !== Raid.STAGE.WAITING || !raid.players.has(player)) return;
    // The rooms as the map has them, before their encounters load: what a death puts back.
    for (const room of raid.rooms) if (runIndex(raid, room) >= 0) raid.run.snapshots.set(room.key, snapshot(raid, room));
    raid.start();
  });
  request.started = true;
}

/** A run's monsters, scaled solo, then by the tier. */
function tierHitpoints(raid, room, npc, scaled) {
  if (!raid.run || !scaled || raid.run.hp === 1) return;
  const hitpoints = Math.max(1, Math.round(npc.getMaxHitpoints() * raid.run.hp));
  npc.setMaxHitpoints(hitpoints);
  npc.setHitpoints(hitpoints);
}

const runRoom = (raid, key) => raid.rooms.find((room) => room.key === key && room.record?.gridX !== undefined) ?? null;

/** The run's index of a room: 0-2 its room bosses, 3 the Olm's chamber, -1 any other. */
function indexOf(raid, room) {
  if (!room) return -1;
  if (room === raid.olmRoom) return raid.run.rooms.length;
  return raid.run.rooms.indexOf(room.key);
}

const emit = (name, raid, extra = {}) => api.emitCustomEvent(name, { player: raid.run.player, raid: RAID_NAME, ...extra });

/** Each tick of a run's raid: the room the player reached, and rooms whose encounter is done. */
function followRun(raid) {
  const run = raid.run;
  if (!run || raid.stage === Raid.STAGE.WAITING || raid.completed || !raid.players.has(run.player)) return;
  const index = indexOf(raid, raid.roomAt(run.player.getLocation()));
  if (index > run.entered) {
    run.entered = index;
    if (index < run.rooms.length) raid.respawn = run.player.getLocation().clone();
    emit("raid-runs:room-entered", raid, { index });
  }
  run.rooms.forEach((key, at) => {
    if (run.cleared.has(at) || !runRoom(raid, key)?.completed) return;
    run.cleared.add(at);
    emit("raid-runs:room-cleared", raid, { index: at });
  });
}

/** room -> its handle's retire(): cancels the room's own timers (RaidState.roomHandle). */
const retirers = new WeakMap();

function handOut(raid, room) {
  const { handle, retire } = Raid.roomHandle(Raid.unwrap(raid));
  room.raid = handle;
  retirers.set(room, retire);
}

/** A run's room index for a room of its layout (a room boss's or the Olm's), else -1; before the run is followed too. */
function runIndex(raid, room) {
  if (!room) return -1;
  if (room === raid.olmRoom) return raid.run.rooms.length;
  return room.record?.gridX !== undefined ? raid.run.rooms.indexOf(room.key) : -1;
}

/** Whether a tile is in the room (the Olm's chamber for the Olm). */
function inRoom(raid, room, location) {
  if (room === raid.olmRoom) return raid.map.inOlmChamber(location);
  return raid.map.roomAt(location) === room.record;
}

/** The room's chunks on the raid's map: [plane, chunkX, chunkY]. */
function chunksOf(raid, room) {
  const chunks = [];
  if (room === raid.olmRoom) {
    const { OLM } = CoxMap;
    for (let x = 0; x < OLM.width; x++) for (let y = 0; y < OLM.height; y++) chunks.push([0, OLM.atChunkX + x, OLM.atChunkY + y]);
    return chunks;
  }
  const { ROOM_CHUNKS } = Layout;
  const { gridX, gridY, plane } = room.record;
  for (let x = 0; x < ROOM_CHUNKS; x++) for (let y = 0; y < ROOM_CHUNKS; y++) chunks.push([plane, gridX * ROOM_CHUNKS + x, gridY * ROOM_CHUNKS + y]);
  return chunks;
}

const templatesOf = (raid, room) => chunksOf(raid, room).flatMap(([plane, x, y]) => raid.map.getChunkObjects(plane, x, y));
const placedIn = (raid, room) => Shared.core().World.getObjects().filter((object) => object.getPrivateArea?.() === raid.map && inRoom(raid, room, object.getLocation()));

/** The room's scenery as the map has it: its template objects, and any placed there. */
function snapshot(raid, room) {
  return { templates: templatesOf(raid, room), placed: new Set(placedIn(raid, room)) };
}

/**
 * A death in a run: the room starts over (see the file comment), and the run says so. Without a
 * snapshot (a room outside the run's own) its living monsters are only healed and calmed.
 */
function resetRoom(raid, player, room) {
  if (!raid.run || player !== raid.run.player) return;
  const index = runIndex(raid, room);
  if (room && !room.completed) {
    const snap = index >= 0 ? raid.run.snapshots?.get(room.key) : null;
    if (snap) restart(raid, room, snap);
    else heal(room);
  }
  emit("raid-runs:died", raid, { index: Math.max(0, index) });
}

function heal(room) {
  for (const npc of room.npcs) {
    if (!npc?.isRegistered?.() || npc.getHitpoints() <= 0) continue;
    npc.setHitpoints(npc.getMaxHitpoints());
    npc.getCombat?.()?.reset?.();
  }
}

/** The room as the raid began: its timers cancelled, its monsters and objects gone, the map's put back, its encounter loaded anew. */
function restart(raid, room, snap) {
  const { ObjectManager, World } = Shared.core();
  retirers.get(room)?.();
  room.cleanup();
  for (const object of placedIn(raid, room)) if (!snap.placed.has(object)) ObjectManager.deregister(object, true);
  const placed = new Set(World.getObjects());
  for (const object of snap.placed) if (!placed.has(object)) ObjectManager.register(object, true);
  const standing = new Set(templatesOf(raid, room));
  for (const object of snap.templates) if (!standing.has(object)) ObjectManager.register(object, true);
  const fresh = new room.constructor(raid, room.record);
  handOut(raid, fresh);
  raid.rooms[raid.rooms.indexOf(room)] = fresh;
  if (raid.olmRoom === room) raid.olmRoom = fresh;
  // Points: what the room still had to give, not a fresh allowance.
  const pointsCap = room.pointsCap;
  fresh.load();
  fresh.pointsCap = Math.min(pointsCap, fresh.combatPoints());
  // Noticed again where the player now stands (a room's enter()).
  for (const [player, at] of raid.roomOfPlayer) if (at === room) raid.roomOfPlayer.delete(player);
}

function runCompleted(raid) {
  if (raid.run) emit("raid-runs:completed", raid, { ms: raid.duration * 600 });
}

function runLeft(raid, player) {
  if (raid.run && player === raid.run.player) emit("raid-runs:ended", raid);
}

/** "raid-runs:scale": a monster's solo stats against this player, as the raid scales it. */
function scale(request) {
  if (request?.raid !== RAID_NAME || !request.player) return;
  const { Skill } = Shared.core();
  const skills = request.player.getSkillManager();
  request.scaled = Monsters.scale(Number(request.npcId), {
    size: 1, maxCombat: skills.getCombatLevel(), maxHitpoints: skills.getMaxLevel(Skill.HITPOINTS),
    averageMining: skills.getMaxLevel(Skill.MINING), challenge: false,
  });
}

const add = (loot, id, amount) => loot.set(id, (loot.get(id) ?? 0) + amount);

/** The noted form of an item, if it has one. */
function noted(id) {
  const { ItemDefinition } = Shared.core();
  const note = ItemDefinition.forId(id)?.getNoteId?.();
  return Number.isInteger(note) && note >= 0 && ItemDefinition.forId(note)?.isNoted?.() ? note : id;
}

/** "raid-runs:away-chest": `runs` ancient chests (commons at `points`): a unique at the run's chance, else two commons and maybe a clue. */
function awayChest(request) {
  const { raid, player, loot } = request ?? {};
  const runs = Math.floor(Number(request?.runs) || 0);
  if (raid !== RAID_NAME || !player || !(loot instanceof Map) || runs <= 0) return;
  const chance = Math.max(1, Number(request.uniqueChance) || 1);
  const points = Number(request.points) || 0;
  for (let run = 0; run < runs; run++) {
    if (Math.random() * chance < 1) {
      let total = Rewards.UNIQUES.reduce((sum, entry) => sum + entry.weight[0], 0) * Math.random();
      const unique = Rewards.UNIQUES.find((entry) => (total -= entry.weight[0]) < 0) ?? Rewards.UNIQUES[0];
      add(loot, unique.id, 1);
      if (Math.floor(Math.random() * OLMLET_CHANCE) === 0) add(loot, ITEM.OLMLET, 1);
      continue;
    }
    for (const drop of Rewards.commonLoot(points)) add(loot, drop.noted ? noted(drop.id) : drop.id, drop.amount);
    if (Math.floor(Math.random() * CLUE_CHANCE) === 0) add(loot, ITEM.ELITE_CLUE, 1);
  }
}

/** "raid-runs:away-count": completions made away, counted quietly as idle kills. */
function awayCount(request) {
  const { raid, player } = request ?? {};
  const amount = Math.floor(Number(request?.amount) || 0);
  if (raid !== RAID_NAME || !player || amount <= 0) return;
  const count = (Number(player.getAttribute(Shared.ATTR.KILLS)) || 0) + amount;
  player.setAttribute(Shared.ATTR.KILLS, count);
  api.emitCustomEvent("combat-achievements:kill", { player, monster: RAID_NAME, amount, count, idle: true });
  request.total = count;
}

module.exports = function registerCoxRaidRuns(pluginApi) {
  api = pluginApi;
  Shared.bind(pluginApi);
  Raid.onSpawn(tierHitpoints);
  Raid.onTick(followRun);
  Raid.onRaiderDeath(resetRoom);
  Raid.onComplete(runCompleted);
  Raid.onLeave(runLeft);
  pluginApi.onCustomEvent("raid-runs:start", startRun);
  pluginApi.onCustomEvent("raid-runs:scale", scale);
  pluginApi.onCustomEvent("raid-runs:away-chest", awayChest);
  pluginApi.onCustomEvent("raid-runs:away-count", awayCount);
};

Object.assign(module.exports, { startRun, tierHitpoints, followRun, resetRoom, runIndex, scale, awayChest, awayCount, soloParty, RAID_NAME });
