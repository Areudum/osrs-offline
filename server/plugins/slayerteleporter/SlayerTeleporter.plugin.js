/**
 * The hub's Slayer teleporter (custom): Activate takes you straight to your current Slayer task.
 * It looks through the world's NPC spawns (data/definitions/npc-spawns.json, so areas nobody has
 * visited yet count too) and the NPCs alive now for ones that count for the task ("slayer:on-task"),
 * groups them by map square, and shows the places in a window (one row a place: the monster, its
 * level, hitpoints and max hit, how many spawn there, multi-combat / Wilderness / aggressive, a Go
 * button), the recommended one first: most spawns, outside the Wilderness, a monster you can take
 * (recommend). The object itself is placed by the hub (data/edgeville-hub.json "objects").
 */
const { createProgressWindow } = require("../interface/progressWindow");
const { fit } = require("../interface/textFit");

const TELEPORTER_ID = 48201;
const MAX_PLACES = 10;
const GROUP_ID = 30063;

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

/**
 * "near Kalphite Queen" for the closest teleport within 120 tiles (another plane counts, a little
 * farther: caves stack their levels), else a direction-free fallback.
 */
/** Named areas checked before the nearest teleport, where that name would mislead. */
const AREAS = [
  { name: "in the Kalphite Cave", x1: 3264, y1: 9472, x2: 3359, y2: 9551 },
  { name: "in the Kalphite Lair", x1: 3456, y1: 9472, x2: 3519, y2: 9535 },
];

function placeName(x, y, z) {
  const area = AREAS.find((entry) => x >= entry.x1 && x <= entry.x2 && y >= entry.y1 && y <= entry.y2);
  if (area) return area.name;
  let best = null;
  let bestDistance = 120 * 120;
  for (const entry of namedDestinations()) {
    void z;
    const distance = (entry.x - x) ** 2 + (entry.y - y) ** 2;
    if (distance < bestDistance) { best = entry; bestDistance = distance; }
  }
  return best ? `near ${best.name}` : y > 6400 ? "underground" : "in the wild";
}

let spawns = null; // [{ id, name, x, y, z }]
function spawnList() {
  if (!spawns) {
    try {
      // Read, not `require`d: the module cache would keep the whole spawn list besides this one.
      spawns = JSON.parse(require("fs").readFileSync(require("path").join(core.GameConstants.DEFINITIONS_DIRECTORY, "npc-spawns.json"), "utf8"))
        .filter((entry) => Number.isInteger(entry.id) && Number.isInteger(entry.x) && Number.isInteger(entry.y))
        .map((entry) => ({ id: entry.id, name: entry.name, x: entry.x, y: entry.y, z: entry.level ?? entry.z ?? 0 }));
    } catch {
      spawns = [];
    }
  }
  return spawns;
}

const squareKey = (x, y, z) => `${x >> 6},${y >> 6},${z}`;

const combatOf = (npcId) => {
  const level = Number(core.NpcDefinition.forId(npcId)?.getCombatLevel?.());
  return Number.isFinite(level) && level > 0 ? level : null;
};

/**
 * NPCs that count for the task (spawn list and live ones), grouped by monster (name and combat
 * level) and map square. Each line is one monster in one place, as "Kalphite Worker (level 28)
 * x12 near ...". The busiest place of every monster comes first, weakest monster first, then
 * second places, up to MAX_PLACES.
 */
