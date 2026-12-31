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
  levels(p, level);
  for (const rune of RUNES) p.getInventory().adds(rune, 1000000);
  t.after(() => p.setRegistered(false));
  return p;
}
function levels(p, level) {
  for (const skill of core.Skill.values()) p.getSkillManager().setMaxLevel(skill, level).setCurrentLevel(skill, level, true);
}
const twoHanded = (id) => core.ItemDefinition.forId(id)?.isDoubleHanded?.() === true;
/** [{ style, stage, set }] */
const sets = () => Guide.STAGES.flatMap((stage) => Guide.STYLES.map(({ key }) => ({ style: key, stage, set: Guide.setOf(key, stage.key) })));

test("every item goes in its slot, can be worn at its stage, and says where it comes from", (t) => {
  const p = player(t, 99);
  for (const { style, stage, set } of sets()) {
    const where = `${style} ${stage.key}`;
    if (twoHanded(set.gear.weapon)) assert.equal(set.gear.shield, undefined, `${where}: a shield with a two-handed weapon`);
    const worn = [...Object.entries(set.gear), ...Object.entries(set.cheaper).map(([key, { id }]) => [key, id]), ...set.weapons.map(({ id }) => ["weapon", id])];
    for (const [key, id] of worn) {
      const definition = core.ItemDefinition.forId(id);
      const what = `${where}: ${definition?.getName?.()} (${id})`;
      assert.equal(definition.getEquipmentType().getSlot(), Guide.SLOTS.find((slot) => slot.key === key).slot, what);
      for (const { skill, level } of Guide.requirements(p, id)) assert.ok(level <= stage.level || (set.weapons.some((entry) => entry.id === id) && level <= stage.level + 9), `${what} needs ${level} ${skill}`);
      const { price, text } = Guide.source(p, id);
      assert.ok(price > 0 || text, `${what}: no price and no source`);
    }
  }
});

test("each stage hits harder than the one before, and a swap keeps the damage it says", (t) => {
  const p = player(t, 99);
  const last = {};
  for (const { style, stage, set } of sets()) {
    levels(p, stage.level);
    const full = Measure.measure(p, style, set.gear);
    assert.ok(full > (last[style] ?? 0), `${style} ${stage.key}: ${full} after ${last[style]}`);
    last[style] = full;
    for (const [slot, { id, ammo, share }] of Object.entries(set.cheaper)) {
      const gear = { ...set.gear, [slot]: id, ...(slot === "weapon" ? { ammo } : {}) };
      if (twoHanded(gear.weapon)) gear.shield = undefined;
      const kept = Math.min(100, (Measure.measure(p, style, gear) / full) * 100);
      assert.ok(Math.abs(kept - share) <= 1.5, `${style} ${stage.key}, ${Guide.nameOf(id)}: ${kept.toFixed(1)}%, the guide says ${share}%`);
    }
  }
});

test("the weapons for dragons, demons and bosses beat the set's own there", (t) => {
  const p = player(t, 99);
  const against = { Dragons: [239, 8061], Demons: [3129, 415], Bosses: [2215, 319, 11278], "Big bosses": [2215, 319, 11278], "Echo bosses": [2215, 319, 11278], "With crystal armour": null, "High Magic bosses": [7554] };
  const spare = { melee: 22322, ranged: 11926, magic: 25985 };
  for (const { style, stage, set } of sets()) {
    levels(p, stage.level);
    for (const { id, ammo, for: use } of set.weapons) {
      const targets = against[use];
      if (targets === null) continue;
      assert.ok(targets, `${style} ${stage.key}: nothing to try "${use}" on`);
      const gear = { ...set.gear, weapon: id, ammo: ammo ?? set.gear.ammo, shield: twoHanded(id) ? undefined : set.gear.shield ?? spare[style] };
      const own = Measure.measure(p, style, set.gear, targets);
      const other = Measure.measure(p, style, gear, targets);
      if (process.env.SHOW) console.log(`OUT ${style} ${stage.key} ${use}: ${Guide.nameOf(id)} ${(other / own).toFixed(2)}`);
      else assert.ok(other >= own, `${style} ${stage.key}, ${use}: ${Guide.nameOf(id)} ${(other / own).toFixed(2)} of the set's weapon`);
    }
  }
});

test("the window opens at your level's stage, marks what you own and compares your gear", (t) => {
  const p = player(t, 82);
  Window.open({ player: p });
  let now = Window.viewed(p, {});
  assert.deepEqual([now.style, now.stage, now.item], ["melee", "80", Guide.setOf("melee", "80").gear.weapon]);
  assert.equal(Guide.owns(p, 4151), false);
  assert.equal(Window.compared(p, "ranged", Guide.setOf("ranged", "80")), null, "no bow worn");
  p.getEquipment().set(core.Equipment.WEAPON_SLOT, new core.Item(4151, 1));
  require("../plugins/gearunlocks/unlocks/Common.GearUnlocks").refreshOwned(p);
  core.BonusManager.update(p);
  assert.equal(Guide.owns(p, 4151), true);
  const { gear } = Guide.setOf("melee", "80");
  const share = Window.compared(p, "melee", { gear });
  assert.ok(share > 0.3 && share < 0.95, `a bare whip: ${share}`);
  assert.deepEqual([849600, 12.9e6, 1.47e9, 2e6, 950].map(Window.short), ["850K", "12.9M", "1.47B", "2M", "950"]);
});
