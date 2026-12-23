// Run after `yarn build`: node --test tests/idle-gear-switches.test.cjs
// Gear switches from the inventory in the Idle World (custom): the away fight maths try the worn gear
// and each weapon carried (with its style's shield, ammo and armour) and fight each monster with the
// fastest; locked gear, a weapon without ammo and a staff without runes are never a switch. A raid
// run's rooms each get their own; the Boss log and the check-in card say which switch is used where,
// and the autopilot puts it on live (plugins/idleworld/GearSwitch.IdleWorld.js).
process.env.IDLE_WORLD = "1";
const assert = require("node:assert/strict");
const path = require("node:path");
const { before, after, test } = require("node:test");
require("../dist/Server").Server.installProductionPathResolver();
const { CachePipeline } = require("../dist/game/cache/CachePipeline");
const { PluginManager: PM } = require("../dist/plugins/PluginManager");
const { Player } = require("../dist/game/entity/impl/player/Player");
const { PlayerSession } = require("../dist/net/PlayerSession");
const { WeaponInterfaceManager } = require("../dist/game/content/combat/WeaponInterfaceManager");
const GearSwitch = require("../plugins/idleworld/GearSwitch.IdleWorld");
const SlayerAway = require("../plugins/idleworld/SlayerAway.IdleWorld");
const BossAway = require("../plugins/idleworld/BossAway.IdleWorld");
const Medals = require("../plugins/idleworld/Medals.IdleWorld");
const RaidRuns = require("../plugins/idleworld/RaidRuns.IdleWorld");
const BossLog = require("../plugins/bossmastery/mastery/BossLog.BossMastery");
const GearLock = require("../plugins/bossmastery/mastery/GearLock.BossMastery");
const Raid = require("../plugins/minigames/cox/RaidState.ChambersOfXeric");
const Shared = require("../plugins/minigames/cox/Shared.ChambersOfXeric");

const COX = "Chambers of Xeric";
const [WHIP, NEITIZNOT, BANDOS_CHEST, BANDOS_TASSETS, AVERNIC, TORTURE, INFERNAL, PRIMORDIAL, BARROWS_GLOVES] = [4151, 10828, 11832, 11834, 22322, 19553, 21295, 13239, 7462];
const [SHARK, PRAYER_POTION] = [385, 2434];
const [BRONZE_DAGGER, RUNE_CROSSBOW, RUNITE_BOLTS, STAFF_OF_FIRE, AIR_RUNE, BLOOD_RUNE, DEATH_RUNE] = [1205, 9185, 9144, 1387, 556, 565, 560];
const [TRIDENT_OF_THE_SWAMP, OCCULT_NECKLACE, IMBUED_SARADOMIN_CAPE] = [12899, 12002, 21791];
const DAGANNOTH_REX = 2267;
let core;
before(async () => {
  await CachePipeline.initialize(path.resolve(__dirname, ".."));
  PM.loadFromDirectory(path.resolve(__dirname, "../plugins"));
  core = PM.getCoreApi();
  PM.emitServerStartup({});
});
after(() => PM.emitServerShutdown({}));

let next = 9600;
/** A maxed character with a whip and Bandos (or `weapon` and nothing else), prayer potions and sharks banked. */
function player(t, { weapon = null } = {}) {
  const ch = { kind: "test", remoteAddress: "127.0.0.1", isOpen: () => true, send: () => true, close() {}, onData() {}, onError() {}, onClose() {} };
  const p = new Player(new PlayerSession(ch));
  p.setIndex(next++); p.setUsername(`gearswitch${next}`); p.setRegistered(true); p.setAttribute("bot-skip-persistence", true);
  p.setLocation(new core.Location(1234, 3566, 0));
  for (const skill of core.Skill.values()) p.getSkillManager().setMaxLevel(skill, 99).setCurrentLevel(skill, 99, true);
  const slots = weapon ? { WEAPON_SLOT: weapon } : { WEAPON_SLOT: WHIP, HEAD_SLOT: NEITIZNOT, BODY_SLOT: BANDOS_CHEST, LEG_SLOT: BANDOS_TASSETS, SHIELD_SLOT: AVERNIC, AMULET_SLOT: TORTURE, CAPE_SLOT: INFERNAL, FEET_SLOT: PRIMORDIAL, HANDS_SLOT: BARROWS_GLOVES };
  for (const [slot, id] of Object.entries(slots)) p.getEquipment().setItem(core.Equipment[slot], new core.Item(id, 1));
  core.BonusManager.update(p);
  WeaponInterfaceManager.assign(p);
  p.getBank(0).add(new core.Item(PRAYER_POTION, 2000), true);
  p.getBank(0).add(new core.Item(SHARK, 5000), true);
  p.setAttribute(GearLock.MIGRATED_ATTRIBUTE, true);
  Medals.migrate(p);
  const messages = [];
  p.sendMessage = (message) => messages.push(String(message));
  p.messages = messages;
  t.after(() => {
    const raid = Raid.raidOf(p);
    if (raid) raid.destroy("test");
    p.setRegistered(false);
  });
  return p;
}

