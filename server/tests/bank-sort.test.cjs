"use strict";
// Bank sorting: one click puts every item in its category tab.
const assert = require("node:assert/strict");
const path = require("node:path");
const { before, after, test } = require("node:test");
require("../dist/Server").Server.installProductionPathResolver();
const { CachePipeline } = require("../dist/game/cache/CachePipeline");
const { PluginManager: PM } = require("../dist/plugins/PluginManager");
const { Player } = require("../dist/game/entity/impl/player/Player");
const { PlayerSession } = require("../dist/net/PlayerSession");
const Sort = require("../plugins/banksort/BankSort.plugin");

let core;
before(async () => {
  await CachePipeline.initialize(path.resolve(__dirname, ".."));
  PM.loadFromDirectory(path.resolve(__dirname, "../plugins"));
  core = PM.getCoreApi();
  PM.emitServerStartup({});
});
after(() => PM.emitServerShutdown({}));

function player(t) {
  const ch = { kind: "test", remoteAddress: "127.0.0.1", isOpen: () => true, send: () => true, close() {}, onData() {}, onError() {}, onClose() {} };
  const p = new Player(new PlayerSession(ch));
  p.setIndex(9993); p.setUsername("banksort"); p.setRegistered(true); p.setAttribute("bot-skip-persistence", true);
  p.setLocation(new core.Location(4384, 5018, 0));
  p.sendMessage = () => {};
  t.after(() => p.setRegistered(false));
  return p;
}

const VORKI = 21992;

const CASES = {
  995: "main", 50027: "main", 1127: "gear", 4151: "weapons", 892: "weapons", 12695: "potions", 385: "food",
  563: "magic", 8007: "magic", 207: "herblore", 5295: "herblore", 1515: "skilling", 1275: "skilling", 536: "skilling",
  11286: "slayer",
};

test("items fall into the usual tabs", () => {
  for (const [id, category] of Object.entries(CASES)) {
    const name = core.ItemDefinition.forId(Number(id)).getName();
    assert.equal(Sort._test.categoryOf(Number(id)), category, `${name} (${id})`);
  }
});

test("sorting puts each category in its own tab, in order, every time", (t) => {
  const p = player(t);
  const ids = [385, 4151, 1127, 995, 12695, 563, 207, 1515, 11286];
  ids.forEach((id, index) => p.getBank(index % 3).add(new core.Item(id, id === 995 ? 1000 : 1), false));
  const names = Sort._test.sortBank(p);
  assert.deepEqual(names, ["Main", "Gear", "Weapons", "Potions", "Food", "Runes & teleports", "Skilling", "Herblore & farming", "Slayer & boss"]);
  assert.equal(p.getBank(0).getValidItems()[0].getId(), 995);
  assert.equal(p.getBank(1).getValidItems()[0].getId(), 1127);
  assert.equal(p.getBank(2).getValidItems()[0].getId(), 4151);
  const again = Sort._test.sortBank(p);
  assert.deepEqual(again, names, "the same layout every time");
  const request = { player: p, itemId: 379, tab: null }; // lobster: food, which is tab 4
  Sort._test.newItemTab(request);
  assert.equal(request.tab, 4);
});
