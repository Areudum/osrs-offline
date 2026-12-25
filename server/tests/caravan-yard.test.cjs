// Run after `yarn build`: node --test tests/caravan-yard.test.cjs
// The caravan yard (plugins/caravanyard): its models fit in a message, everything can be walked to
// from the hub, clicks open trading's windows, and show() swaps what stands there.
process.env.IDLE_WORLD = "1";
process.env.DISABLE_PLAYER_BOTS = "1";
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { before, after, afterEach, test } = require("node:test");

const SERVER = path.resolve(__dirname, "..");
require("../dist/Server").Server.installProductionPathResolver();
const { CachePipeline } = require("../dist/game/cache/CachePipeline");
const { Player } = require("../dist/game/entity/impl/player/Player");
const { PlayerSession } = require("../dist/net/PlayerSession");
const { PluginManager: PM } = require("../dist/plugins/PluginManager");
const { encodeContentData } = require("../dist/net/protocol/ClientProtocol");
const { NpcDefinitionLoader } = require("../dist/game/definition/loader/impl/NpcDefinitionLoader");
const Yard = require("../plugins/caravanyard/Yard.CaravanYard");
const Ground = require("../plugins/caravanyard/Ground.CaravanYard");
const Scenery = require("../plugins/caravanyard/Scenery.CaravanYard");
const { CLICKS, PEOPLE, npcRows } = require("../plugins/caravanyard/CaravanYard.plugin")._test;
const { spawn: HUB } = require("../plugins/world/data/edgeville-hub.json");
const LAYOUT = require("../plugins/caravanyard/data/layout.json");

const EMPTY = { caravans: [null, null, null], machines: [], animals: [] };
const FULL = {
  caravans: [{ tier: 5, home: true }, { tier: 1, home: true }, { tier: 3, home: true }],
  machines: Object.keys(Yard.PLINTHS), animals: Object.keys(Yard.PADDOCKS),
};
const MOST_FACES = 100_000; // the hub's own map square draws about as many
let core;
let player;
let opened = [];

before(async () => {
  await CachePipeline.initialize(SERVER);
  PM.loadFromDirectory(path.join(SERVER, "plugins"));
  core = PM.getCoreApi();
  new NpcDefinitionLoader().load();
  core.RegionManager.init();
  PM.emitServerStartup({});
  const channel = { kind: "test", remoteAddress: "127.0.0.1", isOpen: () => true, send: () => true, close() {}, onData() {}, onError() {}, onClose() {} };
  player = new Player(new PlayerSession(channel));
  player.setIndex(9100); player.setUsername("visitor"); player.setAttribute("bot-skip-persistence", true);
  player.setLocation(at(HUB.x, HUB.y));
  PM.createApi("CaravanYardTest").onCustomEvent("trading:open", (event) => { opened.push(event); });
});
after(() => PM.emitServerShutdown({}));
afterEach(() => { opened = []; Yard.show(EMPTY); });

const at = (x, y) => new core.Location(x, y, 0);
const free = (x, y) => !core.RegionManager.blocked(at(x, y), null);
/** Whether a player at the hub's spawn can walk onto exactly this tile. */
function walkable(x, y) {
  if (!free(x, y)) return false;
  const route = new core.RsmodRouteFinding().findRoute({ level: 0, srcX: HUB.x, srcY: HUB.y, srcSize: 1, destX: x, destY: y, moveNear: false });
  return route.success;
}
/** The tiles straight beside an object, where you stand to use it. */
function beside({ x, y, id, face = 0 }) {
  const { fields } = Object.values(Scenery.PIECES).find((piece) => piece.id === id);
  const [w, h] = face & 1 ? [fields.sizeY, fields.sizeX] : [fields.sizeX, fields.sizeY];
  const tiles = [];
  for (let i = 0; i < w; i++) tiles.push([x + i, y - 1], [x + i, y + h]);
  for (let i = 0; i < h; i++) tiles.push([x - 1, y + i], [x + w, y + i]);
  return tiles;
}
const click = (id, x, y, action) => PM.emitObjectInteraction({
  player, objectId: id, object: new core.GameObject(id, at(x, y), 10, 0, null), definition: core.ObjectDefinition.forId(id),
  location: { x, y, z: 0 }, action, clickType: 1, handled: false,
});
/** Exactly one window was asked for, by the player who clicked. */
function sees(wanted, what) {
  assert.deepEqual(opened.map(({ player: _player, ...rest }) => rest), [wanted], what);
  assert.equal(opened[0].player, player, what);
}
const firstAction = (key) => Scenery.PIECES[key].fields.actions.find(Boolean);
const clickable = new Set([...Object.keys(CLICKS), ...Yard.TIERS, "emptyBay", "signpost"]);

