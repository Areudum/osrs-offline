"use strict";

/**
 * The Barrows brothers on their mounds: a server choice for a solo player who wants no digging
 * and no tunnels (plugins/minigames/data/barrows-brothers.json has the numbers and why).
 * - Each brother stands on top of his own mound from server start, three of him (`perMound`),
 *   unowned and unique, round the tile his crypt's stairs lead up to, and each comes back 30
 *   seconds after a kill ("npc:respawn-ticks").
 * - None of them is aggressive there: the hills are an Area whose npcAggression says no to a
 *   brother (their definitions are aggressive, as they are in the crypts).
 * - A kill drops the brother's own pieces (each 1 in pieceOdds, made likelier by "drops:chance"
 *   with source "Barrows", as the chest is) and one roll of the chest's common table, through
 *   "npc-drops:add": NpcDrops puts it down, the loot tracker hears it and the collection log
 *   logs it like any kill's loot.
 * - Every set of all six killed counts one Barrows chest (the chest count, its message, the
 *   "Barrows Chests" collection log count and the Combat Achievements' Barrows kill count).
 * The crypts, tunnels and chest still work as before for anyone who digs.
 */
const DATA = require("../data/barrows-brothers.json");

/** The brothers killed on the hills since the last full set, one bit per BROTHERS index. */
const SET_ATTRIBUTE = "barrows:hill-set";
const UNIQUE_PREFIX = "barrows:hill:";

let api = null;
/** From Barrows.plugin.js: BROTHERS, EQUIPMENT, rewardTally, rollCommon, rollEliteClue, chestBoost, eliteClueForm, morytaniaHard, countChest. */
let barrows = null;

/** The BROTHERS index of a hill brother (one spawned here, or his respawn), else -1. */
function hillBrother(npc) {
  const key = npc?.getUniqueKey?.();
  if (typeof key !== "string" || !key.startsWith(UNIQUE_PREFIX)) return -1;
  const index = barrows.BROTHERS.findIndex((brother) => brother.npcId === npc.getId());
  // "barrows:hill:<index>:<copy>" (and the older "barrows:hill:<index>").
  return index !== -1 && (key === UNIQUE_PREFIX + index || key.startsWith(`${UNIQUE_PREFIX}${index}:`)) ? index : -1;
}

/** Where the copies stand round the stairs tile: on it, then a step either side. */
const OFFSETS = [[0, 0], [-2, 1], [2, -1], [1, 2], [-1, -2]];

function spawnBrothers() {
  const copies = Math.max(1, DATA.perMound ?? 1);
  barrows.BROTHERS.forEach((brother, index) => {
    const at = brother.surface;
    for (let copy = 0; copy < copies; copy++) {
      const [dx, dy] = OFFSETS[copy % OFFSETS.length];
      api.spawnNpc({ id: brother.npcId, x: at.getX() + dx, y: at.getY() + dy, z: 0, wanderRadius: DATA.wanderRadius, unique: `${UNIQUE_PREFIX}${index}:${copy}` });
    }
  });
}

/**
 * One kill's loot for brother `index`: his pieces, each 1 in `pieceOdds` times its boost
 * (`boost(itemId)`, or none), rolled together so at most one drops; one common roll at
 * `commonPotential`; the chest's elite clue chance. Returns Items.
 */
function rollKill(index, runeBonus, boost = null) {
  const tally = barrows.rewardTally(runeBonus);
  const pieces = barrows.EQUIPMENT.slice(index * 4, index * 4 + 4);
  const weights = pieces.map((id) => (boost ? Math.max(0, boost(id)) : 1));
  let roll = Math.random() * DATA.pieceOdds;
  for (let i = 0; i < pieces.length; i++) {
    if ((roll -= weights[i]) < 0) {
      tally.add(pieces[i], 1);
      break;
    }
  }
  barrows.rollCommon(DATA.commonPotential, tally.add);
  barrows.rollEliteClue(tally);
  return tally.items();
}

/** "npc-drops:add": a hill brother's loot joins his (empty) dumped table's. */
function addDrops(event) {
  const { player, npc, drops } = event;
  if (!player || !Array.isArray(drops)) return;
  const index = hillBrother(npc);
  if (index === -1) return;
  const loot = barrows.eliteClueForm(player, rollKill(index, barrows.morytaniaHard(player), barrows.chestBoost(player)));
  for (const item of loot) drops.push({ itemId: item.getId(), amount: item.getAmount() });
}

/** A hill brother's kill: his bit in the set; all six count a chest and start the next set. */
function brotherKilled({ npc, killer }) {
  const index = hillBrother(npc);
  if (index === -1 || !killer?.isPlayer?.()) return;
  const player = killer.getAsPlayer?.() ?? killer;
  const set = (Number(player.getAttribute(SET_ATTRIBUTE)) || 0) | (1 << index);
  const all = (1 << barrows.BROTHERS.length) - 1;
  player.setAttribute(SET_ATTRIBUTE, set === all ? 0 : set);
  if (set === all) barrows.countChest(player);
}

/** Back 30 seconds after a kill. */
function respawnTicks(request) {
  if (hillBrother(request.npc) !== -1) request.ticks = DATA.respawnTicks;
}

function createHills() {
  const { Area, Boundary } = api.core;
  const { minX, maxX, minY, maxY } = DATA.hills;
  class BarrowsHills extends Area {
    constructor() {
      super([new Boundary(minX, maxX, minY, maxY, 0)]);
    }

    getName() {
      return "Barrows hills";
    }

    /** The brothers on their mounds leave the player be. */
    npcAggression(_player, npc) {
      return hillBrother(npc) === -1 ? null : false;
    }
  }
  return new BarrowsHills();
}

function attach(pluginApi, deps) {
  api = pluginApi;
  barrows = deps;
  api.persistAttribute(SET_ATTRIBUTE, 0);
  api.registerArea(createHills());
  api.onServerStartup(spawnBrothers);
  api.onCustomEvent("npc-drops:add", addDrops);
  api.onCustomEvent("npc:respawn-ticks", respawnTicks);
  api.onNpcDeath(brotherKilled);
}

module.exports = { attach, rollKill, hillBrother, addDrops, brotherKilled, respawnTicks, spawnBrothers, SET_ATTRIBUTE, UNIQUE_PREFIX, DATA };
