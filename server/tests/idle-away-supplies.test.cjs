// Run after `yarn build`: node --test tests/idle-away-supplies.test.cjs
// What fights use while away in the Idle World (custom), one model for every fight
// (plugins/idleworld/AwaySupplies.IdleWorld.js): ammo by live's Ava's/Ranging cape recovery, runes
// less rune saving, charges, a blowpipe's darts and scales, from the inventory, rune pouch, bank and
// worn slots, in Slayer chains, plain fights and boss runs alike; running out stops the run or
// switches to another carried weapon.
process.env.IDLE_WORLD = "1";
const assert = require("node:assert/strict");
const path = require("node:path");
const { before, after, test } = require("node:test");
require("../dist/Server").Server.installProductionPathResolver();
const { CachePipeline } = require("../dist/game/cache/CachePipeline");
const { NpcDefinitionLoader } = require("../dist/game/definition/loader/impl/NpcDefinitionLoader");
const { PluginManager: PM } = require("../dist/plugins/PluginManager");
const { Player } = require("../dist/game/entity/impl/player/Player");
const { PlayerSession } = require("../dist/net/PlayerSession");
const { WeaponInterfaceManager } = require("../dist/game/content/combat/WeaponInterfaceManager");

const HOUR = 3_600_000;
const [RUNE_KNIFE, RUNE_CROSSBOW, RUNITE_BOLTS, MAGIC_SHORTBOW, RUNE_ARROW] = [868, 9185, 9144, 861, 892];
const [ATTRACTOR, ACCUMULATOR, ASSEMBLER, RANGING_CAPE] = [10498, 10499, 22109, 9756];
const [SHARK, PRAYER_POTION, STEEL_BALL, RUNE_PLATEBODY, ABYSSAL_WHIP] = [385, 2434, 2, 1127, 4151];
const [RED_CHINCHOMPA, CRYSTAL_BOW, TOXIC_BLOWPIPE, RUNE_DART, ZULRAHS_SCALES] = [10034, 23983, 12926, 811, 12934];
const [STAFF, STAFF_OF_THE_DEAD, KODAI_WAND, TOME_OF_FIRE, RUNE_POUCH] = [1379, 11791, 21006, 20714, 12791];
const [AIR_RUNE, FIRE_RUNE, BLOOD_RUNE, WRATH_RUNE] = [556, 554, 565, 21880];
const SARACHNIS = 8713;
const HILL_GIANT = 2098;
const ABYSSAL_DEMON = 415;

let core;
let Idle;
let SlayerAway;
let BossAway;
let FightSupplies;
let GearSwitch;
let AwaySupplies;
before(async () => {
  await CachePipeline.initialize(path.resolve(__dirname, ".."));
  new NpcDefinitionLoader().load();
  PM.loadFromDirectory(path.resolve(__dirname, "../plugins"));
  core = PM.getCoreApi();
  PM.emitServerStartup({});
  Idle = require("../plugins/idle/Idle.plugin")._test;
  SlayerAway = require("../plugins/idleworld/SlayerAway.IdleWorld");
  BossAway = require("../plugins/idleworld/BossAway.IdleWorld");
  FightSupplies = require("../plugins/idleworld/FightSupplies.IdleWorld");
  GearSwitch = require("../plugins/idleworld/GearSwitch.IdleWorld");
  AwaySupplies = require("../plugins/idleworld/AwaySupplies.IdleWorld");
});
after(() => PM.emitServerShutdown({}));

