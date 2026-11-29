// Run after `yarn build`: node --test tests/loot-chest.test.cjs
// The hub's loot chest (custom): five tiers whose values never overlap (each rarer tier is worth
// more than the last, on plugins/economy's value scale), keys that set the odds, a pity counter,
// Legendary from gold keys only, and keys from tiered bosses. Real engine, every plugin loaded.
const assert = require("node:assert/strict");
const path = require("node:path");
const { before, after, test } = require("node:test");
require("../dist/Server").Server.installProductionPathResolver();
const { CachePipeline } = require("../dist/game/cache/CachePipeline");
const { PluginManager: PM } = require("../dist/plugins/PluginManager");
const { Player } = require("../dist/game/entity/impl/player/Player");
const { PlayerSession } = require("../dist/net/PlayerSession");
const Chest = require("../plugins/lootchest/LootChest.plugin");
const Values = require("../plugins/economy/Values");
const DATA = require("../plugins/lootchest/data/loot-chest.json");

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
  p.setIndex(next++); p.setUsername("chest" + p.getIndex()); p.setRegistered(true); p.setAttribute("bot-skip-persistence", true);
  p.setLocation(new core.Location(4384, 5028, 0));
  const messages = [];
  p.sendMessage = (message) => messages.push(String(message));
  t.after(() => p.setRegistered(false));
  return { p, messages };
}

test("every reward is a real, priced item and each tier is worth more than the last", () => {
  let previousMax = 0;
  for (const tier of DATA.tiers) {
    let min = Infinity;
    let max = 0;
    for (const reward of tier.rewards) {
      assert.ok(core.ItemDefinition.forId(reward.id)?.getName?.(), `${tier.name} ${reward.id}`);
      const unit = Values.unitValue(reward.id);
      assert.ok(unit > 0, `${tier.name}: ${reward.id} has a value`);
      min = Math.min(min, unit * reward.amount[0]);
      max = Math.max(max, unit * reward.amount[1]);
    }
    assert.ok(min > previousMax, `${tier.name}'s cheapest (${min}) beats the tier below's best (${previousMax})`);
    previousMax = max;
  }
});

test("better keys are worth more, and only gold can roll Legendary", () => {
  const average = Object.fromEntries(DATA.tiers.map((tier) => [tier.key,
    tier.rewards.reduce((sum, reward) => sum + Values.unitValue(reward.id) * (reward.amount[0] + reward.amount[1]) / 2, 0) / tier.rewards.length]));
  const ev = DATA.keys.map((key) => Object.entries(key.odds).reduce((sum, [tier, odds]) => sum + odds / 100 * average[tier], 0));
  assert.ok(ev[0] < ev[1] && ev[1] < ev[2], ev.join(" < "));
  assert.equal(DATA.keys[0].odds.legendary, 0);
  assert.equal(DATA.keys[1].odds.legendary, 0);
  assert.ok(DATA.keys[2].odds.legendary > 0);
  for (const key of DATA.keys) assert.ok(Math.abs(Object.values(key.odds).reduce((a, b) => a + b, 0) - 100) < 1e-9, key.name);
});

test("a key opens it once; the pity counter makes the 20th dry key a Rare or better", (t) => {
  const { p } = player(t);
  const bronze = Chest._test.keyById(50027);
  assert.equal(Chest._test.openWith(p, bronze), null, "no key, no loot");
  p.getInventory().adds(50027, DATA.pity);
  const tiers = [];
  for (let i = 0; i < DATA.pity; i++) tiers.push(Chest._test.openWith(p, bronze, () => 0.01).tier);
  assert.deepEqual(tiers.slice(0, DATA.pity - 1), Array(DATA.pity - 1).fill("common"));
  assert.ok(["rare", "epic", "legendary"].includes(tiers[DATA.pity - 1]), tiers[DATA.pity - 1]);
  assert.equal(p.getAttribute(Chest._test.PITY_ATTRIBUTE), 0);
  assert.equal(p.getInventory().getAmount(50027), 0);
});

test("each boss tier drops its own key", (t) => {
  const { p } = player(t);
  const random = Math.random; Math.random = () => 0; t.after(() => { Math.random = random; });
  Chest._test.bossKill({ player: p, monster: "Vorkath", previous: 10, total: 11 });
  Chest._test.bossKill({ player: p, monster: "Goblin", previous: 10, total: 11 });
  const keys = [50027, 50028, 50029].map((id) => p.getInventory().getAmount(id));
  assert.equal(keys.reduce((a, b) => a + b, 0), 1, keys.join(","));
  assert.equal(core.ItemDefinition.forId(50029).getName(), "Gold loot key");
});
