// Run after `yarn build`: node --test tests/idle-progression.test.cjs
// The Idle World's talents (points from levels, plugins/talents/talents/Common.Talents.js), its
// Quest Broker selling every quest (plugins/world/hub/QuestCatalog.Hub.js, QuestBroker.Hub.js)
// and the systems it turns back on (Forge, sacrifice).
process.env.IDLE_WORLD = "1";
const assert = require("node:assert/strict");
const path = require("node:path");
const { before, after, test } = require("node:test");
require("../dist/Server").Server.installProductionPathResolver();
const { CachePipeline } = require("../dist/game/cache/CachePipeline");
const { PluginManager: PM } = require("../dist/plugins/PluginManager");
const { Player } = require("../dist/game/entity/impl/player/Player");
const { PlayerSession } = require("../dist/net/PlayerSession");
const Talents = require("../plugins/talents/talents/Common.Talents");
const Broker = require("../plugins/world/hub/QuestBroker.Hub");

const COINS = 995;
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
  p.setIndex(next++); p.setUsername(`progress${next}`); p.setRegistered(true); p.setAttribute("bot-skip-persistence", true);
  p.setLocation(new core.Location(3233, 3295, 0));
  p.sendMessage = () => {};
  t.after(() => p.setRegistered(false));
  return p;
}
function levels(p, level) {
  for (const skill of core.Skill.values()) {
    const value = skill === core.Skill.HITPOINTS ? Math.max(10, level) : level;
    p.getSkillManager().setMaxLevel(skill, value, true);
  }
}
const TREES = ["pvm", "skilling", "utility"];
const states = (p) => {
  const request = { player: p };
  PM.getPluginApi?.()?.emitCustomEvent?.("quests:admin", request);
  return request;
};

test("Idle World talents: nothing at the start, about half at 70s, every tree full before 99s", (t) => {
  const p = player(t);
  levels(p, 1);
  for (const tree of TREES) assert.equal(Talents.idleLevelPoints(p, tree), 0, `${tree} starts empty`);
  levels(p, 70);
  for (const tree of TREES) {
    const share = Talents.idleLevelPoints(p, tree) / Talents.fullCost(tree);
    assert.ok(share > 0.4 && share < 0.6, `${tree} at 70s: ${share}`);
  }
  levels(p, 97);
  for (const tree of TREES) assert.equal(Talents.earned(p, tree) >= Talents.fullCost(tree), true, `${tree} full at 97s`);
  levels(p, 90);
  for (const tree of TREES) assert.ok(Talents.earned(p, tree) < Talents.fullCost(tree), `${tree} not full at 90s yet`);
});

test("Idle World talents: quest points add Utility points", (t) => {
  const p = player(t);
  levels(p, 1);
  p.setAttribute("quest.points", 100);
  assert.equal(Talents.earned(p, "utility"), 50);
  assert.equal(Talents.earned(p, "pvm"), 0);
});

test("the Idle World's Quest Broker sells every quest with OSRS's requirements", (t) => {
  const p = player(t);
  Broker.rows(p); // builds the catalogue
  const list = Broker.catalogue();
  assert.ok(list.length >= 150, `${list.length} quests`);
  const dt = list.find((quest) => quest.name === "Desert Treasure I");
  assert.deepEqual([...dt.requires].sort(), ["Priest in Peril", "Temple of Ikov", "The Dig Site", "The Tourist Trap", "Troll Stronghold", "Waterfall Quest"]);
  assert.equal(dt.skills.Magic, 50);
  const ds1 = list.find((quest) => quest.name === "Dragon Slayer I");
  assert.equal(ds1.questPoints, 32);
  assert.match(Broker.lockReason(p, ds1, new Map()), /32 quest points/);
});

test("buying a quest takes the coins and completes it with its rewards", (t) => {
  const p = player(t);
  Broker.rows(p);
  const cook = Broker.catalogue().find((quest) => quest.name === "Cook's Assistant");
  assert.match(Broker.buy(p, cook), /coins in your inventory/);
  p.getInventory().adds(COINS, cook.price + 100);
  const xp = p.getSkillManager().getExperience(core.Skill.COOKING);
  assert.match(Broker.buy(p, cook), /You bought Cook's Assistant/);
  assert.equal(p.getInventory().getAmount(COINS), 100);
  assert.ok(p.getSkillManager().getExperience(core.Skill.COOKING) > xp, "the quest's Cooking XP is paid");
  assert.ok((Number(p.getAttribute("quest.points")) || 0) >= 1);
  assert.match(Broker.buy(p, cook), /already completed/);
});

test("a quest with a missing prerequisite can't be bought", (t) => {
  const p = player(t);
  Broker.rows(p);
  const dt = Broker.catalogue().find((quest) => quest.name === "Desert Treasure I");
  p.getInventory().adds(COINS, dt.price);
  assert.match(Broker.buy(p, dt), /first/);
  assert.equal(p.getInventory().getAmount(COINS), dt.price);
});

test("the Idle World no longer marks quests done on login, and undoes the old free ones once", (t) => {
  const p = player(t);
  p.setAttribute("hub:starter-box", true);
  const request = { player: p };
  require("../plugins/quests/QuestCommand.plugin")._test.adminQuestRequest(request);
  const plague = request.quests.find((quest) => quest.name === "Plague City"); // a key quest
  const other = request.quests.find((quest) => quest.name === "Witch's House");
  require("../plugins/quests/QuestCommand.plugin")._test.adminQuestRequest({ player: p, action: "complete-silent", keys: [plague.key, other.key] });
  PM.emitPlayerLogin({ player: p, username: p.getUsername() });
  const after = { player: p };
  require("../plugins/quests/QuestCommand.plugin")._test.adminQuestRequest(after);
  const byName = new Map(after.quests.map((quest) => [quest.name, quest]));
  assert.equal(byName.get("Witch's House").complete, false, "the free one is open again");
  assert.equal(byName.get("Plague City").complete, true, "a bought key quest stays");
  assert.equal(after.quests.filter((quest) => quest.complete).length, 1, "nothing else was completed");
});

test("talent orbs, mystery boxes and Forge materials aren't swept in the Idle World; custom lamps still are", (t) => {
  const p = player(t);
  const inv = p.getInventory();
  inv.adds(50002, 1); inv.adds(52000, 2); inv.adds(51000, 1); inv.adds(50005, 1); inv.adds(51001, 1);
  PM.emitPlayerLogin({ player: p, username: p.getUsername() });
  assert.equal(inv.getAmount(50002), 1);
  assert.equal(inv.getAmount(52000), 2);
  assert.equal(inv.getAmount(51000), 1);
  assert.equal(inv.getAmount(50005), 0);
  assert.ok(inv.getAmount(51001) >= 1, "mystery boxes stay");
});

test("mystery boxes are back in the Idle World: boss boxes at 1 in 30, and kills made away roll them too", (t) => {
  const Boxes = require("../plugins/mysteryboxes/MysteryBoxes.plugin");
  const graardor = { getId: () => 2215, getDefinition: () => core.NpcDefinition.forId(2215), getMaxHitpoints: () => 255 };
  assert.equal(Boxes._test.bandOf(graardor).chance, 30);
  const p = player(t);
  const realRandom = Math.random;
  Math.random = () => 0; // every roll drops
  try {
    const request = { player: p, npcId: 2215, drops: [] };
    Boxes._test.offlineRoll(request);
    assert.equal(request.drops.length, 1);
    assert.ok(request.drops[0].itemId >= 51001 && request.drops[0].itemId <= 51005);
  } finally { Math.random = realRandom; }
});