function taskPlaces(player) {
  const groups = new Map(); // monster@square -> { count, x, y, z, name, level }
  const add = (x, y, z, name, level, npcId) => {
    const key = `${name}|${level}@${squareKey(x, y, z)}`;
    const group = groups.get(key) ?? { count: 0, x, y, z, name, level, npcId };
    group.count += 1;
    groups.set(key, group);
  };
  // The spawn list: asked once per NPC id per map square, as task areas depend on where.
  const answers = new Map();
  const seenSquares = new Set();
  for (const entry of spawnList()) {
    const key = `${entry.id}@${squareKey(entry.x, entry.y, entry.z)}`;
    if (!answers.has(key)) {
      const request = { player, npcId: entry.id, location: new core.Location(entry.x, entry.y, entry.z), onTask: false };
      api.emitCustomEvent("slayer:on-task", request);
      answers.set(key, request.onTask === true);
    }
    if (!answers.get(key)) continue;
    add(entry.x, entry.y, entry.z, entry.name ?? core.NpcDefinition.forId(entry.id)?.getName?.() ?? "Monster", combatOf(entry.id), entry.id);
    seenSquares.add(squareKey(entry.x, entry.y, entry.z));
  }
  // NPCs alive now that the spawn list doesn't have (plugin spawns).
  for (const npc of api.getWorld().getNpcs()) {
    if (!npc || npc.isRegistered?.() === false || npc.isDying === true || (npc.getHitpoints?.() ?? 1) <= 0) continue;
    const location = npc.getSpawnLocation?.() ?? npc.getLocation?.();
    if (!location || seenSquares.has(squareKey(location.getX(), location.getY(), location.getZ()))) continue;
    const request = { player, npc, counts: false };
    api.emitCustomEvent("slayer:counts-for-task", request);
    if (request.counts) add(location.getX(), location.getY(), location.getZ(), npc.getDefinition?.()?.getName?.() ?? "Monster", combatOf(npc.getId()), npc.getId());
  }
  // Rank: each monster's places busiest first; take round by round so every monster shows up.
  const byMonster = new Map();
  for (const group of groups.values()) {
    const key = `${group.name}|${group.level}`;
    if (!byMonster.has(key)) byMonster.set(key, []);
    byMonster.get(key).push(group);
  }
  // Level-less ones (the Kalphite larva) can't be fought: left out when the task has others.
  let lists = [...byMonster.values()];
  if (lists.some((list) => list[0].level)) lists = lists.filter((list) => list[0].level);
  const monsters = lists
    .map((list) => list.sort((a, b) => b.count - a.count))
    .sort((a, b) => (a[0].level ?? 0) - (b[0].level ?? 0));
  const picked = [];
  for (let round = 0; picked.length < MAX_PLACES && monsters.some((list) => list[round]); round++) {
    for (const list of monsters) if (list[round] && picked.length < MAX_PLACES) picked.push(list[round]);
  }
  return picked.map((group) => ({
    ...group,
    spot: new core.Location(group.x, group.y, group.z),
    place: placeName(group.x, group.y, group.z),
    label: `${group.name}${group.level ? ` (level ${group.level})` : ""} x${group.count} ${placeName(group.x, group.y, group.z)}`,
  }));
}

/** What a place is like: Wilderness level, multi-combat, and the monster's numbers. */
function facts(place) {
  const { x, y, z } = place;
  const location = new core.Location(x, y, z);
  const wilderness = core.Wilderness.isInLocation(location) ? core.Wilderness.levelAt(x, y) : 0;
  let multi = false;
  try {
    multi = core.Wilderness.isMulti(x, y, z) || api.getAreaManager?.()?.get?.(location)?.isMulti?.() === true;
  } catch {}
  const definition = place.npcId != null ? core.NpcDefinition.forId(place.npcId) : null;
  return {
    wilderness, multi,
    hitpoints: Number(definition?.getHitpoints?.()) || 0,
    maxHit: Number(definition?.getMaxHit?.()) || 0,
    aggressive: definition?.isAggressive?.() === true,
  };
}

/**
 * Orders the places best first and says why the first is recommended: many spawns, outside the
 * Wilderness, a monster not far above the player's combat level; multi-combat helps a little
 * (more of them to fight at once, for bursting or a cannon).
 */
function recommend(player, places) {
  const combat = Number(player.getSkillManager?.()?.getCombatLevel?.()) || 3;
  const scored = places.map((place) => {
    const info = facts(place);
    let score = place.count;
    const reasons = [];
    if (info.wilderness > 0) score *= 0.15;
    else reasons.push("no Wilderness");
    if (place.level && place.level > combat * 1.25) score *= 0.4;
    if (info.multi) score *= 1.15;
    return { ...place, info, score, reasons };
  });
  scored.sort((a, b) => b.score - a.score);
  if (scored[0]) {
    const best = scored[0];
    const most = Math.max(...scored.map((place) => place.count));
    best.recommended = true;
    if (best.count === most) best.reasons.unshift("most spawns");
    if (best.level && best.level <= combat * 0.6) best.reasons.push("quick kills");
    else if (!best.level || best.level <= combat * 1.25) best.reasons.push("a fair fight");
    if (best.info.multi) best.reasons.push("multi");
  }
  return scored;
}

