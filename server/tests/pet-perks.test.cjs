"use strict";
// Pet perks: every owned pet gives a permanent bonus, doubled when shiny.
const assert = require("node:assert/strict");
const path = require("node:path");
const { before, after, test } = require("node:test");
require("../dist/Server").Server.installProductionPathResolver();
const { CachePipeline } = require("../dist/game/cache/CachePipeline");
const { PluginManager: PM } = require("../dist/plugins/PluginManager");
const { Player } = require("../dist/game/entity/impl/player/Player");
const { PlayerSession } = require("../dist/net/PlayerSession");
const Perks = require("../plugins/petperks/PetPerks.plugin");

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
  p.setIndex(9991); p.setUsername("petperks"); p.setRegistered(true); p.setAttribute("bot-skip-persistence", true);
  p.setLocation(new core.Location(4384, 5018, 0));
  p.sendMessage = () => {};
  t.after(() => p.setRegistered(false));
  return p;
}

const VORKI = 21992;
const HERON = 13320;

test("boss pets know their bosses from the drop tables", () => {
  const vorki = Perks._test.perks().find((perk) => perk.key === "VORKI");
  assert.ok(vorki.npcIds.size > 0, "Vorkath's ids");
  assert.ok(Perks._test.perks().filter((perk) => perk.kind === "skilling").length >= 10);
});

test("an owned pet's perk applies, and shiny doubles it", (t) => {
  const p = player(t);
  assert.equal(Perks._test.skillPower(p, core.Skill.FISHING), 0);
  p.setAttribute("pets.owned", [HERON, VORKI]);
  assert.equal(Perks._test.skillPower(p, core.Skill.FISHING), 1);
  p.setAttribute("shiny-pets:pets", [HERON]);
  assert.equal(Perks._test.skillPower(p, core.Skill.FISHING), 2);
  const rows = Perks._test.rows(p, 1);
  assert.ok(rows[0].name.includes("(shiny)") && rows[0].about.includes("+70%"), rows[0].about);
});

test("the collection bonus grows every 10 pets, and extra copies follow the percentage", (t) => {
  const p = player(t);
  const ids = Perks._test.perks().slice(0, 25).map((perk) => perk.iconId);
  p.setAttribute("pets.owned", ids);
  assert.equal(Perks._test.collectionBonus(p), 2);
  assert.equal(Perks._test.extraCopies(100), 1);
  assert.equal(Perks._test.extraCopies(200), 2);
});
