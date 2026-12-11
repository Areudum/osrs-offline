// Run after `yarn build`: node --test tests/sacrifice.test.cjs
// Sacrifice (custom): what the altar takes and the favour it gives, ranks and boons, and the boons
// that change drops, kills and gathering, live and in the away maths. Real engine, every plugin loaded.
const assert = require("node:assert/strict");
const path = require("node:path");
const { before, after, test } = require("node:test");
require("../dist/Server").Server.installProductionPathResolver();
const { CachePipeline } = require("../dist/game/cache/CachePipeline");
const { PluginManager: PM } = require("../dist/plugins/PluginManager");
const { Player } = require("../dist/game/entity/impl/player/Player");
const { PlayerSession } = require("../dist/net/PlayerSession");
const Favour = require("../plugins/sacrifice/sacrifice/Favour.Sacrifice");
const Hunt = require("../plugins/sacrifice/sacrifice/Hunt.Sacrifice");
const Souls = require("../plugins/sacrifice/sacrifice/Souls.Sacrifice");
const Away = require("../plugins/sacrifice/sacrifice/Away.Sacrifice");
const Gather = require("../plugins/sacrifice/sacrifice/Gather.Sacrifice");
const GhostRaid = require("../plugins/sacrifice/sacrifice/GhostRaid.Sacrifice");
const Interface = require("../plugins/sacrifice/sacrifice/Interface.Sacrifice");
const Gilded = require("../plugins/gilded/Gilded.plugin");
const Idle = require("../plugins/idle/Idle.plugin");

const ITEM = {
  WHIP: 4151, COINS: 995, SHARK: 385, YEW_LOGS: 1515, MAGIC_LOGS: 1513, BRONZE_SWORD: 1277, RUNE_PICKAXE: 1275,
  HYDRA_LEATHER: 22983, DRAGONBONE_NECKLACE: 22111, LOBSTER: 377, SWORDFISH: 371, COAL: 453, MITHRIL_ORE: 447,
};
const VORKATH = 8061;
let core;
before(async () => {
  await CachePipeline.initialize(path.resolve(__dirname, ".."));
  PM.loadFromDirectory(path.resolve(__dirname, "../plugins"));
  core = PM.getCoreApi();
  PM.emitServerStartup({});
});
after(() => PM.emitServerShutdown({}));

let next = 9700;
function player(t, boons = {}, { lifetime = 0, balance = 0 } = {}) {
  const ch = { kind: "test", remoteAddress: "127.0.0.1", isOpen: () => true, send: () => true, close() {}, onData() {}, onError() {}, onClose() {} };
  const p = new Player(new PlayerSession(ch));
  p.setIndex(next++); p.setUsername("sac" + p.getIndex()); p.setRegistered(true); p.setAttribute("bot-skip-persistence", true);
  p.setLocation(new core.Location(3222, 3218, 0));
  p.messages = [];
  p.sendMessage = (line) => p.messages.push(line);
  p.setAttribute("sacrifice:boons", boons);
  p.setAttribute("sacrifice:lifetime", lifetime);
  p.setAttribute("sacrifice:balance", balance);
  t.after(() => p.setRegistered(false));
  return p;
}
/** Hears an event the plugins emit (PM.emitCustomEvent wrapped for the test). */
function listen(t, name, fn) {
  const emit = PM.emitCustomEvent;
  PM.emitCustomEvent = function (event, payload) {
    if (event === name) fn(payload);
    return emit.apply(this, arguments);
  };
  const stop = () => { PM.emitCustomEvent = emit; };
  t.after(stop);
  return stop;
}
const bankAmount = (p, id) => (p.getBanks?.() ?? []).reduce((sum, tab) => sum + (tab?.getAmount?.(id) ?? 0), 0);
const multiplier = (rules, name) => rules.filter((rule) => rule.pattern.test(name)).reduce((m, rule) => m * (rule.multiplier ?? 1), 1);
const value = (id) => core.ItemDefinition.forId(id).getGrandExchangeValue();

test("the altar takes gear and unique drops worth 50k+, nothing else", () => {
  assert.equal(Favour.refusal(ITEM.WHIP), null, "an abyssal whip");
  assert.equal(Favour.refusal(ITEM.HYDRA_LEATHER), null, "a hydra leather (a unique drop)");
  assert.match(Favour.refusal(ITEM.COINS), /coins/);
  assert.ok(Favour.refusal(ITEM.SHARK), "food");
  assert.ok(Favour.refusal(ITEM.YEW_LOGS), "a resource");
  assert.ok(Favour.refusal(ITEM.BRONZE_SWORD), "cheap gear only goes in through Sweep");
  assert.ok(Favour.refusal(50015), "a custom item");
  const noted = core.ItemDefinition.forId(ITEM.WHIP).getNoteId();
  if (noted > 0) assert.equal(Favour.refusal(noted), null, "a noted whip is still a whip");
});