let next = 9900;
function player(t, slots, { level = 99, food = 5000, prayer = 2000 } = {}) {
  const ch = { kind: "test", remoteAddress: "127.0.0.1", isOpen: () => true, send: () => true, close() {}, onData() {}, onError() {}, onClose() {} };
  const p = new Player(new PlayerSession(ch));
  p.setIndex(next++); p.setUsername(`awaysup${next}`); p.setRegistered(true); p.setAttribute("bot-skip-persistence", true);
  p.setLocation(new core.Location(3233, 3295, 0));
  for (const skill of core.Skill.values()) p.getSkillManager().setMaxLevel(skill, level).setCurrentLevel(skill, level, true);
  for (const [slot, [id, n]] of Object.entries(slots)) p.getEquipment().setItem(core.Equipment[slot], new core.Item(id, n ?? 1));
  core.BonusManager.update(p);
  WeaponInterfaceManager.assign(p);
  if (prayer) bank(p, PRAYER_POTION, prayer);
  if (food) bank(p, SHARK, food);
  try {
    const GearLock = require("../plugins/bossmastery/mastery/GearLock.BossMastery");
    p.setAttribute(GearLock.MIGRATED_ATTRIBUTE, true);
    require("../plugins/idleworld/Medals.IdleWorld").migrate(p);
  } catch { /* older trees */ }
  p.sendMessage = () => {};
  t.after(() => p.setRegistered(false));
  return p;
}
const bank = (p, id, amount) => p.getBank(core.Bank.getTabForItem(p, id)).add(new core.Item(id, amount), true);
const worn = (p, slot) => p.getEquipment().get(core.Equipment[slot]);
const near = (actual, expected, tolerance, label) =>
  assert.ok(Math.abs(actual - expected) <= tolerance, `${label}: ${actual} vs ${expected} (±${tolerance})`);

const knives = (n = 20000, extra = {}) => ({ WEAPON_SLOT: [RUNE_KNIFE, n], ...extra });
const bolts = (extra = {}) => ({ WEAPON_SLOT: [RUNE_CROSSBOW], AMMUNITION_SLOT: [RUNITE_BOLTS, 20000], ...extra });
const arrows = (extra = {}) => ({ WEAPON_SLOT: [MAGIC_SHORTBOW], AMMUNITION_SLOT: [RUNE_ARROW, 20000], ...extra });

function slayerTask(p, master = 2) {
  const Tasks = require("../plugins/skills/slayer/Tasks.Slayer");
  const Data = require("../plugins/skills/slayer/Data.Slayer");
  Tasks.assign(p, Data.get().masters.get(master));
  const current = SlayerAway.currentTask(p);
  const npcId = SlayerAway.monsterFor(p).npcId;
  return {
    id: `s${p.getIndex()}`, activity: "doing your Slayer task", logoutAt: Date.now() - HOUR, span: 600_000,
    xp: { Ranged: 1000, Slayer: 100 }, kills: 10, taskKills: 10, killed: { [npcId]: 10 },
    slayerTask: { taskId: current.taskId, master: current.master }, items: {}, tokens: {},
  };
}

function plainFight(p, npcId, items = {}) {
  const kph = SlayerAway.estimate(p, npcId).killsPerHour;
  return { id: `f${p.getIndex()}`, activity: "fighting (Ranged)", logoutAt: Date.now() - HOUR, span: HOUR, xp: { Ranged: 4 * kph * 50 },
    kills: kph, taskKills: 0, killed: { [npcId]: kph }, damageTaken: 0, items, tokens: {}, fighting: true };
}

test("ammo per attack follows live's recovery: none, Ava's devices, the Ranging cape and its Vorkath upgrade", (t) => {
  const capes = [["none", null, 1], ["attractor", ATTRACTOR, 0.4], ["accumulator", ACCUMULATOR, 0.28], ["assembler", ASSEMBLER, 0.2], ["Ranging cape", RANGING_CAPE, 0.28]];
  for (const [weapon, make, ammoId] of [["rune knives", (cape) => knives(20000, cape), RUNE_KNIFE], ["runite bolts", bolts, RUNITE_BOLTS], ["rune arrows", arrows, RUNE_ARROW]]) {
    for (const [name, cape, expected] of capes) {
      const p = player(t, make(cape ? { CAPE_SLOT: [cape] } : {}));
      const loadout = GearSwitch.worn(p);
      assert.equal(loadout.ammo?.id, ammoId, `${weapon} with ${name}`);
      near(loadout.ammo.perAttack, expected, 1e-9, `${weapon} with ${name}`);
      // The boss plan: attacks a kill x that share.
      const plan = BossAway.plan(p, SARACHNIS);
      const row = plan.supplies.items[ammoId];
      const attacks = plan.fight.fightTicks / plan.fight.attackTicks;
      near(row.amount, attacks * expected, 1e-6, `${weapon} with ${name} per Sarachnis kill`);
    }
  }
  // Vorkath's head upgrades the Ranging cape to an assembler.
  const upgraded = player(t, knives(20000, { CAPE_SLOT: [RANGING_CAPE] }));
  upgraded.setAttribute(require("../plugins/items/skillcapes/Common.SkillCapes").VORKATH_UPGRADE_ATTRIBUTE ?? "skillcape:ranging-vorkath-upgrade", true);
  near(GearSwitch.worn(upgraded).ammo.perAttack, 1 - core.CombatFactory.ammoRecovery(upgraded) / 100, 1e-9, "upgraded Ranging cape (live)");
  near(GearSwitch.worn(upgraded).ammo.perAttack, 0.2, 1e-9, "upgraded Ranging cape");
});

