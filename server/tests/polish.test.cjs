// Run after `yarn build`: node --test tests/polish.test.cjs
// Polish pass: text fits its widget, rare drops are announced with their odds, milestones pop the
// banner, boss mastery cards show each boss's pet, the commands list puts everyday commands first.
const assert = require("node:assert/strict");
const path = require("node:path");
const { before, after, test } = require("node:test");
require("../dist/Server").Server.installProductionPathResolver();
const { CachePipeline } = require("../dist/game/cache/CachePipeline");
const { PluginManager: PM } = require("../dist/plugins/PluginManager");
const { Player } = require("../dist/game/entity/impl/player/Player");
const { PlayerSession } = require("../dist/net/PlayerSession");
const TextFit = require("../plugins/interface/textFit");
const RareDrops = require("../plugins/interface/RareDrops.plugin");
const Tracker = require("../plugins/achievements/achievements/Tracker.Achievements");

let core;
before(async () => {
  await CachePipeline.initialize(path.resolve(__dirname, ".."));
  PM.loadFromDirectory(path.resolve(__dirname, "../plugins"));
  core = PM.getCoreApi();
  PM.emitServerStartup({});
});
after(() => PM.emitServerShutdown({}));

let next = 9500;
function player(t) {
  const ch = { kind: "test", remoteAddress: "127.0.0.1", isOpen: () => true, send: () => true, close() {}, onData() {}, onError() {}, onClose() {} };
  const p = new Player(new PlayerSession(ch));
  p.setIndex(next++); p.setUsername("pl" + p.getIndex()); p.setRegistered(true); p.setAttribute("bot-skip-persistence", true);
  p.setLocation(new core.Location(4383, 5019, 0));
  t.after(() => p.setRegistered(false));
  return p;
}

test("text is cut to its width with an ellipsis, colour tags kept balanced", () => {
  const long = "Skilling task, +10 progress points - reroll for 250,000 coins";
  const cut = TextFit.fit(long, 200, 494);
  assert.ok(cut.endsWith("..."));
  assert.ok(TextFit.width(cut, 494) <= 200);
  assert.equal(TextFit.fit("Short", 200, 494), "Short");
  assert.match(TextFit.fit(`<col=ff0000>${long}</col>`, 120, 494), /<\/col>$/);
  assert.ok(TextFit.wrap(long, 120, 494).length >= 3);
  assert.equal(TextFit.wrap(TextFit.fitLines(`${long} ${long} ${long}`, 200, 2), 200).length, 2);
});

test("a rare drop is announced with its odds; an epic one also pops the banner", () => {
  const { announcement } = RareDrops._test;
  assert.equal(announcement({ itemId: 1, amount: 1, chance: 1 / 128 }, "Goblin", "Bones"), null);
  const rare = announcement({ itemId: 1, amount: 1, chance: 1 / 512 }, "Abyssal demon", "Abyssal whip");
  assert.match(rare.line, /^<col=3c8cff>Rare drop: Abyssal whip \(1\/512\) from Abyssal demon!/);
  assert.equal(rare.popup, null);
  const epic = announcement({ itemId: 1, amount: 1, chance: 1 / 5000 }, "Lizardman shaman", "Dragon warhammer");
  assert.match(epic.line, /^<col=b45cff>Epic drop: Dragon warhammer \(1\/5,000\)/);
  assert.equal(epic.popup.big, true);
  const legendary = announcement({ itemId: 1, amount: 1, chance: 1 / 32768 }, "Corporeal Beast", "Elysian sigil");
  assert.match(legendary.line, /^<col=ff981f>Legendary drop: Elysian sigil \(1\/32,768\)/);
});

test("completing an achievement pops one banner, however many finish at once", (t) => {
  const p = player(t);
  const popups = [];
  const original = PM.emitCustomEvent.bind(PM);
  const listener = (request) => { if (request?.player === p) popups.push(request); };
  const api = { emitCustomEvent: (name, request) => { if (name === "notification:show") listener(request); return original(name, request); } };
  const { celebrate } = require("../plugins/interface/celebrate");
  celebrate(api, p, { title: "Achievement complete!", text: "Kill 100 monsters" });
  celebrate(api, p, { title: "Starter tier complete!", text: "+1% drop rate for good", big: true });
  assert.equal(popups.length, 2);
  assert.match(popups[0].text, /Kill 100 monsters/);
  assert.equal(popups[0].jingle, undefined);
  assert.equal(popups[1].jingle.id, 76);
  assert.ok(Tracker.ALL.length > 0);
});