test("favour: 1 per 1,000 coins, +50% on a first offering, Bulk Rites +20% for 10+", (t) => {
  const p = player(t);
  const each = value(ITEM.WHIP) / 1000;
  const first = Favour.favourFor(p, ITEM.WHIP, 1);
  assert.equal(first.first, true);
  assert.equal(first.total, Math.floor(each * 1.5));
  p.getInventory().add(new core.Item(ITEM.WHIP, 1), true);
  const result = Favour.offerFromInventory(p, Favour.inventoryOffer(p));
  assert.equal(result.favour, first.total);
  assert.equal(Favour.balance(p), first.total);
  assert.equal(Favour.lifetime(p), first.total);
  assert.equal(p.getInventory().getAmount(ITEM.WHIP), 0);
  assert.equal(Favour.favourFor(p, ITEM.WHIP, 1).first, false, "logged as offered");
  assert.equal(Favour.favourFor(p, ITEM.WHIP, 10).total, Math.floor(each * 10));
  p.setAttribute("sacrifice:boons", { "bulk-rites": 1 });
  assert.equal(Favour.favourFor(p, ITEM.WHIP, 10).total, Math.floor(each * 10 * 1.2));
  assert.equal(Favour.favourFor(p, ITEM.WHIP, 9).bulked, false);
});

test("ranks come from lifetime favour; 5, 10, 15 and 20 are announced", (t) => {
  assert.equal(Favour.rankFor(0), 1);
  assert.equal(Favour.rankFor(25_000), 5);
  assert.equal(Favour.rankFor(149_999), 9);
  assert.equal(Favour.rankFor(150_000), 10);
  assert.equal(Favour.rankFor(500_000), 15);
  assert.equal(Favour.rankFor(1_200_000), 20);
  const p = player(t);
  const heard = [];
  const stop = listen(t, "sacrifice:rank", ({ player: who, rank }) => who === p && heard.push(rank));
  Favour.earn(p, 160_000);
  assert.deepEqual(heard, [5, 10]);
  Favour.earn(p, 1);
  assert.deepEqual(heard, [5, 10], "once each");
  stop();
});

test("boons: groups open by rank, buying spends the balance only, one refund a week", (t) => {
  const p = player(t, {}, { lifetime: 30_000, balance: 100_000 });
  assert.match(Favour.buy(p, "patron-boss"), /rank 10/);
  assert.equal(Favour.buy(p, "tier-up"), null);
  assert.equal(Favour.level(p, "tier-up"), 1);
  assert.equal(Favour.balance(p), 70_000);
  assert.equal(Favour.lifetime(p), 30_000, "spending never lowers the rank");
  assert.equal(Favour.buy(p, "tier-up"), null, "level 2 costs 60k");
  assert.match(Favour.buy(p, "tier-up"), /100,000 favour; you have 10,000/);
});

test("boons: refund once a week for all its favour", (t) => {
  const p = player(t, {}, { lifetime: 30_000, balance: 200_000 });
  assert.equal(Favour.buy(p, "tier-up"), null);
  assert.equal(Favour.buy(p, "tier-up"), null);
  assert.equal(Favour.balance(p), 110_000);
  assert.equal(Favour.refund(p, "tier-up"), null);
  assert.equal(Favour.balance(p), 200_000);
  assert.equal(Favour.level(p, "tier-up"), 0);
  assert.equal(Favour.buy(p, "sweep"), null);
  assert.match(Favour.refund(p, "sweep"), /again in/);
});

test("Echo Gate is free at rank 15; Second Patron needs Patron Boss", (t) => {
  const p = player(t, {}, { lifetime: 1_200_000, balance: 2_000_000 });
  assert.equal(Favour.level(p, "echo-gate"), 1);
  assert.match(Favour.buy(p, "second-patron"), /Patron Boss first/);
});

test("auto-offer list: 5 slots, +10 a level of Bigger Altar, altar items only", (t) => {
  const p = player(t);
  assert.equal(Favour.autoOfferSlots(p), 5);
  p.setAttribute("sacrifice:boons", { "bigger-altar": 2 });
  assert.equal(Favour.autoOfferSlots(p), 25);
  assert.equal(Favour.toggleAutoOffer(p, ITEM.WHIP), null);
  assert.deepEqual(Favour.autoOfferList(p), [ITEM.WHIP]);
  assert.ok(Favour.toggleAutoOffer(p, ITEM.SHARK));
  assert.equal(Favour.toggleAutoOffer(p, ITEM.WHIP), null);
  assert.deepEqual(Favour.autoOfferList(p), []);
});

