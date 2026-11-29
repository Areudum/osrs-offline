/**
 * The hub's Slayer teleporter (custom): Activate takes you straight to your current Slayer task.
 * It looks for living NPCs that count for the task anywhere in the world, groups them by map
 * square, and offers the busiest places (named after the nearest teleport destination); one place
 * goes straight there. The object itself is placed by the hub (data/edgeville-hub.json "objects").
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

/** Living NPCs that count for the task, grouped by map square, busiest first. */
function taskPlaces(player) {
  const groups = new Map();
  for (const npc of api.getWorld().getNpcs()) {
    if (!npc || npc.isRegistered?.() === false || npc.isDying === true || (npc.getHitpoints?.() ?? 1) <= 0) continue;
    const location = npc.getLocation?.();
    if (!location) continue;
    const request = { player, npc, counts: false };
    api.emitCustomEvent("slayer:counts-for-task", request);
    if (!request.counts) continue;
    const key = `${location.getX() >> 6},${location.getY() >> 6},${location.getZ()}`;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(npc);
  }
  return [...groups.values()].sort((a, b) => b.length - a.length).slice(0, MAX_PLACES).map((npcs) => {
    const spot = npcs[0].getSpawnLocation?.() ?? npcs[0].getLocation();
    const name = npcs[0].getDefinition?.()?.getName?.() ?? "monster";
    return { npcs, spot, label: `${name} x${npcs.length} ${placeName(spot.getX(), spot.getY(), spot.getZ())}` };
  });
}

/** A walkable tile next to `spot` (rings out to 4 tiles), so you don't land inside the monster. */
function landingTile(spot) {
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
