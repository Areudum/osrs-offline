// Run after `yarn build`: node --test tests/idle-key-repair.test.cjs
// One-time removal of overpaid loot keys (plugins/idleworld/KeyRepair.IdleWorld.js).
process.env.IDLE_WORLD = "1";
const assert = require("node:assert/strict");
const path = require("node:path");
const { before, after, test } = require("node:test");
require("../dist/Server").Server.installProductionPathResolver();
const { CachePipeline } = require("../dist/game/cache/CachePipeline");
const { PluginManager: PM } = require("../dist/plugins/PluginManager");
const { Player } = require("../dist/game/entity/impl/player/Player");
const { PlayerSession } = require("../dist/net/PlayerSession");
const { PlayerSave } = require("../dist/game/entity/impl/player/persistence/PlayerSave");
const Repair = require("../plugins/idleworld/KeyRepair.IdleWorld");

const { BRONZE_KEY, SILVER_KEY } = Repair._test;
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
  p.setIndex(9812); p.setUsername(name); p.setRegistered(true); p.setAttribute("bot-skip-persistence", true);
  p.setLocation(new core.Location(3222, 3218, 0));
  p.messages = [];
  p.sendMessage = (m) => p.messages.push(m);
  return p;
}
const banked = (p, id) => p.getBanks().reduce((sum, tab) => sum + (tab?.getAmount?.(id) ?? 0), 0);

test("80 silver keys and every bronze key leave the bank, once; carried keys stay", () => {
  const p = player("keyfix");
  p.getBank(0).add(new core.Item(SILVER_KEY, 83), true);
  p.getBank(1).add(new core.Item(BRONZE_KEY, 37), true);
  p.getBank(0).add(new core.Item(995, 1000), true);
  p.getInventory().add(new core.Item(BRONZE_KEY, 2));
  PM.emitPlayerLogin({ player: p, username: p.getUsername() });
  assert.equal(banked(p, SILVER_KEY), 3);
  assert.equal(banked(p, BRONZE_KEY), 0);
  assert.equal(p.getInventory().getAmount(BRONZE_KEY), 2);
  assert.equal(banked(p, 995), 1000);
  assert.match(p.messages.join(" "), /80 silver and 37 bronze left your bank/);
  // The save remembers it, so a later login never takes keys again.
  const saved = PlayerSave.fromPlayer(p);
  assert.equal(saved.attributes[Repair._test.DONE_ATTRIBUTE], true);
  p.getBank(0).add(new core.Item(SILVER_KEY, 90), true);
  p.getBank(0).add(new core.Item(BRONZE_KEY, 5), true);
  Repair._test.repair({ player: p });
  assert.equal(banked(p, SILVER_KEY), 93);
  assert.equal(banked(p, BRONZE_KEY), 5);
});

test("a bank without keys is left alone, without a message", () => {
  const p = player("keynone");
  Repair._test.repair({ player: p });
  assert.equal(p.messages.length, 0);
  assert.equal(p.getAttribute(Repair._test.DONE_ATTRIBUTE), true);
});

test("no login correction touches a high Hunter level", () => {
  const p = player("huntersafe");
  p.getSkillManager().setExperience(core.Skill.HUNTER, 13_034_431);
  PM.emitPlayerLogin({ player: p, username: p.getUsername() });
  assert.equal(p.getSkillManager().getExperience(core.Skill.HUNTER), 13_034_431);
});