test("metal body armour stops Ava's; chinchompas are never saved; a crystal bow fires no arrows", (t) => {
  const metal = player(t, knives(20000, { CAPE_SLOT: [ACCUMULATOR], BODY_SLOT: [RUNE_PLATEBODY] }));
  near(GearSwitch.worn(metal).ammo.perAttack, 1, 1e-9, "rune platebody with an accumulator");
  const chins = player(t, { WEAPON_SLOT: [RED_CHINCHOMPA, 5000], CAPE_SLOT: [ASSEMBLER] });
  const chinLoadout = GearSwitch.worn(chins);
  assert.equal(chinLoadout.ammo?.id, RED_CHINCHOMPA);
  near(chinLoadout.ammo.perAttack, 1, 1e-9, "chinchompas with an assembler");
  const crystal = player(t, { WEAPON_SLOT: [CRYSTAL_BOW], AMMUNITION_SLOT: [RUNE_ARROW, 500] });
  const crystalLoadout = GearSwitch.worn(crystal);
  assert.equal(crystalLoadout.style, "ranged");
  assert.equal(crystalLoadout.ammo, null, "a crystal bow fires its own arrows");
});

/** The autocast spell with this max hit in the standard book (Fire Bolt 12, Fire Wave 20). */
function autocast(p, maxHit, runeName) {
  for (let index = 1; index <= 60; index++) {
    const spell = core.Autocasting.autocastSpell(index);
    if (!spell || spell.getSpellbook?.() !== p.getSpellbook?.() || Number(spell.maximumHit?.()) !== maxHit) continue;
    const runes = spell.itemsRequired?.(p) ?? [];
    if (runeName && !runes.some((item) => /fire rune/i.test(core.ItemDefinition.forId(item.getId())?.getName?.() ?? ""))) continue;
    p.getCombat().setAutocastSpell(spell);
    return spell;
  }
  throw new Error(`no autocast spell with max hit ${maxHit}`);
}

test("runes per cast: a tome of fire pays the fire runes, the Kodai wand and the Staff of the dead save some", (t) => {
  const plain = player(t, { WEAPON_SLOT: [STAFF] });
  plain.getInventory().add(new core.Item(AIR_RUNE, 10000), true);
  plain.getInventory().add(new core.Item(FIRE_RUNE, 10000), true);
  plain.getInventory().add(new core.Item(WRATH_RUNE, 10000), true);
  autocast(plain, 24, "fire");
  const base = GearSwitch.worn(plain);
  const fire = base.runes.find((rune) => rune.id === FIRE_RUNE);
  assert.ok(fire?.perAttack > 0, JSON.stringify(base.runes));
  // A charged tome of fire pays them, a charge a cast.
  const tome = player(t, { WEAPON_SLOT: [STAFF], SHIELD_SLOT: [TOME_OF_FIRE] });
  worn(tome, "SHIELD_SLOT").setMetaValue("elemental-tomes", { charges: 5000, pageId: core.ItemIdentifiers.BURNT_PAGE });
  autocast(tome, 24, "fire");
  const tomeLoadout = GearSwitch.worn(tome);
  assert.ok(!tomeLoadout.runes.some((rune) => rune.id === FIRE_RUNE), JSON.stringify(tomeLoadout.runes));
  const pages = tomeLoadout.extras.find((extra) => extra.kind === "charges");
  assert.ok(pages && pages.perAttack === 1 && pages.have() === 5000, JSON.stringify(tomeLoadout.extras));
  assert.equal(AwaySupplies.take(tome, pages, 40, new Map()), 40);
  assert.equal(pages.have(), 4960);
  // The Kodai wand saves 15% of casts, the Staff of the dead one in seven.
  for (const [weapon, keep] of [[KODAI_WAND, 0.85], [STAFF_OF_THE_DEAD, 6 / 7]]) {
    const p = player(t, { WEAPON_SLOT: [weapon] });
    autocast(p, 24, "fire");
    const wrath = GearSwitch.worn(p).runes.find((rune) => rune.id === WRATH_RUNE);
    const baseWrath = base.runes.find((rune) => rune.id === WRATH_RUNE);
    near(wrath.perAttack, baseWrath.perAttack * keep, 1e-9, `${weapon} wrath runes`);
  }
});

