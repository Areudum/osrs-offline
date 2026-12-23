// Run after `yarn build`: node --test tests/idle-target-hits.test.cjs
// The Idle World's fight maths (plugins/idleworld/FightMaths.IdleWorld.js) hit a monster as live combat does
// where the gear depends on it: the Twisted bow's scaling, Dragon hunter, Salve and demonbane, spell weaknesses.
process.env.IDLE_WORLD = "1";
process.env.DISABLE_PLAYER_BOTS = "1";
const assert = require("node:assert/strict");
const path = require("node:path");
const { before, after, test } = require("node:test");
require("../dist/Server").Server.installProductionPathResolver();
const { CachePipeline } = require("../dist/game/cache/CachePipeline");
const { PluginManager: PM } = require("../dist/plugins/PluginManager");
const { Player } = require("../dist/game/entity/impl/player/Player");
const { PlayerSession } = require("../dist/net/PlayerSession");
const { NpcDefinitionLoader } = require("../dist/game/definition/loader/impl/NpcDefinitionLoader");

const [TWISTED_BOW, DRAGON_ARROW, DHCB, RUBY_BOLTS_E, DHL, SALVE_E, ARCLIGHT, WHIP] = [20997, 11212, 21012, 21944, 22978, 10588, 19675, 4151];
const [GRAARDOR, KRIL, VORKATH, ZULRAH, GREEN_DRAGON] = [2215, 3129, 8061, 2042, 260];
let core;
let Maths;
let SlayerAway;
before(async () => {
  await CachePipeline.initialize(path.resolve(__dirname, ".."));
  PM.loadFromDirectory(path.resolve(__dirname, "../plugins"));
  core = PM.getCoreApi();
  PM.emitServerStartup({});
  new NpcDefinitionLoader().load(); // the monsters' attributes (dragon, undead) and defence bonuses
  Maths = require("../plugins/idleworld/FightMaths.IdleWorld");
  SlayerAway = require("../plugins/idleworld/SlayerAway.IdleWorld");
});
after(() => PM.emitServerShutdown({}));

let next = 9860;
function player(t, gear) {
  const ch = { kind: "test", remoteAddress: "127.0.0.1", isOpen: () => true, send: () => true, close() {}, onData() {}, onError() {}, onClose() {} };
  const p = new Player(new PlayerSession(ch));
  p.setIndex(next++); p.setUsername(`hits${next}`); p.setRegistered(true); p.setAttribute("bot-skip-persistence", true);
  p.setLocation(new core.Location(3233, 3295, 0));
  p.sendMessage = () => {};
  for (const skill of core.Skill.values()) p.getSkillManager().setMaxLevel(skill, 99).setCurrentLevel(skill, 99, true);
  for (const [slot, id] of Object.entries(gear)) p.getEquipment().setItem(core.Equipment[slot], new core.Item(id, slot === "AMMUNITION_SLOT" ? 1000 : 1));
  core.WeaponInterfaceManager.assign(p);
  core.BonusManager.update(p);
  t.after(() => p.setRegistered(false));
  return p;
}
const npc = (id) => new core.NPC(id, new core.Location(3233, 3296, 0));
/** The max hit live combat rolls against this target. */
const liveMax = (p, target, type) => core.CombatFactory.rollHitDamage(p, target, type).getRolledMaximum();

test("the max hit against a monster is live combat's, whatever the weapon scales with", (t) => {
  const { MELEE, RANGED } = core.CombatType;
  const bow = { WEAPON_SLOT: TWISTED_BOW, AMMUNITION_SLOT: DRAGON_ARROW };
  const cases = [
    [bow, RANGED, [GRAARDOR, KRIL, ZULRAH]],
    [{ WEAPON_SLOT: DHCB, AMMUNITION_SLOT: RUBY_BOLTS_E }, RANGED, [VORKATH, GRAARDOR]],
    [{ WEAPON_SLOT: DHL }, MELEE, [GREEN_DRAGON, GRAARDOR]],
    [{ WEAPON_SLOT: WHIP, AMULET_SLOT: SALVE_E }, MELEE, [VORKATH, GRAARDOR]],
    [{ WEAPON_SLOT: ARCLIGHT }, MELEE, [KRIL, GRAARDOR]],
  ];
  for (const [gear, type, targets] of cases) {
    const p = player(t, gear);
    const hits = targets.map((id) => {
      const target = npc(id);
      const max = Maths.maxHit(p, target, type);
      assert.equal(max, liveMax(p, target, type), `${JSON.stringify(gear)} on ${id}`);
      return max;
    });
    if (gear !== bow) assert.ok(hits[0] > hits.at(-1), `${JSON.stringify(gear)}: ${hits}`);
    else assert.ok(hits[0] < hits[1] && hits[1] <= hits[2], `more Magic, harder hits: ${hits}`);
  }
});

test("the Twisted bow's scaling counts once in an away fight: kills and accuracy follow the monster's Magic", (t) => {
  const p = player(t, { WEAPON_SLOT: TWISTED_BOW, AMMUNITION_SLOT: DRAGON_ARROW });
  const { twistedBowDamagePercent, twistedBowAccuracyPercent, getTwistedBowScaleValue } = require("../plugins/items/TwistedBow.plugin")._test;
  for (const id of [GRAARDOR, KRIL, ZULRAH]) {
    const target = npc(id);
    const scale = getTwistedBowScaleValue(target);
    const { RANGED } = core.CombatType;
    const plain = core.DamageFormulas.sourceMaxHit(p, RANGED);
    assert.equal(Maths.maxHit(p, target, RANGED), Math.floor((plain * twistedBowDamagePercent(scale)) / 100), `once on ${id}`);
    const F = core.AccuracyFormulasDpsCalc;
    const rolls = F.specialRolls(p, target, RANGED, undefined, undefined, undefined, true);
    const chance = F.hitChance(Math.floor((rolls.attack * twistedBowAccuracyPercent(scale)) / 100), rolls.defence);
    assert.ok(Math.abs(Maths.hitChance(p, target, RANGED) - chance) < 1e-9, `accuracy once on ${id}`);
    // The away estimate: hitpoints over that average hit, at the bow's own speed.
    const fight = SlayerAway.estimate(p, id);
    const ticks = (fight.hitpoints / ((Maths.maxHit(p, target, RANGED) / 2) * chance)) * fight.attackTicks;
    assert.ok(Math.abs(fight.fightTicks - ticks) < 1e-6, `${id}: ${fight.fightTicks} ticks, ${ticks} by hand`);
  }
});

test("the maths leave nothing behind: no victim, target or streak on the player", (t) => {
  const p = player(t, { WEAPON_SLOT: TWISTED_BOW, AMMUNITION_SLOT: DRAGON_ARROW });
  SlayerAway.estimate(p, KRIL);
  assert.equal(core.hitTargetOf(p), null);
  assert.equal(p.getEquipment().getItems()[core.Equipment.AMMUNITION_SLOT].getAmount(), 1000);
});
