// Run after `yarn build`: node --test tests/idle-away-gathering.test.cjs
// The Idle World's fixed away rates for Fishing, Woodcutting, Mining, Hunter, Thieving and Agility
// (plugins/idleworld/GatherAway.IdleWorld.js, GatherMethods.IdleWorld.js, data/away-gathering.json):
// every method in the audit (plugins/idleworld/docs/away-gathering-audit.md) pays a fixed rate that
// nothing measured can change, spot checks against OSRS rates, and no measured fallback.
process.env.IDLE_WORLD = "1";
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { before, after, test } = require("node:test");
require("../dist/Server").Server.installProductionPathResolver();
const { CachePipeline } = require("../dist/game/cache/CachePipeline");
const { PluginManager: PM } = require("../dist/plugins/PluginManager");
const Targets = require("./helpers/away-gathering-targets.cjs");

const AUDIT = path.resolve(__dirname, "../plugins/idleworld/docs/away-gathering-audit.md");
let core;
let GatherAway;
let Methods;
let Idle;
before(async () => {
  await CachePipeline.initialize(path.resolve(__dirname, ".."));
  PM.loadFromDirectory(path.resolve(__dirname, "../plugins"));
  core = PM.getCoreApi();
  PM.emitServerStartup({});
  GatherAway = require("../plugins/idleworld/GatherAway.IdleWorld");
  Methods = require("../plugins/idleworld/GatherMethods.IdleWorld");
  Idle = require("../plugins/idle/Idle.plugin");
});
after(() => PM.emitServerShutdown({}));

function player(t, level = 99) {
  const p = Targets.testPlayer(core, level);
  t.after(() => p.setRegistered(false));
  return p;
}
const at = (rate, id) => rate.items.filter(([item]) => item === id).reduce((sum, [, amount]) => sum + amount, 0);
const methodTarget = (id, extra = {}) => ({ kind: "method", method: id, skill: Methods.METHODS.get(id).skill, ...extra });

