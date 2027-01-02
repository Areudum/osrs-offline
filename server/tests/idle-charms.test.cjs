// Run after `yarn build`: node --test tests/idle-charms.test.cjs
// Skilling charms (plugins/charms, Idle World): finds by XP, extra resources live and away, the Exchange lock.
process.env.IDLE_WORLD = "1";
const assert = require("node:assert/strict");
const path = require("node:path");
const { before, after, afterEach, test } = require("node:test");
require("../dist/Server").Server.installProductionPathResolver();
const { CachePipeline } = require("../dist/game/cache/CachePipeline");
const { NpcDefinitionLoader } = require("../dist/game/definition/loader/impl/NpcDefinitionLoader");
const { PluginManager: PM } = require("../dist/plugins/PluginManager");
const Targets = require("./helpers/away-gathering-targets.cjs");

const [RIVER_PEARL, REEF_PEARL, LEVIATHAN, SPLINTER, FIRST_RUNE, KING_SIGNET] = [56300, 56301, 56302, 56309, 56311, 56317];
const [SHARK, AIR_RUNE, ARROW, COINS] = [383, 556, 892, 995];
let core, Charms, GatherAway, ProductionAway;
before(async () => {
  await CachePipeline.initialize(path.resolve(__dirname, ".."));
  new NpcDefinitionLoader().load();
  PM.loadFromDirectory(path.resolve(__dirname, "../plugins"));
  core = PM.getCoreApi();
  PM.emitServerStartup({});
  Charms = require("../plugins/charms/Charms.plugin").test;
  GatherAway = require("../plugins/idleworld/GatherAway.IdleWorld");
  ProductionAway = require("../plugins/idleworld/ProductionAway.IdleWorld");
});
after(() => PM.emitServerShutdown({}));
afterEach(() => Charms.setRandom(null));

function player(t, level = 99) {
  const p = Targets.testPlayer(core, 99);
  p.messages = [];
  p.sendMessage = (line) => p.messages.push(String(line));
  p.getInventory().resetItems();
  for (const skill of core.Skill.values()) {
    p.getSkillManager().setMaxLevel(skill, level).setCurrentLevel(skill, level, true);
    p.getSkillManager().setExperience(skill, core.SkillManager.getExperienceForLevel(level));
  }
  p.getEquipment().setItem(core.Equipment.AMMUNITION_SLOT, new core.Item(-1, 0));
  t.after(() => p.setRegistered(false));
  return p;
}
const bank = (p, id) => p.getBank(0).add(new core.Item(id, 1), false);
const worn = (p) => p.getEquipment().get(core.Equipment.AMMUNITION_SLOT).getId();
const settle = () => new Promise((done) => setImmediate(done));

test("the 18 charms are tradeable, worth what their tier says and go in the ammo slot", () => {
  assert.equal(Charms.byId.size, 18);
  for (const { id, skill, tier } of Charms.byId.values()) {
    const definition = core.ItemDefinition.forId(id);
    assert.ok(definition.isTradeable(), definition.getName());
    assert.match(definition.getExamine(), new RegExp(`${Charms.DATA.tiers[tier].extra}% extra`), skill);
    if (tier) assert.ok(definition.getValue() > core.ItemDefinition.forId(id - 1).getValue());
    assert.equal(definition.getEquipmentType().getSlot(), core.Equipment.AMMUNITION_SLOT);
    assert.equal(core.CacheDefinitions.getItem(id).inventoryActions?.[1] ?? "Wear", "Wear");
  }
  assert.equal(core.ItemDefinition.forId(LEVIATHAN).getValue(), 12_000_000);
});

test("finds go by XP: about six small, two middle and one top charm by 99, each from its level", () => {
  let seed = 7;
  Charms.setRandom(() => (seed = (seed * 16807) % 2147483647) / 2147483647);
  const counts = [0, 0, 0], RUNS = 2000, XP = core.SkillManager.getExperienceForLevel(99);
  for (let run = 0; run < RUNS; run++) for (const id of Charms.roll("Mining", XP, XP)) counts[Charms.byId.get(id).tier]++;
  const [small, middle, top] = counts.map((count) => count / RUNS);
  assert.ok(Math.abs(small - 6.5) < 0.3, `${small}`);
  assert.ok(Math.abs(middle - 2.59) < 0.2, `${middle}`);
  assert.ok(Math.abs(top - 1.18) < 0.12, `${top}`);
  Charms.setRandom(() => 0);
  // At level 40 nothing but the small one, however lucky.
  Charms.setRandom((() => { let n = 0; return () => (n++ % 2 ? 0.999999999 : 0); })());
  assert.deepEqual([...new Set(Charms.roll("Mining", 1000, core.SkillManager.getExperienceForLevel(40)))], [56303]);
});

