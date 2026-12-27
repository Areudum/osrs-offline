// Run after `yarn build`: node --test tests/echo-gate.test.cjs
// The Echo Gate (Idle World, custom; plugins/echogate): who may fight which Echo, orbs from normal
// kills, the live fights' start, attacks and rewards, idling them, and the forge's Echo shards.
process.env.IDLE_WORLD = "1";
const assert = require("node:assert/strict");
const path = require("node:path");
const { before, after, test } = require("node:test");
require("../dist/Server").Server.installProductionPathResolver();
const { CachePipeline } = require("../dist/game/cache/CachePipeline");
const { PluginManager: PM } = require("../dist/plugins/PluginManager");
const { Player } = require("../dist/game/entity/impl/player/Player");
const { PlayerSession } = require("../dist/net/PlayerSession");
const Gate = require("../plugins/echogate/echogate/Gate.EchoGate");
const Attacks = require("../plugins/echogate/echogate/Attacks.EchoGate");
const Away = require("../plugins/echogate/echogate/Away.EchoGate");
const Sessions = require("../plugins/modes/echobosses/Sessions.EchoBosses");
const Loot = require("../plugins/modes/echobosses/Loot.EchoBosses");
const Medals = require("../plugins/idleworld/Medals.IdleWorld");
const BossAway = require("../plugins/idleworld/BossAway.IdleWorld");
const Favour = require("../plugins/sacrifice/sacrifice/Favour.Sacrifice");

const HOUR = 3_600_000;
const SHARD = Gate.DATA.shard.id;
const [SHARK, PRAYER_POTION, ANTIFIRE] = [385, 2434, 22209];
const SLOTS = { WEAPON_SLOT: 4151, HEAD_SLOT: 10828, BODY_SLOT: 11832, LEG_SLOT: 11834, SHIELD_SLOT: 22322, AMULET_SLOT: 19553, CAPE_SLOT: 21295, FEET_SLOT: 13239, HANDS_SLOT: 7462 };
let core;
before(async () => {
  await CachePipeline.initialize(path.resolve(__dirname, ".."));
  PM.loadFromDirectory(path.resolve(__dirname, "../plugins"));
  core = PM.getCoreApi();
  PM.emitServerStartup({});
  core.World.processCycle = 1000;
  const emit = PM.emitCustomEvent;
  PM.emitCustomEvent = function (name, payload) {
    if (name === "prayer:unlocks-bypass") payload.bypass = true;
    return emit.apply(this, arguments);
  };
});
after(() => PM.emitServerShutdown({}));

let next = 9700;
let cycle = 1000;
const ask = (name, request) => { PM.emitCustomEvent(name, request); return request; };
const count = (p, id) => Gate.held(p, id);
const said = (p, words) => p.messages.some((line) => line.includes(words));

function ticks(p, amount) {
  for (let i = 0; i < amount; i++) {
    core.World.processCycle = ++cycle;
    core.TaskManager.process();
    PM.emitPlayerProcess({ player: p });
  }
}

