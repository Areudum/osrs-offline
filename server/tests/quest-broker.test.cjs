// Run after `yarn build`: node --test tests/quest-broker.test.cjs
// The Quest Broker (custom): a key quest is bought only with its own skill levels (real levels)
// and the key quests before it, then for coins; its card is red until then. Real engine.
const assert = require("node:assert/strict");
const path = require("node:path");
const { before, after, test } = require("node:test");
require("../dist/Server").Server.installProductionPathResolver();
const { CachePipeline } = require("../dist/game/cache/CachePipeline");
const { PluginManager: PM } = require("../dist/plugins/PluginManager");
const { Player } = require("../dist/game/entity/impl/player/Player");
const { PlayerSession } = require("../dist/net/PlayerSession");
const Broker = require("../plugins/world/hub/QuestBroker.Hub");
const HUB = require("../plugins/world/data/edgeville-hub.json");

const COINS = 995;
let core;
before(async () => {
  await CachePipeline.initialize(path.resolve(__dirname, ".."));
  PM.loadFromDirectory(path.resolve(__dirname, "../plugins"));
  core = PM.getCoreApi();
  PM.emitServerStartup({});
});
after(() => PM.emitServerShutdown({}));

let next = 9600;
function player(t) {
  const ch = { kind: "test", remoteAddress: "127.0.0.1", isOpen: () => true, send: () => true, close() {}, onData() {}, onError() {}, onClose() {} };
  const p = new Player(new PlayerSession(ch));
  p.setIndex(next++); p.setUsername("qb" + p.getIndex()); p.setRegistered(true); p.setAttribute("bot-skip-persistence", true);
  p.setLocation(new core.Location(4383, 5019, 0));
  t.after(() => p.setRegistered(false));
  return p;
}
const quest = (name) => HUB.quests.find((entry) => entry.name === name);
const complete = (p, name) => {
  const request = { player: p };
  PM.emitCustomEvent("quests:admin", request);
  return request.quests.find((entry) => entry.name === name)?.complete === true;
};
const card = (p, name) => Broker.rows(p).find((row) => row.name === name);

test("every key quest has an icon, and the levelled ones list their skills", () => {
  for (const entry of HUB.quests) assert.ok(Number.isInteger(entry.icon), entry.name);
  assert.deepEqual(quest("Dragon Slayer II").skills.Magic, 75);
  assert.deepEqual(quest("Legends' Quest").skills.Prayer, 42);
});

test("a quest needs the quests before it, then its levels, then coins", (t) => {
  const p = player(t);
  p.getInventory().add(new core.Item(COINS, 1_000_000));
  const troll = quest("Troll Stronghold");
  assert.match(Broker.lockReason(p, troll, new Map([["Death Plateau", { complete: false }]])), /Complete Death Plateau first/);
  assert.match(Broker.buy(p, troll), /Complete Death Plateau first/);
  assert.equal(card(p, "Troll Stronghold").panel.rank, "250k");

  assert.match(Broker.buy(p, quest("Death Plateau")), /You bought Death Plateau/);
  assert.equal(complete(p, "Death Plateau"), true);
  assert.equal(p.getInventory().getAmount(COINS), 975_000);

  p.getSkillManager().setMaxLevels(core.Skill.AGILITY, 14, false);
  assert.match(Broker.buy(p, troll), /Needs Agility 15 \(you have 14\)/);
  assert.equal(p.getInventory().getAmount(COINS), 975_000, "no coins taken while locked");
  assert.equal(complete(p, "Troll Stronghold"), false);

  p.getSkillManager().setMaxLevels(core.Skill.AGILITY, 15, false);
  assert.match(Broker.buy(p, troll), /You bought Troll Stronghold/);
  assert.equal(complete(p, "Troll Stronghold"), true);
  assert.equal(p.getInventory().getAmount(COINS), 725_000);
  assert.equal(card(p, "Troll Stronghold").panel.rank, "Done");
});

test("without the coins nothing is bought", (t) => {
  const p = player(t);
  assert.match(Broker.buy(p, quest("Rune Mysteries")), /You need 25,000 coins/);
  assert.equal(complete(p, "Rune Mysteries"), false);
});

test("a level reached once counts: a prestiged skill is 99 for a quest's requirements", (t) => {
  const p = player(t);
  p.getSkillManager().setMaxLevels(core.Skill.AGILITY, 1, false);
  assert.equal(Broker.skillChecks(p, quest("Troll Stronghold")).find((check) => check.name === "Agility").met, false);
  p.setAttribute("prestige:ranks", { Agility: 1 });
  const agility = Broker.skillChecks(p, quest("Troll Stronghold")).find((check) => check.name === "Agility");
  assert.equal(agility.have, 99);
  assert.equal(agility.met, true);
});
