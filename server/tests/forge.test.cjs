// Run after `yarn build`: node --test tests/forge.test.cjs
// The forge (custom): tier N of an item needs prestige N in its skill, coins and boss tokens, and from tier III
// boss cores; forging swaps the inventory item for the next tier, whose bonuses are raised. Real engine.
const assert = require("node:assert/strict");
const path = require("node:path");
const { before, after, test } = require("node:test");
require("../dist/Server").Server.installProductionPathResolver();
const { CachePipeline } = require("../dist/game/cache/CachePipeline");
const { PluginManager: PM } = require("../dist/plugins/PluginManager");
const { Player } = require("../dist/game/entity/impl/player/Player");
const { PlayerSession } = require("../dist/net/PlayerSession");
const Items = require("../plugins/forge/forge/Items.Forge");
const Upgrade = require("../plugins/forge/forge/Upgrade.Forge");

const WHIP = 4151;
const COINS = 995;
const BOSS_TOKEN = 50014;
const CORE_I = 52000;
let core;
before(async () => {
  await CachePipeline.initialize(path.resolve(__dirname, ".."));
  PM.loadFromDirectory(path.resolve(__dirname, "../plugins"));
  core = PM.getCoreApi();
  PM.emitServerStartup({});
});
after(() => PM.emitServerShutdown({}));

let next = 9400;
function player(t, attackPrestige) {
  const ch = { kind: "test", remoteAddress: "127.0.0.1", isOpen: () => true, send: () => true, close() {}, onData() {}, onError() {}, onClose() {} };
  const p = new Player(new PlayerSession(ch));
  p.setIndex(next++); p.setUsername("fg" + p.getIndex()); p.setRegistered(true); p.setAttribute("bot-skip-persistence", true);
  p.setLocation(new core.Location(3091, 3497, 0));
  p.setAttribute("prestige:ranks", { Attack: attackPrestige });
  t.after(() => p.setRegistered(false));
  return p;
}
const whip = () => Items.ITEMS.find((item) => item.id === WHIP);
const balance = (p) => Number(p.getAttribute("rewards:boss-tokens")) || 0;
// Boss tokens are a balance now (plugins/rewards), not an item.
const give = (p, id, amount) => (id === BOSS_TOKEN ? p.setAttribute("rewards:boss-tokens", balance(p) + amount) : p.getInventory().add(new core.Item(id, amount)));

test("a forged whip's bonuses rise by its tier's share", () => {
  const item = whip();
  assert.equal(Items.bonusesAt(item, 0)[1], 82);
  assert.equal(Items.bonusesAt(item, 1)[1], 92);
  assert.equal(Items.bonusesAt(item, 5)[1], 131);
  assert.equal(Items.bonusesAt(item, 5)[10], 131);
  assert.equal(Items.bonusesAt(item, 5)[13], 10);
  assert.equal(core.ItemDefinition.forId(Items.itemId(item, 3)).getName(), "Abyssal whip III");
});

test("tier I: prestige 1, coins and boss tokens; the whip becomes Abyssal whip I", (t) => {
  const p = player(t, 1);
  give(p, WHIP, 1); give(p, COINS, 2_000_000); give(p, BOSS_TOKEN, 5_000);
  assert.equal(Upgrade.refusal(p, whip()), null);
  Upgrade.forge(p, whip());
  assert.equal(p.getInventory().getAmount(Items.itemId(whip(), 1)), 1);
  assert.equal(p.getInventory().getAmount(WHIP), 0);
  assert.equal(p.getInventory().getAmount(COINS), 0);
  assert.equal(balance(p), 0);
});

test("tier II is refused below prestige 2", (t) => {
  const p = player(t, 1);
  give(p, Items.itemId(whip(), 1), 1); give(p, COINS, 5_000_000); give(p, BOSS_TOKEN, 10_000);
  assert.match(Upgrade.refusal(p, whip()), /needs Attack prestige 2 \(you have 1\)/);
});

test("tier III needs five tier I boss cores and takes them", (t) => {
  const p = player(t, 3);
  give(p, Items.itemId(whip(), 2), 1); give(p, COINS, 10_000_000); give(p, BOSS_TOKEN, 20_000); give(p, CORE_I, 4);
  assert.match(Upgrade.refusal(p, whip()), /needs 5 x Boss core \(I\)/);
  give(p, CORE_I, 2);
  assert.equal(Upgrade.refusal(p, whip()), null);
  Upgrade.forge(p, whip());
  assert.equal(p.getInventory().getAmount(Items.itemId(whip(), 3)), 1);
  assert.equal(p.getInventory().getAmount(CORE_I), 1);
});
