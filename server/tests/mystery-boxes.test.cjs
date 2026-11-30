// Run after `yarn build`: node --test tests/mystery-boxes.test.cjs
// Mystery boxes (custom): five tradeable rarities; opening rolls the box's loot; monsters drop
// them by combat level and bosses more; the achievement shop's perks raise drops and rolls. Real engine.
const assert = require("node:assert/strict");
const path = require("node:path");
const { before, after, test } = require("node:test");
require("../dist/Server").Server.installProductionPathResolver();
const { CachePipeline } = require("../dist/game/cache/CachePipeline");
const { PluginManager: PM } = require("../dist/plugins/PluginManager");
const { Player } = require("../dist/game/entity/impl/player/Player");
const { PlayerSession } = require("../dist/net/PlayerSession");
const Boxes = require("../plugins/mysteryboxes/MysteryBoxes.plugin");

let core;
before(async () => {
  await CachePipeline.initialize(path.resolve(__dirname, ".."));
  PM.loadFromDirectory(path.resolve(__dirname, "../plugins"));
  core = PM.getCoreApi();
  PM.emitServerStartup({});
});
after(() => PM.emitServerShutdown({}));

let next = 9800;
function player(t) {
  const ch = { kind: "test", remoteAddress: "127.0.0.1", isOpen: () => true, send: () => true, close() {}, onData() {}, onError() {}, onClose() {} };
  const p = new Player(new PlayerSession(ch));
  p.setIndex(next++); p.setUsername("mb" + p.getIndex()); p.setRegistered(true); p.setAttribute("bot-skip-persistence", true);
  p.setLocation(new core.Location(4383, 5019, 0));
  t.after(() => p.setRegistered(false));
  return p;
}
const box = (key) => Boxes.DATA.boxes.find((entry) => entry.key === key);

test("the five boxes are tradeable, priced near what they hold, and better each tier", () => {
  let previous = 0;
  for (const entry of Boxes.DATA.boxes) {
    const definition = core.ItemDefinition.forId(entry.itemId);
    assert.equal(definition.getName(), `${entry.name} mystery box`);
    assert.equal(definition.isTradeable(), true, entry.name);
    const expected = Boxes._test.expectedValue(entry);
    const price = definition.getGrandExchangeValue();
    assert.ok(expected > previous, `${entry.name}: ${expected} > ${previous}`);
    assert.ok(price > expected * 0.5 && price < expected * 2, `${entry.name} priced ${price} near its ${Math.round(expected)}`);
    for (const row of entry.loot) assert.ok(core.ItemDefinition.forId(row.id).getName(), `${entry.name}: item ${row.id}`);
    previous = expected;
  }
  assert.equal(core.ItemDefinition.forId(51000).getName(), "Imbue scroll");
  assert.equal(core.ItemDefinition.forId(51000).isTradeable(), true);
  assert.equal(core.ItemDefinition.forId(51000).getGrandExchangeValue(), 2_500_000);
});

test("rolls follow the weights: the first and last rows at the ends of the roll", () => {
  const legendary = box("legendary");
  assert.equal(Boxes._test.rollLoot(legendary, () => 0).itemId, legendary.loot[0].id);
  assert.equal(Boxes._test.rollLoot(legendary, () => 0.999999).itemId, legendary.loot.at(-1).id);
  const top = Boxes._test.topRewards(legendary);
  assert.equal(top.length, 8);
  assert.ok(top[0].value >= top[1].value);
  assert.equal(core.ItemDefinition.forId(top[0].id).getName(), "Twisted bow");
});

test("opening a box takes it and gives its reward, noted when it's a pile", (t) => {
  const p = player(t);
  p.getInventory().add(new core.Item(51001, 3));
  const before = p.getInventory().getValidItems().length;
  const rewards = Boxes._test.openBox(p, box("common"));
  assert.equal(rewards.length, 1);
  assert.equal(p.getInventory().getAmount(51001), 2);
  const reward = rewards[0];
  const held = p.getInventory().getAmount(reward.itemId) + p.getInventory().getAmount(core.ItemDefinition.forId(reward.itemId).getNoteId());
  assert.equal(held, reward.amount);
  assert.ok(p.getInventory().getValidItems().length <= before + 1);
});

test("monsters drop boxes by level and bosses more often; Treasure Hunter shrinks the chance", (t) => {
  const p = player(t);
  const npc = (level, hitpoints) => ({ getDefinition: () => ({ getCombatLevel: () => level }), getMaxHitpoints: () => hitpoints, getId: () => 1 });
  assert.equal(Boxes._test.bandOf(npc(5, 10)), null);
  assert.equal(Boxes._test.bandOf(npc(30, 30)).chance, 200);
  assert.equal(Boxes._test.bandOf(npc(150, 150)).chance, 150);
  assert.equal(Boxes._test.bandOf(npc(300, 500)).chance, 30, "a boss");
  p.setAttribute("achievements:perks", { "treasure-hunter": 2 });
  const request = { player: p, npc: npc(150, 150), chance: 150 };
  PM.emitCustomEvent("mystery-box:chance", request);
  assert.equal(Math.round(request.chance), Math.round(150 / 1.3));
});