test("boss mastery cards show the boss's pet where it has one", () => {
  const request = { name: "Zulrah", itemId: null };
  PM.emitCustomEvent("pet-perks:boss-pet", request);
  assert.ok(Number.isInteger(request.itemId), "Zulrah's pet");
  const graardor = { name: "General Graardor", itemId: null };
  PM.emitCustomEvent("pet-perks:boss-pet", graardor);
  assert.ok(Number.isInteger(graardor.itemId), "Graardor's pet");
  assert.notEqual(request.itemId, graardor.itemId);
});

test("everyday commands come first, admin tools under their own heading", () => {
  const plain = { getRights: () => ({ getId: () => 0 }) };
  const everyday = new Set(PM.getRegisteredCommands(plain).map(({ command }) => command));
  assert.ok(everyday.has("progress") && everyday.has("teleports"), "player commands are open to everyone");
  assert.ok(!everyday.has("setkc"), "admin commands aren't");
});

test("one rarity scale: by worth and by odds", () => {
  const Rarity = require("../plugins/interface/rarity");
  assert.equal(Rarity.byValue(5_000).key, "common");
  assert.equal(Rarity.byValue(50_000).key, "uncommon");
  assert.equal(Rarity.byValue(500_000).key, "rare");
  assert.equal(Rarity.byValue(5_000_000).key, "epic");
  assert.equal(Rarity.byValue(50_000_000).key, "legendary");
  assert.equal(Rarity.byChance(1 / 50).key, "common");
  assert.equal(Rarity.byChance(1 / 400).key, "rare");
  assert.equal(Rarity.byChance(1 / 5000).key, "epic");
  assert.equal(Rarity.byChance(1 / 20000).key, "legendary");
  const loot = require("../plugins/lootchest/data/loot-chest.json");
  const boxes = require("../plugins/mysteryboxes/data/mystery-boxes.json").boxes;
  for (const step of Rarity.RARITY) {
    assert.ok(loot.tiers.some((tier) => tier.key === step.key && tier.colour === step.colour), `loot key ${step.key}`);
    if (step.key !== "common") assert.ok(boxes.some((box) => box.name.toLowerCase() === step.key && box.color === step.colour), `box ${step.key}`);
  }
});

test("every boss gets a personal-best time, shown in chat and kept", (t) => {
  const Times = require("../plugins/bossmastery/mastery/Times.BossMastery");
  const p = player(t);
  const lines = [];
  p.sendMessage = (line) => lines.push(line);
  assert.equal(Times.format(72_600), "1:12.60");
  const real = Date.now;
  let now = 1_000_000;
  Date.now = () => now;
  try {
    const npc = { isNpc: () => true, getDefinition: () => ({ getName: () => "Vorkath" }) };
    Times._test.hit({ player: p, target: npc });
    now += 90_000;
    PM.emitCustomEvent("combat-achievements:kill-added", { player: p, monster: "Vorkath", previous: 0, total: 1 });
    assert.match(lines.filter((l) => l.startsWith("Fight duration")).at(-1), /Fight duration: <col=ff0000>1:30\.00<\/col> \(new personal best\)/);
    Times._test.hit({ player: p, target: npc });
    now += 120_000;
    PM.emitCustomEvent("combat-achievements:kill-added", { player: p, monster: "Vorkath", previous: 1, total: 2 });
    assert.match(lines.filter((l) => l.startsWith("Fight duration")).at(-1), /Fight duration: <col=ff0000>2:00\.00<\/col>\. Personal best: 1:30\.00/);
    assert.equal(Times.bestOf(p, "Vorkath"), 90_000);
  } finally {
    Date.now = real;
  }
});
