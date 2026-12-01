// Run after `yarn build`: node --test tests/achievement-shop.test.cjs
// Achievements pay no coins now: tokens by the hours a tier takes, a mystery box of the tier, and
// points (counted from the done list) for the achievement shop's perks and items; a completed tier
// raises the drop rate. Real engine.
const assert = require("node:assert/strict");
const path = require("node:path");
const { before, after, test } = require("node:test");
require("../dist/Server").Server.installProductionPathResolver();
const { CachePipeline } = require("../dist/game/cache/CachePipeline");
const { PluginManager: PM } = require("../dist/plugins/PluginManager");
const { Player } = require("../dist/game/entity/impl/player/Player");
const { PlayerSession } = require("../dist/net/PlayerSession");
const Tracker = require("../plugins/achievements/achievements/Tracker.Achievements");
const Shop = require("../plugins/achievements/achievements/Shop.Achievements");

let core;
before(async () => {
  await CachePipeline.initialize(path.resolve(__dirname, ".."));
  PM.loadFromDirectory(path.resolve(__dirname, "../plugins"));
  core = PM.getCoreApi();
  PM.emitServerStartup({});
});
after(() => PM.emitServerShutdown({}));

let next = 9900;
function player(t) {
  const ch = { kind: "test", remoteAddress: "127.0.0.1", isOpen: () => true, send: () => true, close() {}, onData() {}, onError() {}, onClose() {} };
  const p = new Player(new PlayerSession(ch));
  p.setIndex(next++); p.setUsername("as" + p.getIndex()); p.setRegistered(true); p.setAttribute("bot-skip-persistence", true);
  p.setLocation(new core.Location(4383, 5019, 0));
  t.after(() => p.setRegistered(false));
  return p;
}
const tierKeys = (tier) => Tracker.ALL.filter((entry) => entry.tier === tier).map((entry) => entry.key);
const perkCard = (key) => Shop.CARDS.find((card) => card.perk?.key === key);
const itemCard = (id) => Shop.CARDS.find((card) => card.item?.id === id);

test("achievements pay no coins: a mystery box of their tier, tokens by kind, and points", () => {
  for (const entry of Tracker.ALL) {
    const rewards = Tracker.rewardsOf(entry);
    assert.ok(!rewards.some(([id]) => id === 995), `${entry.name} pays no coins`);
    assert.ok(rewards.some(([id]) => id >= 51001 && id <= 51005), `${entry.name} pays a mystery box`);
  }
  const corp = Tracker.ALL.find((entry) => entry.name.includes("Corporeal Beast") && entry.tier === 5);
  assert.deepEqual(Tracker.tokensOf(corp), [50014, 180_000], "Grandmaster boss: 20 hours of boss tokens");
  const kills = Tracker.ALL.find((entry) => entry.goal.type === "npc-kills" && entry.tier === 2);
  assert.deepEqual(Tracker.tokensOf(kills), [50015, 28_000], "Adept PvM: an hour of slayer");
  assert.equal(Tracker.pointsOf(corp), 160);
});

test("points come from the done list (achievements done before the shop count) and buy perks and items", (t) => {
  const p = player(t);
  p.setAttribute("achievements:done", tierKeys(2).slice(0, 10)); // ten Adept: 200 points
  assert.equal(Shop.points(p), 200);
  assert.match(Shop.buy(p, perkCard("treasure-hunter")), /Treasure Hunter is now level 1/);
  assert.equal(Shop.points(p), 50);
  assert.equal(Shop.levelOf(p, perkCard("treasure-hunter").perk), 1);
  assert.match(Shop.buy(p, perkCard("treasure-hunter")), /costs 300 progress points; you have 50/);
  assert.match(Shop.buy(p, itemCard(51002)), /costs 60 progress points; you have 50/);
  assert.match(Shop.buy(p, itemCard(51001)), /You buy a Common mystery box/);
  assert.equal(p.getInventory().getAmount(51001), 1);
  assert.equal(Shop.points(p), 30);
});

test("perks work through their hooks: tokens, loot keys and double drops", (t) => {
  const p = player(t);
  p.setAttribute("achievements:perks", { "token-surge": 2, "key-finder": 3, "double-drop": 3 });
  for (const kind of ["boss", "pvm", "skilling"]) {
    const request = { player: p, kind, multiplier: 1 };
    PM.emitCustomEvent("rewards:token-multiplier", request);
    assert.ok(request.multiplier >= 1.1 - 1e-9, `${kind}: ${request.multiplier}`);
  }
  const key = { player: p, tier: 1, chance: 130 };
  PM.emitCustomEvent("loot-chest:key-chance", key);
  assert.ok(key.chance <= 100 + 1e-6, `key chance ${key.chance}`);
  const random = Math.random;
  Math.random = () => 0; // the 3% double drop happens
  try {
    const event = { player: p, drops: [{ itemId: 526, amount: 1 }], handled: false };
    PM.emitCustomEvent("npc-drops:generated", event);
    assert.equal(event.drops.length, 2);
  } finally {
    Math.random = random;
  }
});

test("a completed tier raises the drop rate for good", (t) => {
  const p = player(t);
  assert.equal(Shop.tierDropRate(p), 0);
  p.setAttribute("achievements:done", [...tierKeys(0), ...tierKeys(1)]);
  assert.equal(Shop.tierDropRate(p), 2);
  const request = { player: p, npc: null, rules: [] };
  PM.emitCustomEvent("npc-drops:chance", request);
  assert.ok(request.rules.some((rule) => Math.abs(rule.multiplier - 1.02) < 1e-9));
});

test("the progress window shows achievements, feats, tasks and the shop on one currency", (t) => {
  const Progress = require("../plugins/achievements/achievements/Progress.Achievements");
  const Points = require("../plugins/achievements/achievements/Points.Achievements");
  const p = player(t);
  p.setAttribute("achievements:done", tierKeys(0).slice(0, 2)); // two Starter: 10 points
  p.setAttribute("feats:done", ["slayer:0"]); // a Bronze feat step: 25
  PM.emitCustomEvent("task-board:task-done", { player: p, period: "daily", kind: "skilling" }); // 10
  assert.equal(Points.earned(p), 45);
  assert.deepEqual(Points.breakdown(p), { achievements: 10, feats: 25, tasks: 10, talents: 0, prestige: 0 });
  assert.equal(Shop.points(p), 45);
  assert.equal(Progress.achievementRows(p).length, Tracker.DATA.tiers.length);
  assert.equal(Progress.achievementRows(p)[0].have, 2);
  assert.ok(Progress.featRows(p).length > 0);
  assert.equal(Progress.taskRows(p).length, 6);
  const shop = Progress.shopRows(p);
  assert.match(shop[0].name, /^45 progress points/);
  assert.equal(shop.length, 1 + Shop.SHOP.perks.length);
});

test("old AFK points become skilling tokens at 10 to 1", (t) => {
  const Tokens = require("../plugins/rewards/rewards/Tokens.Rewards");
  const p = player(t);
  p.setAttribute("rewards:afk-points", 12_345);
  Tokens.convertAfkPoints(p);
  assert.equal(Tokens.balance(p, "skilling"), 1235);
  assert.equal(Number(p.getAttribute("rewards:afk-points")), 0);
});