test("Sweep takes cheap worn gear, never tools, food or what the log still needs", (t) => {
  const p = player(t);
  assert.equal(Favour.sweepable(p, ITEM.BRONZE_SWORD), true);
  assert.equal(Favour.sweepable(p, ITEM.RUNE_PICKAXE), false, "a tool");
  assert.equal(Favour.sweepable(p, ITEM.SHARK), false);
  assert.equal(Favour.sweepable(p, ITEM.WHIP), false, "worth more than 5k");
  // A log item worth under 5k: not swept until its slot is filled.
  const logged = [1037, 6180, 6181, 6182, 6183].find((id) => { const r = { itemId: id, logged: false }; PM.emitCustomEvent("collection-log:is-item", r); return r.logged && Favour.isGear(id); });
  if (logged) assert.equal(Favour.sweepable(p, logged), false);
});

test("the tray burns swept items after a day, and you can take one back", (t) => {
  const p = player(t);
  Favour.addToTray(p, [{ id: ITEM.BRONZE_SWORD, amount: 3 }], Date.now() - 25 * 3_600_000);
  Favour.addToTray(p, [{ id: 1291, amount: 1 }]);
  assert.equal(Favour.tray(p).length, 2);
  Favour.burnTray(p);
  assert.equal(Favour.tray(p).length, 1);
  assert.equal(Favour.offeredCount(p, ITEM.BRONZE_SWORD), 3);
  assert.equal(Favour.takeFromTray(p, 0), null);
  assert.equal(bankAmount(p, 1291), 1);
  assert.equal(Favour.tray(p).length, 0);
});

test("Patron Boss, Hot Streak and Golden Hour feed the drop rules, tagged for the cap", (t) => {
  const p = player(t, { "patron-boss": 1, "hot-streak": 1, "golden-hour": 1 }, { lifetime: 600_000 });
  assert.equal(Hunt.setPatron(p, 0, "Vorkath"), null);
  const vorkath = { player: p, npc: null, npcId: VORKATH, source: "Vorkath", rules: [] };
  PM.emitCustomEvent("npc-drops:chance", vorkath);
  const tagged = vorkath.rules.filter((rule) => rule.bonus === "Sacrifice");
  assert.equal(tagged.length, 1);
  assert.ok(Math.abs(tagged[0].multiplier - 1.75) < 1e-9 || tagged[0].multiplier <= 1.5 + 1e-9, `patron + golden (capped): ${tagged[0].multiplier}`);
  assert.ok(Math.abs(Hunt.dropBonus(p, "Vorkath").total - 0.75) < 1e-9);
  assert.ok(Math.abs(Hunt.dropBonus(p, "Vorkath", { live: false }).total - 0.25) < 1e-9, "no Golden Hour away");
  assert.equal(Hunt.hotStreakBonus(99), 0);
  assert.equal(Hunt.hotStreakBonus(250), 0.04);
  assert.equal(Hunt.hotStreakBonus(5000), 0.2);
  assert.ok(Math.abs(Hunt.hotStreakAverage(200) - 0.01) < 1e-9, "100 kills at 0, 100 at 2%");
  // Switching patron costs 5M coins.
  assert.match(Hunt.setPatron(p, 0, "Zulrah"), /5,000,000 coins/);
});

test("patron bosses take 25% harder hits", (t) => {
  const p = player(t, { "patron-boss": 1 }, { lifetime: 200_000 });
  Hunt.setPatron(p, 0, "Vorkath");
  const target = { isNpc: () => true, getCurrentDefinition: () => ({ getName: () => "Vorkath" }) };
  const event = { attacker: p, target, damage: 40 };
  PM.emitCustomEvent("combat:hit-rolled", event);
  assert.equal(event.damage, 50);
});

