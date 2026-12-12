// Run after `yarn build`: node --test tests/skilling-teleports.test.cjs
// Every Skilling-tab teleport finds what it names near its anchor: the object in the cache map
// (multi-locs such as farming patches by any of their forms), or the NPC in the spawn list.
const assert = require("node:assert/strict");
const { test, before } = require("node:test");
const path = require("node:path");

const { Server } = require("../dist/Server");
Server.installProductionPathResolver();
const { CachePipeline } = require("../dist/game/cache/CachePipeline");
const { RegionManager } = require("../dist/game/collision/RegionManager");
const { PluginManager } = require("../dist/plugins/PluginManager");
const Skilling = require("../plugins/interface/teleportinterface/Skilling.TeleportInterface");
const DATA = require("../plugins/interface/data/teleport-skilling.json");
const SPAWNS = require("../data/definitions/npc-spawns.json");

before(async () => {
  await CachePipeline.initialize(path.resolve(__dirname, ".."));
  RegionManager.init();
  Skilling.init({ core: PluginManager.getCoreApi(), persistAttribute() {} });
});

test("every skill with a training spot in OSRS has skilling teleports, Hunter included", () => {
  const counts = {};
  for (const spot of DATA.destinations) counts[spot.skill] = (counts[spot.skill] ?? 0) + 1;
  for (const skill of ["Mining", "Woodcutting", "Fishing", "Hunter", "Thieving", "Agility", "Farming", "Runecrafting", "Cooking", "Smithing", "Crafting"]) {
    assert.ok(counts[skill] >= 3, `${skill}: ${counts[skill] ?? 0} spots`);
  }
  assert.equal(new Set(DATA.destinations.map((spot) => spot.name)).size, DATA.destinations.length, "spot names are unique");
});

test("every object target is on the map near its anchor", () => {
  const missing = DATA.destinations
    .filter((spot) => spot.target.type === "object" && spot.target.names.length)
    .filter((spot) => !Skilling._test.nearestObject(spot.anchor, spot.target.names, DATA.radius))
    .map((spot) => spot.name);
  assert.deepEqual(missing, []);
});

test("every NPC target spawns near its anchor", () => {
  const missing = DATA.destinations.filter((spot) => spot.target.type === "npc").filter((spot) => {
    const wanted = new Set(spot.target.names.map((name) => name.toLowerCase()));
    return !SPAWNS.some((npc) => wanted.has((npc.name ?? "").toLowerCase()) && npc.level === spot.anchor[2]
      && Math.hypot(npc.x - spot.anchor[0], npc.y - spot.anchor[1]) <= DATA.radius);
  }).map((spot) => spot.name);
  assert.deepEqual(missing, []);
});

test("every icon names a real item", () => {
  const core = PluginManager.getCoreApi();
  for (const spot of DATA.destinations) {
    assert.ok((core.CacheDefinitions.getObjId(spot.icon) ?? -1) >= 0, `${spot.name}: no item "${spot.icon}"`);
  }
});

test("skill cards: one per skill, each opening the Skilling tab filtered to it", () => {
  const Picker = require("../plugins/interface/SkillingTeleports.plugin.js");
  const Teleports = require("../plugins/interface/TeleportInterface.plugin.js");
  const skills = new Set(DATA.destinations.map((spot) => spot.skill));
  assert.equal(Picker.SKILLS.length, skills.size);
  assert.ok(Picker.SKILLS.length <= 40, "fits the card window");
  for (const card of Picker.rows(null)) assert.ok(Number.isInteger(card.sprite) && card.sprite !== 222, `${card.name} has its skill symbol`);
  const layout = [{ header: "Woodcutting" }, 1, 2, { header: "Mining" }, 3, 4, 5, { header: "Fishing" }, 6];
  assert.deepEqual(Teleports._test.onlySection(layout, "Mining"), [{ header: "Mining" }, 3, 4, 5]);
  assert.deepEqual(Teleports._test.onlySection(layout, "Fishing"), [{ header: "Fishing" }, 6]);
  assert.deepEqual(Teleports._test.onlySection(layout, "Nope"), layout);
});
