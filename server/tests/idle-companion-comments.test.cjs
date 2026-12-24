// Run after `yarn build`: node --test tests/idle-companion-comments.test.cjs
// What the companion says (plugins/companion/companion/Comments.Companion.js): short lines, not too often,
// nothing while it's away or while an away run is paid, and one line in Welcome back.
const assert = require("node:assert/strict");
const { before, after, test } = require("node:test");
const at = require("./helpers/idle-companion.cjs");
const { player, companion, PM, BOSS } = at;
const BANDOS_CHESTPLATE = 11832;
let core;
let Comments;
before(async () => {
  await at.start();
  ({ core } = at);
  Comments = require("../plugins/companion/companion/Comments.Companion");
});
after(at.stop);
const spoken = (p) => p.said.filter((line) => line.startsWith("Brannock: "));

test("every line fits, with the longest things filled in", () => {
  for (const [kind, list] of Object.entries(Comments.lines)) {
    assert.ok(list.length >= 2, kind);
    for (const line of list) {
      assert.deepEqual([...line.matchAll(/\{(\w+)\}/g)].map(([, key]) => key).filter((key) => !["item", "kills", "boss", "level", "skill"].includes(key)), [], line);
      assert.ok(line.replace(/\{\w+\}/g, "Commander Zilyana").length <= 80, line);
    }
  }
});

test("through the game's own events: a log item, then quiet; a death stays unhandled", (t) => {
  const p = player(t);
  companion(p, 40);
  PM.emitCustomEvent("collection-log:new-item", { player: p, itemId: BANDOS_CHESTPLATE });
  assert.equal(spoken(p).length, 1);
  assert.match(spoken(p)[0], /Bandos chestplate/);
  PM.emitCustomEvent("boss:personal-best", { player: p, boss: BOSS, ticks: 50 });
  PM.emitCustomEvent("collection-log:new-item", { player: p, itemId: BANDOS_CHESTPLATE });
  assert.equal(spoken(p).length, 1, "not again so soon");
  assert.equal(Comments.died({ player: p }), undefined, "no answer: the death isn't handled by it");
});

test("a round level is noticed, others aren't", (t) => {
  const p = player(t);
  companion(p, 40);
  const skill = core.Skill.FISHING;
  PM.emitPlayerLevelUp({ player: p, skill, oldLevel: 70, newLevel: 71 });
  assert.equal(spoken(p).length, 0);
  PM.emitPlayerLevelUp({ player: p, skill, oldLevel: 98, newLevel: 99 });
  assert.equal(spoken(p).length, 1);
  assert.match(spoken(p)[0], /99 Fishing/i);
});

test("nothing without a companion, with one that's away, or before the login's away run is paid", (t) => {
  const item = (p) => PM.emitCustomEvent("collection-log:new-item", { player: p, itemId: BANDOS_CHESTPLATE });
  const alone = player(t);
  item(alone);
  assert.equal(alone.said.length, 0);
  const p = player(t);
  const one = companion(p, 80);
  one.trip = { boss: BOSS };
  item(p);
  one.trip = null;
  at.Plugin._test.loggedIn({ player: p });
  item(p);
  assert.equal(spoken(p).length, 0);
  at.Plugin._test.away({ player: p });
  item(p);
  assert.equal(spoken(p).length, 1);
});

test("Welcome back has one line about the trip: its log item, else what ran out, a level, a dry run", (t) => {
  const p = player(t);
  const news = (more) => [{ name: "Brannock", news: { boss: BOSS, kills: 60, made: { 995: 5000 }, used: {}, from: 80, to: 80, stopped: null, ...more } }];
  const line = (more) => Comments.recapLine(p, news(more), null).words;
  assert.match(line({ made: { 995: 9e6, [BANDOS_CHESTPLATE]: 1 } }), /Bandos chestplate/);
  assert.ok(Comments.lines.tripSupplies.includes(line({ stopped: "Out of Shark." })));
  assert.match(line({ to: 81 }), /81/);
  assert.match(line({}), /60/);
  assert.equal(Comments.recapLine(p, news({ kills: 0 }), null), null);
  assert.equal(Comments.recapLine(p, [], null), null);
  assert.ok(Comments.lines.beside.includes(Comments.recapLine(p, [], { name: "Brannock" }).words));
  const rows = at.Recap.companionRows({ companion: { trips: [], comment: { name: "Brannock", words: "Hello." } } });
  assert.deepEqual([rows.length, rows[0].name, rows[0].about], [1, "Brannock says", "Hello."]);
});
