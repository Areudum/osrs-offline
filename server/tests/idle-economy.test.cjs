// Run after `yarn build`: node --test tests/idle-economy.test.cjs
// The Idle World's economy: while you play, rocks and stalls never run out (Autopilot.IdleWorld.js);
// away, mining and stall thieving wait on the OSRS respawn of the rocks or stalls around you
// (GatherAway.IdleWorld.js, Mining awayRate, Stalls awayRate); the Quest Broker's prices for every
// quest (hub/QuestCatalog.Hub.js). Run with --normal-child, it boots the normal game instead and
// prints whether a rock and a stall would deplete there.
const NORMAL_CHILD = process.argv.includes("--normal-child");
if (!NORMAL_CHILD) process.env.IDLE_WORLD = "1";
process.env.DISABLE_PLAYER_BOTS = "1";
const assert = require("node:assert/strict");
const path = require("node:path");
const { spawnSync } = require("node:child_process");
require("../dist/Server").Server.installProductionPathResolver();
const { CachePipeline } = require("../dist/game/cache/CachePipeline");
const { PluginManager: PM } = require("../dist/plugins/PluginManager");
const { Player } = require("../dist/game/entity/impl/player/Player");
const { PlayerSession } = require("../dist/net/PlayerSession");
const { SkillManager } = require("../dist/game/content/skill/SkillManager");

const DRAGON_PICKAXE = 11920;
const RUNITE_ORE = 451;
const CAKE = 1891;
const HEROES_RUNITE = [2939, 9883, 0]; // two runite rocks in the Heroes' Guild mine
const AFK_RUNITE = [4445, 5034, 0]; // the AFK zone quarry's two runite rocks
const AFK_BAKER = [4413, 5011, 0]; // the AFK zone market's one baker's stall
const AFK_GEMS = [4416, 5011, 0];

let core;
async function boot() {
  await CachePipeline.initialize(path.resolve(__dirname, ".."));
  PM.loadFromDirectory(path.resolve(__dirname, "../plugins"));
  core = PM.getCoreApi();
  core.RegionManager.init();
  const { ObjectSpawnDefinitionLoader } = require("../dist/game/definition/loader/impl/ObjectSpawnDefinitionLoader");
  new ObjectSpawnDefinitionLoader().load();
  PM.emitServerStartup({});
}

let next = 9930;
function player([x, y, z]) {
  const ch = { kind: "test", remoteAddress: "127.0.0.1", isOpen: () => true, send: () => true, close() {}, onData() {}, onError() {}, onClose() {} };
  const p = new Player(new PlayerSession(ch));
  p.setIndex(next++); p.setUsername(`economy${next}`); p.setRegistered(true); p.setAttribute("bot-skip-persistence", true);
  p.setLocation(new core.Location(x, y, z));
  p.sendMessage = () => {};
  return p;
}
function setLevel(p, skill, level) {
  p.getSkillManager().setCurrentLevel(skill, level, false).setMaxLevels(skill, level, false)
    .setExperience(skill, SkillManager.getExperienceForLevel(level));
}
/** Whether a mined rock and a robbed stall at the Heroes' Guild would go empty, live. */
function liveDepletion() {
  const p = player(HEROES_RUNITE);
  const rock = { player: p, object: null, rock: "Runite rocks", handled: false };
  PM.emitCustomEvent("mining:deplete-rock", rock);
  const stall = { player: p, object: null, handled: false };
  PM.emitCustomEvent("thieving:deplete-stall", stall);
  p.setRegistered(false);
  return { rockDepletes: !rock.handled, stallDepletes: !stall.handled };
}

