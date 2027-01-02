// Run after `yarn build`: node --test tests/idle-boss-sets.test.cjs
// Bosses idled as a whole set of fights (custom, Idle World only): the Royal Titans, both Hunllefs and
// the Fortis Colosseum (plugins/idleworld/AwaySet.IdleWorld.js and each boss's Away file).
process.env.IDLE_WORLD = "1";
const assert = require("node:assert/strict");
const path = require("node:path");
const { before, after, test } = require("node:test");
require("../dist/Server").Server.installProductionPathResolver();
const { CachePipeline } = require("../dist/game/cache/CachePipeline");
const { PluginManager: PM } = require("../dist/plugins/PluginManager");
const { Player } = require("../dist/game/entity/impl/player/Player");
const { PlayerSession } = require("../dist/net/PlayerSession");
const BossAway = require("../plugins/idleworld/BossAway.IdleWorld");
const Medals = require("../plugins/idleworld/Medals.IdleWorld");

const HOUR = 3_600_000;
const BOSSES = ["Royal Titans", "Crystalline Hunllef", "Corrupted Hunllef", "Fortis Colosseum"];
let core;
before(async () => {
  await CachePipeline.initialize(path.resolve(__dirname, ".."));
  PM.loadFromDirectory(path.resolve(__dirname, "../plugins"));
  core = PM.getCoreApi();
  PM.emitServerStartup({});
});
after(() => PM.emitServerShutdown({}));

let next = 9300;
function player(t, { level = 99, gear = {}, bank = [] } = {}) {
  const ch = { kind: "test", remoteAddress: "127.0.0.1", isOpen: () => true, send: () => true, close() {}, onData() {}, onError() {}, onClose() {} };
  const p = new Player(new PlayerSession(ch));
  p.setIndex(next++); p.setUsername(`sets${next}`); p.setRegistered(true); p.setAttribute("bot-skip-persistence", true);
  p.setLocation(new core.Location(3233, 3295, 0));
  p.messages = [];
  p.sendMessage = (message) => p.messages.push(String(message));
  for (const skill of core.Skill.values()) p.getSkillManager().setMaxLevel(skill, level).setCurrentLevel(skill, level, true);
  for (const [slot, id] of Object.entries(gear)) p.getEquipment().setItem(core.Equipment[slot], new core.Item(id, 1));
  for (const [id, amount] of bank) p.getBank(0).add(new core.Item(id, amount), true);
  core.BonusManager.update(p);
  t.after(() => p.setRegistered(false));
  return p;
}
const MELEE = { WEAPON_SLOT: 22325, HEAD_SLOT: 26382, BODY_SLOT: 26384, LEG_SLOT: 26386, AMULET_SLOT: 19553, CAPE_SLOT: 21295, HANDS_SLOT: 22981, FEET_SLOT: 13239, RING_SLOT: 11773 };
const SUPPLIES = [[385, 20_000], [2434, 5_000], [3024, 5_000]];
const count = (p, monster) => { const r = { player: p, monster, total: null }; PM.emitCustomEvent("combat-achievements:count", r); return r.total ?? 0; };
const estimate = (p, boss) => BossAway.estimate(p, BossAway.setOf(boss).npcId, { team: null });
const bankOf = (p) => new Map(p.getBank(0).getItems().filter(Boolean).filter((item) => item.getId() > 0).map((item) => [item.getId(), item.getAmount()]));

test("each is a set of its own, at a sensible rate", (t) => {
  const p = player(t, { gear: MELEE, bank: SUPPLIES });
  const between = { "Royal Titans": [6, 40], "Crystalline Hunllef": [3, 7.5], "Corrupted Hunllef": [2.5, 7], "Fortis Colosseum": [0.8, 4] };
  for (const boss of BOSSES) {
    const fight = estimate(p, boss);
    const plain = fight.killsPerHour / fight.speed.factor;
    console.log("OUT", boss, plain.toFixed(2), Math.round(fight.fightTicks * 0.6), JSON.stringify(fight.xpPerKill));
    assert.equal(fight.boss, boss);
    assert.equal(fight.speed.factor, 0.6, "no medal yet");
    assert.ok(plain >= between[boss][0] && plain <= between[boss][1], `${boss}: ${plain} an hour`);
  }
});

test("the time between kills is the boss's own respawn, and Vardorvis's Defence falls", (t) => {
  const p = player(t, { gear: MELEE, bank: SUPPLIES });
  const between = (npcId) => { const fight = BossAway.estimate(p, npcId, { team: null }); return Math.round((fight.ticksPerKill - fight.fightTicks) * 0.6); };
  // 20 or 28 seconds to the next one, and 15 of a bank trip every five kills.
  for (const npcId of [13668, 12223, 5862, 6615, 6609]) assert.equal(between(npcId), 35, `npc ${npcId}`);
  assert.equal(between(13685), 43, "Amoxliatl");
  const supplies = require("../plugins/idleworld/data/boss-supplies.json");
  const falling = BossAway.estimate(p, 12223, { team: null }).fightTicks;
  const kept = supplies.averageDefence["12223"];
  delete supplies.averageDefence["12223"];
  const full = BossAway.estimate(p, 12223, { team: null }).fightTicks;
  supplies.averageDefence["12223"] = kept;
  assert.ok(falling < full * 0.95, `${falling} against ${full} ticks`);
});

