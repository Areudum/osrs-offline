// Run after `yarn build`: node --test tests/idle-away-production.test.cjs
// Idle World production away (plugins/idleworld/AwayProduction.IdleWorld.js, audit in
// plugins/idleworld/docs/away-production-audit.md): every training method of Cooking, Crafting,
// Smithing, Fletching, Herblore, Firemaking, Prayer, Magic, Runecrafting and Construction pays a
// fixed OSRS pace; what was measured live only says what was being done. Farming pays nothing away.
process.env.IDLE_WORLD = "1";
const assert = require("node:assert/strict");
const path = require("node:path");
const { before, after, test } = require("node:test");
require("../dist/Server").Server.installProductionPathResolver();
const { CachePipeline } = require("../dist/game/cache/CachePipeline");
const { PluginManager: PM } = require("../dist/plugins/PluginManager");
const { Player } = require("../dist/game/entity/impl/player/Player");
const { PlayerSession } = require("../dist/net/PlayerSession");
const Idle = require("../plugins/idle/Idle.plugin");
const AwayProduction = require("../plugins/idleworld/AwayProduction.IdleWorld");
const AwaySpeeds = require("../plugins/idleworld/AwaySpeeds.IdleWorld");

const HOUR = 3_600_000;
const TICK = 600;
let core;
const ids = new Map();
before(async () => {
  await CachePipeline.initialize(path.resolve(__dirname, ".."));
  PM.loadFromDirectory(path.resolve(__dirname, "../plugins"));
  core = PM.getCoreApi();
  PM.emitServerStartup({});
  ids.set("Coins", 995);
  for (let id = 0; id < 35_000; id++) {
    const name = core.ItemDefinition.forId(id)?.getName?.();
    if (name && !ids.has(name) && !core.ItemDefinition.forId(id).isNoted?.()) ids.set(name, id);
  }
});
after(() => PM.emitServerShutdown({}));

function id(name) {
  assert.ok(ids.has(name), `no item named ${name}`);
  return ids.get(name);
}
const pairs = (list) => list.map(([name, amount]) => [id(name), amount]);

/** An inventory without slots, so a run of many actions can be stocked at once. */
function bag() {
  const counts = new Map();
  const item = (itemId, amount) => ({ getId: () => itemId, getAmount: () => amount });
  return {
    getItems: () => [...counts].map(([itemId, amount]) => item(itemId, amount)),
    getAmount: (itemId) => counts.get(itemId) ?? 0,
    contains: (itemId) => (counts.get(itemId) ?? 0) > 0,
    add(entry) { counts.set(entry.getId(), (counts.get(entry.getId()) ?? 0) + entry.getAmount()); return this; },
    delete(itemId, amount) { counts.set(itemId, Math.max(0, (counts.get(itemId) ?? 0) - amount)); if (!counts.get(itemId)) counts.delete(itemId); return this; },
    getFreeSlots: () => 28,
  };
}

let clock = Date.now();
const realNow = Date.now;
function player(t, name, levels = {}) {
  const ch = { kind: "test", remoteAddress: "127.0.0.1", isOpen: () => true, send: () => true, close() {}, onData() {}, onError() {}, onClose() {} };
  const p = new Player(new PlayerSession(ch));
  const inventory = bag();
  p.setIndex(9811); p.setUsername(name); p.setRegistered(true); p.setAttribute("bot-skip-persistence", true);
  p.setLocation(new core.Location(3222, 3218, 0));
  p.sendMessage = () => {};
  for (const skill of core.Skill.values()) {
    const level = levels[skill.getName()] ?? 99;
    p.getSkillManager().setMaxLevel(skill, level).setCurrentLevel(skill, level);
  }
  p.getInventory = () => inventory;
  Date.now = () => clock;
  t.after(() => { Date.now = realNow; p.setRegistered(false); Idle._test.sessions.delete(p); });
  return p;
}

/**
 * Every audited method: [skill, inputs, outputs, xp an action, context, expected ticks of the action
 * (the trip apart)]. The list mirrors docs/away-production-audit.md.
 */
