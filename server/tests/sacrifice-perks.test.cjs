// Run after `yarn build`: node --test tests/sacrifice-perks.test.cjs
// Item sacrifice v2 (custom): raid, drop rate, clue and pet perks feed the drop rolls; today's
// promotion items are 12 real tradeable items worth double points. Real engine, every plugin loaded.
const assert = require("node:assert/strict");
const path = require("node:path");
const { before, after, test } = require("node:test");
require("../dist/Server").Server.installProductionPathResolver();
const { CachePipeline } = require("../dist/game/cache/CachePipeline");
const { PluginManager: PM } = require("../dist/plugins/PluginManager");
const { Player } = require("../dist/game/entity/impl/player/Player");
const { PlayerSession } = require("../dist/net/PlayerSession");
const Perks = require("../plugins/sacrifice/sacrifice/Perks.Sacrifice");

let core;
before(async () => {
  await CachePipeline.initialize(path.resolve(__dirname, ".."));
  PM.loadFromDirectory(path.resolve(__dirname, "../plugins"));
  core = PM.getCoreApi();
  PM.emitServerStartup({});
});
after(() => PM.emitServerShutdown({}));

let next = 9600;
function player(t, levels = {}) {
  const ch = { kind: "test", remoteAddress: "127.0.0.1", isOpen: () => true, send: () => true, close() {}, onData() {}, onError() {}, onClose() {} };
  const p = new Player(new PlayerSession(ch));
  p.setIndex(next++); p.setUsername("sac" + p.getIndex()); p.setRegistered(true); p.setAttribute("bot-skip-persistence", true);
  p.setLocation(new core.Location(4384, 5016, 0));
  p.setAttribute("sacrifice:levels", levels);
  t.after(() => p.setRegistered(false));
  return p;
}
const multiplier = (rules, name) => rules.filter((rule) => rule.pattern.test(name)).reduce((m, rule) => m * (rule.multiplier ?? 1), 1);

test("a raid perk makes only that raid's uniques likelier", (t) => {
  const p = player(t, { "raid-tob": 4 });
  const tob = { player: p, source: "Theatre of Blood", rules: [] };
  PM.emitCustomEvent("drops:chance", tob);
  assert.ok(Math.abs(multiplier(tob.rules, "Scythe of vitur (uncharged)") - 1.12) < 1e-9);
  const cox = { player: p, source: "Chambers of Xeric", rules: [] };
  PM.emitCustomEvent("drops:chance", cox);
  assert.equal(multiplier(cox.rules, "Twisted bow"), 1);
});

test("Lucky Looter, Clue Hunter and Pet Whisperer feed the NPC drop rolls", (t) => {
  const p = player(t, { "util-luck": 3, "util-clues": 2, "pets-boss": 2 });
  const drops = { player: p, rules: [] };
  PM.emitCustomEvent("npc-drops:chance", drops);
  assert.ok(multiplier(drops.rules, "Abyssal whip") >= 1.03 - 1e-9);
  const tertiary = { player: p, rules: [] };
  Perks._test.tertiaryChance(tertiary);
  assert.ok(Math.abs(multiplier(tertiary.rules, "Clue scroll (hard)") - 1.10) < 1e-9);
  assert.ok(Math.abs(multiplier(tertiary.rules, "Pet snakeling") - 1.10) < 1e-9, "a boss pet");
  assert.equal(multiplier(tertiary.rules, "Bones"), 1);
});

test("today's promotion: 12 tradeable items worth double points", () => {
  const items = Perks.promotions();
  assert.equal(items.length, 12);
  assert.deepEqual(Perks.promotions(new Date()), items, "the same all day");
  for (const id of items) {
    const definition = core.ItemDefinition.forId(id);
    assert.ok(definition.isTradeable(), definition.getName());
    assert.equal(Perks.valueOf(id), Perks.baseValueOf(id) * 2, definition.getName());
  }
});

test("every category has perks and an icon", () => {
  for (const category of Perks.DATA.categories) {
    assert.ok(Perks.PERKS.some((perk) => perk.category === category), category);
    assert.ok(Perks.DATA.categoryInfo[category]?.icon, category);
  }
});
