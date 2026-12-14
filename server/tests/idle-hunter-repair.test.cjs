// Run after `yarn build`: node --test tests/idle-hunter-repair.test.cjs
// One-time repair of a run-away Hunter payout (plugins/idleworld/HunterRepair.IdleWorld.js).
process.env.IDLE_WORLD = "1";
const assert = require("node:assert/strict");
const path = require("node:path");
const { before, after, test } = require("node:test");
require("../dist/Server").Server.installProductionPathResolver();
const { CachePipeline } = require("../dist/game/cache/CachePipeline");
const { PluginManager: PM } = require("../dist/plugins/PluginManager");
const { Player } = require("../dist/game/entity/impl/player/Player");
const { PlayerSession } = require("../dist/net/PlayerSession");
const Repair = require("../plugins/idleworld/HunterRepair.IdleWorld");

const RED = 10034;
let core;
before(async () => {
  await CachePipeline.initialize(path.resolve(__dirname, ".."));
  PM.loadFromDirectory(path.resolve(__dirname, "../plugins"));
  core = PM.getCoreApi();
  PM.emitServerStartup({});
});
after(() => PM.emitServerShutdown({}));

function player(name) {
  const ch = { kind: "test", remoteAddress: "127.0.0.1", isOpen: () => true, send: () => true, close() {}, onData() {}, onError() {}, onClose() {} };
  const p = new Player(new PlayerSession(ch));
  p.setIndex(9811); p.setUsername(name); p.setRegistered(true); p.setAttribute("bot-skip-persistence", true);
  p.setLocation(new core.Location(3222, 3218, 0));
  p.messages = [];
  p.sendMessage = (m) => p.messages.push(m);
  return p;
}
const held = (p, id) => p.getInventory().getAmount(id) + (p.getBanks?.() ?? []).reduce((sum, tab) => sum + (tab?.getAmount?.(id) ?? 0), 0);

test("Hunter paid ~44M too much goes back to 84 and the extra red chinchompas leave, once", () => {
  const p = player("hunterfix");
  const skills = p.getSkillManager();
  skills.setExperience(core.Skill.HUNTER, 2_951_373 + 44_000_000);
  p.getBank(0).add(new core.Item(RED, 200_000), true);
  p.getInventory().add(new core.Item(RED, 500));
  Repair._test.repair({ player: p });
  assert.equal(skills.getExperience(core.Skill.HUNTER), 2_951_373);
  assert.equal(skills.getMaxLevel(core.Skill.HUNTER), 84);
  const removed = Math.floor(44_000_000 / 265);
  assert.equal(held(p, RED), 200_500 - removed);
  assert.match(p.messages.join(" "), /back to level 84/);
  // Never again: a second login leaves everything alone.
  skills.setExperience(core.Skill.HUNTER, 13_034_431);
  Repair._test.repair({ player: p });
  assert.equal(skills.getExperience(core.Skill.HUNTER), 13_034_431);
});

test("a normal Hunter level is left alone", () => {
  const p = player("hunterok");
  p.getSkillManager().setExperience(core.Skill.HUNTER, 3_500_000);
  p.getBank(0).add(new core.Item(RED, 1000), true);
  Repair._test.repair({ player: p });
  assert.equal(p.getSkillManager().getExperience(core.Skill.HUNTER), 3_500_000);
  assert.equal(held(p, RED), 1000);
});
