"use strict";

/**
 * Theatre of Blood raid runs (Idle World, custom; not OSRS): the raid's side of
 * plugins/idleworld/RaidRuns.IdleWorld.js. A run is a raid of the theatre's own for one player, in
 * Normal Mode, whose route is the run's three room bosses in the order drawn and then Verzik Vitur
 * (RaidState's `route`). The theatre's rooms are one after another along a fixed path, so a room's
 * passage takes the player straight to the next room of the run's route, as it takes a party on to
 * the next wave. The rooms are the theatre's own, with their mechanics, at a solo raid's hitpoints
 * (Normal Mode's 75% for a team of up to three); the tier multiplies them (`hitpointFactor`), and
 * RaidRuns the monsters' hits.
 *
 * Hard tier is not the theatre's Hard Mode: Hard Mode has monsters of its own (other NPCs and
 * hitpoint tables), its own kill count ("HM: Theatre of Blood") and needs a Normal Mode completion,
 * so on top of the tier it would scale the run twice and count it elsewhere. Every tier is a Normal
 * Mode raid, as the Chambers of Xeric runs are never Challenge Mode.
 *
 * As each room is built the run says which it is ("raid-runs:room-entered"); a won room boss gets its
 * boon ("raid-runs:room-cleared"). A death in a fight restarts the room (`deathRestartsRoom`): the
 * room is built afresh and the player, restored, is at its entrance ("raid-runs:died"); a logout is
 * no death, and ends the run. Verzik's defeat is a completion of the raid (its kill count, gear lock
 * and idling follow it), timed from the first fight's start as the theatre's overall time; the vault's
 * chest has the run's unique chance (Rewards.rollRaid, `raid.run`). A run earns no Combat
 * Achievements and sets no theatre records.
 *
 * Away runs: the monumental chest's own uniques and commons ("raid-runs:away-chest"), and completions
 * counted quietly as idle kills ("raid-runs:away-count"). The normal world is unchanged.
 */
const Shared = require("./Shared.TheatreOfBlood");
const Raid = require("./RaidState.TheatreOfBlood");
const Parties = require("./Parties.TheatreOfBlood");
const Rewards = require("./Rewards.TheatreOfBlood");
const Stats = require("./Stats.TheatreOfBlood");
const IdleWorld = require("../../idleworld/IdleWorld");

const RAID_NAME = "Theatre of Blood";
const FINAL = "VERZIK";
const MODE = "normal";

let api;

/** A party of one, which only a run's raid uses: never listed on the notice board. */
function soloParty(player) {
  const party = {
    members: [player], applicants: [], mode: MODE, raid: null,
    get leader() {
      return party.members[0] ?? null;
    },
    isLeader: (other) => other === party.members[0],
    has: (other) => party.members.includes(other),
    remove(other) {
      party.members = party.members.filter((member) => member !== other);
      return party.members.length > 0;
    },
    dispose() {
      party.members = [];
    },
  };
  return party;
}

/** "raid-runs:start": the run's raid, made and entered at its first room. */
function startRun(request) {
  if (request?.raid !== RAID_NAME || request.started || !IdleWorld.active()) return;
  const { player } = request;
  if (Raid.raidOf(player) || Parties.partyOf(player)) {
    request.reason = "Leave your Theatre of Blood party first.";
    return;
  }
  const rooms = request.rooms.map((room) => room.key);
  const raid = new Raid.Raid(soloParty(player));
  raid.route = [...rooms, FINAL];
  raid.hitpointFactor = Number(request.tierSettings?.hp) || 1;
  raid.deathRestartsRoom = true;
  raid.run = { player, tier: request.tier, rooms, uniqueChance: request.uniqueChance, chanceText: request.chanceText, entered: -1, cleared: new Set() };
  raid.enter(player);
  request.started = true;
}

const emit = (name, raid, extra = {}) => api.emitCustomEvent(name, { player: raid.run.player, raid: RAID_NAME, ...extra });

/** The run's index of a room: 0-2 its room bosses, 3 Verzik's, -1 any other. */
const indexOf = (raid, key) => raid.route.indexOf(key);

/** Each room the run reaches says which it is (a restarted room is the same room). */
function roomBuilt({ raid, room }) {
  const run = raid?.run;
  if (!run) return;
  const index = indexOf(raid, room.key);
  if (index <= run.entered) return;
  run.entered = index;
  emit("raid-runs:room-entered", raid, { index });
}

