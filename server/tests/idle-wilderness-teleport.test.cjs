// Run after `yarn build`: node --test tests/idle-wilderness-teleport.test.cjs
// The Idle World (IDLE_WORLD=1, no other players) lets you teleport at any Wilderness level; the
// normal world keeps OSRS's limit (level 20, or 30 for the items that allow it).
process.env.DISABLE_PLAYER_BOTS = "1";
const assert = require("node:assert/strict");
const path = require("node:path");
const { before, after, test } = require("node:test");
require("../dist/Server").Server.installProductionPathResolver();
const { CachePipeline } = require("../dist/game/cache/CachePipeline");
const { PluginManager: PM } = require("../dist/plugins/PluginManager");
const { Player } = require("../dist/game/entity/impl/player/Player");
const { PlayerSession } = require("../dist/net/PlayerSession");
const { TeleportHandler } = require("../dist/game/model/teleportation/TeleportHandler");
const { AreaManager } = require("../dist/game/model/areas/AreaManager");

let core, next = 9800;
before(async () => {
  await CachePipeline.initialize(path.resolve(__dirname, ".."));
  PM.loadFromDirectory(path.resolve(__dirname, "../plugins"));
  core = PM.getCoreApi();
  core.RegionManager.init();
  PM.emitServerStartup({});
});
after(() => { delete process.env.IDLE_WORLD; PM.emitServerShutdown({}); });

const DEEP_WILDERNESS = [3093, 3900, 0];
const LUMBRIDGE = [3222, 3218, 0];

function actor(t) {
  const channel = { kind: "test", remoteAddress: "127.0.0.1", isOpen: () => true, send: () => true, close() {}, onData() {}, onError() {}, onClose() {} };
  const p = new Player(new PlayerSession(channel));
  p.setIndex(next++); p.setUsername("wildtele" + p.getIndex()); p.setRegistered(true); p.setAttribute("bot-skip-persistence", true);
  core.RegionManager.loadMapFiles(DEEP_WILDERNESS[0], DEEP_WILDERNESS[1]);
  p.setLocation(new core.Location(...DEEP_WILDERNESS)); p.needsPlacement = false;
  p.setWildernessLevel(50);
  AreaManager.process(p);
  t.after(() => { core.TaskManager.cancelTasks(p); p.setRegistered(false); });
  const messages = [];
  t.mock.method(p.getPacketSender(), "sendMessage", (m) => { messages.push(m); return p.getPacketSender(); });
  return { p, messages };
}

test("normal world: no teleporting above level 20 Wilderness", (t) => {
  delete process.env.IDLE_WORLD;
  const f = actor(t);
  assert.ok(core.Wilderness.isIn(f.p));
  assert.equal(TeleportHandler.playerReqs(f.p, 20), false);
  assert.deepEqual(f.messages, ["You must be below level 20 of Wilderness to use teleportation."]);
  assert.ok(f.p.getArea(), "the Wilderness area holds the player");
  assert.equal(TeleportHandler.destinationAllowed(f.p, new core.Location(...LUMBRIDGE), 20), false, "the area's own rule blocks too");
});

test("Idle World: teleporting works at any Wilderness level", (t) => {
  process.env.IDLE_WORLD = "1";
  t.after(() => { delete process.env.IDLE_WORLD; });
  const f = actor(t);
  assert.ok(core.Wilderness.isIn(f.p));
  assert.equal(TeleportHandler.playerReqs(f.p, 20), true);
  assert.equal(TeleportHandler.playerReqs(f.p, 30), true);
  // The whole check, with the Wilderness area's own rule (Wilderness.plugin.js canTeleport): a spell home works.
  assert.ok(f.p.getArea(), "the Wilderness area holds the player");
  assert.equal(TeleportHandler.checkReqs(f.p, new core.Location(...LUMBRIDGE), 20), true);
  assert.deepEqual(f.messages, []);
});