test("every piece is a definition of its own with a model that fits in one message", () => {
  let faces = 0;
  for (const [key, { id, model, file, faces: count }] of Object.entries(Scenery.PIECES)) {
    assert.ok(core.CacheDefinitions.hasDefinition("loc", id), key);
    const data = fs.readFileSync(path.join(SERVER, "data/models", file)).toString("base64");
    assert.ok(encodeContentData("server", [{ key: "customModels", rows: [{ id: model, data }] }]).length < 0xffff, key);
    assert.ok(count > 0, key);
  }
  for (const [key] of LAYOUT.pieces) faces += Scenery.PIECES[key].faces;
  assert.ok(faces < MOST_FACES, `${faces} faces stand in the yard`);
  for (const { id, fields } of npcRows()) assert.equal(core.CacheDefinitions.getDefinition?.("npc", id)?.name ?? fields.name, fields.name);
});

test("what the map holds comes back the same", () => {
  const from = Ground.origin(Ground.HUB_REGION);
  const inHub = Ground.placements().filter((o) => o.x >= from.x && o.y >= from.y && o.x < from.x + 64);
  const order = (list) => list.map((o) => [o.id, o.x, o.y, o.z, o.type, o.face].join()).sort();
  assert.deepEqual(order(Ground.readObjects(Ground.writeObjects(inHub, from), from)), order(inHub));
  const tiles = Ground.layGround(Ground.HUB_REGION, Array.from({ length: 4 * 64 * 64 }, () => ({})));
  const bytes = Ground.writeTerrain(tiles);
  assert.deepEqual(Buffer.from(Ground.writeTerrain(Ground.readTerrain(bytes))), Buffer.from(bytes));
});

test("the landings, the people and everything you can click are a walk from the hub", () => {
  for (const [name, { x, y }] of Object.entries(Yard.LANDINGS)) assert.ok(walkable(x, y), `landing ${name}`);
  for (const { name, x, y, view } of PEOPLE) {
    if (view) assert.ok([[0, 1], [1, 0], [0, -1], [-1, 0]].some(([dx, dy]) => walkable(x + dx, y + dy)), name);
  }
  for (const state of [EMPTY, FULL]) {
    Yard.show(state);
    const changing = [...Yard.standing().values()].map((o) => ({ id: o.getId(), x: o.getLocation().getX(), y: o.getLocation().getY() }));
    const fixed = LAYOUT.pieces.filter(([key]) => clickable.has(key)).map(([key, x, y, face]) => ({ id: Scenery.PIECES[key].id, x, y, face }));
    for (const spot of [...fixed, ...changing]) {
      assert.ok(beside(spot).some(([x, y]) => walkable(x, y)), `${core.ObjectDefinition.forId(spot.id).getName()} at ${spot.x},${spot.y}`);
    }
  }
});

test("the pool stands beside the gate, not in it", () => {
  for (const y of [5025, 5026, 5027]) assert.ok(walkable(4371, y), `gate ${y}`);
  assert.ok([[4367, 5028], [4368, 5027], [4370, 5027], [4369, 5027]].some(([x, y]) => walkable(x, y)));
});

