"use strict";

/**
 * The ground the yard stands on (data/ground.json, a map in letters) with its scenery on it
 * (data/layout.json): laid over the hub's map square and, west of it where the game has no map at
 * all, a square of its own (sea and shore). It is built when the server starts, in the Idle World
 * only, so the regular world keeps the hub's map in data/regions as it is.
 */
const GROUND = require("./data/ground.json");
const LAYOUT = require("./data/layout.json");
const { pieces: PIECES } = require("./data/scenery.json");

const HUB_REGION = 17486;
const SEA_REGION = 17230;
const SOURCE = "caravanyard";
const PLANES = 4, SIZE = 64;
const BLOCKED = 1, BRIDGE = 2;
const WATER = 6, PLANKS = 282; // floor overlays
const HIGHEST = 240 / 8; // a floor above the ground is this many steps up unless it says otherwise

const origin = (region) => ({ x: (region >> 8) * SIZE, y: (region & 255) * SIZE });
const blocked = new Set(LAYOUT.blocked.map(([x, y]) => `${x},${y}`));
const letter = (rows, x, y) => rows[GROUND.y - y]?.[x - GROUND.x];
const kindAt = (x, y) => GROUND.kinds[letter(GROUND.tiles, x, y)] ?? null;
/** The map's height for a tile's south-west corner, or null where the ground keeps its own. */
function heightAt(x, y) {
  const code = letter(GROUND.heights, x, y);
  return code === undefined || code === " " ? null : GROUND.lowest + parseInt(code, 36);
}
const pick = (list, x, y) => (list?.length ? list[(Math.imul(Math.imul(x, 374761393) + Math.imul(y, 668265263), 1274126177) >>> 13) % list.length] ?? null : null);

/** A paved tile with other ground on two sides that meet loses that corner, so edges run round. */
function corner(x, y) {
  const sea = (kind) => kind?.over?.[0] === WATER, mine = sea(kindAt(x, y));
  const over = (dx, dy) => { const kind = kindAt(x + dx, y + dy); return kind === null || (mine ? sea(kind) : Boolean(kind.over)); };
  const [n, e, s, w] = [over(0, 1), over(1, 0), over(0, -1), over(-1, 0)];
  if (n && e && !s && !w) return 2;
  if (e && s && !w && !n) return 3;
  if (s && w && !n && !e) return 0;
  if (w && n && !e && !s) return 1;
  return -1;
}

function readTerrain(bytes) {
  const tiles = [];
  let at = 0;
  const u16 = () => { const value = (bytes[at] << 8) | bytes[at + 1]; at += 2; return value; };
  for (let i = 0; i < PLANES * SIZE * SIZE; i++) {
    const tile = {};
    for (;;) {
      const op = u16();
      if (op === 0) break;
      if (op === 1) { tile.height = bytes[at++]; break; }
      if (op <= 49) { tile.shape = op - 2; tile.over = u16(); } else if (op <= 81) tile.flag = op - 49;
      else tile.under = op - 81;
    }
    tiles.push(tile);
  }
  return tiles;
}

function writeTerrain(tiles) {
  const out = [];
  const u16 = (value) => out.push((value >> 8) & 255, value & 255);
  for (const tile of tiles) {
    if (tile.over !== undefined) { u16(2 + (tile.shape ?? 0)); u16(tile.over); }
    if (tile.flag) u16(49 + tile.flag);
    if (tile.under) u16(81 + tile.under);
    if (tile.height === undefined) u16(0); else { u16(1); out.push(tile.height); }
  }
  return Uint8Array.from(out);
}

/** The map square's tiles with the yard's ground on them. */
function layGround(region, tiles) {
  const from = origin(region);
  for (let x = from.x; x < from.x + SIZE; x++) for (let y = from.y; y < from.y + SIZE; y++) {
    const index = (x - from.x) * SIZE + (y - from.y), tile = tiles[index], kind = kindAt(x, y), height = heightAt(x, y);
    if (height !== null) tile.height = height;
    if (!kind) continue;
    delete tile.over; delete tile.shape; delete tile.flag;
    tile.under = pick(kind.under, x, y) ?? undefined;
    const over = pick(kind.over, x, y);
    if (over !== null) {
      tile.over = over;
      const cut = kind.under && !kind.bridge ? corner(x, y) : -1;
      tile.shape = cut < 0 ? 0 : (1 << 2) | cut;
    }
    if (kind.blocked || blocked.has(`${x},${y}`)) tile.flag = BLOCKED;
  }
  layBridge(from, tiles);
  return tiles;
}

