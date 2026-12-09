// Run after `yarn build`: node --test tests/region-unload.test.cjs
//
// Pocket mode frees map regions no player is near. A freed region loads again on the next lookup
// with the same clipping and objects, world objects replayed; one changed at runtime outside a load
// and outside ObjectManager stays loaded. No client ran.
const assert = require("node:assert/strict");
const path = require("node:path");
const { before, after, test } = require("node:test");
process.env.DISABLE_PLAYER_BOTS = "1";
require("../dist/Server").Server.installProductionPathResolver();
const { CachePipeline } = require("../dist/game/cache/CachePipeline");
const { PluginManager: PM } = require("../dist/plugins/PluginManager");

let core;
before(async () => {
  await CachePipeline.initialize(path.resolve(__dirname, ".."));
  PM.loadFromDirectory(path.resolve(__dirname, "../plugins"));
  core = PM.getCoreApi();
  core.RegionManager.init();
});
after(() => PM.emitServerShutdown({}));

const at = (x, y) => ({ getLocation: () => new core.Location(x, y, 0) });
const id = (x, y) => core.RegionManager.regionIdForTile(x, y);
const loaded = (x, y) => core.RegionManager.isRegionLoaded(id(x, y));
const clipsOf = (x, y) => {
  const out = [];
  for (let dx = 0; dx < 64; dx++) for (let dy = 0; dy < 64; dy++) out.push(core.RegionManager.getClipping((x & ~63) + dx, (y & ~63) + dy, 0, null));
  return out;
};
const sweep = (players, n = 4) => { for (let i = 0; i < n; i++) core.RegionManager.unloadIdleRegions(players); };

test("a region far from every player unloads after four sweeps and reloads the same", () => {
  const RM = core.RegionManager;
  RM.unloadIdleRegions([]); // first sweep pins what startup loaded
  const [vx, vy] = [3212, 3428]; // Varrock square
  RM.loadMapFiles(vx, vy);
  assert.equal(loaded(vx, vy), true);
  const clips = clipsOf(vx, vy);
  const objects = core.MapObjects.mapObjects.size;
  sweep([at(vx, vy)]);
  assert.equal(loaded(vx, vy), true, "kept while a player is in it");
  sweep([at(1640, 3680)], 3);
  assert.equal(loaded(vx, vy), true, "kept until the fourth idle sweep");
  sweep([at(1640, 3680)], 1);
  assert.equal(RM.getRegionid(id(vx, vy)).isLoaded(), false);
  assert.ok(core.MapObjects.mapObjects.size < objects, "its objects left memory");
  assert.deepEqual(clipsOf(vx, vy), clips, "a lookup loads it again with the same clipping");
  assert.equal(loaded(vx, vy), true);
});

test("a runtime edit outside ObjectManager keeps its region loaded", () => {
  const RM = core.RegionManager;
  const [x, y] = [2904, 3294]; // Crafting Guild square
  RM.loadMapFiles(x, y);
  RM.addClipping(x, y, 0, 0x100, null);
  sweep([at(1640, 3680)], 5);
  assert.equal(loaded(x, y), true);
  assert.ok((RM.getClipping(x, y, 0, null) & 0x100) !== 0);
  RM.removeClipping(x, y, 0, 0x100, null);
});

test("an object ObjectManager placed comes back when its region loads again", () => {
  const RM = core.RegionManager;
  const [x, y] = [3165, 3485]; // Grand Exchange square
  RM.loadMapFiles(x, y);
  const object = new core.GameObject(1276, new core.Location(x + 3, y + 3, 0), 10, 0, null);
  core.ObjectManager.register(object, true);
  sweep([at(1640, 3680)], 4);
  assert.equal(RM.getRegionid(id(x, y)).isLoaded(), false, "ObjectManager's own objects don't pin it");
  const back = core.MapObjects.get(1276, new core.Location(x + 3, y + 3, 0));
  assert.ok(back, "loading again replays the registered object");
  core.ObjectManager.deregister(object, true);
});