test("a Slayer trip with rune knives uses knives, food and prayer as the maths say", (t) => {
  for (const [name, cape, share] of [["none", null, 1], ["accumulator", ACCUMULATOR, 0.28]]) {
    const p = player(t, knives(20000, cape ? { CAPE_SLOT: [cape] } : {}));
    const task = slayerTask(p);
    const npcId = Number(Object.keys(task.killed)[0]);
    const fight = SlayerAway.estimate(p, npcId);
    const result = Idle.payOut(p, task, HOUR);
    const used = result.used.get(RUNE_KNIFE) ?? 0;
    const left = worn(p, "WEAPON_SLOT")?.getAmount?.() ?? 0;
    assert.equal(20000 - left, used, "the knives come off the worn stack");
    assert.ok(result.kills > 0);
    // The first task's kills, at least, at its fight's attacks a kill.
    const perKill = (fight.fightTicks / fight.attackTicks) * share;
    assert.ok(used >= Math.floor(perKill * Math.min(result.kills, result.slayer.tasks[0].kills)) - 1, `${name}: ${used} knives for ${result.kills} kills (${perKill.toFixed(2)} a kill)`);
  }
});

test("worn ammo runs out: the run stops at the last kill it covered", (t) => {
  const p = player(t, knives(30));
  const task = slayerTask(p);
  const result = Idle.payOut(p, task, HOUR);
  assert.match(result.stopped ?? "", /ran out of Rune knife/i, result.stopped);
  assert.equal(worn(p, "WEAPON_SLOT")?.getId?.() ?? -1, -1, "every knife thrown");
  assert.ok((result.used.get(RUNE_KNIFE) ?? 0) <= 30);
  assert.ok(result.kills >= 1 && result.kills < 60, `${result.kills} kills on 30 knives`);
});

test("out of ammo with another weapon carried: the run switches to it and says so", (t) => {
  const p = player(t, knives(30));
  p.getInventory().add(new core.Item(ABYSSAL_WHIP, 1), true);
  // The knives first (99 Ranged, 70 Attack and Strength), the whip once they're gone.
  for (const skill of [core.Skill.ATTACK, core.Skill.STRENGTH]) p.getSkillManager().setMaxLevel(skill, 70).setCurrentLevel(skill, 70, true);
  // A fixed task (the assignment is random): the same easy monster every run.
  const random = t.mock.method(Math, "random", () => 0.05);
  const task = slayerTask(p);
  random.mock.restore();
  const npcId = Number(Object.keys(task.killed)[0]);
  assert.equal(SlayerAway.estimate(p, npcId).loadout.switched, false, "the knives are the better weapon");
  const result = Idle.payOut(p, task, HOUR);
  const knivesUsed = result.used.get(RUNE_KNIFE) ?? 0;
  assert.ok(knivesUsed <= 30);
  assert.ok((result.notes ?? []).some((note) => /switched to the Abyssal whip/.test(note)), JSON.stringify({ notes: result.notes, stopped: result.stopped }));
  assert.ok(result.kills > 40, `${result.kills} kills`);
});

