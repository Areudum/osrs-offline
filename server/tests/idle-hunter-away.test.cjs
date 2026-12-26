// Run after `yarn build`: node --test tests/idle-hunter-away.test.cjs
// Every Hunter method the game has keeps going while you're away in the Idle World, at its fixed
// rate (plugins/idle/Idle.plugin.js taskFrom, plugins/idleworld/GatherAway.IdleWorld.js,
// plugins/skills/hunter/Traps.Hunter.js awayRate): the Wilderness's black chinchompas too.
process.env.IDLE_WORLD = "1";
const assert = require("node:assert/strict");
const path = require("node:path");
const { before, after, test } = require("node:test");
require("../dist/Server").Server.installProductionPathResolver();
const { CachePipeline } = require("../dist/game/cache/CachePipeline");
const { PluginManager: PM } = require("../dist/plugins/PluginManager");
const { Player } = require("../dist/game/entity/impl/player/Player");
const { PlayerSession } = require("../dist/net/PlayerSession");

const HOUR = 3_600_000;
const BLACK_CHINS = [3142, 3772, 0]; // the hub teleport's spot, level 32 Wilderness
let core;
let Idle;
let Traps;
let Methods;
let H;
before(async () => {
  await CachePipeline.initialize(path.resolve(__dirname, ".."));
  PM.loadFromDirectory(path.resolve(__dirname, "../plugins"));
  core = PM.getCoreApi();
  PM.emitServerStartup({});
  Idle = require("../plugins/idle/Idle.plugin")._test;
  Traps = require("../plugins/skills/hunter/Traps.Hunter");
  Methods = require("../plugins/idleworld/GatherMethods.IdleWorld");
  H = require("../plugins/skills/hunter/Context.Hunter").H.data;
});
after(() => PM.emitServerShutdown({}));

let next = 9800;
function player(t, level, at) {
  const ch = { kind: "test", remoteAddress: "127.0.0.1", isOpen: () => true, send: () => true, close() {}, onData() {}, onError() {}, onClose() {} };
  const p = new Player(new PlayerSession(ch));
  p.setIndex(next++); p.setUsername(`hunteraway${next}`); p.setRegistered(true); p.setAttribute("bot-skip-persistence", true);
  p.setLocation(new core.Location(...at));
  p.sendMessage = () => {};
  for (const skill of core.Skill.values()) p.getSkillManager().setMaxLevel(skill, level).setCurrentLevel(skill, level, true);
  const I = core.ItemIdentifiers;
  for (const id of [I.BOX_TRAP, I.BIRD_SNARE, I.ROPE, I.SMALL_FISHING_NET, I.MAGIC_BOX, I.LOGS, I.KNIFE, I.BANANA]) p.getInventory().add(new core.Item(id, 6));
  t.after(() => { Idle.sessions.delete(p); p.setRegistered(false); });
  return p;
}
/** A Hunter run as measured: Hunter XP for ten minutes, the trap line's catches tallied. */
function hunting(p, creature) {
  if (creature) {
    const tally = Traps._test.huntTally(p, creature.trap);
    tally.results = 10;
    tally.creatures.set(creature.npc, 10);
  }
  const now = Date.now();
  const run = { start: now - 600_000, last: now, skill: "Hunter", xp: new Map([["Hunter", 5000]]), drops: new Map([["Hunter", 20]]),
    before: new Map(), tokensBefore: {}, announced: true, kills: 0, taskKills: 0, damageTaken: 0, killed: new Map(), bankTrips: 0 };
  Idle.sessions.set(p, run);
  return run;
}
const npcName = (npcId) => core.NpcDefinition.forId(npcId)?.getName?.();

test("black chinchompas in the Wilderness keep going while you're away, at an OSRS-like rate", (t) => {
  const p = player(t, 80, BLACK_CHINS);
  assert.ok(core.Wilderness.isIn(p), "the spot is in the Wilderness");
  const black = H.creatures.find((creature) => npcName(creature.npc) === "Black chinchompa");
  const run = hunting(p, black);
  assert.equal(Idle.awayNotice(p, run), null);
  assert.equal(Idle.awayNote(p), null, "no \"Hunter doesn't continue while you're away\"");
  assert.match(String(Idle.awayStatus(p)), /hunting/);
  const task = Idle.taskFrom(p, run);
  assert.ok(task?.gather, "paid at the box traps' fixed rate");
  assert.equal(task.gather.target.creatureNpc, black.npc);
  task.logoutAt = Date.now() - HOUR;
  const result = Idle.payOut(p, task);
  const caught = result.made.get(core.ItemIdentifiers.BLACK_CHINCHOMPA) ?? 0;
  // Wiki (Chinchompa hunting): a few hundred to about a thousand black chinchompas an hour.
  assert.ok(caught >= 300 && caught <= 1100, `${caught} black chinchompas an hour at 80`);
  const xp = result.levels.find(([name]) => name === "Hunter")?.[1] ?? 0;
  assert.ok(Math.abs(xp - caught * black.xp) <= black.xp * 2, `${xp} Hunter XP for ${caught} catches`);
});

