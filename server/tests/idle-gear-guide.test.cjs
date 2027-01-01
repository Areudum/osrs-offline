// Run after `yarn build`: node --test tests/idle-gear-guide.test.cjs
// The gear guide (plugins/gearguide): every item can be worn and found, and the numbers it shows are
// the Idle World's own fight maths.
process.env.IDLE_WORLD = "1";
const assert = require("node:assert/strict");
const path = require("node:path");
const { before, after, test } = require("node:test");
require("../dist/Server").Server.installProductionPathResolver();
const { CachePipeline } = require("../dist/game/cache/CachePipeline");
const { PluginManager: PM } = require("../dist/plugins/PluginManager");
const { Player } = require("../dist/game/entity/impl/player/Player");
const { PlayerSession } = require("../dist/net/PlayerSession");
const Guide = require("../plugins/gearguide/Guide.GearGuide");
const Measure = require("../plugins/gearguide/Measure.GearGuide");
const Window = require("../plugins/gearguide/Window.GearGuide");
const GearUp = require("../plugins/gearguide/GearUp.GearGuide");
const { refreshOwned } = require("../plugins/gearunlocks/unlocks/Common.GearUnlocks");

const RUNES = [554, 555, 556, 557, 558, 560, 562, 563, 564, 565, 566, 21880, 28929];
let core;
before(async () => {
  await CachePipeline.initialize(path.resolve(__dirname, ".."));
  PM.loadFromDirectory(path.resolve(__dirname, "../plugins"));
  core = PM.getCoreApi();
  PM.emitServerStartup({});
  new (require("../dist/game/definition/loader/impl/NpcDefinitionLoader").NpcDefinitionLoader)().load();
});
after(() => PM.emitServerShutdown({}));

let next = 9300;
function player(t, level) {
  const ch = { kind: "test", remoteAddress: "127.0.0.1", isOpen: () => true, send: () => true, close() {}, onData() {}, onError() {}, onClose() {} };
  const p = new Player(new PlayerSession(ch));
  p.setIndex(next++); p.setUsername(`guide${next}`); p.setRegistered(true); p.setAttribute("bot-skip-persistence", true);
  p.setLocation(new core.Location(3233, 3295, 0));
  p.sendMessage = () => {};
  setLevels(p, level);
  for (const rune of RUNES) p.getInventory().adds(rune, 1000000);
  t.after(() => p.setRegistered(false));
  return p;
}
function setLevels(p, level) {
  for (const skill of core.Skill.values()) p.getSkillManager().setMaxLevel(skill, level).setCurrentLevel(skill, level, true);
}
const twoHanded = (id) => core.ItemDefinition.forId(id)?.isDoubleHanded?.() === true;
const slotOf = (key) => Guide.SLOTS.find((slot) => slot.key === key).slot;
/** Every set: [{ where, style, level, budget, set }], the general ones with boss null. */
function sets() {
  const list = [];
  const add = (boss, style, level, all) => all.forEach((set, budget) => { list.push({ where: `${boss?.key ?? "general"} ${style} ${level} ${budget}`, boss, style, level: Number(level), budget, last: budget === all.length - 1, set }); });
  for (const [style, levels] of Object.entries(Guide.SETS.general)) for (const [level, { sets: all }] of Object.entries(levels)) add(null, style, level, all);
  for (const boss of Guide.SETS.bosses) for (const [style, levels] of Object.entries(boss.sets)) for (const [level, budgets] of Object.entries(levels)) add(boss, style, level, budgets);
  return list;
}

test("every item goes in its slot, can be worn at its level and says where it comes from", (t) => {
  const p = player(t, 99);
  for (const { where, level, last, style, set, boss } of sets()) {
    if (twoHanded(set.gear.weapon)) assert.equal(set.gear.shield, undefined, `${where}: a shield with a two-handed weapon`);
    for (const [key, id] of Object.entries(set.gear)) {
      const definition = core.ItemDefinition.forId(id);
      const what = `${where}: ${definition?.getName?.()} (${id})`;
      assert.equal(definition.getEquipmentType().getSlot(), slotOf(key), what);
      for (const { skill, level: needed } of Guide.requirements(p, id)) assert.ok(needed <= level, `${what} needs ${needed} ${skill}`);
      const { price, text, boss: lock } = Guide.source(p, id);
      assert.ok(price > 0 || text, `${what}: no price and no source`);
      if (boss && !last && lock) assert.notEqual(lock.key, boss.key, `${what} comes from this very boss`);
    }
    // Melee void is as fast as a torso at best and protects far less: the guide names it, no set is it.
    if (style === "melee") assert.ok(![8839, 13072, 8840, 13073].some((id) => Object.values(set.gear).includes(id)), `${where}: void`);
    for (const [key, swaps] of Object.entries(set.swaps ?? {})) for (const [id, share] of swaps) {
      assert.ok(id !== set.gear[key] && share >= 85 && core.ItemDefinition.forId(id).getEquipmentType().getSlot() === slotOf(key), `${where}: ${Guide.nameOf(id)} for ${key}`);
      for (const { skill, level: needed } of Guide.requirements(p, id)) assert.ok(needed <= level, `${where}: ${Guide.nameOf(id)} needs ${needed} ${skill}`);
    }
  }
});