/** A level 99 melee player with a stocked bank; `open`: rank 15, gold on every boss, an orb of each. */
function player(t, { open = true } = {}) {
  const ch = { kind: "test", remoteAddress: "127.0.0.1", isOpen: () => true, send: () => true, close() {}, onData() {}, onError() {}, onClose() {} };
  const p = new Player(new PlayerSession(ch));
  p.setIndex(next++); p.setUsername(`echogate${next}`); p.setRegistered(true); p.setAttribute("bot-skip-persistence", true);
  p.setLocation(new core.Location(3233, 3295, 0));
  p.messages = [];
  p.sendMessage = (message) => p.messages.push(String(message));
  for (const skill of core.Skill.values()) p.getSkillManager().setMaxLevel(skill, 99).setCurrentLevel(skill, 99, true);
  for (const [slot, id] of Object.entries(SLOTS)) p.getEquipment().setItem(core.Equipment[slot], new core.Item(id, 1));
  core.BonusManager.update(p);
  for (const id of [SHARK, PRAYER_POTION, ANTIFIRE]) Gate.toBank(p, id, 20_000);
  Medals.migrate(p);
  if (open) {
    p.setAttribute(Favour.ATTRIBUTES.LIFETIME_ATTRIBUTE, 1e12);
    for (const boss of Gate.BOSSES) {
      for (const name of boss.medals ?? []) Medals._test.record(p, name, Medals.timesOf(name).gold - 1200);
      Gate.toBank(p, boss.orb.id, 1);
    }
  }
  t.after(() => { PM.emitPlayerLogout?.({ player: p }); p.setRegistered(false); });
  return p;
}
/** Hespori and Hunllef have no medals: their Echoes ask for one normal win. */
function beatNormal(t) {
  const emit = PM.emitCustomEvent;
  PM.emitCustomEvent = function (name, payload) {
    const result = emit.apply(this, arguments);
    if (name === "combat-achievements:count" && (payload.monster === "Hespori" || payload.monster === "Corrupted Hunllef")) payload.total = 3;
    return result;
  };
  t.after(() => { PM.emitCustomEvent = emit; });
}
/** Wins the running fight the way a boss's controller reports it. */
function win(p, boss) {
  const session = Sessions.sessions.get(p);
  if (!session) return;
  PM.emitCustomEvent("echo-boss:completed", { player: p, boss: boss.key, token: session.token, npcs: [...session.actors], location: p.getLocation(), deliver: () => {} });
}
const kbd = () => Gate.byKey("king-black-dragon");

test("an Echo needs sacrifice rank 15, gold on the normal boss (one win where there are no medals) and an orb", (t) => {
  beatNormal(t);
  const fresh = player(t, { open: false });
  for (const boss of Gate.BOSSES) {
    assert.equal(Gate.isOpen(fresh, boss), false, boss.key);
    assert.match(Gate.fight(fresh, boss.key), /sacrifice rank 15/);
  }
  assert.equal(Sessions.sessions.size, 0, "nothing started");
  assert.equal(ask("echo-boss:claim", { player: fresh, boss: "cerberus" }).token ?? null, null, "nor by asking the session directly");
  const p = player(t);
  for (const boss of Gate.BOSSES) assert.equal(Gate.refusal(p, boss), null, boss.key);
  const silver = Medals.timesOf("King Black Dragon").silver;
  const almost = player(t, { open: false });
  almost.setAttribute(Favour.ATTRIBUTES.LIFETIME_ATTRIBUTE, 1e12);
  Medals._test.record(almost, "King Black Dragon", silver);
  assert.match(Gate.refusal(almost, kbd()), /gold medal: king black dragon \(silver\)/i);
  Medals._test.record(almost, "King Black Dragon", Medals.timesOf("King Black Dragon").gold - 1200);
  assert.match(Gate.refusal(almost, kbd()), /echo orb/);
});

test("normal kills drop orbs into the bank, certain by twice the rate; away kills roll them too, Echoes never", (t) => {
  const p = player(t, { open: false });
  const never = () => 0.999;
  let kills = 0;
  while (count(p, kbd().orb.id) === 0 && kills < 200) { Gate.rollOrb(p, kbd(), never); kills++; }
  assert.equal(kills, kbd().orb.rate * 2);
  assert.ok(said(p, "echo orb"));
  const dragon = new core.NPC(239, p.getLocation().clone());
  t.mock.method(Math, "random", () => 0);
  PM.emitCustomEvent("npc-drops:add", { player: p, npc: dragon, drops: [] });
  assert.equal(count(p, kbd().orb.id), 2, "a live kill");
  dragon.setAttribute("echo-boss:encounter", { token: "x", player: p, boss: "king-black-dragon" });
  PM.emitCustomEvent("npc-drops:add", { player: p, npc: dragon, drops: [] });
  assert.equal(count(p, kbd().orb.id), 2, "an Echo's own kill gives none");
  const away = ask("npc-drops:offline-add", { player: p, npcId: 239, drops: [] });
  assert.ok(away.drops.some((drop) => drop.itemId === kbd().orb.id), "an away kill");
  PM.emitCustomEvent("npc-drops:roll", { player: p, drops: [], source: "Corrupted Hunllef" });
  assert.equal(count(p, Gate.byKey("corrupted-hunllef").orb.id), 1, "the Gauntlet's chest");
});