test("Pity: 2x past a unique's rate, its chance doubles until it drops", (t) => {
  const p = player(t, { pity: 1 }, { lifetime: 200_000 });
  const uniques = Hunt.uniquesOf(VORKATH);
  const necklace = uniques.find((unique) => unique.itemId === ITEM.DRAGONBONE_NECKLACE);
  assert.ok(necklace, `Vorkath's uniques: ${uniques.map((u) => u.name).join(", ")}`);
  assert.equal(necklace.outOf, 1000);
  Hunt.countPity(p, VORKATH, new Set(), 1999);
  let rules = Hunt._test.pityRules(p, VORKATH);
  assert.equal(multiplier(rules, necklace.name), 1);
  Hunt.countPity(p, VORKATH, new Set(), 1);
  rules = Hunt._test.pityRules(p, VORKATH);
  assert.equal(multiplier(rules, necklace.name), 2);
  Hunt.countPity(p, VORKATH, new Set([ITEM.DRAGONBONE_NECKLACE]));
  assert.equal(multiplier(Hunt._test.pityRules(p, VORKATH), necklace.name), 1, "reset once it drops");
});

test("Soul Harvest: boss kills give souls; the shop prices uniques at 3x their rate", (t) => {
  const p = player(t, { "soul-harvest": 1 }, { lifetime: 1_200_000 });
  assert.equal(Souls.isBoss(VORKATH), true);
  assert.equal(Souls.harvest(p, VORKATH, "Vorkath", 3000), 3000);
  const necklace = Souls.shopOf(VORKATH).find((row) => row.itemId === ITEM.DRAGONBONE_NECKLACE);
  assert.equal(necklace.price, 3000);
  assert.equal(Souls.buy(p, "Vorkath", ITEM.DRAGONBONE_NECKLACE), null);
  assert.equal(bankAmount(p, ITEM.DRAGONBONE_NECKLACE), 1);
  assert.equal(Souls.souls(p).Vorkath.count, 0);
  assert.equal(Souls.harvest(p, 3010, "Guard", 5), 0, "not a boss");
});

test("Twin Kill: a share of idle kills counts twice", () => {
  let i = 0;
  const random = () => ((i++ * 0.37) % 1);
  const twins = Hunt.twinsOf(10_000, 0.15, Math.random);
  assert.ok(twins > 1300 && twins < 1700, String(twins));
  assert.equal(Hunt.twinsOf(100, 0, random), 0);
});

test("away run: auto-offered drops go to the altar and the recap says so; Hoard flips its coin", (t) => {
  const p = player(t, { hoard: 1, "twin-kill": 3 }, { lifetime: 600_000 });
  Favour.toggleAutoOffer(p, ITEM.WHIP);
  const killed = { 415: 10 };
  const run = { player: p, killed: { ...killed }, kills: 10 };
  PM.emitCustomEvent("idle:away-kills", run);
  assert.ok(run.kills >= 10);
  const loot = new Map([[ITEM.WHIP, 2], [ITEM.HYDRA_LEATHER, 1], [ITEM.SHARK, 5]]);
  PM.emitCustomEvent("idle:away-loot", { player: p, loot, scale: 1 });
  assert.equal(loot.has(ITEM.WHIP), false, "auto-offered");
  assert.ok(Favour.balance(p) > 0);
  const result = { extras: [] };
  PM.emitCustomEvent("idle:paid-out", { player: p, minutes: 60, result });
  assert.ok(result.extras.some((line) => line.startsWith("Favour: +")), result.extras.join(" | "));
  assert.equal(result.hoard.itemId, ITEM.HYDRA_LEATHER, "the most valuable drop left");
  assert.equal(Math.floor(loot.get(ITEM.HYDRA_LEATHER)), result.hoard.won ? 2 : 1);
});

test("away gathering: Tier Up moves a share to the next tier; Lucky Nests adds nests", (t) => {
  const p = player(t, { "tier-up": 3, "lucky-nests": 1 }, { lifetime: 30_000 });
  const rate = { skill: "Woodcutting", xp: 1000, items: [[ITEM.YEW_LOGS, 100]] };
  PM.emitCustomEvent("idle:away-gather-rate", { player: p, rate });
  const amount = (id) => rate.items.filter(([item]) => item === id).reduce((sum, [, n]) => sum + n, 0);
  assert.ok(Math.abs(amount(ITEM.YEW_LOGS) - 90) < 1e-9);
  assert.ok(Math.abs(amount(ITEM.MAGIC_LOGS) - 10) < 1e-9);
  assert.ok(amount(5073) > 0, "bird nests");
  assert.equal(rate.xp, 1000, "XP for what was gathered");
  assert.equal(Gather.nextTier(ITEM.LOBSTER), ITEM.SWORDFISH);
  assert.equal(Gather.nextTier(ITEM.COAL), ITEM.MITHRIL_ORE);
});