const carry = (p, id, amount = 1) => p.getInventory().add(new core.Item(id, amount), false);
/** What the Olm's head and right claw need: melee can't reach them. */
const bow = (p) => { carry(p, RUNE_CROSSBOW); carry(p, RUNITE_BOLTS, 5000); };
function trident(p) {
  const staff = new core.Item(TRIDENT_OF_THE_SWAMP, 1);
  staff.setMetaValue("trident-charges", 2500);
  p.getInventory().add(staff, false);
  return staff;
}
const worn = (p) => p.getEquipment().getItems().map((item) => item?.getId?.() ?? -1);
/** CoX unlocked for idling (a completion), at silver's 100% speed. */
function coxAtSilver(p) {
  p.setAttribute(Shared.ATTR.KILLS, 1);
  PM.emitCustomEvent("combat-achievements:kill", { player: p, monster: COX, count: 1 });
  PM.emitCustomEvent("idle-medals:run-timed", { player: p, boss: COX, ms: 15 * 60_000 });
  assert.equal(Medals.medalOf(p, COX), "silver");
}
const plain = (text) => String(text).replace(/<[^>]*>/g, "").replace(/\s+/g, " ").trim();

test("a powered staff carried is the switch for the CoX member its melee defence makes slow, and the worn gear is untouched", (t) => {
  const p = player(t);
  GearLock.beat(p, "Zulrah");
  p.messages.length = 0;
  trident(p);
  carry(p, OCCULT_NECKLACE);
  const before = worn(p);
  const fight = BossAway.estimate(p, BossAway.setOf(COX).npcId);
  assert.deepEqual(worn(p), before, "only tried on");
  assert.equal(p.getWeapon(), core.WeaponInterfaces.WHIP);
  assert.equal(core.CombatFactory.getMethod(p).type(), core.CombatType.MELEE);
  const claw = fight.members.find((member) => member.npcId === 7553);
  assert.equal(claw.loadout.switched, true, "the high melee defence claw is maged");
  assert.equal(claw.loadout.style, "magic");
  assert.match(claw.loadout.label, /Trident of the swamp/i);
  assert.ok(claw.loadout.items.includes(OCCULT_NECKLACE), "with the magic amulet carried");
  const vasa = fight.members.find((member) => member.npcId === 7566);
  assert.equal(vasa.loadout.switched, false, "the whip stays where it's faster");
  assert.deepEqual(p.messages, [], "nothing said while trying gear on");
});

test("locked gear is never a switch, and a carried item no better than the worn gear changes nothing", (t) => {
  const p = player(t);
  bow(p);
  const npcId = BossAway.setOf(COX).npcId;
  const plainFight = BossAway.estimate(p, npcId);
  trident(p); // Zulrah not beaten: locked
  const locked = BossAway.estimate(p, npcId);
  assert.ok(locked.members.every((member) => member.loadout.style !== "magic"));
  assert.equal(locked.killsPerHour, plainFight.killsPerHour);
  const q = player(t);
  carry(q, BRONZE_DAGGER);
  carry(q, SHARK, 5);
  const same = SlayerAway.estimate(q, DAGANNOTH_REX);
  const none = SlayerAway.estimate(player(t), DAGANNOTH_REX);
  assert.equal(same.loadout.switched, false);
  assert.equal(same.killsPerHour, none.killsPerHour, "equipped-only result unchanged");
});