test("chinchompas away stay at OSRS rates: no more than the Wiki's best, no less than playing without tick manipulation", (t) => {
  const { perHour } = require("../plugins/idleworld/GatherAway.IdleWorld");
  // Wiki (Hunter training): XP an hour without and with tick manipulation. Black: solo, and its 300,000 cap.
  const wiki = [
    ["Carnivorous chinchompa", [2557, 2915, 0], 80, 115_000, 163_000],
    ["Carnivorous chinchompa", [2557, 2915, 0], 90, 136_000, 193_000],
    ["Carnivorous chinchompa", [2557, 2915, 0], 99, 155_000, 220_000],
    ["Black chinchompa", BLACK_CHINS, 99, 197_000, 300_000],
  ];
  for (const [name, spot, level, low, high] of wiki) {
    const creature = H.creatures.find((c) => npcName(c.npc) === name);
    const { xp } = perHour(player(t, level, spot), { kind: "hunt", trapKind: "box", creatureNpc: creature.npc }, false);
    assert.ok(xp >= low && xp <= high * 1.03, `${name} at ${level}: ${Math.round(xp)} XP an hour, the Wiki has ${low} to ${high}`);
  }
});

test("a fight in the Wilderness still doesn't continue while you're away", (t) => {
  const p = player(t, 80, BLACK_CHINS);
  const now = Date.now();
  const run = { start: now - 600_000, last: now, skill: "Attack", xp: new Map([["Attack", 5000]]), drops: new Map([["Attack", 100]]),
    before: new Map(), tokensBefore: {}, announced: true, kills: 5, taskKills: 0, damageTaken: 0, killed: new Map([[2025, 5]]), bankTrips: 0, fighting: true };
  Idle.sessions.set(p, run);
  assert.equal(Idle.taskFrom(p, run), null);
});

test("every trap creature resolves to a fixed away rate at a level that can catch it", (t) => {
  for (const creature of H.creatures) {
    const p = player(t, Math.max(creature.level, 99), [2557, 2915, 0]);
    const task = Idle.taskFrom(p, hunting(p, creature));
    const name = `${npcName(creature.npc)} (${creature.trap})`;
    assert.ok(task?.gather, `${name}: keeps going away`);
    assert.ok(task.xp.Hunter > 0, `${name}: Hunter XP`);
    for (const [itemId] of creature.loot) assert.ok(task.items[itemId] > 0, `${name}: ${itemId} caught`);
    Idle.sessions.delete(p);
  }
});

test("every Hunter spot the hub teleports to keeps going while you're away", (t) => {
  const data = require("../plugins/interface/data/teleport-skilling.json");
  const spots = (Array.isArray(data) ? data : Object.values(data).find(Array.isArray)).filter((spot) => spot.skill === "Hunter");
  assert.ok(spots.length >= 10);
  // Methods done by option (GatherMethods.IdleWorld.js): what playing there clicks.
  const clicks = {
    Matthias: { type: "npc", name: "Spotted kebbit", option: "Catch", npcId: () => H.falconry[0].npc },
    Herbiboar: { type: "npc", name: "Herbiboar", option: "Harvest", npcId: () => 0 },
  };
  for (const spot of spots) {
    const p = player(t, 99, spot.anchor);
    const name = spot.target.names[0];
    const creature = H.creatures.find((entry) => npcName(entry.npc) === name);
    const click = clicks[name];
    if (click) Methods.note(p, { ...click, npcId: click.npcId() });
    assert.ok(creature || click, `${spot.name}: a trap creature or a method`);
    const run = hunting(p, creature);
    const task = Idle.taskFrom(p, run);
    assert.ok(task?.gather, `${spot.name}: keeps going away`);
    assert.ok(task.xp.Hunter > 0, `${spot.name}: Hunter XP`);
    assert.equal(Idle.awayNote(p), null, spot.name);
    Idle.sessions.delete(p);
  }
});