test("gear by level hits harder with each level and price", (t) => {
  const p = player(t, 99);
  for (const [style, levels] of Object.entries(Guide.SETS.general)) {
    let last = [0, 0];
    for (const [level, { sets: all }] of Object.entries(levels)) {
      setLevels(p, Number(level));
      const dealt = all.map(({ gear }) => Measure.measure(p, style, gear));
      for (const [at, value] of dealt.entries()) if (at) {
        assert.ok(all[at].cost > all[at - 1].cost, `${style} ${level}: ${all[at].cost} after ${all[at - 1].cost}`);
        // The sets are ranked by time to kill, this is damage: the two can differ a hair.
        assert.ok(value >= dealt[at - 1] * 0.99, `${style} ${level}: ${value} for ${all[at].cost}, ${dealt[at - 1]} for less`);
      }
      const ends = [dealt[0], dealt.at(-1)];
      ends.forEach((value, end) => assert.ok(value > last[end], `${style} ${level}: ${value} after ${last[end]}`));
      last = ends;
    }
  }
});

test("a boss page has tips, an inventory that fits and names the guide knows", () => {
  assert.ok(Guide.SETS.bosses.length === 65);
  for (const { key, notes, sets: styles } of Guide.SETS.bosses) {
    // The Gauntlet's are fought with gear made inside.
    assert.equal(Object.keys(styles).length > 0, !key.endsWith("Hunllef"), key);
    assert.ok(notes?.tips.length, `${key}: no tips`);
    for (const bag of notes.bags) {
      const slots = bag.reduce((sum, [, amount, stack]) => sum + (stack ? 1 : amount), 0);
      assert.ok(slots > 0 && slots <= 28, `${key}: ${slots} slots`);
    }
    for (const id of [...notes.bags.flat().map(([item]) => item), ...notes.bring.map((entry) => entry.id), ...notes.specials.map((entry) => entry.id)]) assert.ok(Guide.nameOf(id), `${key}: item ${id}`);
  }
});

test("the window opens on your level and a set no boss locks, and compares your gear", (t) => {
  const p = player(t, 82);
  Window.open({ player: p, style: "melee" });
  const now = Window.viewed(p, { tab: "level" });
  assert.deepEqual([now.style, now.level, now.item], ["melee", 80, now.set.gear.weapon]);
  assert.ok(now.budget === 0 || Object.values(now.set.gear).every((id) => !Guide.source(p, id).locked));
  const vorkath = Window.viewed(p, { tab: "boss", boss: "Vorkath" });
  assert.equal(vorkath.boss.key, "Vorkath");
  assert.equal(Window.compared(p, "ranged", now.set.gear), null, "no bow worn");
  p.getEquipment().set(core.Equipment.WEAPON_SLOT, new core.Item(4151, 1));
  refreshOwned(p);
  core.BonusManager.update(p);
  assert.equal(Guide.owns(p, 4151), true);
  const share = Window.compared(p, "melee", now.sets[0].gear);
  assert.ok(share > 0.3 && share < 0.95, `a bare whip: ${share}`);
  assert.deepEqual([849600, 12.9e6, 1.47e9, 2e6, 950, 150e6, 1.5e9].map(Window.short), ["850K", "12.9M", "1.47B", "2M", "950", "150M", "1.5B"]);
});

