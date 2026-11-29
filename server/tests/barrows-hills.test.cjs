// Run after `yarn build`: node --test tests/barrows-hills.test.cjs
// The Barrows brothers on their mounds (plugins/minigames/barrows/Hills.Barrows.js): six permanent,
// non-aggressive brothers, each kill dropping his own pieces (1/100 each) and a chest common roll,
// with luck from "drops:chance" source "Barrows", and every set of six counting a Barrows chest.
const assert = require("node:assert/strict");
const path = require("node:path");
const { test, before } = require("node:test");

const { Server } = require("../dist/Server");
Server.installProductionPathResolver();
const { CachePipeline } = require("../dist/game/cache/CachePipeline");
const { PluginManager } = require("../dist/plugins/PluginManager");
const { Player } = require("../dist/game/entity/impl/player/Player");

let core;
let Barrows;
let Hills;
const hooks = { events: new Map(), deaths: [], startup: [], areas: [], spawns: [] };
const chanceRules = [];

before(async () => {
  await CachePipeline.initialize(path.resolve(__dirname, ".."));
  core = PluginManager.getCoreApi();
  Barrows = require("../plugins/minigames/Barrows.plugin");
  Hills = Barrows._test.Hills;
  const emit = (name, request) => {
    if (name === "drops:chance") request.rules.push(...chanceRules);
    for (const handler of hooks.events.get(name) ?? []) handler(request);
  };
  Barrows.register(new Proxy({
    core,
    getWorld: () => core.World,
    getRegionManager: () => core.RegionManager,
    getTaskManager: () => core.TaskManager,
    emitCustomEvent: emit,
    onCustomEvent: (name, handler) => hooks.events.set(name, [...(hooks.events.get(name) ?? []), handler]),
    onNpcDeath: (handler) => hooks.deaths.push(handler),
    onServerStartup: (handler) => hooks.startup.push(handler),
    registerArea: (area) => hooks.areas.push(area),
    spawnNpc: (definition) => hooks.spawns.push(definition),
  }, { get: (target, key) => (key in target ? target[key] : () => {}) }));
});

const BROTHERS = () => Barrows._test.BROTHERS;
const pieces = (index) => Barrows._test.EQUIPMENT.slice(index * 4, index * 4 + 4);
const COMMONS = () => {
  const I = core.ItemIdentifiers;
  return new Set([I.COINS, I.MIND_RUNE, I.CHAOS_RUNE, I.DEATH_RUNE, I.BLOOD_RUNE, I.BOLT_RACK, I.LOOP_HALF_OF_KEY, I.TOOTH_HALF_OF_KEY, I.DRAGON_MED_HELM]);
};

function hillNpc(index, unique = Hills.UNIQUE_PREFIX + index) {
  return { getId: () => BROTHERS()[index].npcId, getUniqueKey: () => unique };
}

function player() {
  const subject = new Player(null);
  subject.setUsername("barrows-hills");
  const messages = [];
  subject.getPacketSender = () => new Proxy({}, { get: (_target, key) => (key === "sendMessage" ? (text) => messages.push(text) : () => {}) });
  subject.sendMessage = (text) => messages.push(text);
  return Object.assign(subject, { messages, isPlayer: () => true, getAsPlayer: () => subject });
}

function withRandom(values, action) {
  const random = Math.random;
  let i = 0;
  Math.random = () => (i < values.length ? values[i++] : random());
  try { return action(); } finally { Math.random = random; }
}

test("Barrows hills: three of each brother stand on his own mound at startup", () => {
  hooks.startup.forEach((handler) => handler({}));
  assert.equal(hooks.spawns.length, 18);
  hooks.spawns.forEach((spawn, n) => {
    const index = Math.floor(n / 3);
    const brother = BROTHERS()[index];
    assert.equal(spawn.id, brother.npcId);
    assert.equal(spawn.z, 0);
    assert.equal(brother.mound.inside(new core.Location(spawn.x, spawn.y, 0)), true, "on top of his own mound");
    assert.equal(spawn.unique, `barrows:hill:${index}:${n % 3}`);
    assert.equal(spawn.wanderRadius, 2);
    assert.equal(Hills.hillBrother({ getId: () => spawn.id, getUniqueKey: () => spawn.unique }), index);
  });
});

