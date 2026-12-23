// Run after `yarn build`: node --test tests/companion-normal-world.test.cjs
// The companion (plugins/companion) is the Idle World's: the normal world has no Guildmaster for it in
// its hub, no window, and nobody answers what the fights ask.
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

test("the normal world has no companion: nobody in the hub, no window, no command, and nothing answers", () => {
  const entry = require("../plugins/world/data/edgeville-hub.json").npcs.find((npc) => npc.role === "open:companion");
  const there = [...core.World.getNpcs().stream()].filter((npc) => npc?.getId?.() === entry.id && npc.getLocation().getX() === entry.x && npc.getLocation().getY() === entry.y);
  assert.equal(there.length, 0);
  const menu = require("../plugins/hubmenu/data/hub-menu.json").panels.find((panel) => panel.event === "companion:open");
  assert.equal(menu.idleWorldOnly, true);
  let shown = false;
  const player = { setInterfaceId: () => { shown = true; }, getPacketSender: () => { throw new Error("nobody listens"); }, getAttribute: () => { throw new Error("nobody asks"); }, isPlayer: () => true };
  PM.emitCustomEvent("companion:open", { player });
  assert.equal(shown, false);
  for (const [name, answer] of [["idle-boss:companion", "team"], ["idle-boss:sim-companion", "companion"], ["companion:helping", "helping"], ["idle-world:companion-away", "companion"], ["idle-world:slayer-partner", "fight"]]) {
    const request = { player, boss: "General Graardor", npcId: 2215, start: true, [answer]: "untouched" };
    PM.emitCustomEvent(name, request);
    assert.equal(request[answer], "untouched", name);
  }
});