test("Gear up wears what you own from the bank, banks what comes off and loses nothing", (t) => {
  const p = player(t, 99);
  const [WHIP, SCIMITAR, SHIELD, TORSO, BOLTS, OLD] = [4151, 4587, 1201, 10551, 9242, 1127];
  const bank = p.getBank(0);
  for (const [id, amount] of [[WHIP, 1], [TORSO, 1], [BOLTS, 500]]) bank.adds(id, amount);
  p.getEquipment().set(core.Equipment.WEAPON_SLOT, new core.Item(SCIMITAR, 1));
  p.getEquipment().set(core.Equipment.BODY_SLOT, new core.Item(OLD, 1));
  p.getInventory().adds(SHIELD, 1);
  refreshOwned(p);
  const count = (id) => [p.getInventory(), p.getEquipment(), ...p.getBanks().slice(0, core.Bank.BANK_SEARCH_TAB_INDEX)].reduce((sum, box) => sum + (box?.getAmount?.(id) ?? 0), 0);
  const free = p.getInventory().getFreeSlots();
  const result = GearUp.gearUp(p, { weapon: WHIP, body: TORSO, shield: SHIELD, ammo: BOLTS, ring: 28307 });
  assert.deepEqual(result.missing, [28307]);
  const worn = (slot) => p.getEquipment().getItems()[slot].getId();
  assert.deepEqual([worn(3), worn(4), worn(5), worn(13)], [WHIP, TORSO, SHIELD, BOLTS]);
  assert.equal(p.getEquipment().getItems()[13].getAmount(), 500);
  for (const id of [WHIP, SCIMITAR, SHIELD, TORSO, OLD]) assert.equal(count(id), 1, Guide.nameOf(id));
  assert.equal(p.getInventory().getAmount(SCIMITAR) + p.getInventory().getAmount(OLD), 0, "the old gear is banked");
  assert.equal(p.getInventory().getFreeSlots(), free + 1);
  // A two-handed weapon sends the shield to the bank too; a full inventory changes nothing.
  bank.adds(1319, 1);
  GearUp.gearUp(p, { weapon: 1319 });
  assert.deepEqual([worn(3), count(SHIELD), count(WHIP), p.getInventory().getAmount(SHIELD)], [1319, 1, 1, 0]);
  p.getInventory().adds(1511, 28);
  assert.deepEqual(GearUp.gearUp(p, { weapon: WHIP }).full, [WHIP]);
  assert.deepEqual([worn(3), count(WHIP)], [1319, 1]);
});

test("Upgrades: each step fits the gear it goes on, adds damage, and is worked out from what you wear", (t) => {
  const Upgrades = require("../plugins/gearguide/Upgrades.GearGuide");
  for (const [style, { candidates, paths }] of Object.entries(Guide.SETS.upgrades)) {
    for (const { gear } of candidates) for (const [key, id] of Object.entries(gear)) assert.equal(core.ItemDefinition.forId(id).getEquipmentType().getSlot(), slotOf(key), Guide.nameOf(id));
    for (const [level, { from, steps }] of Object.entries(paths)) {
      let on = Guide.SETS.general[style][level].sets[0].gear;
      let share = from;
      for (const step of steps) {
        if (step.gear.shield && !step.gear.weapon) assert.ok(!Guide.twoHanded(on.weapon), `${style} ${level}: a shield with ${Guide.nameOf(on.weapon)}`);
        for (const id of step.replaces) assert.ok(Object.values(on).includes(id), `${style} ${level}: replaces ${Guide.nameOf(id)}`);
        assert.ok(step.gain >= 2 && step.share >= share, `${style} ${level}: ${JSON.stringify(step)}`);
        on = Upgrades.wearing(on, { gear: step.gear });
        share = step.share;
      }
    }
  }
  const p = player(t, 80);
  const { candidates } = Guide.SETS.upgrades.melee;
  assert.equal(Upgrades.nextFor(p, "ranged", Guide.SETS.upgrades.ranged.candidates), null, "no bow worn");
  p.getEquipment().set(core.Equipment.WEAPON_SLOT, new core.Item(4151, 1));
  core.BonusManager.update(p);
  const at = Date.now();
  const steps = Upgrades.nextFor(p, "melee", candidates);
  t.diagnostic(`${candidates.length} candidates in ${Date.now() - at} ms`);
  assert.ok(steps.length >= 5);
  const slots = steps.map(({ gear }) => (gear.weapon ? "weapon" : Object.keys(gear)[0]));
  assert.equal(new Set(slots).size, slots.length, "one a slot");
  for (const { gear, gain } of steps) {
    assert.ok(gain > 0 && !Object.values(gear).includes(4151));
    for (const id of Object.values(gear)) assert.ok(Guide.requirements(p, id).every(({ met }) => met), `${Guide.nameOf(id)} can't be worn at 80`);
  }
  assert.equal(p.getEquipment().getItems()[3].getId(), 4151, "the worn gear stays as it was");
});