const METHODS = [
  ["Cooking", [["Grapes", 14], ["Jug of water", 14]], [["Jug of wine", 14]], 2800, null, 28],
  ["Cooking", [["Leaping trout", 1]], [["Roe", 1]], 10, null, 3],
  ["Cooking", [["Sacred eel", 1]], [["Zulrah's scales", 5]], 109, null, 3],
  ["Cooking", [["Plain pizza", 1], ["Anchovies", 1]], [["Anchovy pizza", 1]], 39, null, 2],
  ["Cooking", [["Bucket of milk", 1]], [["Pat of butter", 1], ["Bucket", 1]], 40.5, null, 19],
  ["Crafting", [["Uncut sapphire", 1]], [["Sapphire", 1]], 50, null, 2],
  ["Crafting", [["Amethyst", 1]], [["Amethyst arrowtips", 15]], 60, null, 2],
  ["Crafting", [["Battlestaff", 1], ["Air orb", 1]], [["Air battlestaff", 1]], 137.5, null, 2],
  ["Crafting", [["Molten glass", 1]], [["Unpowered orb", 1]], 52.5, null, 3],
  ["Crafting", [["Empty light orb", 1]], [["Light orb", 1]], 104, null, 3],
  ["Crafting", [["Green dragon leather", 3]], [["Green d'hide body", 1]], 186, null, 3],
  ["Crafting", [["Leather", 1]], [["Leather gloves", 1]], 13.8, null, 3],
  ["Crafting", [["Flax", 1]], [["Bow string", 1]], 15, null, 3],
  ["Crafting", [["Gold bar", 1]], [["Gold ring", 1]], 15, null, 3],
  ["Crafting", [["Gold bar", 1], ["Sapphire", 1]], [["Sapphire amulet (u)", 1]], 65, null, 3],
  ["Crafting", [["Silver bar", 1]], [["Unstrung symbol", 1]], 50, null, 3],
  ["Crafting", [["Soft clay", 1]], [["Unfired pot", 1]], 6.3, null, 3],
  ["Crafting", [["Unfired pot", 1]], [["Pot", 1]], 6.3, null, 7],
  ["Crafting", [["Uncut onyx", 1], ["Zenyte shard", 1]], [["Uncut zenyte", 1]], 0.1, null, 3],
  ["Crafting", [["Blamish myre shell", 1]], [["Myre snelm", 1]], 32.5, null, 2],
  ["Crafting", [["Limestone", 1]], [["Limestone brick", 1]], 6, null, 2],
  ["Crafting", [["Clockwork", 1], ["Oak logs", 1]], [["Oak bird house", 1]], 20, null, 3],
  ["Crafting", [["Steel bar", 1]], [["Clockwork", 1]], 15, null, 3],
  ["Smithing", [["Gold ore", 28]], [["Gold bar", 28]], 28 * 56.2, null, (HOUR / 5000 / TICK) * 28],
  ["Smithing", [["Iron ore", 28], ["Coal", 28]], [["Steel bar", 28]], 28 * 17.5, null, (HOUR / 4800 / TICK) * 28],
  ["Smithing", [["Runite ore", 28], ["Coal", 112]], [["Runite bar", 28]], 28 * 50, null, (HOUR / 2300 / TICK) * 28],
  ["Smithing", [["Gold ore", 1]], [["Gold bar", 1]], 22.5, null, 5],
  ["Smithing", [["Iron ore", 1], ["Coal", 2]], [["Steel bar", 1]], 17.5, null, 5],
  ["Smithing", [["Steel bar", 1]], [["Steel cannonball", 4]], 25.6, null, 10],
  ["Smithing", [["Runite bar", 5]], [["Rune platebody", 1]], 375, null, 5],
  ["Smithing", [["Mithril bar", 1]], [["Mithril dart tip", 10]], 50, null, 5],
  ["Fletching", [["Yew logs", 1]], [["Yew longbow (u)", 1]], 75, null, 3],
  ["Herblore", [["Grimy ranarr weed", 1]], [["Ranarr weed", 1]], 7.5, null, 1],
  ["Herblore", [["Ranarr weed", 1], ["Vial of water", 1]], [["Ranarr potion (unf)", 1]], 0.1, null, 1],
  ["Herblore", [["Ranarr potion (unf)", 1], ["Snape grass", 1]], [["Prayer potion(3)", 1]], 87.5, null, 2],
  ["Herblore", [["Unicorn horn", 1]], [["Unicorn horn dust", 1]], 0.1, null, 3],
  ["Herblore", [["Attack potion(2)", 1], ["Roe", 1]], [["Attack mix(2)", 1]], 8, null, 1],
  ["Firemaking", [["Yew logs", 1]], [], 202.5, null, 4],
  ["Firemaking", [["Yew logs", 1]], [], 101, "tend", 9],
  ["Firemaking", [["Bruma kindling", 1]], [], 376, null, 10],
  ["Firemaking", [["Bruma root", 1]], [], 297, null, 7],
  ["Prayer", [["Dragon bones", 1]], [], 72, null, 2],
  ["Prayer", [["Dragon bones", 1]], [], 252, null, 4],
  ["Prayer", [["Dragon bonemeal", 1], ["Bucket of slime", 1]], [["Pot", 1], ["Bucket", 1]], 288, null, 13],
  ["Prayer", [["Infernal ashes", 1]], [], 110, null, 2],
  ["Prayer", [["Wrath rune", 1], ["Soul rune", 1], ["Infernal ashes", 3]], [], 990, null, 5],
  ["Prayer", [["Blessed bone shards", 100]], [], 600, null, 8],
  ["Magic", [["Nature rune", 1], ["Fire rune", 5], ["Rune platebody", 1]], [["Coins", 38400]], 65, null, 5],
  ["Magic", [["Nature rune", 1], ["Fire rune", 3], ["Rune platebody", 1]], [["Coins", 25600]], 31, null, 3],
  ["Magic", [["Nature rune", 1], ["Fire rune", 4], ["Iron ore", 1]], [["Iron bar", 1]], 53, null, 3],
  ["Magic", [["Nature rune", 2], ["Earth rune", 4], ["Water rune", 4], ["Bones", 27]], [["Peach", 27]], 35.5, null, 3],
  ["Magic", [["Cosmic rune", 1], ["Water rune", 1], ["Sapphire bolts", 10]], [["Sapphire bolts (e)", 10]], 17.5, null, 3],
  ["Magic", [["Unpowered orb", 1], ["Cosmic rune", 3], ["Air rune", 30]], [["Air orb", 1]], 76, null, 3],
  ["Magic", [["Astral rune", 1], ["Nature rune", 2], ["Air rune", 5], ["Flax", 5]], [["Bow string", 5]], 75, null, 5],
  ["Magic", [["Astral rune", 2], ["Nature rune", 1], ["Fire rune", 5], ["Green dragonhide", 5]], [["Green dragon leather", 5]], 81, null, 3],
  ["Magic", [["Astral rune", 2], ["Fire rune", 6], ["Air rune", 10], ["Bucket of sand", 13], ["Seaweed", 13]], [["Molten glass", 17], ["Bucket", 13]], 78, null, 3],
  ["Magic", [["Astral rune", 1], ["Earth rune", 10], ["Water rune", 5], ["Sapphire amulet (u)", 1]], [["Sapphire amulet", 1]], 83, null, 3],
  ["Magic", [["Astral rune", 1], ["Fire rune", 5], ["Water rune", 4], ["Uncooked apple pie", 1]], [["Apple pie", 1]], 60, null, 3],
  ["Magic", [["Astral rune", 2], ["Nature rune", 1], ["Earth rune", 15], ["Mahogany logs", 1]], [["Mahogany plank", 1]], 90, null, 6],
  ["Magic", [["Astral rune", 1], ["Water rune", 3], ["Fire rune", 1], ["Jug", 27]], [["Jug of water", 27]], 65, null, 3],
  ["Magic", [["Astral rune", 1], ["Cosmic rune", 1], ["Air rune", 2]], [], 63, null, 7],
  ["Magic", [["Soft clay", 1], ["Law rune", 1], ["Air rune", 3], ["Fire rune", 1]], [["Varrock teleport", 1]], 35, null, 4],
  ["Magic", [["Cosmic rune", 1], ["Water rune", 1], ["Sapphire ring", 1]], [["Ring of recoil", 1]], 17.5, null, 7],
  ["Magic", [["Law rune", 1], ["Air rune", 5]], [], 55.5, null, 5],
  ["Runecrafting", [["Pure essence", 26]], [["Nature rune", 26]], 234, null, 80 / 0.6],
  ["Runecrafting", [["Pure essence", 26]], [["Air rune", 260]], 130, null, 40 / 0.6],
  ["Runecrafting", [["Pure essence", 26]], [["Blood rune", 26]], 624, null, 120 / 0.6],
  ["Runecrafting", [["Pure essence", 26], ["Earth rune", 26]], [["Lava rune", 52]], 273, null, 50 / 0.6],
  ["Runecrafting", [["Pure essence", 26]], [["Nature rune", 8], ["Law rune", 6], ["Chaos rune", 7], ["Death rune", 5]], 300, null, 60 / 0.6],
  ["Runecrafting", [["Guardian essence", 20]], [["Cosmic rune", 20]], 160, null, 20 * 4],
  ["Runecrafting", [["Dark essence fragments", 100]], [["Blood rune", 50]], 2400, null, 100 * 2.4],
  ["Construction", [["Mahogany plank", 6]], [], 840, null, 5],
  ["Construction", [["Oak plank", 8]], [], 480, null, 5],
  ["Construction", [["Limestone brick", 2]], [], 40, null, 5],
  ["Construction", [["Oak plank", 4]], [["Oak dining table", 1]], 240, null, 8],
  ["Construction", [["Teak plank", 2]], [], 240, "mahogany-homes", 20],
];

