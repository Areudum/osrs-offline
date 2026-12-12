// Run after `yarn build`: node --test tests/region-unload.test.cjs
//
// Pocket mode frees map regions no player is near. A freed region loads again on the next lookup
// with the same clipping and objects, world objects replayed; one changed at runtime outside a load
// and outside ObjectManager stays loaded, and so does one another square's region-loaded hook
// changed. A freed square keeps its clipping while one beside it is loaded. An object lookup
// loads its square alone, a clipping lookup the squares around it too; a loc swap is replayed. Squares
// loaded at startup unload like any other; after a teleport one sweep frees the place left.
// No client ran.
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

test("after a teleport one sweep frees the place left", () => {
  const RM = core.RegionManager;
  const [x, y] = [1807, 3626]; // Port Piscarilius square
  RM.loadMapFiles(x, y);
  assert.equal(loaded(x, y), true);
  RM.unloadIdleRegions([at(3212, 3428)], 2, 1);
  assert.equal(RM.getRegionid(id(x, y)).isLoaded(), false);
});

test("an edit made while another square far away loads keeps its region", () => {
  const RM = core.RegionManager;
  const [x, y] = [3093, 3493]; // Edgeville square
  RM.loadMapFiles(x, y);
  RM.loadingRegions.add(id(1640, 3680)); // a far square's region-loaded hook runs
  try {
    RM.noteRuntimeEdit(x, y);
  } finally {
    RM.loadingRegions.delete(id(1640, 3680));
  }
  sweep([at(1640, 3680)], 5);
  assert.equal(loaded(x, y), true, "a fresh load of this square would not redo that edit");
});

test("a square freed beside a loaded one keeps its clipping until that one goes too", () => {
  const RM = core.RegionManager;
  const [x, y] = [3260, 3420]; // east Varrock square
  const [nx, ny] = [x + 64, y]; // the square east of it
  RM.loadMapFiles(x, y);
  const clips = clipsOf(x, y);
  RM.unloadIdleRegions([at(nx, ny)], 0, 1);
  assert.equal(RM.getRegionid(id(x, y)).isLoaded(), false, "its objects go");
  assert.equal(loaded(nx, ny), true);
  assert.ok(RM.getRegionid(id(x, y)).clips, "its clipping stays while the square beside it is loaded");
  assert.deepEqual(clipsOf(x, y), clips, "loading it again gives the same clipping");
  RM.unloadIdleRegions([at(1640, 3680)], 2, 1);
  assert.equal(RM.getRegionid(id(x, y)).clips, undefined, "with nothing beside it loaded, the clipping goes");
  assert.deepEqual(clipsOf(x, y), clips, "and comes back the same");
});

test("a region-loaded hook's change to another square keeps that square", () => {
  const RM = core.RegionManager;
  const [x, y] = [3093, 3557]; // Wilderness square north of Edgeville
  const hookSquare = id(x - 64, y);
  RM.loadMapFiles(x, y);
  RM.loadingRegions.add(hookSquare);
  RM.hookRegion = hookSquare;
  try {
    RM.noteRuntimeEdit(x - 64 + 3, y); // its own square: done again on its next load
    RM.noteRuntimeEdit(x, y); // the square beside it: not
  } finally {
    RM.hookRegion = -1;
    RM.loadingRegions.delete(hookSquare);
  }
  sweep([at(1640, 3680)], 5);
  assert.equal(loaded(x, y), true);
  assert.equal(loaded(x - 64, y), false);
});

test("pocket mode: world tasks wait while no player is near; NPCs don't step into a freed square", () => {
  const RM = core.RegionManager;
  const [x, y] = [2780, 9570]; // Brimhaven Agility Arena square
  const previous = process.env.POCKET_MODE;
  try {
    process.env.POCKET_MODE = "1";
    RM.loadMapFiles(x, y);
    assert.equal(RM.isActiveAt(x, y), false, "no player is near it");
    assert.equal(RM.isFreedAt(x, y), false, "but it is loaded");
    RM.unloadIdleRegions([at(1640, 3680)], 2, 1);
    assert.equal(RM.isFreedAt(x, y), true, "a freed square");
    assert.equal(loaded(x, y), false, "asking does not load it");
    delete process.env.POCKET_MODE;
    assert.equal(RM.isActiveAt(x, y), true, "elsewhere every square counts as active");
    assert.equal(RM.isFreedAt(x, y), false);
  } finally {
    if (previous === undefined) delete process.env.POCKET_MODE;
    else process.env.POCKET_MODE = previous;
  }
});

test("an object lookup loads its square alone; a clipping lookup then loads the squares around it", () => {
  const RM = core.RegionManager;
  const [x, y] = [2660, 3300]; // Ardougne square
  sweep([at(1640, 3680)], 5);
  assert.equal(loaded(x, y), false);
  core.MapObjects.get(1276, new core.Location(x, y, 0), null);
  assert.equal(loaded(x, y), true);
  assert.equal(loaded(x + 64, y), false, "the square beside it waits");
  RM.getClipping(x, y, 0, null);
  for (const [dx, dy] of [[-64, -64], [0, -64], [64, -64], [-64, 0], [64, 0], [-64, 64], [0, 64], [64, 64]]) {
    if (RM.getRegionid(id(x + dx, y + dy))) assert.equal(loaded(x + dx, y + dy), true, `square ${dx},${dy}`);
  }
  const clips = clipsOf(x, y);
  sweep([at(1640, 3680)], 5);
  RM.getClipping(x, y, 0, null);
  assert.deepEqual(clipsOf(x, y), clips, "the same clipping as a load with its surroundings");
});

test("a swap of locs doesn't keep its square, and a load again shows the swap", () => {
  const RM = core.RegionManager;
  const [x, y] = [3165, 3485]; // Grand Exchange square
  RM.loadMapFiles(x, y);
  const tile = new core.Location(x + 5, y + 5, 0);
  const from = new core.GameObject(1276, tile, 10, 0, null);
  core.ObjectManager.register(from, true);
  const to = new core.GameObject(1278, tile.clone(), 10, 0, null);
  core.ObjectManager.swap(from, to);
  sweep([at(1640, 3680)], 4);
  assert.equal(RM.getRegionid(id(x, y)).isLoaded(), false, "the swap doesn't pin it");
  assert.ok(core.MapObjects.get(1278, tile.clone(), null), "the new loc is back");
  assert.equal(core.MapObjects.get(1276, tile.clone(), null), null, "the old one isn't");
  core.ObjectManager.deregister(to, true);
});
