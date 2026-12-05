// node --test tests/combat-xp-rate.test.cjs
// Fighting has its own, lower XP rate (plugins/world/EdgevilleHub.plugin.js): combat skills and
// Slayer use the combat rate (5x by default), everything else the skilling rate (20x by default).
const assert = require("node:assert/strict");
const { test } = require("node:test");
const { Server } = require("../dist/Server");
Server.installProductionPathResolver();
const { PluginManager } = require("../dist/plugins/PluginManager");
const core = PluginManager.getCoreApi();
const Hub = require("../plugins/world/EdgevilleHub.plugin");

Hub._test.setCore(core);
const player = (attributes = {}) => ({ getAttribute: (key) => attributes[key], isPlayerBot: () => false });
const rate = (p, skill) => {
  const event = { player: p, skill, multiplier: 1 };
  Hub._test.applyXpRate(event);
  return event.multiplier;
};

test("combat skills and Slayer use the combat rate; other skills the skilling rate", () => {
  const p = player();
  for (const name of ["ATTACK", "STRENGTH", "DEFENCE", "RANGED", "MAGIC", "HITPOINTS", "SLAYER"]) {
    assert.equal(rate(p, core.Skill[name]), 5, name);
  }
  for (const name of ["WOODCUTTING", "PRAYER", "FISHING"]) assert.equal(rate(p, core.Skill[name]), 20, name);
});

test("each rate follows its own setting", () => {
  const p = player({ "hub:xp-rate": 10, "hub:combat-xp-rate": 2 });
  assert.equal(rate(p, core.Skill.SLAYER), 2);
  assert.equal(rate(p, core.Skill.MINING), 10);
});