test("the away payout asks Sacrifice at the drop roll (Twin Kill adds loot rolls)", (t) => {
  const p = player(t, { "twin-kill": 3 }, { lifetime: 600_000 });
  let asked = null;
  listen(t, "idle:away-loot", (event) => { if (event.player === p) asked = { ...event }; });
  const task = { logoutAt: Date.now() - 2 * 3_600_000, span: 3_600_000, kills: 100, killed: { 415: 100 }, xp: { Attack: 1000 }, items: {}, activity: "fighting" };
  const flag = process.env.IDLE_WORLD;
  process.env.IDLE_WORLD = "1";
  let result;
  try {
    result = Idle._test.payOut(p, task);
  } finally {
    if (flag === undefined) delete process.env.IDLE_WORLD; else process.env.IDLE_WORLD = flag;
  }
  assert.ok(result, "paid out");
  assert.ok(asked, "idle:away-loot asked");
  assert.ok(result.kills >= 100);
});

test("Gilded: gear drops have a gold version with the base's stats, worth 10x favour", (t) => {
  const gilded = Gilded.gildedOf(ITEM.WHIP);
  assert.ok(gilded >= 60000, String(gilded));
  assert.equal(Gilded.baseOf(gilded), ITEM.WHIP);
  const definition = core.ItemDefinition.forId(gilded);
  assert.match(definition.getName(), /^Gilded abyssal whip$/i);
  assert.deepEqual([...definition.getBonuses()], [...core.ItemDefinition.forId(ITEM.WHIP).getBonuses()]);
  const p = player(t);
  assert.equal(Favour.refusal(gilded), null);
  assert.equal(Favour.favourFor(p, gilded, 1).total, Math.floor((value(ITEM.WHIP) / 1000) * 10 * 1.5));
  // The live roll gilds a drop 1 in 200.
  p.setAttribute("sacrifice:boons", { "gilded-drops": 1 });
  const random = Math.random;
  Math.random = () => 0;
  try {
    const drops = [{ itemId: ITEM.WHIP, amount: 1 }];
    Hunt._test.gild(p, drops, null);
    assert.equal(drops[0].itemId, gilded);
  } finally {
    Math.random = random;
  }
});

test("Ghost Raid: once a day, a real raid chest roll for an unlocked raid", (t) => {
  const p = player(t, { "ghost-raid": 1 }, { lifetime: 1_200_000 });
  assert.equal(GhostRaid.ready(p), true);
  const tob = GhostRaid._test.rollTheatre(p);
  assert.ok(tob.loot.length > 0);
  const toa = GhostRaid._test.rollTombs(p);
  assert.ok(toa.loot.length > 0);
  const cox = GhostRaid._test.rollChambers();
  assert.ok(cox.loot.length > 0);
  assert.match(GhostRaid.run(p, "tob"), /unlocked/, "no Theatre clear yet");
  p.setAttribute("tob:completions", 1);
  assert.equal(GhostRaid.run(p, "tob"), null);
  assert.equal(GhostRaid.ready(p), false);
  const status = { player: p };
  PM.emitCustomEvent("sacrifice:hub-status", status);
  assert.equal(status.name, undefined, "not ready again today");
});

test("the window draws every tab", (t) => {
  const p = player(t, { "soul-harvest": 1, "patron-boss": 1 }, { lifetime: 1_200_000, balance: 10_000 });
  Souls.harvest(p, VORKATH, "Vorkath", 10);
  for (let tab = 0; tab < 5; tab++) Interface.open(p, tab);
  const st = Interface._test.stateOf(p);
  st.tab = 4;
  Interface.open(p, 4);
  Interface._test.clickRow(p, 0, "Shop");
  assert.equal(st.boss, "Vorkath");
  Interface.open(p, 1);
  for (let page = 0; page < 5; page++) Interface._test.boonRows(p, page);
  assert.ok(Interface._test.bossNames().includes("Vorkath"));
});

test("the query API answers for other plugins", (t) => {
  const p = player(t, { "twin-kill": 2 }, { lifetime: 600_000, balance: 5 });
  const request = { player: p, npc: "Vorkath" };
  PM.emitCustomEvent("sacrifice:query", request);
  assert.equal(request.rank, 16);
  assert.ok(Math.abs(request.killMultiplier - 1.1) < 1e-9);
  assert.equal(request.killSpeed, 1);
  assert.deepEqual(request.boons, { "twin-kill": 2, "echo-gate": 1 });
});

test("away recap row for Hoard", () => {
  const Recap = require("../plugins/idle/Recap.Idle");
  const data = Recap.toData({ made: new Map(), used: new Map(), levels: [], hoard: { itemId: 22983, won: true, name: "Hydra leather" } });
  assert.equal(data.hoard.won, true);
  void Away;
});
