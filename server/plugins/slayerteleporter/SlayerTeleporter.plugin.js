/**
 * The hub's Slayer teleporter (custom): Activate takes you straight to your current Slayer task.
 * It looks through the world's NPC spawns (data/definitions/npc-spawns.json, so areas nobody has
 * visited yet count too) and the NPCs alive now for ones that count for the task ("slayer:on-task"),
 * groups them by map square, and offers the busiest places (named after the nearest teleport
 * destination); one place goes straight there. The object itself is placed by the hub (data/edgeville-hub.json "objects").
 */
const TELEPORTER_ID = 48201;
const MAX_PLACES = 4;

let api;
let core;
let destinations = null; // [{ name, x, y, z }] from the teleport window, for place names

function namedDestinations() {
  if (destinations) return destinations;
  try {
    const { destinations: list } = require("../interface/data/teleports.json");
    destinations = list.filter((entry) => Array.isArray(entry.tile))
      .map((entry) => ({ name: entry.name, x: entry.tile[0], y: entry.tile[1], z: entry.tile[2] ?? 0 }));
  } catch {
    destinations = [];
  }
  return destinations;
}

/** "near Lumbridge" for the closest teleport within 120 tiles on the same plane, else a direction-free fallback. */
function placeName(x, y, z) {
  let best = null;
  let bestDistance = 120 * 120;
  for (const entry of namedDestinations()) {
    if (entry.z !== z) continue;
    const distance = (entry.x - x) ** 2 + (entry.y - y) ** 2;
    if (distance < bestDistance) { best = entry; bestDistance = distance; }
  }
  return best ? `near ${best.name}` : y > 6400 ? "underground" : "in the wild";
}

let spawns = null; // [{ id, name, x, y, z }]
function spawnList() {
  if (!spawns) {
    try {
      spawns = require("../../data/definitions/npc-spawns.json")
        .filter((entry) => Number.isInteger(entry.id) && Number.isInteger(entry.x) && Number.isInteger(entry.y))
        .map((entry) => ({ id: entry.id, name: entry.name, x: entry.x, y: entry.y, z: entry.level ?? entry.z ?? 0 }));
    } catch {
      spawns = [];
    }
  }
  return spawns;
}

const squareKey = (x, y, z) => `${x >> 6},${y >> 6},${z}`;

/** NPCs that count for the task (spawn list and live ones), grouped by map square, busiest first. */
function taskPlaces(player) {
  const groups = new Map(); // square -> { count, x, y, z, name }
  const add = (x, y, z, name, live = false) => {
    const key = squareKey(x, y, z);
    const group = groups.get(key) ?? { count: 0, x, y, z, name, live: new Set() };
    group.count += 1;
    groups.set(key, group);
    return group;
  };
  // The spawn list: asked once per NPC id per map square, as task areas depend on where.
  const answers = new Map();
  for (const entry of spawnList()) {
    const key = `${entry.id}@${squareKey(entry.x, entry.y, entry.z)}`;
    if (!answers.has(key)) {
      const request = { player, npcId: entry.id, location: new core.Location(entry.x, entry.y, entry.z), onTask: false };
      api.emitCustomEvent("slayer:on-task", request);
      answers.set(key, request.onTask === true);
    }
    if (answers.get(key)) add(entry.x, entry.y, entry.z, entry.name);
  }
  // NPCs alive now that the spawn list doesn't have (plugin spawns).
  for (const npc of api.getWorld().getNpcs()) {
    if (!npc || npc.isRegistered?.() === false || npc.isDying === true || (npc.getHitpoints?.() ?? 1) <= 0) continue;
    const location = npc.getSpawnLocation?.() ?? npc.getLocation?.();
    if (!location) continue;
    const key = squareKey(location.getX(), location.getY(), location.getZ());
    if (groups.has(key)) continue;
    const request = { player, npc, counts: false };
    api.emitCustomEvent("slayer:counts-for-task", request);
    if (request.counts) add(location.getX(), location.getY(), location.getZ(), npc.getDefinition?.()?.getName?.());
  }
  return [...groups.values()].sort((a, b) => b.count - a.count).slice(0, MAX_PLACES).map((group) => {
    const spot = new core.Location(group.x, group.y, group.z);
    return { spot, label: `${group.name ?? "Monster"} x${group.count} ${placeName(group.x, group.y, group.z)}` };
  });
}

/** A walkable tile next to `spot` (rings out to 4 tiles), so you don't land inside the monster. */
function landingTile(spot) {
  core.RegionManager.loadMapFiles?.(spot.getX(), spot.getY());
  const x = spot.getX();
  const y = spot.getY();
  const z = spot.getZ();
  for (let radius = 1; radius <= 4; radius++) {
    for (let dx = -radius; dx <= radius; dx++) {
      for (let dy = -radius; dy <= radius; dy++) {
        if (Math.max(Math.abs(dx), Math.abs(dy)) !== radius) continue;
        const tx = x + dx;
        const ty = y + dy;
        const free = [[1, 0], [-1, 0], [0, 1], [0, -1]].some(([sx, sy]) => core.RegionManager.canMove(tx, ty, tx + sx, ty + sy, z, 1, 1, null));
        if (free) return new core.Location(tx, ty, z);
      }
    }
  }
  return new core.Location(x, y, z);
}

function go(player, place, taskName) {
  const destination = landingTile(place.spot);
  if (!core.TeleportHandler.checkReqs(player, destination)) return;
  core.TeleportHandler.confirm(player, destination, () => core.TeleportHandler.teleport(player, destination, core.TeleportType.NORMAL, false,
    () => player.sendMessage(`<col=ef1020>Slayer teleporter:</col> your ${taskName} are here.`)));
}

function activate(event) {
  const { player } = event;
  const request = { player, task: null, points: 0 };
  api.emitCustomEvent("slayer:current-task", request);
  if (!request.task || !(request.task.count > 0)) {
    player.sendMessage("You have no Slayer task. Get one from a Slayer master first.");
    return true;
  }
  const places = taskPlaces(player);
  if (places.length === 0) {
    player.sendMessage(`The teleporter can't find any ${request.task.name} for your task right now.`);
    return true;
  }
  if (places.length === 1) {
    go(player, places[0], request.task.name);
    return true;
  }
  const pairs = places.flatMap((place) => [place.label, () => go(player, place, request.task.name)]);
  api.sendMultiChatboxPrompt(player, `Teleport to your task: ${request.task.name}`, ...pairs, "Cancel", () => {});
  return true;
}

module.exports = {
  name: "SlayerTeleporter",
  description: "The hub's Slayer teleporter: Activate teleports you to your current Slayer task, picking among the places its monsters live.",
  _test: { taskPlaces, landingTile, placeName },
  register(pluginApi) {
    api = pluginApi;
    core = pluginApi.core;
    pluginApi.onObjectClick(TELEPORTER_ID, 1, (event) => {
      // The same object is used in Desert Treasure II: only the hub's own one is ours.
      const { x, y } = event.location ?? {};
      if (!(x >= 4352 && x <= 4415 && y >= 4992 && y <= 5055)) return false;
      return activate(event);
    });
  },
};