if (NORMAL_CHILD) {
  boot().then(() => {
    process.stdout.write(`\nRESULT ${JSON.stringify(liveDepletion())}\n`);
    PM.emitServerShutdown({});
    process.exit(0);
  });
} else {
  const { before, after, test } = require("node:test");
  before(boot);
  after(() => PM.emitServerShutdown({}));
  const GatherAway = require("../plugins/idleworld/GatherAway.IdleWorld");
  const at = (rate, id) => rate.items.find(([item]) => item === id)?.[1] ?? 0;
  const thefts = (rate) => rate.items.reduce((sum, [, amount]) => sum + amount, 0);

  test("while you play, rocks and stalls never run out in the Idle World, but do in the normal game", () => {
    assert.deepEqual(liveDepletion(), { rockDepletes: false, stallDepletes: false });
    const child = spawnSync(process.execPath, [__filename, "--normal-child"], { encoding: "utf8", env: { ...process.env, IDLE_WORLD: "" }, timeout: 300_000 });
    const line = String(child.stdout).split("\n").find((text) => text.startsWith("RESULT "));
    assert.ok(line, `normal game child: ${child.stderr?.slice(-2000)}`);
    assert.deepEqual(JSON.parse(line.slice(7)), { rockDepletes: true, stallDepletes: true });
  });

  test("away, runite pays a few ore an hour: the rocks around you and their 12-minute respawn", () => {
    const p = player(HEROES_RUNITE);
    setLevel(p, core.Skill.MINING, 99);
    p.getInventory().adds(DRAGON_PICKAXE, 1);
    const target = GatherAway.targetFor(p, "Mining", { kind: "object", objectName: "Runite rocks" });
    assert.equal(target.count, 2, "two runite rocks in the Heroes' Guild mine");
    assert.equal(target.respawnTicks, 1200, "12 minutes (Wiki)");
    const two = at(GatherAway.perHour(p, target, false), RUNITE_ORE);
    assert.ok(two >= 5 && two <= 15, `two rocks: ${two.toFixed(1)} ore an hour`);
    const one = at(GatherAway.perHour(p, { ...target, count: 1 }, false), RUNITE_ORE);
    const three = at(GatherAway.perHour(p, { ...target, count: 3 }, false), RUNITE_ORE);
    assert.ok(one > 4 && one < 6, `one rock: ${one.toFixed(1)}`);
    assert.ok(three > 13 && three < 16, `three rocks: ${three.toFixed(1)}`);
    // A target saved before rocks were counted pays as one rock, never the endless rate.
    const old = at(GatherAway.perHour(p, { kind: "object", objectName: "Runite rocks" }, false), RUNITE_ORE);
    assert.ok(old > 4 && old < 6, `uncounted: ${old.toFixed(1)}`);
    // The AFK zone's quarry runs out away too: its two rocks, straight to the bank.
    p.setLocation(new core.Location(...AFK_RUNITE));
    const zone = GatherAway.targetFor(p, "Mining", { kind: "object", objectName: "Runite rocks" });
    assert.equal(zone.count, 2);
    const zoneOre = at(GatherAway.perHour(p, zone, true), RUNITE_ORE);
    assert.ok(zoneOre >= 5 && zoneOre <= 15, `AFK zone: ${zoneOre.toFixed(1)}`);
    p.setRegistered(false);
  });

  test("away, AFK-zone stalls wait for their restock", () => {
    const p = player(AFK_BAKER);
    setLevel(p, core.Skill.THIEVING, 99);
    const baker = GatherAway.targetFor(p, "Thieving", { kind: "object", objectName: "Baker's stall" });
    assert.equal(baker.count, 1, "one baker's stall in the market");
    assert.equal(baker.respawnTicks, 4);
    const cakes = GatherAway.perHour(p, baker, true);
    // A theft (2 ticks) then 4 ticks to restock: 1,000 an hour, not a theft every 2 ticks (3,000).
    assert.ok(thefts(cakes) > 900 && thefts(cakes) < 1100, `baker's stall ${thefts(cakes).toFixed(0)} an hour`);
    assert.ok(at(cakes, CAKE) > 0);
    p.setLocation(new core.Location(...AFK_GEMS));
    const gems = GatherAway.targetFor(p, "Thieving", { kind: "object", objectName: "Gem stall" });
    assert.equal(gems.respawnTicks, 100);
    const gemRate = thefts(GatherAway.perHour(p, gems, true));
    assert.ok(gemRate > 50 && gemRate < 65, `gem stall ${gemRate.toFixed(0)} an hour (a 1-minute restock)`);
    p.setRegistered(false);
  });

  test("the Quest Broker: every quest together costs about 290M", () => {
    const Broker = require("../plugins/world/hub/QuestBroker.Hub");
    const Catalog = require("../plugins/world/hub/QuestCatalog.Hub");
    // Novice and Intermediate as before; Experienced x2, Master x5, Grandmaster x2.5.
    assert.deepEqual(Catalog.PRICE.difficulty, [6_250, 37_500, 375_000, 3_750_000, 7_812_500, 500_000]);
    const p = player(HEROES_RUNITE);
    Broker.rows(p);
    const totals = {};
    for (const quest of Broker.catalogue()) totals[quest.difficulty] = (totals[quest.difficulty] ?? 0) + quest.price;
    const all = Object.values(totals).reduce((sum, coins) => sum + coins, 0);
    const M = (coins) => `${(coins / 1e6).toFixed(1)}M`;
    const summary = Object.entries(totals).map(([name, coins]) => `${name} ${M(coins)}`).join(", ");
    assert.ok(all > 260e6 && all < 310e6, `every quest: ${M(all)} (${summary})`);
    assert.ok(totals.Grandmaster > totals.Master && totals.Master > totals.Experienced, summary);
    assert.ok(totals.Novice < 1e6 && totals.Intermediate < 5e6, `the early quests stay cheap: ${summary}`);
    p.setRegistered(false);
  });
}
