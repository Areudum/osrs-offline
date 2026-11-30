// Run after `yarn build`: node --test tests/bonuses.test.cjs
// Bonus caps (custom): every bonus system's drop-rate boosts together stop at +50%, token
// bonuses at +100% (a boss's own tier multiplier kept), box and key chances at twice as often;
// the Bonuses window names each source. Real engine.
const assert = require("node:assert/strict");
const path = require("node:path");
const { before, after, test } = require("node:test");
require("../dist/Server").Server.installProductionPathResolver();
const { CachePipeline } = require("../dist/game/cache/CachePipeline");
const { PluginManager: PM } = require("../dist/plugins/PluginManager");
const { Player } = require("../dist/game/entity/impl/player/Player");
const { PlayerSession } = require("../dist/net/PlayerSession");
const Caps = require("../plugins/bonuses/Caps.Bonuses");
const Bonuses = require("../plugins/bonuses/Bonuses.plugin");
const Tracker = require("../plugins/achievements/achievements/Tracker.Achievements");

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
  p.setIndex(next++); p.setUsername("bn" + p.getIndex()); p.setRegistered(true); p.setAttribute("bot-skip-persistence", true);
  p.setLocation(new core.Location(4383, 5019, 0));
  t.after(() => p.setRegistered(false));
  return p;
}

test("drop-rate boosts together stop at +50%, each keeping its share; other rules are untouched", () => {
  const wildernessClue = { pattern: /clue/, multiplier: 2 };
  const rules = [{ pattern: /./, multiplier: 1.3, bonus: "A" }, { pattern: /./, multiplier: 1.3, bonus: "B" }, wildernessClue];
  Caps.capDropRules(rules);
  assert.ok(Math.abs(rules[0].multiplier * rules[1].multiplier - 1.5) < 1e-9);
  assert.ok(Math.abs(rules[0].multiplier - rules[1].multiplier) < 1e-9);
  assert.equal(wildernessClue.multiplier, 2);
  const small = [{ pattern: /./, multiplier: 1.2, bonus: "A" }];
  Caps.capDropRules(small);
  assert.equal(small[0].multiplier, 1.2, "under the cap nothing changes");
});

test("token bonuses stop at +100% and a boss tier's own multiplier stays on top", () => {
  const request = { multiplier: 1.5 * 1.5 * 1.4, bonuses: [{ name: "Pets", multiplier: 1.5 }, { name: "Feats", multiplier: 1.4 }] };
  Caps.capTokens(request);
  assert.ok(Math.abs(request.multiplier - 1.5 * 2) < 1e-9);
  assert.equal(Caps.capChance(150, 50, 100), 75, "a box at most twice as often");
  assert.equal(Caps.capChance(150, 100, 100), 100);
});

test("the Bonuses window names every source and its total", (t) => {
  const p = player(t);
  p.setAttribute("achievements:perks", { "token-surge": 2, "treasure-hunter": 1, "key-finder": 1, "double-drop": 2 });
  const tiers = Tracker.ALL.filter((entry) => entry.tier <= 1).map((entry) => entry.key);
  p.setAttribute("achievements:done", tiers);
  const drop = Bonuses._test.dropRow(p);
  assert.match(drop.about, /Achievement tiers \+2%/);
  assert.equal(drop.need, 50);
  const pvm = Bonuses._test.tokenRow(p, "pvm");
  assert.match(pvm.about, /Token Surge \+10%/);
  assert.equal(pvm.have, 10);
  const box = Bonuses._test.chanceRow(p, "Mystery boxes", "mystery-box:chance", 100, {}, 100, 51005);
  assert.match(box.about, /Treasure Hunter \+15%/);
  const doubled = Bonuses._test.doubleRow(p);
  assert.match(doubled.barText, /^2% of 5%/);
});