test("a crossbow without bolts or a staff without runes is no switch; with them carried it is, and the supplies count them", (t) => {
  const p = player(t, { weapon: BRONZE_DAGGER });
  const dagger = SlayerAway.estimate(p, DAGANNOTH_REX);
  carry(p, RUNE_CROSSBOW);
  assert.equal(SlayerAway.estimate(p, DAGANNOTH_REX).loadout.switched, false, "no bolts");
  carry(p, RUNITE_BOLTS, 500);
  const ranged = SlayerAway.estimate(p, DAGANNOTH_REX);
  assert.equal(ranged.loadout.switched, true);
  assert.equal(ranged.loadout.style, "ranged");
  assert.deepEqual(ranged.loadout.ammo, { id: RUNITE_BOLTS, perAttack: 1 });
  assert.ok(ranged.killsPerHour > dagger.killsPerHour * GearSwitch.MIN_GAIN);
  const q = player(t, { weapon: BRONZE_DAGGER });
  carry(q, STAFF_OF_FIRE);
  assert.equal(SlayerAway.estimate(q, DAGANNOTH_REX).loadout.switched, false, "no runes for a spell");
  carry(q, AIR_RUNE, 5000); carry(q, BLOOD_RUNE, 1000); carry(q, DEATH_RUNE, 1000);
  const magic = SlayerAway.estimate(q, DAGANNOTH_REX);
  assert.equal(magic.loadout.switched, true);
  assert.equal(magic.loadout.style, "magic");
  assert.ok(magic.loadout.runes.some((rune) => rune.id === BLOOD_RUNE), JSON.stringify(magic.loadout.runes));
  assert.ok(!magic.loadout.runes.some((rune) => rune.id === 554), "the staff gives the fire runes");
  assert.equal(q.getCombat().getAutocastSpell(), null, "the autocast was only tried");
  // A boss run's supplies count the switch's runes and ammo (BossAway's per-attack items).
  const supplies = BossAway.suppliesPerKill(q, DAGANNOTH_REX);
  assert.ok(supplies.items[BLOOD_RUNE]?.amount > 0, JSON.stringify(supplies.items));
  assert.ok(supplies.prayers.includes("Augury") || supplies.prayers.some((name) => /Mystic|Augury/.test(name)), supplies.prayers.join(", "));
});

