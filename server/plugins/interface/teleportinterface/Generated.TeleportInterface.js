/**
 * Destinations the ::teleports list builds from world data instead of data/teleports.json
 * (custom, not OSRS):
 *  - Training: home (the Edgeville hub) and the curated training spots of data/teleport-training.json,
 *    each landing on the real spawn of its monster nearest the spot;
 *  - Monsters: every attackable monster with a world spawn (npc-spawns.json and its combat
 *    level from monsters-complete.json), landing in its biggest group of spawns.
 */
const fs = require("fs");
const path = require("path");
const TRAINING = require("../data/teleport-training.json");

/**
 * A world definition file, parsed for this build only. Not `require`d: the module cache would
 * keep the whole spawn list and monster dump (~6 MB) for good, for a list made once at startup.
 */
function readDefinitions(name) {
  return JSON.parse(fs.readFileSync(path.join(__dirname, "..", "..", "..", "data", "definitions", name), "utf8"));
}

const CLUSTER_RADIUS = 12; // spawns this close count as one group
const TRAINING_MAX_DISTANCE = 80; // a training spot whose monster isn't spawned this close is left out
const LEVEL_BANDS = [[1, 20], [21, 50], [51, 80], [81, 120], [121, Infinity]];
const TRAINING_ICON = "steel_scimitar";
const MONSTER_ICON = "bones";
const HOME_ICON = "poh_tablet_teleporttohouse";

const slug = (text) => String(text).toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
const normal = (text) => String(text).toLowerCase().trim();

/** Combat level and hitpoints by NPC id, for attackable monsters only. */
function monsterInfo(monsters) {
  const info = new Map();
  for (const monster of Object.values(monsters)) {
    if (!monster || !(monster.combat_level > 0) || !(monster.hitpoints > 0)) continue;
    info.set(Number(monster.id), { level: monster.combat_level, slayer: monster.slayer_level ?? 0 });
  }
  return info;
}

/** Spawns of attackable monsters grouped by name: name -> [{ x, y, z, level }]. */
function spawnsByName(info, spawns) {
  const byName = new Map();
  for (const spawn of spawns) {
    const monster = info.get(Number(spawn.id));
    if (!monster || !spawn.name || !Number.isInteger(spawn.x) || !Number.isInteger(spawn.y)) continue;
    const key = normal(spawn.name);
    if (!byName.has(key)) byName.set(key, { name: spawn.name, spawns: [] });
    byName.get(key).spawns.push({ id: Number(spawn.id), x: spawn.x, y: spawn.y, z: spawn.level ?? 0, level: monster.level, slayer: monster.slayer });
  }
  return byName;
}

/** The spawn with the most others of its kind within CLUSTER_RADIUS (the busiest spot). */
function busiestSpawn(spawns) {
  let best = spawns[0];
  let bestCount = -1;
  for (const spawn of spawns) {
    let count = 0;
    for (const other of spawns) {
      if (other.z === spawn.z && Math.abs(other.x - spawn.x) <= CLUSTER_RADIUS && Math.abs(other.y - spawn.y) <= CLUSTER_RADIUS) count++;
    }
    if (count > bestCount) {
      best = spawn;
      bestCount = count;
    }
  }
  return { spawn: best, count: bestCount };
}

function bandOf(level) {
  const [min, max] = LEVEL_BANDS.find(([low, high]) => level >= low && level <= high);
  return max === Infinity ? `Level ${min}+` : `Level ${min}-${max}`;
}

function levelText(spawns) {
  const levels = [...new Set(spawns.map((spawn) => spawn.level))].sort((a, b) => a - b);
  return levels.length === 1 ? `${levels[0]}` : `${levels[0]}-${levels[levels.length - 1]}`;
}

function trainingEntries(byName) {
  const entries = [{
    key: "training-home", name: TRAINING.home.name, tab: ["training", "places"], group: "Home",
    tile: TRAINING.home.tile, icon: HOME_ICON, description: TRAINING.home.description, terms: "home hub edgeville bank",
  }];
  for (const spot of TRAINING.spots) {
    const found = byName.get(normal(spot.npc));
    if (!found) continue;
    const [nx, ny] = spot.near;
    const nearest = found.spawns.reduce((best, spawn) =>
      (spawn.x - nx) ** 2 + (spawn.y - ny) ** 2 < (best.x - nx) ** 2 + (best.y - ny) ** 2 ? spawn : best);
    if (Math.hypot(nearest.x - nx, nearest.y - ny) > TRAINING_MAX_DISTANCE) continue;
    entries.push({
      key: `training-${slug(spot.name)}`, name: spot.name, tab: "training", group: spot.group,
      tile: [nearest.x, nearest.y, nearest.z], icon: TRAINING_ICON, npcId: nearest.id,
      description: `Combat level ${spot.levels}. A popular training spot.`,
      terms: `${spot.npc} training`,
    });
  }
  return entries;
}

function monsterEntries(byName) {
  const entries = [];
  for (const { name, spawns } of byName.values()) {
    const { spawn, count } = busiestSpawn(spawns);
    const levels = levelText(spawns);
    const slayer = Math.max(...spawns.map((entry) => entry.slayer || 0));
    const lowest = Math.min(...spawns.map((entry) => entry.level));
    entries.push({
      key: `monster-${slug(name)}`, name, tab: "monsters", group: bandOf(lowest),
      tile: [spawn.x, spawn.y, spawn.z], icon: MONSTER_ICON, sortLevel: lowest, npcId: spawn.id,
      description: `Combat level ${levels}.${slayer > 1 ? ` Slayer level ${slayer}.` : ""} Lands by the biggest group (${count} here, ${spawns.length} in the world).`,
      terms: `monster level ${levels}`,
    });
  }
  return entries.sort((a, b) => a.sortLevel - b.sortLevel || a.name.localeCompare(b.name));
}

/** Training first (home on top), then every monster. `monsters`: monsters-complete.json, if already read. */
function generatedDestinations(monsters = readDefinitions("monsters-complete.json")) {
  const byName = spawnsByName(monsterInfo(monsters), readDefinitions("npc-spawns.json"));
  return [...trainingEntries(byName), ...monsterEntries(byName)];
}

module.exports = { generatedDestinations, LEVEL_BANDS };