/** A won room boss gets its boon. */
function roomWon({ raid, room, player }) {
  const run = raid?.run;
  if (!run || player !== run.player) return;
  const index = indexOf(raid, room.key);
  if (index < 0 || index >= run.rooms.length || run.cleared.has(index)) return;
  run.cleared.add(index);
  emit("raid-runs:room-cleared", raid, { index });
}

function roomRestarted({ raid, room, player }) {
  if (raid?.run && player === raid.run.player) emit("raid-runs:died", raid, { index: Math.max(0, indexOf(raid, room.key)) });
}

/** Verzik's defeat: the run's time, the theatre's overall time (first fight to her death). */
function raidWon({ raid, player }) {
  if (raid?.run && player === raid.run.player) emit("raid-runs:completed", raid, { ms: raid.overallTicks * 600 });
}

function raidOver({ raid }) {
  if (raid?.run) emit("raid-runs:ended", raid);
}

/**
 * "raid-runs:scale": a monster's solo stats, as the theatre has them for one player in Normal Mode:
 * its hitpoints at a team of one's share, its cache stats.
 */
function scale(request) {
  if (request?.raid !== RAID_NAME) return;
  const definition = Shared.core().NpcDefinition.forId(Number(request.npcId));
  const base = Number(definition?.getHitpoints?.()) || 0;
  if (base <= 0) return;
  request.scaled = {
    hitpoints: Math.max(1, Math.floor(base * Shared.MODES[MODE].hitpoints(1))),
    stats: [...(definition.getStats?.() ?? [])],
    maxHit: 0,
  };
}

/**
 * "raid-runs:away-chest": `runs` monumental chests, each a unique at the run's chance (weighted as
 * Normal Mode's table) and Lil' Zik's 1 in 650 with it, else Normal Mode's three common rolls, and
 * the elite clue's 3 in 25.
 */
function awayChest(request) {
  const { raid, player, loot } = request ?? {};
  const runs = Math.floor(Number(request?.runs) || 0);
  if (raid !== RAID_NAME || !player || !(loot instanceof Map) || runs <= 0) return;
  const I = Shared.core().ItemIdentifiers;
  const table = Rewards.LOOT_BY_MODE[MODE];
  const chance = Math.max(1, Number(request.uniqueChance) || 1);
  const uniques = Rewards.uniqueTable(I, table.hilt);
  const commons = Rewards.commonTable(I);
  const add = (id, amount) => loot.set(id, (loot.get(id) ?? 0) + amount);
  const pick = (entries) => {
    let roll = Math.random() * entries.reduce((sum, [, weight]) => sum + weight, 0);
    return entries.find(([, weight]) => (roll -= weight) < 0) ?? entries[0];
  };
  for (let run = 0; run < runs; run++) {
    if (Math.random() * chance < 1) {
      add(pick(uniques)[0], 1);
    } else {
      for (let roll = 0; roll < Rewards.COMMON_ROLLS; roll++) {
        const [id, , min, max] = pick(commons);
        add(Rewards.noted(id), min + Math.floor(Math.random() * (max - min + 1)));
      }
    }
    if (Math.random() < table.clue) add(I.CLUE_SCROLL_ELITE_, 1);
    if (Math.random() < table.pet) add(I.LIL_ZIK, 1);
  }
}

/** "raid-runs:away-count": completions made away, counted quietly as idle kills. */
function awayCount(request) {
  const { raid, player } = request ?? {};
  const amount = Math.floor(Number(request?.amount) || 0);
  if (raid !== RAID_NAME || !player || amount <= 0) return;
  const count = Stats.completionsOf(player, MODE) + amount;
  player.setAttribute(Stats.ATTR_COMPLETIONS[MODE], count);
  api.emitCustomEvent("combat-achievements:kill", { player, monster: RAID_NAME, amount, count, idle: true });
  request.total = count;
}

module.exports = function registerTheatreRaidRuns(pluginApi) {
  api = pluginApi;
  Shared.bind(pluginApi);
  pluginApi.onCustomEvent("raid-runs:start", startRun);
  pluginApi.onCustomEvent("raid-runs:scale", scale);
  pluginApi.onCustomEvent("raid-runs:away-chest", awayChest);
  pluginApi.onCustomEvent("raid-runs:away-count", awayCount);
  pluginApi.onCustomEvent("tob:room-built", roomBuilt);
  pluginApi.onCustomEvent("tob:room-won", roomWon);
  pluginApi.onCustomEvent("tob:room-restarted", roomRestarted);
  pluginApi.onCustomEvent("tob:raid-won", raidWon);
  pluginApi.onCustomEvent("tob:raid-over", raidOver);
};

Object.assign(module.exports, { startRun, scale, awayChest, awayCount, soloParty, RAID_NAME });
