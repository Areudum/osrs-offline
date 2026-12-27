"use strict";
/**
 * Who may fight Echo bosses and use what they drop: a Leagues VI (Demonic Pacts) character, as live,
 * and in the Idle World (custom) everyone the Echo Gate lets in (plugins/echogate).
 *   "echo-boss:admit" { player, boss, admitted }   the Idle World's own answer, orb included
 */
const IdleWorld = require("../../idleworld/IdleWorld");
const League = require("../league/Common.LeagueMode");

const LEAGUE = 6;
const inLeague = (player) => League.leagueOf(player) === LEAGUE;
const inIdleWorld = (player) => IdleWorld.active() && player?.isPlayer?.() === true && player.isPlayerBot?.() !== true;

/** A character Echo completions, loot and counts are kept for. */
const member = (player) => inLeague(player) || inIdleWorld(player);

function admitted(api, player, boss) {
  if (!inIdleWorld(player)) return false;
  const request = { player, boss, admitted: false };
  api.emitCustomEvent("echo-boss:admit", request);
  return request.admitted === true;
}

/** An Echo's own NPC: normal kill credit, trials, the autopilot and the companion leave it alone. */
const isEcho = (npc) => npc?.isNpc?.() === true && Boolean(npc.getAttribute?.("echo-boss:encounter"));

module.exports = { inLeague, inIdleWorld, member, admitted, isEcho };