test("plain fights: knives by the maths, not the measured minutes; food and prayer by the maths; measured cannonballs never replay", (t) => {
  const p = player(t, knives(20000, { CAPE_SLOT: [ACCUMULATOR] }));
  p.getInventory().add(new core.Item(STEEL_BALL, 5000), false);
  const fight = SlayerAway.estimate(p, HILL_GIANT);
  const task = plainFight(p, HILL_GIANT, { [RUNE_KNIFE]: -5000, [STEEL_BALL]: -300 });
  const result = Idle.payOut(p, task, HOUR);
  const used = result.used.get(RUNE_KNIFE) ?? 0;
  const expected = result.kills * (fight.fightTicks / fight.attackTicks) * 0.28;
  near(used, expected, expected * 0.1 + 3, "knives in a plain fight");
  assert.equal(result.used.get(STEEL_BALL) ?? 0, 0, "measured cannonballs don't replay: the cannon's own maths pay them (idle-away-cannon)");
  // Food and prayer potions against a monster that hurts, at a mid level.
  const hurt = player(t, { WEAPON_SLOT: [ABYSSAL_WHIP], HEAD_SLOT: [1163], BODY_SLOT: [1127], LEG_SLOT: [1079] }, { level: 70 });
  const demon = Idle.payOut(hurt, plainFight(hurt, ABYSSAL_DEMON), HOUR);
  assert.ok((demon.used.get(SHARK) ?? 0) + (demon.used.get(PRAYER_POTION) ?? 0) > 0, JSON.stringify([...demon.used]));
});

test("magic away: a Slayer trip spends its spell's runes from the bank, a powered staff its charges", (t) => {
  const p = player(t, { WEAPON_SLOT: [STAFF] });
  for (const [id, n] of [[AIR_RUNE, 50000], [FIRE_RUNE, 50000], [WRATH_RUNE, 20000]]) bank(p, id, n);
  autocast(p, 24, "fire");
  const result = Idle.payOut(p, slayerTask(p), HOUR);
  assert.ok(result.kills > 0, result.stopped);
  assert.ok((result.used.get(WRATH_RUNE) ?? 0) > 0 && (result.used.get(FIRE_RUNE) ?? 0) > (result.used.get(WRATH_RUNE) ?? 0), JSON.stringify({ used: [...result.used], stopped: result.stopped }));
  assert.ok(result.levels.some(([name]) => name === "Magic") && !result.levels.some(([name]) => name === "Attack"), JSON.stringify({ levels: result.levels, kills: result.kills, stopped: result.stopped, used: [...result.used] }));
  // A trident's charges, off the staff.
  const trident = player(t, { WEAPON_SLOT: [core.ItemIdentifiers.TRIDENT_OF_THE_SEAS] });
  worn(trident, "WEAPON_SLOT").setMetaValue("trident-charges", 2500);
  const loadout = GearSwitch.worn(trident);
  const charges = loadout.extras.find((extra) => extra.kind === "charges");
  assert.ok(charges && charges.perAttack === 1, JSON.stringify(loadout.extras));
  const paid = Idle.payOut(trident, plainFight(trident, HILL_GIANT), HOUR);
  const left = Number(worn(trident, "WEAPON_SLOT").getMetaValue("trident-charges")) || 0;
  assert.ok(left < 2500 && left > 0, `${left} charges left after ${paid.kills} kills`);
  assert.equal(AwaySupplies.chargesUsed(paid.used)[0]?.[1], 2500 - left);
});

test("boss runs take worn bolts and stop when they run out", (t) => {
  const p = player(t, { WEAPON_SLOT: [RUNE_CROSSBOW], AMMUNITION_SLOT: [RUNITE_BOLTS, 40], CAPE_SLOT: [ACCUMULATOR] });
  p.setAttribute("boss-trial:wins", { Sarachnis: { normal: Date.now() } }); // its trial won
  const task = { id: `b${p.getIndex()}`, activity: "fighting Sarachnis", logoutAt: Date.now() - 3 * HOUR, span: HOUR, xp: { Ranged: 1000 }, kills: 10, taskKills: 0,
    killed: { [SARACHNIS]: 10 }, items: {}, tokens: {}, boss: { npcId: SARACHNIS, boss: "Sarachnis" }, fighting: true };
  const plan = BossAway.plan(p, SARACHNIS);
  assert.equal(plan.runsOut, "Runite bolts");
  const result = Idle.payOut(p, task, 3 * HOUR);
  assert.match(result.stopped ?? "", /ran out of Runite bolts/, result.stopped);
  const used = result.used.get(RUNITE_BOLTS) ?? 0;
  assert.ok(used <= 40 && used > 40 - plan.supplies.items[RUNITE_BOLTS].amount - 1, `${used} bolts`);
  assert.equal(worn(p, "AMMUNITION_SLOT")?.getAmount?.() ?? 0, 40 - used, "taken off the worn stack");
});

