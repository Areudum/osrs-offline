// Run after `yarn build`: node --test tests/sacrifice.test.cjs
// Sacrifice (custom): what the altar takes and the favour it gives, ranks and boons, and the boons
// that change drops, kills and gathering, live and in the away maths. Real engine, every plugin loaded.
const assert = require("node:assert/strict");
const path = require("node:path");
const { before, after, test } = require("node:test");
const { partOf, press } = require("./helpers/kit-window.cjs");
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
const GhostScene = require("../plugins/sacrifice/sacrifice/GhostScene.Sacrifice");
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

test("Patron Boss and Hot Streak feed the drop rules, tagged for the cap", (t) => {
  const p = player(t, { "patron-boss": 1, "hot-streak": 1 }, { lifetime: 600_000 });
  assert.equal(Hunt.setPatron(p, 0, "Vorkath"), null);
  const vorkath = { player: p, npc: null, npcId: VORKATH, source: "Vorkath", rules: [] };
  PM.emitCustomEvent("npc-drops:chance", vorkath);
  const tagged = vorkath.rules.filter((rule) => rule.bonus === "Sacrifice");
  assert.equal(tagged.length, 1);
  assert.ok(Math.abs(tagged[0].multiplier - 1.25) < 1e-9, `patron: ${tagged[0].multiplier}`);
  assert.ok(Math.abs(Hunt.dropBonus(p, "Vorkath").total - 0.25) < 1e-9);
  assert.equal(Hunt.dropBonus(p, "Vorkath").golden, undefined, "Golden Hour is gone");
  assert.equal(Hunt.hotStreakBonus(99), 0);
  assert.equal(Hunt.hotStreakBonus(250), 0.04);
  assert.equal(Hunt.hotStreakBonus(5000), 0.2);
  assert.ok(Math.abs(Hunt.hotStreakAverage(200) - 0.01) < 1e-9, "100 kills at 0, 100 at 2%");
  // Switching costs more for a harder boss.
  assert.match(Hunt.setPatron(p, 0, "Obor"), /3,000,000 coins/);
  assert.match(Hunt.setPatron(p, 0, "Zulrah"), /6,000,000 coins/);
  assert.match(Hunt.setPatron(p, 0, "Nex"), /12,000,000 coins/);
});

