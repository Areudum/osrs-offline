"use strict";

// Pure access rules, kept free of game objects so an existing smoke can assert them.
//
// This server has no boss prerequisites (the player fights alone and asked to just teleport and
// fight): the Troll Stronghold requirement, the entrance rope, the generals' 40 kill count and
// the ecumenical key are all gone. REQUIRED_KILL_COUNT stays for the essence display.
const REQUIRED_KILL_COUNT = 40;
const TROLL_STRONGHOLD_DAD_STAGE = 20;

/** The boulder: only the Wiki's 60 Strength or Agility; the quest stage is no longer asked. */
function canMoveBoulder(_questStage, strength, agility) {
  if (strength < 60 && agility < 60) {
    return {
      ok: false,
      reason: "You need a Strength or Agility level of 60 to move this boulder.",
    };
  }
  return { ok: true };
}

/**
 * The hole: no quest and no rope needed. A rope carried is still tied the first time, as on
 * live; without one the player climbs straight down.
 */
function canClimbEntrance(_questStage, hasRope, roped) {
  if (roped || !hasRope) {
    return { ok: true, tiesRope: false };
  }
  return { ok: true, tiesRope: true };
}

/**
 * A boss door. On live it takes 40 essence first, else an ecumenical key melts into it; here
 * every door opens and nothing is spent (no kill count, no key). Essence still counts up.
 */
function canOpenBossDoor(_input) {
  return { ok: true };
}

module.exports = {
  REQUIRED_KILL_COUNT,
  TROLL_STRONGHOLD_DAD_STAGE,
  canMoveBoulder,
  canClimbEntrance,
  canOpenBossDoor,
};
