// Run after `yarn build`: node --test tests/xp-lamps.test.cjs
// XP lamps show the XP they really give (XP rate and bonuses) and give exactly that; XP tokens are
// gone, and any still held become lamps of the same store value. Real engine.
const assert = require("node:assert/strict");
const path = require("node:path");
const { before, after, test } = require("node:test");
require("../dist/Server").Server.installProductionPathResolver();
const { CachePipeline } = require("../dist/game/cache/CachePipeline");
const { PluginManager: PM } = require("../dist/plugins/PluginManager");
const { Player } = require("../dist/game/entity/impl/player/Player");
const { PlayerSession } = require("../dist/net/PlayerSession");
const Items = require("../plugins/rewards/rewards/Items.Rewards");

let core;
before(async () => {
  await CachePipeline.initialize(path.resolve(__dirname, ".."));
  PM.loadFromDirectory(path.resolve(__dirname, "../plugins"));
  core = PM.getCoreApi();
  PM.emitServerStartup({});
});
after(() => PM.emitServerShutdown({}));

let next = 9700;
function player(t) {
  const ch = { kind: "test", remoteAddress: "127.0.0.1", isOpen: () => true, send: () => true, close() {}, onData() {}, onError() {}, onClose() {} };
  const p = new Player(new PlayerSession(ch));
  p.setIndex(next++); p.setUsername("xl" + p.getIndex()); p.setRegistered(true); p.setAttribute("bot-skip-persistence", true);
  p.setLocation(new core.Location(4383, 5019, 0));
  p.sendMessage = () => {};
  t.after(() => p.setRegistered(false));
  return p;
}

test("a lamp's shown XP is what it gives: XP rate and bonuses included", (t) => {
  const p = player(t);
  p.setAttribute("hub:xp-rate", 15);
  const shown = Items.lampXpFor(p, core.Skill.AGILITY, 10_000);
  assert.ok(shown >= 150_000, `15x rate shown: ${shown}`);
  const before = p.getSkillManager().getExperience(core.Skill.AGILITY);
  p.getSkillManager().addExperiences(core.Skill.AGILITY, 10_000);
  assert.equal(p.getSkillManager().getExperience(core.Skill.AGILITY) - before, shown);
});

test("old XP tokens become lamps of the same store value, in the bank", (t) => {
  const p = player(t);
  p.getInventory().add(new core.Item(50010, 1)); // minor: 16k
  p.getInventory().add(new core.Item(50013, 2)); // major: 28k each
  const lamps = Items.convertXpTokens(p);
  assert.equal(p.getInventory().getAmount(50010) + p.getInventory().getAmount(50013), 0);
  const xp = lamps.reduce((sum, [id, count]) => sum + count * require("../plugins/rewards/data/rewards.json").lamps[id], 0);
  assert.equal(xp, 72_000);
  assert.deepEqual(lamps, [[50009, 1], [50008, 1], [50006, 1]]);
});

test("a lamp's name carries the XP it gives this player, sent to their client", (t) => {
  const p = player(t);
  p.setAttribute("hub:xp-rate", 20);
  const sent = [];
  p.getPacketSender().sendContentData = (source, datasets) => { sent.push(...datasets); return p.getPacketSender(); };
  Items.sendLampNames(p);
  const names = sent.find((dataset) => dataset.key === "customItemNames").rows;
  assert.equal(names.length, 5);
  const tenK = names.find((row) => row.id === 50007).name;
  assert.match(tenK, /^10k XP lamp \(\d+(\.\d+)?k(-\d+(\.\d+)?k)? XP\)$/, tenK);
  const low = Math.min(...core.Skill.values().map((skill) => Math.floor(Items.lampXpFor(p, skill, 10_000))));
  assert.ok(tenK.startsWith(`10k XP lamp (${low / 1000}k`), `${tenK} vs ${low}`);
});
