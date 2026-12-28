"use strict";

/**
 * Idling the Moons of Peril (Idle World only, custom: not OSRS). One idle kill is one Lunar Chest:
 * the Blood, Blue and Eclipse Moon subdued in turn (500 hitpoints each, their visible forms' stats),
 * then the chest's own loot for three Moons (Chest.MoonsOfPeril.js `roll`). BossAway.IdleWorld.js's
 * set bosses do the maths; "Moons of Peril" in plugins/idleworld/data/boss-supplies.json names these:
 *   ask "moons-of-peril:away-members" { members } -> [{ name, npcId }]
 *   "moons-of-peril:away-roll" { player, sets, loot: Map itemId -> amount }   `sets` chests into `loot`
 *   "moons-of-peril:away-count" { player, amount } -> total   chests counted quietly, as idle kills
 * "boss-log:idle" starts it by the monolith, as raids do: the Moons' arenas are apart and each fight
 * is the player's own, so there is no fight for the autopilot to stand in.
 * A round fought yourself is timed from the first hit on a Moon with none of them down to the third
 * one subdued, for the kill-time medal ("idle-medals:run-timed", Medals.IdleWorld.js).
 */
const Common = require("./Common.MoonsOfPeril");
const Chest = require("./Chest.MoonsOfPeril");
const IdleWorld = require("../../idleworld/IdleWorld");

const BOSS = "Moons of Peril";
/** player -> when the round being fought began (none for a round begun before a relog). */
const rounds = new WeakMap();

function members(request) {
  request.members = Common.MOONS.map((moon) => ({ name: Common.data.moons[moon].name, npcId: Common.data.moons[moon].visibleNpc }));
}

function roll(request) {
  const { player, loot } = request ?? {};
  const sets = Math.floor(Number(request?.sets) || 0);
  if (!player || !(loot instanceof Map)) return;
  for (let set = 0; set < sets; set++) {
    for (const { id, amount } of Chest.roll(player, Common.MOONS)) {
      const plain = Chest.unnoted(id);
      loot.set(plain, (loot.get(plain) ?? 0) + amount);
    }
  }
}

function count(request) {
  const amount = Math.floor(Number(request?.amount) || 0);
  if (request?.player && amount > 0) request.total = Chest.countAway(request.player, amount);
}

function idle(request) {
  const { player, boss } = request ?? {};
  if (!IdleWorld.active() || !player || boss !== BOSS) return;
  const set = require("../../idleworld/BossAway.IdleWorld").setOf(BOSS);
  if (!set) return;
  request.handled = true;
  Common.api.emitCustomEvent("teleports:to-boss", { player, boss: BOSS, found: false });
  Common.api.emitCustomEvent("idle:start-boss", { player, npcId: set.npcId, boss: BOSS });
}

/** A hit on a Moon: the first with none of them down starts the round's time. */
function fought(player) {
  if (IdleWorld.active() && !rounds.has(player) && Common.deadMask(player) === 0) rounds.set(player, Date.now());
}

/** A Moon subdued: the third ends the round. */
function subdued(player) {
  if (!Common.MOONS.every((moon) => Common.isDead(player, moon))) return;
  const start = rounds.get(player);
  rounds.delete(player);
  if (start) Common.api.emitCustomEvent("idle-medals:run-timed", { player, boss: BOSS, ms: Date.now() - start });
}

function attach(api) {
  api.onCustomEvent("moons-of-peril:away-members", members);
  api.onCustomEvent("moons-of-peril:away-roll", roll);
  api.onCustomEvent("moons-of-peril:away-count", count);
  api.onCustomEvent("boss-log:idle", idle);
}

module.exports = { attach, members, roll, count, fought, subdued };