test("Golden Hour is retired: its favour comes back once at login, and Bounty Hunter takes its place", (t) => {
  const p = player(t, { "golden-hour": 1, "hot-streak": 1 }, { lifetime: 600_000 });
  const before = Favour.balance(p);
  assert.equal(Favour.refundRetired(p), 400_000);
  assert.equal(Favour.balance(p), before + 400_000);
  assert.equal(Favour.level(p, "golden-hour"), 0);
  assert.equal(Favour.level(p, "hot-streak"), 1, "other boons stay");
  assert.equal(Favour.refundRetired(p), 0, "only once");
  assert.equal(Favour.boon("golden-hour"), null);
  const hunter = Favour.boon("bounty-hunter");
  assert.equal(hunter.rank, 15);
  assert.equal(hunter.costs[0], 400_000);
  assert.match(p.messages.join("\n"), /Golden Hour has left the altar/);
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
  // The Idle World's plugins (relics) aren't loaded here, so no fight maths: the run pays what it
  // measured, without FightSupplies.IdleWorld.js's food and prayer.
  const SlayerAway = require("../plugins/idleworld/SlayerAway.IdleWorld");
  const estimate = SlayerAway.estimate;
  SlayerAway.estimate = () => ({ killsPerHour: 0 });
  let result;
  try {
    result = Idle._test.payOut(p, task);
  } finally {
    SlayerAway.estimate = estimate;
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
  t.after(() => endTrip(p));
  assert.equal(GhostRaid.ready(p), true);
  const tob = GhostRaid._test.rollTheatre(p);
  assert.ok(tob.loot.length > 0);
  p.setAttribute("toa:loot", [{ id: ITEM.COAL, amount: 3 }]);
  const toa = GhostRaid._test.rollTombs(p);
  assert.ok(toa.loot.length > 0);
  assert.deepEqual(p.getAttribute("toa:loot"), [{ id: ITEM.COAL, amount: 3 }], "a real raid's loot stays in the Tombs' chest");
  p.setAttribute("toa:loot", null);
  const cox = GhostRaid._test.rollChambers();
  assert.ok(cox.loot.length > 0);
  assert.match(GhostRaid.run(p, "tob"), /unlocked/, "no Theatre clear yet");
  p.setAttribute("tob:completions", 1);
  assert.equal(GhostRaid.run(p, "tob"), null);
  assert.equal(GhostRaid.ready(p), false, "spent for today");
  const chest = GhostScene.pendingOf(p);
  assert.equal(chest.raid, "tob");
  assert.ok(chest.loot.length > 0, "the chest is rolled as the trip starts and kept on the player");
  const status = { player: p };
  PM.emitCustomEvent("sacrifice:hub-status", status);
  assert.equal(status.name, "Ghost Raid chest", "the hub offers the waiting chest, not another raid");
});

const Scene = () => GhostScene._test;
const trip = (p) => Scene().scenes.get(p);
function endTrip(p) {
  const scene = trip(p);
  if (scene) Scene().abort(scene, false);
  p.setAttribute(GhostScene.PENDING_ATTRIBUTE, null);
}
function steps(p, count) {
  for (let i = 0; i < count && trip(p); i++) Scene().step(trip(p));
}
function clickObject(p, object) {
  const event = { player: p, object, objectId: object.getId(), clickType: 1, location: object.getLocation() };
  PM.emitObjectInteraction(event);
  return event.handled === true;
}
const SCYTHE = 22486;
const COW_RUN = { kind: "combat", name: "Cow", npcId: 2790, anchor: { x: 3222, y: 3218, z: 0 } };

test("Ghost Raid rooms: you and the ghosts land and stand on open floor", () => {
  core.RegionManager.init();
  for (const [key, stage] of Object.entries(GhostScene.STAGES)) {
    const area = stage.createArea({});
    try {
      const tiles = [stage.arrive(area), ...stage.ghostSpots(area)];
      if (!(area instanceof core.TemplatedInstanceArea)) for (const tile of tiles) core.RegionManager.loadMapFiles(tile.getX(), tile.getY());
      let walls = 0;
      for (let dx = -12; dx <= 12; dx++) {
        for (let dy = -12; dy <= 12; dy++) walls += core.RegionManager.blocked(new core.Location(tiles[0].getX() + dx, tiles[0].getY() + dy, 0), area) ? 1 : 0;
      }
      assert.ok(walls > 0, `${key}: the room's map is loaded`);
      for (const tile of tiles) {
        assert.equal(core.RegionManager.blocked(tile, area), false, `${key}: ${tile.getX()},${tile.getY()}`);
      }
    } finally {
      area.destroy();
    }
  }
});

test("Ghost Raid trip: into Verzik's vault with four ghosts, the real chest and loot window, then back and the autopilot resumes", (t) => {
  const p = player(t, { "ghost-raid": 1 }, { lifetime: 1_200_000 });
  t.after(() => endTrip(p));
  p.setAttribute("autopilot:resume", COW_RUN);
  const resumed = [];
  listen(t, "autopilot:resume", (event) => resumed.push(event.run));
  const done = [];
  listen(t, "sacrifice:ghost-raid-done", (event) => done.push(event));
  GhostScene.savePending(p, { raid: "tob", name: "Theatre of Blood", loot: [{ id: SCYTHE, amount: 1 }], unique: SCYTHE });
  assert.equal(GhostScene.begin(p), null);
  assert.equal(trip(p).phase, "leaving", "a short teleport first");
  steps(p, 3);
  const scene = trip(p);
  assert.equal(scene.phase, "room");
  assert.ok(p.getArea() instanceof core.PrivateArea, "a private copy of the vault");
  assert.deepEqual([p.getLocation().getX(), p.getLocation().getY()], [3237, 4307], "at the vault's entrance");
  assert.equal(scene.ghosts.length, 4, "four ghosts");
  for (const { bot } of scene.ghosts) {
    assert.match(bot.getUsername(), /^Ghost of /);
    assert.doesNotMatch(bot.getUsername(), /Verzik/, "not named after the raid's own boss");
  }
  const worn = scene.ghosts.flatMap(({ bot }) => bot.getEquipment().getItems().filter(Boolean).map((item) => item.getId()));
  for (const id of [core.ItemIdentifiers.TWISTED_BOW, core.ItemIdentifiers.TORVA_PLATEBODY, core.ItemIdentifiers.ANCESTRAL_HAT]) {
    assert.ok(worn.includes(id), `a ghost wears ${id}`);
  }
  assert.equal(scene.chests.length, 5, "the five monumental chests");
  assert.equal(clickObject(p, scene.chests[1]), true);
  assert.match(p.messages.at(-1), /isn't your chest/);
  assert.equal(GhostScene.pendingOf(p).opened, false);
  assert.equal(clickObject(p, scene.chests[0]), true, "your chest opens");
  assert.equal(scene.chests[0].getId(), 41746, "the opened chest with a unique");
  assert.deepEqual(p.getAttribute("tob:loot").map((e) => [e.id, e.amount]), [[SCYTHE, 1]], "the Theatre's own loot window has it");
  assert.equal(GhostScene.pendingOf(p).opened, true);
  // Taking it all from the loot window (as Take-all does): the ghosts wave and fade, then the trip back.
  require("../plugins/minigames/tob/Rewards.TheatreOfBlood").setLoot(p, []);
  steps(p, 1);
  assert.equal(trip(p).phase, "farewell");
  const ghosts = scene.ghosts.map(({ bot }) => bot);
  steps(p, 3);
  assert.equal(trip(p).phase, "returning");
  assert.equal(scene.ghosts.length, 0);
  const queue = core.World.getAddPlayerQueue?.() ?? PM.getCoreApi().World.getAddPlayerQueue();
  for (const bot of ghosts) assert.ok(!queue.includes(bot), "the ghosts are gone");
  steps(p, 3);
  assert.equal(trip(p), undefined, "the trip is over");
  assert.deepEqual([p.getLocation().getX(), p.getLocation().getY()], [3222, 3218], "back where you were");
  assert.ok(!(p.getArea() instanceof core.PrivateArea));
  assert.equal(GhostScene.pendingOf(p), null);
  assert.deepEqual(resumed, [COW_RUN], "the autopilot picks its run back up");
  assert.equal(done.length, 1);
  assert.equal(done[0].unique, SCYTHE);
});

test("Ghost Raid trip: the Olm's chamber and the ancient chest; what's left when the window closes goes to the bank", (t) => {
  const p = player(t, { "ghost-raid": 1 }, { lifetime: 1_200_000 });
  t.after(() => endTrip(p));
  GhostScene.savePending(p, { raid: "cox", name: "Chambers of Xeric", loot: [{ id: ITEM.COAL, amount: 77 }], unique: null });
  assert.equal(GhostScene.begin(p), null);
  steps(p, 3);
  const scene = trip(p);
  assert.ok(p.getArea() instanceof core.TemplatedInstanceArea, "the Olm's chamber copied from the raid map");
  const chest = scene.chests[0];
  assert.equal(chest.getId(), 30028, "the ancient chest");
  const ids = (x, y) => scene.area.getTemplateObjects(Scene().coxTile(scene.area, x, y)).map((object) => object.getId());
  assert.ok(!ids(3233, 5751).includes(30027), "in place of the chest crystal");
  assert.ok(!ids(3232, 5749).includes(30018), "the exit crystal is gone");
  assert.equal(clickObject(p, chest), true);
  const cox = require("../plugins/minigames/cox/Rewards.ChambersOfXeric");
  assert.equal(cox.rewardHolder(p), scene.holder, "the chest's interface reads the ghost chest");
  assert.deepEqual(scene.holder.rewards.get(p.getUsername()).map((e) => [e.id, e.amount]), [[ITEM.COAL, 77]]);
  const before = bankAmount(p, ITEM.COAL);
  p.getPacketSender().sendInterfaceRemoval?.();
  steps(p, 5 + 4 + 3);
  assert.equal(trip(p), undefined);
  assert.equal(bankAmount(p, ITEM.COAL) - before, 77, "the rest went to the bank");
  assert.equal(cox.rewardHolder(p), null);
});

test("Ghost Raid trip: a crash mid-trip leaves the chest (what's left of it) to open again", (t) => {
  const p = player(t, { "ghost-raid": 1 }, { lifetime: 1_200_000 });
  t.after(() => endTrip(p));
  p.setAttribute("autopilot:resume", COW_RUN);
  const loot = [{ id: ITEM.COAL, amount: 10 }, { id: ITEM.MITHRIL_ORE, amount: 5 }];
  GhostScene.savePending(p, { raid: "toa", name: "Tombs of Amascut", loot, unique: null });
  p.setAttribute("toa:loot", [{ id: ITEM.LOBSTER, amount: 2 }]);
  const lobsters = bankAmount(p, ITEM.LOBSTER);
  assert.equal(GhostScene.begin(p), null);
  steps(p, 3);
  const scene = trip(p);
  assert.deepEqual([p.getLocation().getX(), p.getLocation().getY()], [3680, 5170], "the burial chamber's corridor");
  const Rewards = require("../plugins/minigames/toa/Rewards.TombsOfAmascut");
  const Loot = require("../plugins/minigames/toa/Loot.TombsOfAmascut");
  const mine = new core.GameObject(Rewards.SLOT_CHESTS[0][0], new core.Location(3680, 5143, 0), 10, 0, scene.area);
  assert.equal(clickObject(p, mine), true);
  assert.equal(bankAmount(p, ITEM.LOBSTER) - lobsters, 2, "a real raid's unclaimed loot was banked first");
  assert.deepEqual(Loot.lootOf(p).map((e) => e.id), [ITEM.COAL, ITEM.MITHRIL_ORE], "the Tombs' own loot window has it");
  Loot.setLoot(p, [{ id: ITEM.MITHRIL_ORE, amount: 5 }]); // took the coal
  steps(p, 1);
  Scene().loggedOut({ player: p });
  assert.equal(trip(p), undefined);
  assert.deepEqual(Loot.lootOf(p), [], "not left twice in the Tombs' chest");
  const kept = GhostScene.pendingOf(p);
  assert.deepEqual(kept.loot, [{ id: ITEM.MITHRIL_ORE, amount: 5 }], "what was left is kept");
  assert.deepEqual([p.getLocation().getX(), p.getLocation().getY()], [3222, 3218], "saved where you were");
  // The next login.
  p.setAttribute("autopilot:resume", null);
  Scene().loggedIn({ player: p });
  assert.match(p.messages.at(-1), /chest is still waiting/);
  assert.deepEqual(p.getAttribute("autopilot:resume"), COW_RUN, "the autopilot resumes where you were");
  const status = { player: p };
  PM.emitCustomEvent("sacrifice:hub-status", status);
  assert.equal(status.name, "Ghost Raid chest");
  PM.emitCustomEvent(status.event, { player: p });
  assert.equal(trip(p)?.phase, "leaving", "tapping it goes back to the chest");
  assert.deepEqual(trip(p).pending.loot, [{ id: ITEM.MITHRIL_ORE, amount: 5 }], "no new roll");
});

test("the window draws every tab", (t) => {
  const p = player(t, { "soul-harvest": 1, "patron-boss": 1 }, { lifetime: 1_200_000, balance: 10_000 });
  Souls.harvest(p, VORKATH, "Vorkath", 10);
  const { WINDOW } = Interface;
  for (let tab = 0; tab < 5; tab++) Interface.open(p, tab);
  press(WINDOW, p, /^Vorkath$/);
  assert.equal(WINDOW.stateOf(p).view.boss, "Vorkath");
  assert.ok(partOf(WINDOW, p, /^10 souls$/));
  for (let group = 0; group < 5; group++) {
    Interface.open(p, 1, { group });
    assert.deepEqual(WINDOW.sceneOf(p, { width: 512, height: 758 }).cut, []);
    assert.ok(Interface._test.boonRows(p, group).length);
  }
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