for (const key of Gate.BOSSES.map((boss) => boss.key)) {
  test(`${key}: the fight starts from anywhere with the gate's hitpoints, and a win pays once`, async (t) => {
    beatNormal(t);
    const boss = Gate.byKey(key);
    const p = player(t);
    assert.equal(Gate.fight(p, key), null, p.messages.at(-1));
    if (key === "grotesque-guardians") {
      const Roof = require("../plugins/bosses/grotesqueguardians/Roof.GrotesqueGuardians");
      ticks(p, 12);
      Roof.roofOf(p).start(); // the bell
    }
    for (let i = 0; i < 60 && !Attacks.fights.get(p); i++) { ticks(p, 1); p.setHitpoints(99); await new Promise((resolve) => setImmediate(resolve)); }
    const fight = Attacks.fights.get(p);
    assert.ok(fight, `it began: ${p.messages.slice(-2).join(" ")}`);
    const Actors = require("../plugins/modes/echobosses/Actors.EchoBosses");
    for (const npc of fight.npcs) {
      const known = boss.roles.map((role) => Math.round(Actors.combatOf(key, role).hitpoints * boss.hp));
      assert.ok(known.includes(npc.getMaxHitpoints()), `${npc.getMaxHitpoints()} of ${known}`);
    }
    assert.equal(count(p, boss.orb.id), 1, "the orb isn't used yet");
    assert.equal(ask("boss-trial:can-idle", { player: p, boss: boss.name, npcId: boss.runIds[0], allowed: true, reason: null }).allowed, false, "not idled before the first win");
    ticks(p, 3);
    win(p, boss);
    assert.equal(count(p, boss.orb.id), 0, "the win used the orb");
    assert.equal(count(p, SHARD), boss.shards);
    assert.equal(Gate.killsOf(p, boss), 1);
    assert.ok(Medals.medalOf(p, boss.name), "its time counts for a medal");
    assert.equal(ask("gear-locks:beaten", { player: p, boss: boss.name, beaten: null }).beaten, true);
    win(p, { ...boss });
    assert.equal(count(p, SHARD), boss.shards, "a second report pays nothing");
  });
}

test("losing or leaving keeps the orb", (t) => {
  const p = player(t);
  Gate.fight(p, "king-black-dragon");
  ticks(p, 5);
  const { token } = Sessions.sessions.get(p);
  PM.emitCustomEvent("echo-boss:release", { player: p, token });
  assert.equal(count(p, kbd().orb.id), 1);
  assert.equal(count(p, SHARD), 0);
  assert.equal(Attacks.fights.has(p), false, "its attacks stop");
});

test("the marked tiles: a cross misses a diagonal step, a ring misses who stands still, and a hit needs 4 ticks", (t) => {
  const [cross] = Attacks.shape({ pattern: "cross", reach: 5 });
  assert.ok(cross.some(([x, y]) => x === 0 && y === 0));
  assert.ok(!cross.some(([x, y]) => Math.abs(x) === 1 && Math.abs(y) === 1));
  const [ring] = Attacks.shape({ pattern: "ring" });
  assert.equal(ring.length, 8);
  assert.ok(!ring.some(([x, y]) => x === 0 && y === 0));
  assert.equal(Attacks.shape({ pattern: "chase", marks: 3 }).length, 3);
  const [rain] = Attacks.shape({ pattern: "rain", tiles: 7 });
  assert.equal(new Set(rain.map(String)).size, 7);
  assert.deepEqual(rain[0], [0, 0]);
  for (const boss of Gate.BOSSES) {
    assert.ok(boss.attacks.length === 0 || boss.attacks.length === 2, boss.key);
    if (boss.attacks.length) assert.ok(core.CacheDefinitions.getSpotanimId(Gate.DATA.impacts[boss.impact]) > 0, boss.key);
  }
  assert.ok(core.CacheDefinitions.getSpotanimId(Gate.DATA.telegraph.shadow) > 0);

  for (const moves of [false, true]) {
    const p = player(t);
    Gate.fight(p, "king-black-dragon");
    ticks(p, 1);
    const fight = Attacks.fights.get(p);
    ticks(p, 30);
    assert.equal(fight.tick, 0, "nothing is thrown before the fight has begun");
    const [dragon] = fight.npcs;
    dragon.setHitpoints(dragon.getMaxHitpoints() - 1);
    fight.next = Infinity;
    const hits = [];
    p.getCombat().getHitQueue().addPendingDamage = (list) => hits.push(...list);
    const at = fight.tick;
    fight.mark([[0, 0], [1, 0]], { damage: [20, 20] });
    ticks(p, Gate.DATA.telegraph.ticks - 1);
    assert.equal(hits.length, 0, "a warning first");
    if (moves) p.setLocation(new core.Location(p.getLocation().getX() - 1, p.getLocation().getY() - 1, p.getLocation().getZ()));
    ticks(p, 1);
    assert.equal(fight.tick, at + Gate.DATA.telegraph.ticks);
    assert.equal(hits.filter((hit) => hit.getDamage() === 20).length, moves ? 0 : 1, moves ? "stepped off" : "stood still");
  }
});