test("training puts the best charm on from the bank, and leaves arrows alone", (t) => {
  const p = player(t);
  Charms.setRandom(() => 0.999999);
  bank(p, RIVER_PEARL); bank(p, LEVIATHAN); bank(p, SPLINTER);
  const train = (skill) => Charms.experienceGained({ player: p, skill, experience: 100 });
  train(core.Skill.FISHING);
  assert.equal(worn(p), LEVIATHAN);
  assert.ok(!p.getBank(0).contains(LEVIATHAN));
  train(core.Skill.RUNECRAFTING);
  assert.equal(worn(p), SPLINTER);
  assert.equal(Charms.extraOf(p, "Fishing"), 30, "still counts from the bank");
  p.getEquipment().setItem(core.Equipment.AMMUNITION_SLOT, new core.Item(ARROW, 500));
  bank(p, SPLINTER);
  train(core.Skill.RUNECRAFTING);
  assert.equal(worn(p), ARROW);
  assert.equal(Charms.extraOf(p, "Runecrafting"), 10);
  assert.equal(Charms.extraOf(p, "Mining"), 0);
});

test("live: extra fish, runes and stolen goods, only for the charm's own skill", async (t) => {
  const p = player(t);
  bank(p, LEVIATHAN); bank(p, FIRST_RUNE); bank(p, KING_SIGNET);
  Charms.setRandom(() => 0.29);
  const gather = (skill, itemId) => PM.emitCustomEvent("storage:gather", { player: p, itemId, amount: 1, stored: 0, skill });
  gather(core.Skill.FISHING, SHARK); await settle();
  assert.equal(p.getInventory().getAmount(SHARK), 1);
  gather(core.Skill.MINING, 440); await settle();
  assert.equal(p.getInventory().getAmount(440), 0);
  Charms.setRandom(() => 0.31);
  gather(core.Skill.FISHING, SHARK); await settle();
  assert.equal(p.getInventory().getAmount(SHARK), 1);
  const runes = p.getInventory().getAmount(AIR_RUNE);
  PM.emitCustomEvent("runecrafting:success", { player: p, skill: core.Skill.RUNECRAFTING, runeId: AIR_RUNE, runeAmount: 100, rolls: 0, amountPerEssence: 0, essenceIds: [] });
  await settle();
  assert.equal(p.getInventory().getAmount(AIR_RUNE) - runes, 30);
  Charms.setRandom(() => 0.1);
  PM.emitCustomEvent("thieving:success", { player: p, skill: core.Skill.THIEVING, method: "pickpocket", target: "Knight of Ardougne", loot: [[COINS, 50]] });
  await settle();
  assert.equal(p.getInventory().getAmount(COINS), 50);
});

test("away: gathering and Runecrafting pay the charm's share, without XP", (t) => {
  const p = player(t);
  const fish = () => GatherAway.modifiers(p, "Fishing").extra.reduce((sum, { percent }) => sum + percent, 0);
  const before = fish();
  const task = { recipe: { skill: "Runecrafting" } };
  const craft = () => { const outputs = [[AIR_RUNE, 1000]]; const xp = ProductionAway.apply(p, task, [[7936, 100]], outputs, { Runecrafting: 500 }); return [outputs[0][1], xp.Runecrafting]; };
  assert.deepEqual(craft(), [1000, 500]);
  bank(p, REEF_PEARL); bank(p, FIRST_RUNE);
  assert.equal(fish() - before, 20);
  assert.deepEqual(craft(), [1300, 500]);
});

test("away finds go to the bank, the loot and the top of Welcome back", (t) => {
  const p = player(t);
  let n = 0;
  Charms.setRandom(() => (n++ === 0 ? 0.01 : 0.9999999));
  const result = { levels: [["Fishing", 1_000_000, 99, 99], ["Strength", 5000, 99, 99]], made: new Map() };
  Charms.paidOut({ player: p, minutes: 600, result });
  assert.equal(result.made.get(RIVER_PEARL), 1);
  assert.ok(p.getBank(core.Bank.getTabForItem(p, RIVER_PEARL)).contains(RIVER_PEARL));
  assert.match(result.charms.name, /Rare find: Wooden fish charm!/);
  assert.deepEqual(result.charms.icons, [[RIVER_PEARL, 1]]);
  const none = { levels: [["Fishing", 10, 99, 99]], made: new Map() };
  Charms.setRandom(() => 0.9999999);
  Charms.paidOut({ player: p, minutes: 1, result: none });
  assert.equal(none.charms, undefined);
});

test("the Exchange sells a charm only once you've found one", (t) => {
  const p = player(t);
  const offer = { player: p, itemId: LEVIATHAN, sell: false, accepted: true };
  PM.emitCustomEvent("ge:offer-confirmed", offer);
  assert.equal(offer.accepted, false);
  Charms.give(p, LEVIATHAN);
  const again = { player: p, itemId: LEVIATHAN, sell: false, accepted: true };
  PM.emitCustomEvent("ge:offer-confirmed", again);
  assert.equal(again.accepted, true);
  const sale = { player: p, itemId: REEF_PEARL, sell: true, accepted: true };
  PM.emitCustomEvent("ge:offer-confirmed", sale);
  assert.equal(sale.accepted, true);
});