test("every audited method has a fixed pace", (t) => {
  const p = player(t, "awayaudit");
  const missing = [];
  for (const [skill, inputs, outputs, xp, context, ticks] of METHODS) {
    const action = AwayProduction.actionMs(core, p, skill, pairs(inputs), pairs(outputs), xp, context);
    const label = `${skill}: ${inputs.map(([n, a]) => `${a} ${n}`).join(" + ")} -> ${outputs.map(([n, a]) => `${a} ${n}`).join(" + ") || "nothing"}`;
    if (!action) { missing.push(label); continue; }
    assert.ok(Math.abs(action.ms - ticks * TICK) < 1, `${label}: ${action.ms} ms, expected ${ticks * TICK} (${action.source})`);
  }
  assert.deepEqual(missing, [], "methods without a fixed pace");
  for (const skill of ["Cooking", "Crafting", "Smithing", "Fletching", "Herblore", "Firemaking", "Prayer", "Magic", "Runecrafting", "Construction", "Farming"]) {
    assert.equal(AwaySpeeds.fixedOnly(skill), true, `${skill} is fixed-only`);
  }
});

test("an action nothing knows has no pace", (t) => {
  const p = player(t, "awayunknown");
  assert.equal(AwayProduction.actionMs(core, p, "Crafting", pairs([["Bones", 1]]), [], 5, null), null);
  assert.equal(AwayProduction.actionMs(core, p, "Smithing", pairs([["Gold bar", 28]]), [], 5000, null), null, "a Giants' Foundry hand-in is no anvil");
  assert.equal(AwayProduction.actionMs(core, p, "Runecrafting", pairs([["Bones", 1]]), pairs([["Air rune", 1]]), 5, null), null);
});