test("runes come from the rune pouch too, and a toxic blowpipe spends its own darts and scales", (t) => {
  const p = player(t, { WEAPON_SLOT: [STAFF], SHIELD_SLOT: [TOME_OF_FIRE] });
  p.getInventory().add(new core.Item(RUNE_POUCH, 1), true);
  p.setAttribute("rune-pouch:runes", [[AIR_RUNE, 16000], [WRATH_RUNE, 16000]]);
  autocast(p, 24, "fire");
  const loadout = GearSwitch.worn(p);
  assert.ok(loadout.runes.some((rune) => rune.id === WRATH_RUNE), JSON.stringify(loadout.runes));
  const entry = { id: WRATH_RUNE, perAttack: 1 };
  assert.equal(AwaySupplies.have(p, entry), 16000);
  const used = new Map();
  assert.equal(AwaySupplies.take(p, entry, 100, used), 100);
  assert.equal(AwaySupplies.have(p, entry), 15900);
  assert.equal(used.get(WRATH_RUNE), 100);

  const pipe = player(t, { WEAPON_SLOT: [TOXIC_BLOWPIPE], CAPE_SLOT: [ASSEMBLER] });
  worn(pipe, "WEAPON_SLOT").setMetaValue("toxic-blowpipe", { scales: 9000, dartId: RUNE_DART, dartAmount: 5000 });
  const pipeLoadout = GearSwitch.worn(pipe);
  assert.equal(pipeLoadout.ammo?.id, RUNE_DART);
  near(pipeLoadout.ammo.perAttack, 0.2, 1e-9, "darts with an assembler");
  const scales = pipeLoadout.extras.find((extra) => extra.id === ZULRAHS_SCALES);
  near(scales.perAttack, 2 / 3, 1e-9, "scales a shot");
  const before = Date.now();
  const result = Idle.payOut(pipe, plainFight(pipe, HILL_GIANT), HOUR);
  assert.ok(Date.now() - before < 60_000);
  const state = worn(pipe, "WEAPON_SLOT").getMetaValue("toxic-blowpipe");
  assert.equal(5000 - state.dartAmount, result.used.get(RUNE_DART) ?? 0);
  assert.equal(9000 - state.scales, result.used.get(ZULRAHS_SCALES) ?? 0);
  assert.ok((result.used.get(ZULRAHS_SCALES) ?? 0) > (result.used.get(RUNE_DART) ?? 0), "more scales than darts with an assembler");
});

test("the check-in card shows ammo an hour and how long it lasts, for Slayer, plain fights and bosses", (t) => {
  const p = player(t, knives(2000, { CAPE_SLOT: [ACCUMULATOR] }));
  const card = Idle.checkinOf(p, plainFight(p, HILL_GIANT, { [RUNE_KNIFE]: -500 }));
  const row = card.items.find((item) => item.name === "Rune knife");
  assert.ok(row && row.perHour < 0 && row.have === 2000, JSON.stringify(card.items));
  assert.equal(card.items.filter((item) => item.name === "Rune knife").length, 1, "the measured knives aren't listed again");
  assert.ok(card.lastsMs > 0 && /Rune knife/.test(card.stopReason ?? ""), `${card.lastsMs} ${card.stopReason}`);
  const slayer = player(t, knives(2000));
  const slayerCard = Idle.checkinOf(slayer, slayerTask(slayer));
  assert.ok(slayerCard.items.some((item) => item.name === "Rune knife" && item.perHour < 0), JSON.stringify(slayerCard.items));
  const boss = player(t, bolts({ CAPE_SLOT: [ACCUMULATOR] }));
  const bossCard = Idle.checkinOf(boss, { id: "x", activity: "fighting Sarachnis", logoutAt: Date.now(), span: HOUR, xp: { Ranged: 1 }, kills: 1, taskKills: 0,
    killed: { [SARACHNIS]: 1 }, items: {}, tokens: {}, boss: { npcId: SARACHNIS, boss: "Sarachnis" }, fighting: true });
  assert.ok(bossCard.items.some((item) => item.name === "Runite bolts" && item.perHour < 0), JSON.stringify(bossCard.items));
});