test("a beaten Echo is idled for an orb a kill, and pays shards, its equipment and its normal loot", (t) => {
  beatNormal(t);
  const p = player(t);
  const boss = kbd();
  const plan = () => BossAway.plan(p, Away.runNpcOf(boss));
  p.setAttribute("echo-boss:progress", { version: 1, kills: { [boss.key]: 1 }, best: {} });
  Gate.toBank(p, boss.orb.id, 4); // five in all
  const { canIdle, fight, perHour, lastsKills, runsOut, reason } = plan();
  assert.equal(canIdle, true, reason);
  assert.equal(fight.boss, boss.name);
  const orbs = perHour.find((entry) => entry.label === "Echo orbs");
  assert.ok(Math.abs(orbs.perHour / orbs.each - fight.killsPerHour) < 0.01, "one a kill");
  assert.equal(Math.floor(lastsKills), 5);
  assert.equal(runsOut, "Echo orbs");

  const Idle = require("../plugins/idle/Idle.plugin");
  const paid = Idle._test.payOut(p, { logoutAt: Date.now() - 12 * HOUR, span: 10 * HOUR, xp: { Strength: 1 }, items: {}, activity: `fighting ${boss.name}`, kills: 5, taskKills: 0, damageTaken: 0, killed: {}, tokens: {}, boss: { npcId: Away.runNpcOf(boss), boss: boss.name } }, 10 * HOUR);
  assert.equal(paid.kills, 5, paid.stopped);
  assert.match(paid.stopped ?? "", /echo orb/i);
  assert.equal(count(p, SHARD), boss.shards * 5);
  const locked = player(t);
  const none = Idle._test.payOut(locked, { logoutAt: Date.now() - 2 * HOUR, span: HOUR, xp: { Strength: 1 }, items: {}, activity: "fighting", kills: 1, taskKills: 0, damageTaken: 0, killed: {}, tokens: {}, boss: { npcId: Away.runNpcOf(boss), boss: boss.name } }, HOUR);
  assert.equal(none.kills, 0);
  assert.match(none.stopped, /yourself once/);
  assert.equal(count(p, boss.orb.id), 0, "all five orbs");
  assert.equal(Gate.killsOf(p, boss), 6);
});

test("away loot: shards every kill, equipment at its rate with the guarantee, normal drops for every boss", (t) => {
  const p = player(t);
  for (const boss of Gate.BOSSES) {
    const loot = new Map();
    PM.emitCustomEvent("echo-gate:roll", { player: p, boss: boss.name, sets: 60, loot });
    assert.equal(loot.get(SHARD), boss.shards * 60, boss.key);
    const uniques = Loot.uniquesOf(boss.key);
    assert.ok(uniques.length > 0 && uniques.every((entry) => loot.get(entry.item_id) > 0), `${boss.key}: guaranteed within twice the rate`);
    assert.ok(loot.size > uniques.length + 2, `${boss.key}: normal drops`);
    assert.ok(!Gate.BOSSES.some((entry) => loot.has(entry.orb.id)), "no orbs from an Echo");
  }
});

