"use strict";

/**
 * Live tile markers for boss fights (Idle World, custom): what a boss script calls when it knows
 * where an attack lands or where it's safe. Outside the Idle World, or with no player who wants
 * them, every call does nothing, and a mistake here never stops the fight.
 *
 *   const Tiles = require("../../bosscoach/Tiles");
 *   Tiles.danger({ npc, key: "rocks", tiles, ticks: 9 });              // red until it lands
 *   Tiles.safe({ npc, players, key: "circle", tiles, ticks: 20 });     // green: stand here
 *   Tiles.go({ npc, players, key: "next-spot", tiles, ticks: 10 });    // blue: move here next
 *   Tiles.clear({ key: "circle" });                                    // it ended early
 *
 * - `tiles`: Locations or { x, y } / [x, y] / [x, y, z], in the fight's own coordinates (an
 *   instance's, not the real world's). Only the tiles that matter: no walls, nothing outside the room.
 * - `ticks`: how long until it lands. The damage check and the markers' end are the same tick.
 * - `players`: who sees it; left out, everyone fighting near `npc`.
 * - `key`: the attack's short name, used by a lesson's `dodge` and `reach` steps. The same key again
 *   adds tiles; each call ends on its own.
 * - `Tiles.stays({ npc, players, tiles, ticks })`: what an attack leaves on the floor and still hurts (a
 *   pool, a web), red until it's gone: after `ticks`, with `Tiles.gone({ npc, tiles })`, or with its boss.
 * - `hits: false`: a danger that only marks (the lesson doesn't count it as dodged or hit).
 */
const KINDS = ["danger", "safe", "go"];
let sink = null;

/** The coach plugin's receiver ({ show, clear }); null switches every call off. */
function connect(receiver) {
  sink = receiver;
}

function xyz(tile, z) {
  if (Array.isArray(tile)) return [tile[0] | 0, tile[1] | 0, (tile[2] ?? z) | 0];
  if (typeof tile?.getX === "function") return [tile.getX(), tile.getY(), tile.getZ?.() ?? z];
  return [tile.x | 0, tile.y | 0, (tile.z ?? z) | 0];
}

function show(kind, options) {
  if (!sink || !options) return;
  try {
    const z = options.npc?.getLocation?.()?.getZ?.() ?? 0;
    const seen = new Map();
    for (const tile of options.tiles ?? []) {
      const at = xyz(tile, z);
      seen.set(at.join(","), at);
    }
    if (seen.size === 0) return;
    sink.show({ ...options, kind, tiles: [...seen.values()], ticks: Math.max(1, options.ticks | 0) });
  } catch (error) {
    console.error("[bosscoach] markers failed", options.key, error);
  }
}

const danger = (options) => show("danger", options);
const safe = (options) => show("safe", options);
const go = (options) => show("go", options);

const poolKey = (tile) => `pool:${xyz(tile, 0).slice(0, 2).join(",")}`;
/** Left without `ticks`, it's there until `gone` or the boss's end. */
const FOREVER = 100000;

/** A floor hazard that stays: one marker a tile, so each can go by itself. Only marked, never counted. */
function stays({ tiles = [], ticks = FOREVER, ...options }) {
  for (const tile of tiles) danger({ ...options, key: poolKey(tile), tiles: [tile], ticks, hits: false });
}

/** These tiles' lasting hazards are gone. */
function gone({ tiles = [], ...options }) {
  for (const tile of tiles) clear({ ...options, key: poolKey(tile) });
}

/** Ends every live marker with this key early ({ key, npc?, players? }); nobody is counted as hit. */
function clear(options) {
  if (!sink || !options) return;
  try {
    sink.clear(options);
  } catch (error) {
    console.error("[bosscoach] clear failed", options.key, error);
  }
}

// ---------------------------------------------------------------- shapes

/** Every tile within `radius` of a centre tile: a (2r+1) square. */
function square(centre, radius = 1) {
  const [x, y, z] = xyz(centre, 0);
  return rect(x - radius, y - radius, x + radius, y + radius, z);
}

/** Every tile of a rectangle, corners included. */
function rect(x1, y1, x2, y2, z = 0) {
  const tiles = [];
  for (let x = Math.min(x1, x2); x <= Math.max(x1, x2); x++) {
    for (let y = Math.min(y1, y2); y <= Math.max(y1, y2); y++) tiles.push([x, y, z]);
  }
  return tiles;
}

/** The tiles an NPC stands on, grown by `reach`; `ring` leaves its own tiles out. */
function around(npc, reach = 1, { ring = true } = {}) {
  const at = npc.getLocation();
  const size = Math.max(1, npc.getSize?.() ?? 1);
  const own = (x, y) => x >= at.getX() && x < at.getX() + size && y >= at.getY() && y < at.getY() + size;
  return rect(at.getX() - reach, at.getY() - reach, at.getX() + size - 1 + reach, at.getY() + size - 1 + reach, at.getZ())
    .filter(([x, y]) => !ring || !own(x, y));
}

/** The straight line of tiles from one tile to another (Bresenham), both ends included. */
function line(from, to) {
  let [x, y, z] = xyz(from, 0);
  const [ex, ey] = xyz(to, 0);
  const dx = Math.abs(ex - x);
  const dy = -Math.abs(ey - y);
  const sx = x < ex ? 1 : -1;
  const sy = y < ey ? 1 : -1;
  let error = dx + dy;
  const tiles = [];
  for (let guard = 0; guard < 256; guard++) {
    tiles.push([x, y, z]);
    if (x === ex && y === ey) break;
    const twice = 2 * error;
    if (twice >= dy) { error += dy; x += sx; }
    if (twice <= dx) { error += dx; y += sy; }
  }
  return tiles;
}

/** `tiles` without the ones nobody can stand on. */
function walkable(tiles, area = null) {
  const core = sink?.core;
  if (!core) return tiles;
  return tiles.filter((tile) => {
    const [x, y, z] = xyz(tile, 0);
    return !core.RegionManager.blocked(new core.Location(x, y, z), area);
  });
}

module.exports = { connect, danger, stays, gone, safe, go, clear, square, rect, around, line, walkable, KINDS, active: () => sink !== null };