test("Firemaking's pace follows the level's light chance", (t) => {
  const low = player(t, "awayfmlow", { Firemaking: 1 });
  const action = AwayProduction.actionMs(core, low, "Firemaking", pairs([["Logs", 1]]), [], 40, null);
  // Level 1: 65 of 256 lights, so about 4 attempts a log.
  assert.ok(Math.abs(action.ms - (4 * TICK * 256) / 65) < 1, `${action.ms} ms a log at level 1`);
});

/** One XP drop `gapMs` after the last, with the inventory changed by `inputs` out and `outputs` in. */
function act(p, skill, inputs, outputs, xp, gapMs = 100) {
  clock += gapMs;
  for (const [name, amount] of inputs) p.getInventory().delete(id(name), amount);
  for (const [name, amount] of outputs) p.getInventory().add(new core.Item(id(name), amount));
  Idle._test.experienceGained({ player: p, skill: core.Skill[skill.toUpperCase()], experience: xp });
}

test("High Level Alchemy measured at 0.1 s a cast pays 1,200 casts an hour", (t) => {
  const p = player(t, "awayalch");
  const noted = id("Rune platebody") + 1;
  p.getInventory().add(new core.Item(id("Nature rune"), 1000));
  p.getInventory().add(new core.Item(id("Fire rune"), 5000));
  p.getInventory().add(new core.Item(noted, 500));
  for (let i = 0; i < 8; i++) {
    clock += 100;
    p.getInventory().delete(id("Nature rune"), 1);
    p.getInventory().delete(id("Fire rune"), 5);
    p.getInventory().delete(noted, 1);
    p.getInventory().add(new core.Item(id("Coins"), 38_400));
    Idle._test.experienceGained({ player: p, skill: core.Skill.MAGIC, experience: 65 });
  }
  const task = Idle._test.leavingTask(p);
  assert.ok(task?.recipe, "a recipe task");
  assert.equal(task.recipe.actionMs, 3000, "5 ticks a cast, nothing to bank");
  assert.equal(Math.round(task.items[id("Coins")] / 38_400), 1200);
  assert.equal(Math.round(task.xp.Magic), 1200 * 65);
});

