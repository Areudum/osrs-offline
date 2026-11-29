// Run after `yarn build`: node --test tests/shiny-pets.test.cjs
// Shiny pets (custom): the Boss Token Store sells Shiny pet dye; used on a pet item it makes that pet
// shiny for good (one dye each), and nothing else takes it. Real engine, every plugin loaded.
const assert = require("node:assert/strict");
const path = require("node:path");
const { before, after, test } = require("node:test");
require("../dist/Server").Server.installProductionPathResolver();
const { CachePipeline } = require("../dist/game/cache/CachePipeline");
const { PluginManager: PM } = require("../dist/plugins/PluginManager");
const { Player } = require("../dist/game/entity/impl/player/Player");
const { PlayerSession } = require("../dist/net/PlayerSession");
const Shiny = require("../plugins/shinypets/ShinyPets.plugin");
const HUB = require("../plugins/world/data/edgeville-hub.json");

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
  p.setIndex(9700); p.setUsername("shinytest"); p.setRegistered(true); p.setAttribute("bot-skip-persistence", true);
  p.setLocation(new core.Location(4384, 5016, 0));
  const messages = [];
  p.sendMessage = (message) => messages.push(String(message));
  t.after(() => p.setRegistered(false));
  return { p, messages };
}

const SNAKELING = 12921; // Pet snakeling

test("the Boss Token Store sells the dye", () => {
  assert.equal(core.ItemDefinition.forId(Shiny._test.DYE_ID).getName(), "Shiny pet dye");
  const store = HUB.shops.find((shop) => shop.role === "store-boss");
  assert.equal(store.prices["Shiny pet dye"], 150000);
});

test("a dye makes a pet shiny once; a second dye or a non-pet is refused", (t) => {
  const { p, messages } = player(t);
  p.getInventory().adds(Shiny._test.DYE_ID, 3);
  assert.equal(Shiny._test.dye(p, SNAKELING), true);
  assert.equal(Shiny._test.isShiny(p, SNAKELING), true);
  assert.equal(p.getInventory().getAmount(Shiny._test.DYE_ID), 2);
  assert.equal(Shiny._test.dye(p, SNAKELING), false, "already shiny");
  assert.equal(Shiny._test.dye(p, 4151), false, "a whip isn't a pet");
  assert.equal(p.getInventory().getAmount(Shiny._test.DYE_ID), 2);
  assert.ok(messages.some((m) => m.includes("is now shiny")));
});
