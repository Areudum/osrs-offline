"use strict";

/**
 * Attack styles that can't hurt a monster (Idle World): Kree'arra and Zulrah out of melee's reach, the
 * Kraken's magic only, Dusk's melee only (data/style-limits.json, from the Wiki). The live fights have
 * these rules in their own plugins; the fight maths (SlayerAway.fightWith: idling, Slayer away, the
 * companion) and the autopilot's simulated fights (BossFight.IdleWorld.js) ask here.
 */
const DATA = require("./data/style-limits.json");

const byId = new Map(DATA.monsters.flatMap((entry) => (entry.ids ?? []).map((id) => [id, entry])));
const byName = new Map(DATA.monsters.filter((entry) => !entry.ids).flatMap((entry) => entry.names.map((name) => [name.toLowerCase(), entry])));

/** The limits of a monster, or null. */
const limitsOf = (npcId, name) => byId.get(Number(npcId)) ?? byName.get(String(name ?? "").toLowerCase()) ?? null;

/**
 * The share of a hit in this style ("melee", "ranged", "magic") that lands with this weapon: 1 without
 * a limit, 0 when it can't hurt the monster at all.
 */
function share(npcId, name, style, weaponName = "") {
  const entry = limitsOf(npcId, name);
  if (!entry || entry[style] === undefined) return 1;
  const weapon = String(weaponName ?? "").toLowerCase();
  return entry[style] === 0 && (entry.reach ?? []).some((word) => weapon.includes(word)) ? 1 : entry[style];
}
/** What the player is told about a style that can't hurt it. */
const why = (npcId, name) => limitsOf(npcId, name)?.why ?? null;

module.exports = { limitsOf, share, why, DATA };