/** The jetty: you walk one floor up, level with the shore, and the game draws that floor as the ground. */
function layBridge(from, tiles) {
  const shore = Math.max(...GROUND.tiles.flatMap((_row, i) => [...GROUND.tiles[i]].map((c, k) => (GROUND.kinds[c]?.bridge ? heightAt(GROUND.x + k + 9, GROUND.y - i) ?? 0 : 0))), 35);
  for (let x = from.x; x < from.x + SIZE; x++) for (let y = from.y; y < from.y + SIZE; y++) {
    const deck = [[0, 0], [-1, 0], [0, -1], [-1, -1]].some(([dx, dy]) => kindAt(x + dx, y + dy)?.bridge);
    if (!deck) continue;
    const above = tiles[SIZE * SIZE + (x - from.x) * SIZE + (y - from.y)], low = heightAt(x, y) ?? shore;
    above.height = Math.max(1, Math.min(HIGHEST, shore - low));
    if (kindAt(x, y)?.bridge) { above.flag = BRIDGE; above.over = PLANKS; above.shape = 0; }
  }
}

/** Every piece of the map's scenery as an object placement. */
function placements() {
  return [
    ...LAYOUT.pieces.map(([key, x, y, face = 0, diagonal]) => {
      const piece = PIECES[key];
      if (!piece) throw new Error(`[caravanyard] layout.json names no such piece: ${key}`);
      return { id: piece.id, x, y, z: 0, type: diagonal ? 11 : piece.type, face };
    }),
    ...LAYOUT.plants.map(([x, y, id]) => ({ id, x, y, z: 0, type: 22, face: (x + y) & 3 })),
    ...LAYOUT.trees.map(([x, y, id]) => ({ id, x, y, z: 0, type: 10, face: (x + y) & 3 })),
  ];
}

function readObjects(bytes, from) {
  const list = [];
  let at = 0, id = -1;
  const smart = () => { const byte = bytes[at]; if (byte < 128) { at++; return byte; } const value = ((byte << 8) | bytes[at + 1]) - 32768; at += 2; return value; };
  const long = () => { let sum = 0, value; while ((value = smart()) === 32767) sum += 32767; return sum + value; };
  for (let step = long(); step; step = long()) {
    id += step;
    let spot = 0;
    for (let move = smart(); move; move = smart()) {
      spot += move - 1;
      const how = bytes[at++];
      list.push({ id, x: from.x + ((spot >> 6) & 63), y: from.y + (spot & 63), z: spot >> 12, type: how >> 2, face: how & 3 });
    }
  }
  return list;
}

function writeObjects(list, from) {
  const out = [], spotOf = (o) => (o.z << 12) | ((o.x - from.x) << 6) | (o.y - from.y);
  const smart = (value) => (value < 128 ? out.push(value) : out.push(((value + 32768) >> 8) & 255, value & 255));
  const long = (value) => { let left = value; while (left >= 32767) { smart(32767); left -= 32767; } smart(left); };
  const byId = new Map();
  for (const object of list) byId.set(object.id, [...(byId.get(object.id) ?? []), object]);
  let last = -1;
  for (const [id, group] of [...byId].sort((a, b) => a[0] - b[0])) {
    long(id - last); last = id;
    let spot = 0;
    for (const object of group.sort((a, b) => spotOf(a) - spotOf(b))) { smart(spotOf(object) - spot + 1); spot = spotOf(object); out.push((object.type << 2) | object.face); }
    smart(0);
  }
  smart(0);
  return Uint8Array.from(out);
}

/** Whether the yard's own ground is on this tile, so nothing of the old meadow stays there. */
const isYard = (x, y) => kindAt(x, y) !== null;

/** Lays the yard: both map squares replaced, clipping reloaded. */
function lay(core) {
  const { MapRegionReplacementManager: manager, RegionManager } = core;
  const all = placements();
  for (const region of [HUB_REGION, SEA_REGION]) {
    const from = origin(region), map = manager.getReplacementMapData(region) ?? (region === HUB_REGION ? core.CacheMaps?.getRegion?.(region) : null);
    if (region === HUB_REGION && !map) throw new Error("[caravanyard] the hub's map square is missing");
    const tiles = map ? readTerrain(map.terrainData) : Array.from({ length: PLANES * SIZE * SIZE }, () => ({}));
    const old = map?.objectData ? readObjects(map.objectData, from).filter((o) => o.z > 0 || !isYard(o.x, o.y)) : [];
    const mine = all.filter((o) => o.x >= from.x && o.x < from.x + SIZE && o.y >= from.y && o.y < from.y + SIZE);
    manager.replaceMapRegionData(region, writeTerrain(layGround(region, tiles)), writeObjects([...old, ...mine], from), SOURCE);
    RegionManager.registerReplacementRegion(region);
    RegionManager.reloadRegion(region);
  }
}

/** The meadow's trees and grass that the world's spawn list adds on top of the map. */
function clearMeadow(core) {
  const { x, y } = origin(HUB_REGION);
  for (const object of [...core.ObjectManager.objectsInRegion(x >> 6, y >> 6)]) {
    const at = object.getLocation();
    if (at.getZ() === 0 && isYard(at.getX(), at.getY())) core.ObjectManager.deregister(object, true);
  }
}

module.exports = { HUB_REGION, SEA_REGION, SOURCE, lay, clearMeadow, kindAt, heightAt, placements, readTerrain, writeTerrain, readObjects, writeObjects, layGround, origin, isYard };