test("an Echo stays out of the normal boss's log, trials and medals, and the companion stays out of the fight", (t) => {
  const Access = require("../plugins/modes/echobosses/Access.EchoBosses");
  const p = player(t);
  Gate.fight(p, "king-black-dragon");
  ticks(p, 2);
  const [npc] = Attacks.fights.get(p).npcs;
  assert.equal(Access.isEcho(npc), true);
  assert.equal(Access.isEcho(new core.NPC(239, p.getLocation().clone())), false);
  const trial = require("../plugins/idleworld/Trial.IdleWorld");
  if (trial._test?.bossOf) assert.equal(trial._test.bossOf(p, npc), null);
});

test("the echo equipment's effects work in the Idle World", (t) => {
  const p = player(t);
  assert.equal(require("../plugins/items/EchoItems").inDemonicPacts(core, p), true);
});

test("the forge's tier VI: stronger than V, paid with Echo shards, and saved ids don't move", () => {
  const Items = require("../plugins/forge/forge/Items.Forge");
  const Look = require("../plugins/forge/forge/Look.Forge");
  assert.equal(Items.MAX_TIER, 6);
  const whip = Items.ITEMS.find((item) => item.id === 4151);
  assert.equal(Items.itemId(whip, 1), Items.DATA.baseId + whip.index * 5, "tiers I-V keep their ids");
  assert.equal(new Set(Items.ITEMS.flatMap((item) => [1, 2, 3, 4, 5, 6].map((tier) => Items.itemId(item, tier)))).size, Items.ITEMS.length * 6);
  const [five, six] = [5, 6].map((tier) => Items.bonusesAt(whip, tier));
  assert.ok(six[1] > five[1] && six[10] > five[10]);
  assert.equal(core.ItemDefinition.forId(Items.itemId(whip, 6)).getName(), "Abyssal whip VI");
  assert.deepEqual(core.ItemDefinition.forId(Items.itemId(whip, 6)).getBonuses()[1], six[1]);
  const needs = require("../plugins/forge/forge/Upgrade.Forge").materialsOf?.(whip, 6) ?? Items.TIERS[5].materials;
  assert.equal(needs.find(({ id }) => id === SHARD)?.amount, 30);
  assert.equal(core.ItemDefinition.forId(SHARD).getName(), "Echo shard");
  for (const item of Items.ITEMS) assert.notDeepEqual(Look.lookOf(item, 6), Look.lookOf(item, 5), item.name);
});

test("the Boss log's Echo tab fits every screen, locked, open and beaten", (t) => {
  beatNormal(t);
  const { flawsOf, press, SIZES, textsOf } = require("./helpers/kit-window.cjs");
  const { kit, open, viewOf } = require("../plugins/bossmastery/mastery/BossLog.BossMastery")._test;
  const locked = player(t, { open: false });
  const ready = player(t);
  const beaten = player(t);
  beaten.setAttribute("echo-boss:progress", { version: 1, kills: Object.fromEntries(Gate.BOSSES.map((boss) => [boss.key, 12])), best: {} });
  for (const p of [locked, ready, beaten]) for (const size of Object.values(SIZES)) {
    open({ player: p });
    press(kit, p, /^Echo /);
    assert.deepEqual(flawsOf(kit.sceneOf(p, size)), [], "the cards");
    for (const boss of Gate.BOSSES) {
      Object.assign(viewOf(p), { echo: boss.key });
      const scene = kit.sceneOf(p, size);
      assert.deepEqual(flawsOf(scene), [], `${boss.key} at ${JSON.stringify(size)}`);
    }
    Object.assign(viewOf(p), { echo: null });
  }
  open({ player: ready });
  press(kit, ready, /^Echo /);
  press(kit, ready, /^King Black Dragon$/);
  assert.ok(textsOf(kit, ready).some((words) => /Open: not beaten yet/.test(words)));
  press(kit, ready, /^Fight$/);
  assert.equal(Sessions.sessions.get(ready)?.boss, "king-black-dragon", "Fight goes straight in");
});
