"use strict";

/**
 * Fractured Archive raid runs (Idle World, custom; not OSRS): the raid's side of
 * plugins/idleworld/RaidRuns.IdleWorld.js. A run is a raid of the Archive's own for one player:
 * three of its boss rooms (the Archive Guardian, Bork and the Smorks, Ezekiel, Dreadnoth the
 * Jellied, Xarth), then Ocellus and the vault. No lobby, gathering or Nexus: the player starts in
 * the first room, at full hitpoints and prayer, with what they brought.
 *
 * - Each room is the raid's own, with its mechanics. The Archive scales one player as two (Wiki);
 *   a run's bosses have `soloHp` of those hitpoints (half: one player's share of the duo's), then
 *   the tier's (`raid.hpScale`, Room.scaled). RaidRuns scales their hits.
 * - A room starts as the raid's do (Touch the Guardian, the Archive transporter, Proceed at
 *   Ocellus). Once it is won, the Alliance Navigator ("Follow") leads to the run's next room, after
 *   the third to Ocellus (one is called for the Guardian's room, which has none of its own).
 * - A death in a challenge is no spectating and no wipe: the room is built again, the player at
 *   its start, and the run goes on (Raid `run.died`). Teleporting out or logging out ends the run,
 *   items kept.
 * - Ocellus' fall is the raid's completion (its kill count, Records' completions, so the gear lock
 *   and idling). The vault's chests roll their unique at the run's chance, said first
 *   (Vault.FracturedArchive.js). No party-size best times are kept for a run.
 *
 * Away runs: the vault's chest table ("raid-runs:away-chest") and completions counted quietly as
 * idle kills and Alliance record completions ("raid-runs:away-count"). The normal world is unchanged.
 */
const Shared = require("./Shared.FracturedArchive");
const Parties = require("./Parties.FracturedArchive");
const Raid = require("./RaidState.FracturedArchive");
const Records = require("./Records.FracturedArchive");
const Vault = require("./Vault.FracturedArchive");
const Guardian = require("./Guardian.FracturedArchive");
const Bork = require("./Bork.FracturedArchive");
const Ezekiel = require("./Ezekiel.FracturedArchive");
const Dreadnoth = require("./Dreadnoth.FracturedArchive");
const Xarth = require("./Xarth.FracturedArchive");
const Ocellus = require("./Ocellus.FracturedArchive");
const IdleWorld = require("../../idleworld/IdleWorld");
const RUN = require("../../idleworld/data/raid-runs.json").raids["Fractured Archive, The"];

const RAID_NAME = "Fractured Archive, The";
const FINAL = "OCELLUS";
/** The Guardian's room has no Navigator of its own: one comes south of its body (estimate). */
const GUARDIAN_NAVIGATOR = { x: 4127, y: 5594, z: 0 };
const NAVIGATOR_DELAY = 3;
const TICK_MS = 600;

let api;

/**
 * A run's bosses' hitpoints at Normal, by NPC id, for an away run's estimate: the Archive's duo
 * figures (its scaling of one player) times `soloHp`. The Guardian's are its three flights'
 * shields and its health on the ground (twice the shield); Ocellus' his first phase and his pool.
 */
function soloHitpoints() {
  const solo = Number(RUN.soloHp) || 1;
  const duo = (table) => table[2];
  const named = (name) => Shared.named("npc", name);
  return new Map([
    [named("tfa_guardian"), duo(Guardian.SHIELD) * 5],
    [named("tfa_bork"), duo(Bork.BORK_HP)],
    [named("tfa_smork"), duo(Bork.SMORK_HP)],
    [named("tfa_ezekiel"), duo(Ezekiel.HITPOINTS)],
    [named("tfa_jelly_boss"), duo(Dreadnoth.HITPOINTS)],
    [named("tfa_xarth"), duo(Xarth.HITPOINTS)],
    [named("tfa_ocellus_p1"), duo(Ocellus.P1_HP)],
    [named("tfa_ocellus_p3"), duo(Ocellus.P3_HP)],
  ].map(([id, hitpoints]) => [id, Math.round(hitpoints * solo)]));
}

const emit = (name, raid, extra = {}) => api.emitCustomEvent(name, { player: raid.run.player, raid: RAID_NAME, ...extra });

/** The run's index of a room: 0-2 its room bosses, 3 Ocellus, -1 any other (the vault). */
function indexOf(raid, key) {
  const at = raid.run.keys.indexOf(key);
  if (at >= 0) return at;
  return key === FINAL ? raid.run.keys.length : -1;
}

/** "raid-runs:start": a solo raid of the run's rooms, entered at the first. */
function startRun(request) {
  if (request?.raid !== RAID_NAME || request.started || !IdleWorld.active()) return;
  const { player } = request;
  if (Raid.raidOf(player) || Raid.watchedBy(player)) {
    request.reason = "You are already in the Fractured Archive.";
    return;
  }
  const party = Parties.partyOf(player);
  if (party && (party.members.length > 1 || party.raid)) {
    request.reason = "A Fractured Archive run is on your own: leave your party first.";
    return;
  }
  Parties.applicationOf(player)?.withdraw(player);
  const raid = new Raid.Raid(Parties.create(player), player);
  raid.hpScale = (Number(RUN.soloHp) || 1) * (Number(request.tierSettings?.hp) || 1);
  const keys = request.rooms.map((room) => room.key);
  raid.run = {
    player, tier: request.tier, keys, uniqueChance: request.uniqueChance, chanceText: request.chanceText,
    entered: -1, cleared: new Set(), ended: false,
    arrived: (who, room) => arrived(raid, who, room),
    next: (who, room) => next(raid, who, room),
    died: (who, room) => died(raid, who, room),
    left: (who) => left(raid, who),
  };
  raid.buildRoom(keys[0]);
  raid.restore(player);
  raid.enter(player);
  request.started = true;
}

