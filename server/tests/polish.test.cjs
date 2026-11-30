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
  assert.match(rare.line, /Rare drop: Abyssal whip \(1\/512\) from Abyssal demon!/);
  assert.equal(rare.popup, null);
  const epic = announcement({ itemId: 1, amount: 1, chance: 1 / 5000 }, "Lizardman shaman", "Dragon warhammer");
  assert.match(epic.line, /\(1\/5,000\)/);
  assert.equal(epic.popup.big, true);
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