test("Barrows hills: only the hill brothers are told apart; the crypts' brothers keep the old rules", () => {
  assert.equal(Hills.hillBrother(hillNpc(3)), 3);
  assert.equal(Hills.hillBrother(hillNpc(3, null)), -1, "a crypt brother has no hill key");
  assert.equal(Hills.hillBrother(hillNpc(3, "barrows:hill:1")), -1, "another brother's key");
  const [area] = hooks.areas;
  assert.equal(area.getName(), "Barrows hills");
  assert.equal(area.npcAggression(player(), hillNpc(0)), false, "not aggressive on his mound");
  assert.equal(area.npcAggression(player(), hillNpc(0, null)), null);
  const respawn = { npc: hillNpc(2), ticks: 25 };
  Hills.respawnTicks(respawn);
  assert.equal(respawn.ticks, 50, "back 30 seconds after a kill");
});

test("Barrows hills: each piece is 1 in 100, at most one a kill, with one chest common roll every kill", () => {
  const dharok = pieces(1);
  // The piece roll is Math.random() * 100 against four weights of 1.
  for (const [draw, expected] of [[0.005, dharok[0]], [0.015, dharok[1]], [0.025, dharok[2]], [0.035, dharok[3]], [0.045, null]]) {
    const loot = withRandom([draw], () => Hills.rollKill(1, false));
    const won = loot.map((item) => item.getId()).filter((id) => dharok.includes(id));
    assert.deepEqual(won, expected === null ? [] : [expected], `draw ${draw}`);
    assert.equal(loot.filter((item) => COMMONS().has(item.getId())).length, 1, "one common roll");
  }
  const kills = 200_000;
  const counts = new Map();
  for (let i = 0; i < kills; i++) {
    for (const item of Hills.rollKill(1, false)) counts.set(item.getId(), (counts.get(item.getId()) ?? 0) + 1);
  }
  for (const id of dharok) {
    const rate = (counts.get(id) ?? 0) / kills;
    assert.ok(rate > 0.0085 && rate < 0.0115, `piece ${id} at ${rate}, about 1/100`);
  }
  for (const other of pieces(0)) assert.equal(counts.get(other) ?? 0, 0, "never another brother's piece");
  const clues = (counts.get(core.ItemIdentifiers.CLUE_SCROLL_ELITE_) ?? 0) / kills;
  assert.ok(clues > 0.004 && clues < 0.006, `elite clue at ${clues}, the chest's 1/200`);
});

test("Barrows hills: drops:chance with source Barrows makes the pieces likelier, as it does the chest's", () => {
  chanceRules.push({ pattern: /^Karil/, multiplier: 3 });
  try {
    const boost = Barrows._test.chestBoost(player());
    assert.equal(boost(pieces(3)[0]), 3);
    const kills = 100_000;
    let won = 0;
    for (let i = 0; i < kills; i++) won += Hills.rollKill(3, false, boost).filter((item) => pieces(3).includes(item.getId())).length;
    const rate = won / kills;
    assert.ok(rate > 0.11 && rate < 0.13, `four pieces at three times 1/100: ${rate}`);
  } finally {
    chanceRules.length = 0;
  }
});

test("Barrows hills: a hill brother's loot joins his kill through npc-drops:add; a crypt brother's does not", () => {
  const subject = player();
  const drops = [];
  Hills.addDrops({ player: subject, npc: hillNpc(5), npcId: BROTHERS()[5].npcId, drops });
  assert.ok(drops.length >= 1);
  assert.ok(drops.every((drop) => Number.isInteger(drop.itemId) && drop.amount > 0));
  const crypt = [];
  Hills.addDrops({ player: subject, npc: hillNpc(5, null), npcId: BROTHERS()[5].npcId, drops: crypt });
  assert.deepEqual(crypt, []);
});

test("Barrows hills: every set of all six brothers counts one Barrows chest", () => {
  const subject = player();
  const kill = (index) => Hills.brotherKilled({ npc: hillNpc(index), killer: subject });
  [0, 1, 2, 2, 3, 4].forEach(kill);
  assert.equal(Barrows._test.getRun(subject).chests, 0, "five different brothers");
  kill(5);
  assert.equal(Barrows._test.getRun(subject).chests, 1);
  assert.ok(subject.messages.some((text) => text.includes("Your Barrows chest count is: <col=ff0000>1</col>.")));
  assert.equal(subject.getAttribute(Hills.SET_ATTRIBUTE), 0, "the next set starts empty");
  const count = { player: subject, category: "Barrows Chests", count: 0 };
  for (const handler of hooks.events.get("collection-log:category-count")) handler(count);
  assert.equal(count.count, 1, "the collection log's Barrows Chests count");
  Hills.brotherKilled({ npc: hillNpc(0, null), killer: subject });
  assert.equal(subject.getAttribute(Hills.SET_ATTRIBUTE), 0, "a crypt brother is not a hill kill");
});