test("a click on a stall, machine, board or person opens its window", () => {
  for (const [key, view] of Object.entries(CLICKS)) {
    opened = [];
    click(Scenery.PIECES[key].id, 4350, 5020, firstAction(key));
    sees({ view }, key);
  }
  for (const { id, name, view } of PEOPLE.filter((person) => person.view)) {
    opened = [];
    const npc = [...core.World.getNpcs()].find((one) => one?.getId() === id);
    assert.ok(npc, `${name} stands in the yard`);
    PM.emitNpcInteraction({ player, npc, npcId: id, action: view === "caravans" ? "Manage" : "Trade", clickType: 3, handled: false });
    sees({ view }, name);
  }
});

test("each bay opens its own caravan, empty or not", () => {
  Yard.BAYS.forEach(({ x, y }, index) => {
    for (const key of ["emptyBay", ...Yard.TIERS]) {
      opened = [];
      click(Scenery.PIECES[key].id, x, y, firstAction(key));
      sees({ view: "caravans", index }, `${key} in bay ${index}`);
    }
  });
});

test("a piece that shares its name with one elsewhere leaves that one alone", () => {
  const definition = core.ObjectDefinition.forId(Scenery.PIECES.tideStall.id);
  PM.emitObjectInteraction({ player, objectId: 1, object: new core.GameObject(1, at(4350, 5020), 10, 0, null), definition, location: { x: 4350, y: 5020, z: 0 }, action: "Trade", clickType: 1, handled: false });
  assert.deepEqual(opened, []);
});

test("show() puts up what is owned and at home, and takes down the rest", () => {
  const { PIECES } = Scenery;
  const seen = () => Object.fromEntries([...Yard.standing()].map(([spot, object]) => [spot, object.getId()]));
  const spot = ({ x, y }) => `${x},${y}`;
  const empty = seen();
  for (const bay of Yard.BAYS) assert.equal(empty[spot(bay)], PIECES.emptyBay.id);
  for (const plinth of Object.values(Yard.PLINTHS)) assert.equal(empty[spot(plinth)], PIECES.covered.id);
  for (const paddock of Object.values(Yard.PADDOCKS)) assert.equal(empty[spot(paddock)], undefined);

  Yard.show(FULL);
  const full = seen();
  assert.deepEqual(Yard.BAYS.map((bay) => full[spot(bay)]), [PIECES.grandCaravan.id, PIECES.handcart.id, PIECES.coveredWagon.id]);
  for (const [key, place] of Object.entries({ ...Yard.PLINTHS, ...Yard.PADDOCKS })) assert.equal(full[spot(place)], PIECES[key].id, key);

  Yard.show({ caravans: [{ tier: 5, home: false }, null, { tier: 9 }], machines: ["rune_loom", "herb_burner"], animals: ["unknown"] });
  const some = seen();
  assert.deepEqual(Yard.BAYS.map((bay) => some[spot(bay)]), [PIECES.emptyBay.id, PIECES.emptyBay.id, PIECES.grandCaravan.id]);
  assert.equal(some[spot(Yard.PLINTHS.rune_loom)], PIECES.rune_loom.id);
  assert.equal(some[spot(Yard.PLINTHS.crab_pots)], PIECES.covered.id);
  assert.equal(some[spot(Yard.PADDOCKS.fire_camel)], undefined);
  Yard.show({});
  assert.deepEqual(seen(), empty);
});

test("the regular world has no yard", () => {
  const calls = [];
  const api = new Proxy({}, { get: (_target, name) => () => { calls.push(String(name)); } });
  process.env.IDLE_WORLD = "";
  try { require("../plugins/caravanyard/CaravanYard.plugin").register(api); } finally { process.env.IDLE_WORLD = "1"; }
  assert.deepEqual(calls, []);
});
