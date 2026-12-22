// Run after `yarn build`: node --test tests/farm-manager-normal-world.test.cjs
// The farm manager (plugins/farmmanager) is the Idle World's: the normal world has no gardener in its
// hub, no window and no ::farm.
delete process.env.IDLE_WORLD;
process.env.DISABLE_PLAYER_BOTS = "1";
const assert = require("node:assert/strict");
const path = require("node:path");
const { before, after, test } = require("node:test");
require("../dist/Server").Server.installProductionPathResolver();
const { CachePipeline } = require("../dist/game/cache/CachePipeline");
const { PluginManager: PM } = require("../dist/plugins/PluginManager");

let core;
before(async () => {
  await CachePipeline.initialize(path.resolve(__dirname, ".."));
  PM.loadFromDirectory(path.resolve(__dirname, "../plugins"));
  core = PM.getCoreApi();
  PM.emitServerStartup({});
});
after(() => PM.emitServerShutdown({}));

test("the normal world has no farm manager", () => {
  const entry = require("../plugins/world/data/edgeville-hub.json").npcs.find((npc) => npc.role === "open:farm-manager");
  const there = [...core.World.getNpcs().stream()].filter((npc) => npc?.getId?.() === entry.id && npc.getLocation().getX() === entry.x && npc.getLocation().getY() === entry.y);
  assert.equal(there.length, 0);
  const opened = { player: null };
  let shown = false;
  opened.player = { setInterfaceId: () => { shown = true; }, getPacketSender: () => { throw new Error("nobody listens"); } };
  PM.emitCustomEvent("farm-manager:open", opened);
  assert.equal(shown, false);
});