/** A room reached: "Room n/4" the first time. */
function arrived(raid, player, room) {
  if (player !== raid.run.player) return;
  const index = indexOf(raid, room.key);
  if (index <= raid.run.entered) return;
  raid.run.entered = index;
  emit("raid-runs:room-entered", raid, { index });
}

/** The Navigator's Follow once a room is won: on to the run's next room, after the third to Ocellus. */
function next(raid, player, room) {
  const index = indexOf(raid, room.key);
  if (index < 0 || index >= raid.run.keys.length) return false;
  raid.moveTo(player, raid.run.keys[index + 1] ?? FINAL);
  return true;
}

/**
 * A death in a challenge: the room built again (its boss back to full, its adds and timers gone),
 * the player at its start. Outside a challenge the raid's own way (back at the room's arrival) does.
 */
function died(raid, player, room) {
  if (player !== raid.run.player || !room?.isStarted()) return false;
  const index = indexOf(raid, room.key);
  if (index < 0) return false;
  const key = room.key;
  api.emitCustomEvent("boss-hud:hide", { player, fade: false, afterTicks: 0 });
  room.destroy();
  raid.rooms.delete(key);
  raid.room = null;
  const fresh = raid.buildRoom(key);
  const member = raid.member(player);
  Object.assign(member, { roomKey: key, fighting: false, dead: false, spectating: -1 });
  player.getMovementQueue().setBlockMovement(false).reset();
  player.setUntargetable(false);
  raid.placeIn(player, fresh, fresh.def.arrival);
  player.getPacketSender().sendSong(Shared.MUSIC.IN_RAID);
  emit("raid-runs:died", raid, { index });
  return true;
}

/** Out of the raid (the vault's Rift, a teleport, a logout): the run is over. */
function left(raid, player) {
  if (player !== raid.run.player || raid.run.ended) return;
  raid.run.ended = true;
  emit("raid-runs:ended", raid);
}

/** "fractured-archive:room-complete": a room boss's boon and Navigator, or Ocellus' completion. */
function roomComplete({ raid, room: key }) {
  if (!raid?.run) return;
  const index = indexOf(raid, key);
  if (index < 0) return;
  if (index === raid.run.keys.length) {
    emit("raid-runs:completed", raid, { ms: raid.elapsed() * TICK_MS });
    return;
  }
  if (raid.run.cleared.has(index)) return;
  raid.run.cleared.add(index);
  const room = raid.rooms.get(key);
  if (room && !room.def.navigator) {
    room.later(NAVIGATOR_DELAY, () => {
      room.navigator ??= room.spawn(Shared.id("npc", "NAVIGATOR"), GUARDIAN_NAVIGATOR, { face: Shared.core().Direction.SOUTH.getId(), fadeIn: 30 });
    });
  }
  emit("raid-runs:room-cleared", raid, { index });
}

/** "raid-runs:scale": a boss's hitpoints in a Normal run (its combat stats are the cache's). */
let hitpoints = null;
function scale(request) {
  if (request?.raid !== RAID_NAME) return;
  hitpoints ??= soloHitpoints();
  const hp = hitpoints.get(Number(request.npcId));
  if (hp) request.scaled = { hitpoints: hp };
}

const add = (loot, id, amount) => loot.set(id, (loot.get(id) ?? 0) + amount);

/** "raid-runs:away-chest": `runs` vault chests, the unique at the run's chance (the vault's own table otherwise). */
function awayChest(request) {
  const { raid, player, loot } = request ?? {};
  const runs = Math.floor(Number(request?.runs) || 0);
  if (raid !== RAID_NAME || !player || !(loot instanceof Map) || runs <= 0) return;
  const chance = 1 / Math.max(1, Number(request.uniqueChance) || 1);
  for (let run = 0; run < runs; run++) {
    const chest = Vault.toEntries(Vault.rollLoot(chance));
    for (const { id, amount } of chest.entries) add(loot, id, amount);
    if (Number.isInteger(chest.pet)) add(loot, chest.pet, 1);
  }
}

/** "raid-runs:away-count": completions made away, counted quietly as idle kills and Alliance record completions. */
function awayCount(request) {
  const { raid, player } = request ?? {};
  const amount = Math.floor(Number(request?.amount) || 0);
  if (raid !== RAID_NAME || !player || amount <= 0) return;
  for (let i = 0; i < amount; i++) Records.record(player, "overall", "completions");
  const kill = { player, monster: RAID_NAME, amount, idle: true, total: null };
  api.emitCustomEvent("combat-achievements:kill", kill);
  request.total = kill.total;
}

module.exports = function registerTfaRaidRuns(pluginApi) {
  api = pluginApi;
  Shared.bind(pluginApi);
  pluginApi.onCustomEvent("fractured-archive:room-complete", roomComplete);
  pluginApi.onCustomEvent("raid-runs:start", startRun);
  pluginApi.onCustomEvent("raid-runs:scale", scale);
  pluginApi.onCustomEvent("raid-runs:away-chest", awayChest);
  pluginApi.onCustomEvent("raid-runs:away-count", awayCount);
};

Object.assign(module.exports, { RAID_NAME, startRun, roomComplete, scale, awayChest, awayCount, soloHitpoints, GUARDIAN_NAVIGATOR });
