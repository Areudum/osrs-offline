// Run after `yarn build`: node --test tests/squad-normal-world.test.cjs
// The Squad (plugins/squad) is the Idle World's: the normal world has nobody of theirs in its
// hub, no window, no ::squad, and
// nobody answers what the fights ask.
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

test("the normal world has no Squad: nobody in the hub, no window, no command, and nothing answers", () => {
  const entry = require("../plugins/world/data/edgeville-hub.json").npcs.find((npc) => npc.role === "open:squad");
  const there = [...core.World.getNpcs().stream()].filter((npc) => npc?.getId?.() === entry.id && npc.getLocation().getX() === entry.x && npc.getLocation().getY() === entry.y);
  assert.equal(there.length, 0);
  const menu = require("../plugins/hubmenu/data/hub-menu.json").panels.find((panel) => panel.event === "squad:open");
  assert.equal(menu.idleWorldOnly, true);
  let shown = false;
  const player = { setInterfaceId: () => { shown = true; }, getPacketSender: () => { throw new Error("nobody listens"); }, getAttribute: () => { throw new Error("nobody asks"); }, isPlayer: () => true };
  PM.emitCustomEvent("squad:open", { player });
  assert.equal(shown, false);
  for (const [name, answer] of [["idle-boss:squad", "team"], ["idle-boss:sim-squad", "squad"], ["squad:helping", "helping"], ["idle-world:squad-away", "squad"]]) {
    const request = { player, boss: "General Graardor", npcId: 2215, start: true, [answer]: "untouched" };
    PM.emitCustomEvent(name, request);
    assert.equal(request[answer], "untouched", name);
  }
});
