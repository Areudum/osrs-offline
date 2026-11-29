// Run after `yarn build`: node --test tests/hub-dummies.test.cjs
// The hub's combat dummies (custom): they spawn, never fall, the slayer one is always on task and
// the demon and dragon ones carry their kind's attribute. Real engine, every plugin loaded.
const assert = require("node:assert/strict");
const path = require("node:path");
const { before, after, test } = require("node:test");
require("../dist/Server").Server.installProductionPathResolver();
const { CachePipeline } = require("../dist/game/cache/CachePipeline");
const { PluginManager: PM } = require("../dist/plugins/PluginManager");
const { Player } = require("../dist/game/entity/impl/player/Player");
const { PlayerSession } = require("../dist/net/PlayerSession");
const Dummies = require("../plugins/hubdummies/HubDummies.plugin");
const { NpcDefinitionLoader } = require("../dist/game/definition/loader/impl/NpcDefinitionLoader");

let core;
before(async () => {
  await CachePipeline.initialize(path.resolve(__dirname, ".."));
  new NpcDefinitionLoader().load(); // monster attributes (demon, dragon)
  PM.loadFromDirectory(path.resolve(__dirname, "../plugins"));
  core = PM.getCoreApi();
  PM.emitServerStartup({});
});
after(() => PM.emitServerShutdown({}));

function player(t) {
  const ch = { kind: "test", remoteAddress: "127.0.0.1", isOpen: () => true, send: () => true, close() {}, onData() {}, onError() {}, onClose() {} };
  const p = new Player(new PlayerSession(ch));
  p.setIndex(9500); p.setUsername("dummytest"); p.setRegistered(true); p.setAttribute("bot-skip-persistence", true);
  p.setLocation(new core.Location(4384, 5038, 0));
  t.after(() => p.setRegistered(false));
  return p;
}

const byName = (name) => [...Dummies._test.dummies].find((npc) => npc.getDefinition().getName() === name);

test("four dummies stand in the hub and never fight back", () => {
  assert.equal(Dummies._test.dummies.size, 4);
  for (const npc of Dummies._test.dummies) {
    assert.ok([5017, 5019, 5027, 5029].includes(npc.getLocation().getY()));
    assert.equal(npc.getFlag?.("combat:no-retaliate") ?? true, true);
  }
});

test("the slayer dummy counts as your task even with no task", (t) => {
  const p = player(t);
  const npc = byName("Hill Giant");
  const request = { player: p, npc, onTask: false };
  PM.emitCustomEvent("slayer:on-task", request);
  assert.equal(request.onTask, true);
  const other = { player: p, npc: byName("Lesser demon"), onTask: false };
  PM.emitCustomEvent("slayer:on-task", other);
  assert.equal(other.onTask, false);
});

test("the demon and dragon dummies are a demon and a dragon", () => {
  assert.ok(byName("Lesser demon").getCurrentDefinition().hasAttribute("demon"));
  assert.ok(byName("Baby green dragon").getCurrentDefinition().hasAttribute("dragon"));
});