test("CoX runs an hour at silver: a trident switch (with a magic amulet and cape) reaches what a whip alone can't", (t) => {
  const p = player(t);
  coxAtSilver(p);
  const npcId = BossAway.setOf(COX).npcId;
  const whip = BossAway.estimate(p, npcId).killsPerHour;
  GearLock.beat(p, "Zulrah");
  GearLock.beat(p, "Commander Zilyana");
  trident(p);
  carry(p, OCCULT_NECKLACE);
  carry(p, IMBUED_SARADOMIN_CAPE);
  const plan = BossAway.plan(p, npcId);
  assert.equal(plan.canIdle, true, plan.reason);
  const switched = plan.fight.killsPerHour;
  console.log(`# CoX at silver: ${whip.toFixed(2)} runs/h with the whip alone, ${switched.toFixed(2)} with the trident switch`);
  assert.equal(whip, 0);
  assert.ok(switched >= 0.8 && switched <= 1.1, `${switched}`);
  assert.deepEqual(GearSwitch.switchLines(plan.fight).length, 1);
  assert.match(GearSwitch.switchLines(plan.fight)[0], /^Switch: Trident of the swamp for the Olm's (head|right claw)/i);
});

test("the Boss log says which switch is used where, and the details still fit a phone upright", (t) => {
  const p = player(t);
  coxAtSilver(p);
  GearLock.beat(p, "Zulrah");
  trident(p);
  const boss = BossLog.BOSSES.find((entry) => entry.name === COX);
  const panel = BossLog.panelOf(p, boss);
  const lines = panel.idling.map(plain);
  // One line on a phone: the weapon's short name and the slowest fight it's for.
  assert.ok(lines.some((line) => /^Switch: Trident.*Olm's (head|right claw)/i.test(line)), lines.join(" | "));
  const { layoutView, gearOf, C, uid } = BossLog._test;
  const Loot = require("../plugins/bossmastery/mastery/Loot.BossMastery");
  const strings = new Map();
  const sender = p.getPacketSender();
  const sendString = sender.sendString.bind(sender);
  sender.sendString = (value, target) => { strings.set(target, String(value)); return sendString(value, target); };
  const phone = BossLog.layoutFor(512, 524).view;
  layoutView(p, phone, { panel, loot: Loot.lootOf({ core, emitCustomEvent: (name, payload) => PM.emitCustomEvent(name, payload) }, COX, BossLog.npcOf(COX)), gear: gearOf(p, COX) });
  assert.ok(Number(strings.get(uid(C.CONTENT_HEIGHT))) <= phone.height, `${strings.get(uid(C.CONTENT_HEIGHT))} > ${phone.height}`);
  // The check-in card (the page's loading screen) has the same line.
  const Idle = require("../plugins/idle/Idle.plugin");
  const set = BossAway.setOf(COX);
  const card = Idle._test.checkinOf(p, { logoutAt: Date.now() - 3_600_000, span: 3_600_000, xp: {}, items: {}, activity: "fighting Chambers of Xeric", kills: 1, taskKills: 0, damageTaken: 0, killed: {}, tokens: {}, boss: { npcId: set.npcId, boss: COX } });
  assert.ok(card.switches.some((line) => /^Switch: Trident of the swamp/i.test(line)), JSON.stringify(card.switches));
});

test("the live autopilot puts the switch on for the monster it engages, and the worn gear back after", (t) => {
  const p = player(t, { weapon: BRONZE_DAGGER });
  carry(p, RUNE_CROSSBOW);
  carry(p, RUNITE_BOLTS, 500);
  const state = {};
  const label = GearSwitch.apply(p, DAGANNOTH_REX, state, (who, id) => SlayerAway.estimate(who, id));
  assert.equal(label, "Rune crossbow");
  assert.equal(worn(p)[core.Equipment.WEAPON_SLOT], RUNE_CROSSBOW);
  assert.equal(worn(p)[core.Equipment.AMMUNITION_SLOT], RUNITE_BOLTS);
  assert.equal(core.CombatFactory.getMethod(p).type(), core.CombatType.RANGED);
  assert.ok(p.getInventory().contains(BRONZE_DAGGER));
  assert.equal(GearSwitch.restore(p, state), true);
  assert.equal(worn(p)[core.Equipment.WEAPON_SLOT], BRONZE_DAGGER);
  assert.ok(p.getInventory().contains(RUNE_CROSSBOW));
  assert.equal(GearSwitch.restore(p, state), false, "nothing more to put back");
});

test("multi-hit weapons in the fight maths: the scythe's extra hits on a large target, the macuahuitl's gated second half", (t) => {
  const SCYTHE = core.ItemIdentifiers.SCYTHE_OF_VITUR;
  const p = player(t);
  bow(p);
  const whip = BossAway.estimate(p, BossAway.setOf(COX).npcId).killsPerHour;
  const scythe = new core.Item(SCYTHE, 1);
  scythe.setMetaValue("scythe-of-vitur-charges", 20000);
  p.getEquipment().setItem(core.Equipment.WEAPON_SLOT, scythe);
  p.getEquipment().setItem(core.Equipment.SHIELD_SLOT, new core.Item(-1, 0));
  core.BonusManager.update(p);
  WeaponInterfaceManager.assign(p);
  const at = (npcId) => new core.NPC(npcId, p.getLocation().clone());
  const maiden = at(8360); // 6x6
  assert.ok(maiden.getSize() >= 3);
  assert.ok(Math.abs(SlayerAway.swingFactor(p, maiden, 40, 0.9) - (40 + 20 + 10) / 40) < 1e-9, "three hits, each half the one before");
  const small = [...Array(200).keys()].map((i) => 100 + i).find((id) => core.NpcDefinition.forId(id)?.getName?.() && core.NpcDefinition.forId(id).getSize?.() === 1);
  assert.equal(SlayerAway.swingFactor(p, at(small), 40, 0.9), 1, "one hit on a 1x1");
  // A raid run with the scythe now beats the whip, as live (it was slower counting one hit a swing).
  const runs = BossAway.estimate(p, BossAway.setOf(COX).npcId).killsPerHour;
  assert.ok(runs > whip * 1.05, `${runs} with the scythe, ${whip} with the whip`);
  // Dual macuahuitl: the second half only after an accurate first.
  const q = player(t, { weapon: core.ItemIdentifiers.DUAL_MACUAHUITL });
  assert.ok(Math.abs(SlayerAway.swingFactor(q, maiden, 40, 0.5) - (20 + 0.5 * 20) / 40) < 1e-9);
  assert.equal(SlayerAway.swingFactor(player(t), maiden, 40, 0.5), 1, "a whip is one hit");
});