// ---------------------------------------------------------------- window

const shown = new WeakMap(); // player -> { places, taskName, count }

function aboutLine(place) {
  const { info } = place;
  const parts = [place.place];
  if (info.wilderness > 0 || place.recommended) parts.push(`${place.count} spawn${place.count === 1 ? "" : "s"}`); // the bar says it otherwise
  if (info.hitpoints) parts.push(`HP ${info.hitpoints}${info.maxHit ? `, max hit ${info.maxHit}` : ""}`);
  if (info.multi) parts.push("multi-combat");
  if (info.aggressive) parts.push("aggro");
  return parts.join("  -  ");
}

function rows(player) {
  const view = shown.get(player);
  if (!view) return [];
  const most = Math.max(1, ...view.places.map((place) => place.count));
  return view.places.map((place) => ({
    name: `${place.info.wilderness > 0 ? "<col=ff6a5a>Wilderness:</col> " : place.recommended ? "<col=5fd391>Recommended:</col> " : ""}${place.name}${place.level ? ` (level ${place.level})` : ""}`,
    about: aboutLine(place),
    have: place.count, need: most, done: place.recommended === true,
    // The bar is 200 px wide: the reasons are cut to fit it.
    barText: place.info.wilderness > 0 ? `Wilderness level ${place.info.wilderness}` : place.recommended ? fit(place.reasons.join(", "), 196) : `${place.count} of ${most} spawns`,
    rewards: [],
    button: "Go",
  }));
}

const WINDOW = createProgressWindow(GROUP_ID, {
  title: "Slayer teleporter",
  tabs: ["Where to fight"],
  footer: null,
  rows,
  summary: (player) => {
    const view = shown.get(player);
    return view ? `Task: ${view.count} ${view.taskName} left` : "";
  },
  onButton(player, _tab, index) {
    const view = shown.get(player);
    const place = view?.places[index];
    if (!place) return;
    player.getPacketSender().closeInterface?.(GROUP_ID);
    go(player, place, view.taskName);
  },
});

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

/** The quest a boss's place is still locked behind (Idle World, plugins/bossmastery), or null. */
function questOf(player, place) {
  const known = { player, npcName: core.CacheDefinitions.getNpc(place.npcId)?.name ?? null, boss: null };
  api.emitCustomEvent("boss-mastery:against-npc", known);
  if (!known.boss) return null;
  const request = { player, boss: known.boss, lock: null };
  api.emitCustomEvent("boss-quest:lock", request);
  return request.lock?.quest ?? null;
}

function go(player, place, taskName) {
  const quest = questOf(player, place);
  if (quest) {
    player.sendMessage(`<col=ef1020>That boss needs ${quest}.</col> Buy it at the Quest Broker in the hub.`);
    return;
  }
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
  shown.set(player, { places: recommend(player, places), taskName: request.task.name, count: request.task.count });
  WINDOW.open(player, 0);
  return true;
}

module.exports = {
  name: "SlayerTeleporter",
  description: "The hub's Slayer teleporter: Activate teleports you to your current Slayer task, picking among the places its monsters live.",
  _test: { taskPlaces, landingTile, placeName, recommend, rows, shown, GROUP_ID },
  register(pluginApi) {
    api = pluginApi;
    core = pluginApi.core;
    WINDOW.attach(pluginApi);
    pluginApi.onObjectClick(TELEPORTER_ID, 1, (event) => {
      // The same object is used in Desert Treasure II: only the hub's own one is ours.
      const { x, y } = event.location ?? {};
      if (!(x >= 4352 && x <= 4415 && y >= 4992 && y <= 5055)) return false;
      return activate(event);
    });
    // The hub menu's "Slayer task" teleport: the same picker, from anywhere.
    pluginApi.onCustomEvent("slayer-teleporter:open", ({ player }) => player && activate({ player }));
  },
};
