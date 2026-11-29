// Run after `yarn build`: node --test tests/loot-chest.test.cjs
// The hub's loot chest (custom): a key opens it for one reward from its table; no key, no loot;
// tiered bosses drop keys. Real engine, every plugin loaded.
const assert = require("node:assert/strict");
const path = require("node:path");
const { before, after, test } = require("node:test");
require("../dist/Server").Server.installProductionPathResolver();
const { CachePipeline } = require("../dist/game/cache/CachePipeline");
const { PluginManager: PM } = require("../dist/plugins/PluginManager");
const { Player } = require("../dist/game/entity/impl/player/Player");
const { PlayerSession } = require("../dist/net/PlayerSession");
const Chest = require("../plugins/lootchest/LootChest.plugin");
const DATA = require("../plugins/lootchest/data/loot-chest.json");

let core;
before(async () => {
  await CachePipeline.initialize(path.resolve(__dirname, ".."));
  PM.loadFromDirectory(path.resolve(__dirname, "../plugins"));
  core = PM.getCoreApi();
  PM.emitServerStartup({});
});
after(() => PM.emitServerShutdown({}));

let next = 9950;
function player(t) {
  const ch = { kind: "test", remoteAddress: "127.0.0.1", isOpen: () => true, send: () => true, close() {}, onData() {}, onError() {}, onClose() {} };
  const p = new Player(new PlayerSession(ch));
  p.setIndex(next++); p.setUsername("chest" + p.getIndex()); p.setRegistered(true); p.setAttribute("bot-skip-persistence", true);
  p.setLocation(new core.Location(4384, 5028, 0));
  const messages = [];
  p.sendMessage = (message) => messages.push(String(message));
  t.after(() => p.setRegistered(false));
  return { p, messages };
}

test("every reward is a real item, and the key sells in the Boss Token Store", () => {
  for (const entry of DATA.table) assert.ok(core.ItemDefinition.forId(entry.id)?.getName?.(), entry.name);
  assert.equal(core.ItemDefinition.forId(Chest._test.KEY_ID).getName(), "Loot key");
  const store = require("../plugins/world/data/edgeville-hub.json").shops.find((shop) => shop.role === "store-boss");
  assert.ok(store.prices["Loot key"] > 0);
});

test("a key opens the chest for one reward; without one it stays shut", (t) => {
  const { p, messages } = player(t);
  Chest._test.open(p);
  assert.ok(messages.some((m) => m.includes("The chest is locked")));
  p.getInventory().adds(Chest._test.KEY_ID, 1);
  Chest._test.open(p);
  assert.equal(p.getInventory().getAmount(Chest._test.KEY_ID), 0);
  assert.ok(messages.some((m) => m.includes("You open the loot chest and find")), messages.join("\n"));
});

test("a tiered boss kill can drop a key", (t) => {
  const { p } = player(t);
  const random = Math.random; Math.random = () => 0; t.after(() => { Math.random = random; });
  Chest._test.bossKill({ player: p, monster: "Vorkath", previous: 10, total: 11 });
  assert.equal(p.getInventory().getAmount(Chest._test.KEY_ID), 1);
  Chest._test.bossKill({ player: p, monster: "Goblin", previous: 10, total: 11 });
  assert.equal(p.getInventory().getAmount(Chest._test.KEY_ID), 1);
});
