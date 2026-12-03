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
    assert.ok(price > expected * 0.6 && price < expected * 1.6, `${entry.name} priced ${price} near its ${Math.round(expected)}`);
    const rows = [...entry.supplies, ...entry.bands.flatMap((band) => band.loot)];
    for (const row of rows) assert.ok(core.ItemDefinition.forId(row.id).getName(), `${entry.name}: item ${row.id}`);
    assert.equal(Math.round(entry.bands.reduce((sum, band) => sum + band.chance, 0) * 100) / 100, 100, `${entry.name} bands make 100%`);
    previous = expected;
  }
  assert.equal(core.ItemDefinition.forId(51000).getName(), "Imbue scroll");
  assert.equal(core.ItemDefinition.forId(51000).isTradeable(), true);
  assert.equal(core.ItemDefinition.forId(51000).getGrandExchangeValue(), 2_500_000);
});

test("most opens are gear and supplies; the uniques are rare and the megas ultra rare", () => {
  const legendary = box("legendary");
  const common = legendary.bands.filter((band) => band.name === "Gear" || band.name === "Rare").reduce((sum, band) => sum + band.chance, 0);
  assert.ok(common >= 90, `a legendary box is Gear or Rare ${common}% of the time`);
  const odds = new Map(Boxes._test.mainOdds(legendary).map((row) => [core.ItemDefinition.forId(row.id).getName(), row.chance]));
  assert.ok(odds.get("Tumeken's shadow (uncharged)") < 1 / 50_000, "the shadow is ultra rare");
  assert.ok(odds.get("Twisted bow") < 1 / 100_000);
  assert.ok(odds.get("Ancestral robe top") > 1 / 2_000 && odds.get("Ancestral robe top") < 1 / 100, "an ancestral piece is a rare find");
  const top = Boxes._test.topRewards(legendary);
  assert.equal(top.length, 8);
  assert.equal(core.ItemDefinition.forId(top[0].id).getName(), "Twisted bow");
});

test("opening gives the main reward and the supply bundle, and the reel stops on the main reward", (t) => {
  const p = player(t);
  const epic = box("epic");
  p.getInventory().add(new core.Item(epic.itemId, 2));
  const opened = Boxes._test.openBox(p, epic);
  assert.equal(p.getInventory().getAmount(epic.itemId), 1);
  assert.equal(opened.extras.length, epic.supplyRolls, "a bundle of supplies");
  for (const reward of [opened.main, ...opened.extras]) {
    const noted = core.ItemDefinition.forId(reward.itemId).getNoteId();
    const held = p.getInventory().getAmount(reward.itemId) + (noted > 0 ? p.getInventory().getAmount(noted) : 0);
    assert.ok(held >= reward.amount, `${reward.itemId} x ${reward.amount} given`);
  }
  assert.ok(epic.supplies.some((row) => row.id === opened.extras[0].itemId), "the bundle comes from the supplies");
  const reel = Boxes._test.buildReel(epic, opened.main);
  assert.equal(reel[Boxes._test.REEL_STOP].itemId, opened.main.itemId);
  assert.ok(reel.length > Boxes._test.REEL_STOP + 4);
});

test("monsters drop boxes by level and bosses more often; Treasure Hunter shrinks the chance", (t) => {
  const p = player(t);
  const npc = (level, hitpoints) => ({ getDefinition: () => ({ getCombatLevel: () => level }), getMaxHitpoints: () => hitpoints, getId: () => 1 });
  assert.equal(Boxes._test.bandOf(npc(5, 10)), null);
  assert.equal(Boxes._test.bandOf(npc(30, 30)).chance, 200);
  assert.equal(Boxes._test.bandOf(npc(150, 150)).chance, 110);
  assert.equal(Boxes._test.bandOf(npc(300, 500)).chance, 18, "a boss");
  p.setAttribute("achievements:perks", { "treasure-hunter": 2 });
  const request = { player: p, npc: npc(150, 150), chance: 110 };
  PM.emitCustomEvent("mystery-box:chance", request);
  assert.equal(Math.round(request.chance), Math.round(110 / 1.3));
});

test("opening on the reel: the prize lands when the reel stops, not before, and logging out mid-spin still pays", (t) => {
  const p = player(t);
  t.after(() => core.TaskManager.cancelTasks(p));
  const entry = box("common");
  const inventory = p.getInventory();
  const held = () => inventory.getItems().filter((item) => item && item.getId() > 0 && item.getId() !== entry.itemId).length;
  inventory.adds(entry.itemId, 2);
  PM.emitCustomEvent("mystery-box:open", { player: p, itemId: entry.itemId });
  assert.equal(inventory.getAmount(entry.itemId), 1, "the box is taken at once");
  assert.equal(held(), 0, "nothing shows in the inventory while the reel spins");
  const RollWindow = require("../plugins/interface/rollWindow");
  for (let tick = 0; tick <= RollWindow.SPIN_TICKS + 1; tick++) core.TaskManager.process();
  assert.ok(held() > 0, "the bundle is in the inventory once the reel has stopped");

  const before = held();
  PM.emitCustomEvent("mystery-box:open", { player: p, itemId: entry.itemId });
  assert.equal(held(), before, "the second box's prize waits for its reel too");
  PM.emitPlayerLogout({ player: p, username: p.getUsername() });
  assert.ok(held() > before || inventory.getItems().some((item) => item?.getAmount() > 1), "logging out mid-spin pays before the logout's save");
});