/** The audit's rows: `key` -> the row's text; the "no fixed rate" table's keys. */
function audit() {
  const text = fs.readFileSync(AUDIT, "utf8");
  const keys = new Set([...text.matchAll(/^\| `([^`]+)` \|/gm)].map((match) => match[1]));
  const noRate = new Set();
  const section = text.split(/^## /m).find((part) => part.startsWith("No fixed rate")) ?? "";
  for (const match of section.matchAll(/^\| `([^`]+)` \|/gm)) noRate.add(match[1]);
  return { keys, noRate };
}

test("every method of the six skills is in the audit and pays a fixed rate no measured pace changes", (t) => {
  const p = player(t);
  const { keys, noRate } = audit();
  const rows = Targets.targets(core);
  assert.ok(rows.length > 200, `${rows.length} methods`);
  const missing = rows.filter((row) => !keys.has(row.key)).map((row) => row.key);
  assert.deepEqual(missing, [], "every method the code has is in the audit");
  for (const row of rows) {
    const rate = Targets.rateOf(p, row);
    if (noRate.has(row.key)) {
      assert.equal(rate, null, `${row.key} is listed as having no fixed rate`);
      continue;
    }
    assert.ok(rate, `${row.key}: a fixed away rate`);
    assert.ok(rate.xp > 0 || row.key === "tree:dramen", `${row.key}: XP an hour ${rate.xp}`);
    // A target saved with anything measured on it (a pace, a lap time, a tally) pays the same.
    const measured = { ...row.target, ticksPerResult: 0.001, lapTicks: 1, measuredMs: 1, intervalTicks: 0.01, xpPerHour: 9e9 };
    const again = GatherAway.perHour(p, row.target.kind === "object" ? GatherAway.targetFor(p, row.skill, measured) : measured, true);
    assert.equal(Math.round(again.xp), Math.round(rate.xp), `${row.key}: a measured pace changes nothing`);
  }
  // Every key the audit names is a method the code has (no stale rows).
  const known = new Set(rows.map((row) => row.key));
  const stale = [...keys].filter((key) => /^(rock|tree|spot|pickpocket|stall|course|trap|method):/.test(key) && !known.has(key));
  assert.deepEqual(stale, [], "no audit row for a method the code doesn't have");
});

test("every method's clicks exist in the cache, and a click says which method it is", (t) => {
  const objects = [];
  for (let id = 0; id < core.CacheDefinitions.getCounts().objects; id++) {
    const definition = core.CacheDefinitions.getObject(id);
    for (const option of (definition?.actions ?? []).filter(Boolean)) {
      objects.push({ type: "object", name: definition.name, option, loc: core.CacheDefinitions.getLocName(id) });
    }
  }
  const npcs = [];
  for (let id = 0; id < core.CacheDefinitions.getCounts().npcs; id++) {
    const definition = core.NpcDefinition.forId(id);
    for (const option of (definition?.getActions?.() ?? []).filter(Boolean)) npcs.push({ type: "npc", name: definition.getName(), option });
  }
  const { matches } = Methods._test;
  for (const method of Methods.DATA.methods) {
    for (const rule of method.match) {
      const pool = rule.npc !== undefined ? npcs : objects;
      assert.ok(pool.some((used) => matches(rule, used)), `${method.id}: nothing in the cache matches ${JSON.stringify(rule)}`);
    }
  }
  const p = player(t);
  Methods.note(p, { type: "object", name: "Ore vein", option: "Mine", objectId: 26661 });
  assert.equal(Methods.targetFor(p, "Mining", 0)?.method, "motherlode");
  assert.equal(Methods.targetFor(p, "Thieving", 0), null, "a Mining click isn't a Thieving method");
  assert.equal(Methods.targetFor(p, "Mining", Date.now() + 1000), null, "only since the run began");
  // Gathering by hand (autopilot off): the rock last clicked is paid by Mining's own formula.
  Methods.note(p, { type: "object", name: "Iron rocks", option: "Mine", objectId: 11364 });
  const iron = GatherAway.targetFor(p, "Mining", null, 0);
  assert.equal(iron.method, "motherlode", "a method clicked in the run goes first");
  const IRON_ORE = core.ItemIdentifiers.IRON_ORE;
  const hand = Methods.recentTargets(p, 0).find((target) => GatherAway.perRoll(p, target)?.skill === "Mining" && target.kind === "object");
  assert.equal(hand.objectName, "Iron rocks");
  assert.ok(at(GatherAway.perHour(p, hand, true), IRON_ORE) > 0);
});

test("spot checks against OSRS rates", (t) => {
  const p = player(t);
  const I = core.ItemIdentifiers;
  const levels = (level) => Targets.setLevels(core, p, level);
  // Motherlode Mine, rune pickaxe: Wiki ~25-45k XP an hour in the 70s-80s.
  p.getInventory().delete(I.DRAGON_PICKAXE, 1);
  p.getInventory().adds(I.RUNE_PICKAXE, 1);
  for (const level of [70, 80]) {
    levels(level);
    const mlm = GatherAway.perHour(p, methodTarget("motherlode"), false);
    assert.ok(mlm.xp > 30_000 && mlm.xp < 60_000, `Motherlode at ${level}: ${Math.round(mlm.xp)} XP an hour`);
    assert.ok(at(mlm, I.COAL) > 0 && at(mlm, I.GOLDEN_NUGGET) > 0, "ores and nuggets from the plugin's own roll");
  }
  // Implings in Puro-Puro: an essence impling at 50 is a jar every few dozen ticks, a jar used each.
  levels(50);
  const H = require("../plugins/skills/hunter/Context.Hunter").H.data;
  const essence = H.implings.find((impling) => impling.key === "ESSENCE");
  const implings = GatherAway.perHour(p, methodTarget("catching", { npcId: essence.npcs[0] }), true);
  assert.ok(at(implings, essence.jar) > 100 && at(implings, essence.jar) < 260, `essence implings ${at(implings, essence.jar)} an hour`);
  assert.equal(implings.bait[0], I.IMPLING_JAR);
  assert.ok(Math.abs(implings.baitUsed - at(implings, essence.jar)) < 1, "an empty jar each");
  // Bird houses: four every 50-minute run, whatever the level; redwood at 90.
  levels(90);
  const houses = GatherAway.perHour(p, methodTarget("birdhouse"), false);
  const redwood = H.birdhouses.at(-1);
  assert.ok(Math.abs(houses.baitUsed - 4 * (60 / 53)) < 0.01, `bird houses an hour ${houses.baitUsed}`);
  assert.equal(houses.bait[0], redwood.logs);
  assert.ok(Math.abs(houses.xp - 4 * redwood.xp * (60 / 53)) < 1, `bird house XP ${houses.xp}`);
  assert.equal(at(houses, I.CLOCKWORK), 0, "the clockwork is reused, never multiplied");
  // Pyramid Plunder: Wiki ~100k an hour at 71, ~200-280k at 91.
  levels(71);
  const plunder71 = GatherAway.perHour(p, methodTarget("pyramid-plunder"), false);
  levels(91);
  const plunder91 = GatherAway.perHour(p, methodTarget("pyramid-plunder"), false);
  assert.ok(plunder71.xp > 70_000 && plunder71.xp < 170_000, `Plunder at 71: ${Math.round(plunder71.xp)}`);
  assert.ok(plunder91.xp > 200_000 && plunder91.xp < 320_000, `Plunder at 91: ${Math.round(plunder91.xp)}`);
  assert.ok(plunder91.items.length > 0, "artefacts from the plugin's urn and chest rolls");
  // Blackjacking (a knocked-out Menaphite thug is pickpocketed): the pickpocket formula, OSRS-like.
  levels(80);
  const thug = Targets.targets(core).find((row) => row.key === "pickpocket:Menaphite Thug");
  const blackjack = Targets.rateOf(p, thug);
  assert.ok(blackjack.xp > 60_000 && blackjack.xp < 260_000, `thugs at 80: ${Math.round(blackjack.xp)}`);
  // Hallowed Sepulchre: Wiki ~90-110k at 92 (all five floors).
  levels(92);
  const sepulchre = GatherAway.perHour(p, methodTarget("sepulchre"), false);
  assert.ok(sepulchre.xp > 80_000 && sepulchre.xp < 120_000, `Sepulchre at 92: ${Math.round(sepulchre.xp)}`);
  assert.ok(at(sepulchre, I.HALLOWED_MARK) > 100, "hallowed marks from the coffins");
});

test("a gathering run with no fixed method doesn't continue: no measured fallback, and the badge says so", (t) => {
  const p = player(t, 60);
  const now = Date.now();
  const session = (skill) => ({ start: now - 10 * 60_000, last: now, skill, xp: new Map([[skill, 5000]]), drops: new Map([[skill, 100]]),
    before: new Map(), tokensBefore: {}, announced: true, kills: 0, taskKills: 0, damageTaken: 0, killed: new Map(), bankTrips: 0 });
  const { taskFrom, awayNotice, sessions, awayStatus } = Idle._test;
  for (const skill of ["Thieving", "Fishing", "Woodcutting", "Mining", "Hunter", "Agility"]) {
    const run = session(skill);
    sessions.set(p, run);
    assert.equal(taskFrom(p, run), null, `${skill}: nothing measured is paid`);
    assert.equal(awayStatus(p), null, `${skill}: not safe to leave`);
    assert.match(String(awayNotice(p, run)), /doesn't continue while you're away$/, `${skill}: the badge says why`);
  }
  // The same Thieving run once a chest says what it is: a fixed rate, the dark chest's keys used up.
  const run = session("Thieving");
  sessions.set(p, run);
  Methods.note(p, { type: "object", name: "Dark Chest", option: "Open", objectId: 1 });
  run.fixedCheck = null;
  const task = taskFrom(p, run);
  assert.ok(task?.gather, "paid by the method's rate");
  assert.equal(task.gather.target.method, "dark-chest");
  assert.equal(awayNotice(p, run), null);
  assert.match(String(awayStatus(p)), /thieving/);
  sessions.delete(p);
});