test("a Hunllef is fought in what's made inside: your levels count, your gear, supplies and companion don't", (t) => {
  const dressed = player(t, { gear: MELEE, bank: SUPPLIES });
  const bare = player(t);
  const low = player(t, { level: 70 });
  const worn = dressed.getEquipment().getItems().map((item) => item?.getId());
  for (const boss of ["Crystalline Hunllef", "Corrupted Hunllef"]) {
    const fight = estimate(bare, boss);
    assert.equal(estimate(dressed, boss).fightTicks, fight.fightTicks, "gear makes no difference");
    assert.ok(estimate(low, boss).fightTicks > fight.fightTicks * 1.1, "levels do");
    const supplies = BossAway.suppliesPerKill(bare, fight.npcId, fight);
    assert.deepEqual([supplies.hitpoints, supplies.prayerPoints, Object.keys(supplies.items).length, Object.keys(supplies.doses).length], [0, 0, 0, 0]);
    assert.ok(BossAway.isInside(boss));
    assert.equal(fight.members.length, 2, "two weapons, half each");
    assert.notEqual(fight.members[0].loadout.style, fight.members[1].loadout.style);
  }
  assert.deepEqual(dressed.getEquipment().getItems().map((item) => item?.getId()), worn, "the worn gear is back on");
});

test("idling needs one real kill, then pays kills, loot and the count", (t) => {
  const Idle = require("../plugins/idle/Idle.plugin");
  const unique = { "Royal Titans": [30640], "Crystalline Hunllef": [23962], "Corrupted Hunllef": [23962, 23859], "Fortis Colosseum": [28924, 28947] };
  for (const boss of BOSSES) {
    const p = player(t, { gear: MELEE, bank: SUPPLIES });
    const npcId = BossAway.setOf(boss).npcId;
    const run = () => Idle._test.payOut(p, { logoutAt: Date.now() - 10 * HOUR, span: HOUR, xp: {}, items: {}, activity: "fighting", kills: 0, taskKills: 0, damageTaken: 0, killed: {}, boss: { npcId, boss } }, 10 * HOUR);
    assert.equal(run().kills, 0, `${boss} is locked at first`);
    PM.emitCustomEvent("combat-achievements:kill", { player: p, monster: boss, count: 1 });
    const event = require("../plugins/idleworld/data/boss-supplies.json").bosses[boss].set.countEvent;
    PM.emitCustomEvent(event, { player: p, boss, amount: 1 });
    const before = count(p, boss);
    const result = run();
    assert.ok(result.kills > 0, `${boss}: ${result.stopped}`);
    assert.equal(count(p, boss) - before, result.kills, `${boss}: counted`);
    const bank = bankOf(p);
    console.log("OUT", boss, result.kills, [...result.made].map(([id, n]) => `${core.ItemDefinition.forId(id).getName()} x${n}`).join(", ").slice(0, 420));
    if (boss === "Royal Titans") assert.ok(!result.made.has(30640), "a looted corpse keeps its pages");
    else for (const id of unique[boss]) assert.ok(result.made.has(id), `${boss}: item ${id}`);
    for (const id of [23859, 28947]) assert.ok((bank.get(id) ?? 0) <= 1, "one cape, one quiver");
  }
});

test("the Boss log's Idle starts each at once, and a fast kill earns a medal", (t) => {
  const started = [];
  const emit = PM.emitCustomEvent;
  PM.emitCustomEvent = function (name, payload) { if (name === "idle:start-boss") { started.push(payload.boss); return; } return emit.apply(this, arguments); };
  t.after(() => { PM.emitCustomEvent = emit; });
  const p = player(t, { gear: MELEE });
  for (const boss of BOSSES) {
    const request = { player: p, boss, handled: false };
    PM.emitCustomEvent("boss-log:idle", request);
    assert.equal(request.handled, true, boss);
    PM.emitCustomEvent("idle-medals:run-timed", { player: p, boss, ms: Medals.timesOf(boss).silver, what: "kill" });
    assert.equal(Medals.medalOf(p, boss), "silver", boss);
    assert.equal(estimate(p, boss).speed.factor, 1);
  }
  assert.deepEqual(started, BOSSES);
});

test("boss cores found away are banked and shown in that boss's loot", (t) => {
  const Idle = require("../plugins/idle/Idle.plugin")._test;
  const CORE = 52000;
  const p = player(t, { gear: MELEE, bank: SUPPLIES });
  PM.emitCustomEvent("royal-titans:away-count", { player: p, boss: "Royal Titans", amount: 3 });
  p.getInventory().resetItems(); // those kills may have dropped one
  let result = null;
  const emit = PM.emitCustomEvent;
  t.mock.method(PM, "emitCustomEvent", function (name, event) { if (name === "idle:paid-out" && event.player === p) result = event.result; return emit.call(this, name, event); });
  p.setAttribute("idle:task", { id: "cores", logoutAt: Date.now() - 20 * HOUR, span: HOUR, xp: {}, items: {}, activity: "Royal Titans", kills: 0, taskKills: 0, boss: { boss: "Royal Titans", npcId: BossAway.setOf("Royal Titans").npcId } });
  Idle.loggedIn({ player: p });
  assert.ok(result, "paid");
  const banked = p.getBank(core.Bank.getTabForItem(p, CORE)).getAmount(CORE);
  assert.ok(banked > 0, `cores are in the bank after ${result.kills} kills`);
  assert.equal(p.getInventory().getAmount(CORE), 0);
  assert.equal(result.made.get(CORE), banked);
  const section = require("../plugins/idle/Loot.Idle").of(result.made).find(({ name }) => name === "Royal Titans");
  assert.deepEqual(section.items.find(([id]) => id === CORE), [CORE, banked]);
});
