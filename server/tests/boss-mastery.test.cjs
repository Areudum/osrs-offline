// Run after `yarn build`: node --test tests/boss-mastery.test.cjs
// Boss mastery (custom): a counted kill of a tiered boss can drop its tier's core and cross a kill-count
// milestone; milestones raise damage and drop rate against that boss only. Real engine, every plugin loaded.
const assert = require("node:assert/strict");
const path = require("node:path");
const { before, after, test } = require("node:test");
require("../dist/Server").Server.installProductionPathResolver();
const { CachePipeline } = require("../dist/game/cache/CachePipeline");
const { PluginManager: PM } = require("../dist/plugins/PluginManager");
const { Player } = require("../dist/game/entity/impl/player/Player");
const { PlayerSession } = require("../dist/net/PlayerSession");
const Data = require("../plugins/bossmastery/mastery/Data.BossMastery");

let core;
before(async () => {
  await CachePipeline.initialize(path.resolve(__dirname, ".."));
  PM.loadFromDirectory(path.resolve(__dirname, "../plugins"));
  core = PM.getCoreApi();
  PM.emitServerStartup({});
});
after(() => PM.emitServerShutdown({}));

let next = 9300;
function player(t) {
  const ch = { kind: "test", remoteAddress: "127.0.0.1", isOpen: () => true, send: () => true, close() {}, onData() {}, onError() {}, onClose() {} };
  const p = new Player(new PlayerSession(ch));
  p.setIndex(next++); p.setUsername("bm" + p.getIndex()); p.setRegistered(true); p.setAttribute("bot-skip-persistence", true);
  p.setLocation(new core.Location(3222, 3218, 0));
  const messages = [];
  p.sendMessage = (message) => messages.push(String(message));
  t.after(() => p.setRegistered(false));
  return { p, messages };
}
const kill = (p, monster) => PM.emitCustomEvent("combat-achievements:kill", { player: p, monster });
const count = (p, monster) => { const r = { player: p, monster, total: null }; PM.emitCustomEvent("combat-achievements:count", r); return r.total; };

test("every boss in the tiers is a boss log name", () => {
  for (const tier of Data.TIERS) for (const boss of tier.bosses) {
    assert.ok(Data.tierOf(boss), boss);
  }
  assert.equal(Data.tierOf("Vorkath").numeral, "II");
  assert.equal(Data.tierOf("Goblin"), null);
});

test("the 50th kill reaches the first milestone and says so", (t) => {
  const { p, messages } = player(t);
  p.setAttribute("combat-achievements:kills", { "King Black Dragon": 49 });
  const random = Math.random; Math.random = () => 0.99; t.after(() => { Math.random = random; });
  kill(p, "King Black Dragon");
  assert.equal(count(p, "King Black Dragon"), 50);
  assert.ok(messages.some((m) => m.includes("King Black Dragon mastery: 50 kills") && m.includes("+2.5% damage") && m.includes("+5% drop rate")), messages.join("\n"));
});

test("a lucky kill drops the tier's core; an unlucky one doesn't", (t) => {
  const { p } = player(t);
  const random = Math.random; t.after(() => { Math.random = random; });
  const coreId = Data.tierOf("Vorkath").core.id;
  Math.random = () => 0.99; kill(p, "Vorkath");
  assert.equal(p.getInventory().getAmount(coreId), 0);
  Math.random = () => 0; kill(p, "Vorkath");
  assert.equal(p.getInventory().getAmount(coreId), 1);
  assert.equal(core.ItemDefinition.forId(coreId).getName(), "Boss core (II)");
});

test("an untiered monster gives no core and no milestone", (t) => {
  const { p, messages } = player(t);
  const random = Math.random; Math.random = () => 0; t.after(() => { Math.random = random; });
  kill(p, "Wintertodt");
  for (const c of Data.DATA.cores) assert.equal(p.getInventory().getAmount(c.id), 0);
  assert.ok(!messages.some((m) => m.includes("mastery")));
});

test("milestones raise damage against that boss only", (t) => {
  const { p } = player(t);
  p.setAttribute("combat-achievements:kills", { "King Black Dragon": 500 });
  const hit = (npcId) => {
    const npc = new core.NPC(npcId, new core.Location(3223, 3218, 0));
    const damage = new core.HitDamage(100, core.HitMask.RED);
    PM.emitCombatHitDamage?.({ attacker: p, target: npc, damage, combatType: core.CombatType?.MELEE });
    return damage.getDamage();
  };
  if (typeof PM.emitCombatHitDamage !== "function") return t.skip("no direct hit-damage emitter in this build");
  assert.equal(hit(239), 110); // King Black Dragon: four milestones, +10%
  assert.equal(hit(2098), 100); // a hill giant: no bonus
});

const Kills = require("../plugins/bossmastery/mastery/Kills.BossMastery");

test("variants unlock at 100 and 250 kills and cycle back to Normal", (t) => {
  const { p } = player(t);
  p.setAttribute("combat-achievements:kills", { Vorkath: 99 });
  assert.equal(Kills.cycleVariant(p, "Vorkath").name, "Normal", "Hard is locked below 100 kills");
  p.setAttribute("combat-achievements:kills", { Vorkath: 260 });
  assert.equal(Kills.cycleVariant(p, "Vorkath").name, "Hard");
  assert.equal(Kills.cycleVariant(p, "Vorkath").name, "Elite");
  assert.equal(Kills.cycleVariant(p, "Vorkath").name, "Normal");
});

test("a harder variant lasts longer, hits harder and pays more boss tokens", (t) => {
  const { p } = player(t);
  p.setAttribute("combat-achievements:kills", { "King Black Dragon": 260 }); // 3 milestones: +7.5% damage
  Kills.cycleVariant(p, "King Black Dragon"); // Hard
  const kbd = new core.NPC(239, new core.Location(3223, 3218, 0));
  const dealt = new core.HitDamage(100, core.HitMask.RED);
  PM.emitCombatHitDamage({ attacker: p, target: kbd, damage: dealt, combatType: core.CombatType?.MELEE });
  assert.equal(dealt.getDamage(), Math.floor(100 * 1.075 * 0.67));
  const tokens = { player: p, npc: kbd, kind: "boss", multiplier: 1 };
  PM.emitCustomEvent("rewards:token-multiplier", tokens);
  assert.equal(tokens.multiplier, 1.5);
  let total = 20;
  const hit = { getAttacker: () => kbd, getTotalDamage: () => total, setTotalDamage: (value) => { total = value; } };
  PM.emitPlayerHitModify(p, hit);
  assert.equal(total, 25);
});

test("reaching 100 kills says the Hard variant is unlocked", (t) => {
  const { p, messages } = player(t);
  p.setAttribute("combat-achievements:kills", { Zulrah: 99 });
  const random = Math.random; Math.random = () => 0.99; t.after(() => { Math.random = random; });
  kill(p, "Zulrah");
  assert.ok(messages.some((m) => m.includes("Zulrah: the Hard variant is unlocked")), messages.join("\n"));
});

test("every tiered boss has a teleport", () => {
  const { destinations } = require("../plugins/interface/data/teleports.json");
  const names = new Set(destinations.filter((entry) => entry.kc).map((entry) => entry.kc));
  for (const tier of Data.TIERS) for (const boss of tier.bosses) assert.ok(names.has(Data.teleportName(boss)), boss);
});