test("wines pay about 400k XP an hour at most, however fast they were measured", (t) => {
  const p = player(t, "awaywine");
  p.getInventory().add(new core.Item(id("Grapes"), 14 * 5));
  p.getInventory().add(new core.Item(id("Jug of water"), 14 * 5));
  for (let i = 0; i < 5; i++) act(p, "Cooking", [["Grapes", 14], ["Jug of water", 14]], [["Jug of wine", 14]], 14 * 200);
  const task = Idle._test.leavingTask(p);
  assert.ok(task?.recipe, "a recipe task");
  assert.ok(task.xp.Cooking > 350_000 && task.xp.Cooking < 480_000, `${Math.round(task.xp.Cooking)} Cooking XP an hour`);
});

test("Blast Furnace gold pays ~5,000 bars an hour", (t) => {
  const p = player(t, "awaybf");
  p.getInventory().add(new core.Item(id("Gold ore"), 28 * 5));
  for (let i = 0; i < 5; i++) act(p, "Smithing", [["Gold ore", 28]], [["Gold bar", 28]], 28 * 56.2);
  const task = Idle._test.leavingTask(p);
  assert.equal(Math.round(task.items[id("Gold bar")]), 5000);
  assert.ok(Math.abs(task.xp.Smithing - 5000 * 56.2) < 1);
});

test("mahogany tables pay ~700k XP an hour with a butler", (t) => {
  const p = player(t, "awaytables");
  p.getInventory().add(new core.Item(id("Mahogany plank"), 60));
  for (let i = 0; i < 5; i++) act(p, "Construction", [["Mahogany plank", 6]], [], 840);
  const task = Idle._test.leavingTask(p);
  assert.ok(task?.recipe, "a recipe task");
  // 5 ticks a table, a 26-plank load every 6 s: ~821 tables, ~690k XP.
  assert.ok(task.xp.Construction > 600_000 && task.xp.Construction < 1_000_000, `${Math.round(task.xp.Construction)} XP an hour`);
});

test("Ourania laps pay a fixed lap however the runes come out", (t) => {
  const p = player(t, "awayzmi");
  p.getInventory().add(new core.Item(id("Pure essence"), 26 * 6));
  const draws = [[["Nature rune", 8], ["Law rune", 6]], [["Chaos rune", 9], ["Death rune", 5]], [["Air rune", 12], ["Blood rune", 3]], [["Soul rune", 2], ["Cosmic rune", 11]], [["Mind rune", 20], ["Body rune", 7]]];
  for (const runes of draws) act(p, "Runecrafting", [["Pure essence", 26]], runes, 280, 100);
  const task = Idle._test.leavingTask(p);
  assert.ok(task?.recipe, "random runes are still one recipe");
  // 26 essence a 60 s lap: 1,560 essence an hour, whatever the runes.
  assert.equal(Math.round(-task.items[id("Pure essence")]), 1560);
  assert.ok(task.items[id("Chaos rune")] > 0 && task.items[id("Soul rune")] > 0, "the runes made, averaged");

  // A nature lap (direct or through the Abyss: one route time), measured at 0.1 s.
  const q = player(t, "awaynature");
  q.getInventory().add(new core.Item(id("Pure essence"), 26 * 5));
  for (let i = 0; i < 5; i++) act(q, "Runecrafting", [["Pure essence", 26]], [["Nature rune", 26]], 234);
  const nature = Idle._test.leavingTask(q);
  assert.equal(nature.recipe.actionMs, 80_000, "an 80 s lap");
});

test("a fixed-only skill's unknown action doesn't continue, and the badge says so", (t) => {
  const p = player(t, "awaynote");
  p.getInventory().add(new core.Item(id("Bones"), 20));
  for (let i = 0; i < 6; i++) act(p, "Crafting", [["Bones", 1]], [], 5, 1200);
  assert.equal(Idle._test.leavingTask(p), null, "never paid as measured");
  assert.equal(Idle._test.awayStatus(p), null);
  assert.equal(Idle._test.awayNote(p), "Crafting doesn't continue while you're away");
  const shown = [];
  globalThis.__idleWorldStatus = (status) => shown.push(status);
  try {
    Idle._test.updateBadge(p, true);
  } finally {
    delete globalThis.__idleWorldStatus;
  }
  assert.deepEqual(shown.at(-1), { safe: false, activity: null, note: "Crafting doesn't continue while you're away" });
});

test("Farming pays nothing while away", (t) => {
  const p = player(t, "awayfarm");
  p.getInventory().add(new core.Item(id("Ranarr seed"), 20));
  for (let i = 0; i < 6; i++) act(p, "Farming", [["Ranarr seed", 1]], [["Grimy ranarr weed", 8]], 100, 1200);
  assert.equal(Idle._test.sessions.get(p), undefined, "Farming XP starts no run");
  assert.equal(Idle._test.leavingTask(p), null);
});
