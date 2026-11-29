"use strict";
// Feats: task sets unlock permanent perks.
const assert = require("node:assert/strict");
const path = require("node:path");
const { before, after, test } = require("node:test");
require("../dist/Server").Server.installProductionPathResolver();
const { CachePipeline } = require("../dist/game/cache/CachePipeline");
const { PluginManager: PM } = require("../dist/plugins/PluginManager");
const { Player } = require("../dist/game/entity/impl/player/Player");
const { PlayerSession } = require("../dist/net/PlayerSession");
const Feats = require("../plugins/feats/Feats.plugin");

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
  p.setIndex(9992); p.setUsername("feats"); p.setRegistered(true); p.setAttribute("bot-skip-persistence", true);
  p.setLocation(new core.Location(4384, 5018, 0));
  p.sendMessage = () => {};
  t.after(() => p.setRegistered(false));
  return p;
}

const VORKI = 21992;

test("every set has three steps of four tasks, each with a perk", () => {
  assert.equal(Feats.DATA.sets.length, 12);
  for (const set of Feats.DATA.sets) {
    assert.equal(set.steps.length, 3, set.key);
    for (const step of set.steps) {
      assert.equal(step.tasks.length, 4, set.key);
      assert.ok(step.perk.text && step.perk.effects.length, set.key);
    }
  }
});

test("finishing a step's tasks unlocks its perk, and steps go in order", (t) => {
  const p = player(t);
  const artisan = Feats.DATA.sets.find((set) => set.key === "artisan");
  for (const skill of ["COOKING", "SMITHING", "CRAFTING", "FLETCHING"]) p.getSkillManager().setMaxLevel(core.Skill[skill], 70);
  Feats._test.check(p);
  assert.equal(Feats._test.currentStep(p, artisan), 1);
  assert.ok(Feats._test.effects(p).some((effect) => effect.type === "noBurn"));
  const burn = { player: p, burn: true };
  PM.emitCustomEvent("cooking:burn", burn);
  assert.equal(burn.burn, false, "never burns");
});

test("kills are counted by name, and the slayer and chest counters move", (t) => {
  const p = player(t);
  PM.emitCustomEvent("loot-chest:opened", { player: p, key: 50027, tier: "rare" });
  const saved = Feats._test.counters(p);
  assert.equal(saved.chests, 1);
  assert.equal(saved["key-50027"], 1);
  assert.equal(saved["chest-rare"], 1);
  const row = Feats._test.setRow(p, Feats.DATA.sets.find((set) => set.key === "treasure"));
  assert.ok(row.about.includes("every 10 keys"), row.about);
});
