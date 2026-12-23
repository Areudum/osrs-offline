// Run after `yarn build`: node --test tests/idle-farm-manager.test.cjs
// The Idle World's farm manager (plugins/farmmanager): patches settled from the clock alone, exact and
// once; seeds, produce and XP that idle mode never measures; a full bank; the recap; and its window's
// layout on a phone and a desktop.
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
const { width: textWidth } = require("../plugins/interface/textFit");

const MINUTE = 60_000;
const DAY = 1440 * MINUTE;
const never = () => 0.999999;
const START = 1_800_000_000_000;
let core;
let Data;
let Model;
let Farm;
let Window;
let Idle;
let Recap;
let Plugin;
before(async () => {
  await CachePipeline.initialize(path.resolve(__dirname, ".."));
  PM.loadFromDirectory(path.resolve(__dirname, "../plugins"));
  core = PM.getCoreApi();
  PM.emitServerStartup({});
  Data = require("../plugins/skills/farming/Data.Farming");
  Model = require("../plugins/skills/farming/Model.Farming");
  Farm = require("../plugins/farmmanager/farm/Farm.FarmManager");
  Window = require("../plugins/farmmanager/farm/Window.FarmManager");
  Plugin = require("../plugins/farmmanager/FarmManager.plugin");
  Idle = require("../plugins/idle/Idle.plugin")._test;
  Recap = require("../plugins/idle/Recap.Idle");
  Math.random = never; // no lucky picks, pets or Hespori seeds: harvests are the same every time
});
const random = Math.random;
after(() => { Math.random = random; PM.emitServerShutdown({}); });

let next = 9900;
function player(t, level = 99) {
  const ch = { kind: "test", remoteAddress: "127.0.0.1", isOpen: () => true, send: () => true, close() {}, onData() {}, onError() {}, onClose() {} };
  const p = new Player(new PlayerSession(ch));
  p.setIndex(next++); p.setUsername(`farm${next}`); p.setRegistered(true); p.setAttribute("bot-skip-persistence", true);
  p.setLocation(new core.Location(3233, 3295, 0));
  p.said = [];
  p.sendMessage = (line) => { p.said.push(line); };
  const skills = p.getSkillManager();
  const xp = core.SkillManager.getExperienceForLevel(level);
  skills.setExperience(core.Skill.FARMING, xp);
  skills.setMaxLevel(core.Skill.FARMING, level);
  skills.setCurrentLevel(core.Skill.FARMING, level, true);
  t.after(() => p.setRegistered(false));
  return p;
}
const id = (name) => Data.itemId(name);
const bankOf = (p, itemId) => p.getBanks().reduce((sum, tab, index) => sum + (tab && index !== core.Bank.BANK_SEARCH_TAB_INDEX ? tab.getAmount(itemId) : 0), 0);
const stock = (p, name, amount) => p.getBank(0).add(new core.Item(id(name), amount), true);
const farmXp = (p) => p.getSkillManager().getExperience(core.Skill.FARMING);
const herbTime = () => Model.growTime(Data.CROPS.get("RANARR"));

test("the patches are the world's own kinds, never more of them than it has, and open by level", () => {
  const real = new Map();
  for (const patch of Object.values(Data.CACHE.patches)) real.set(patch.type, (real.get(patch.type) ?? 0) + 1);
  for (const group of Farm.GROUPS) {
    const count = group.types.reduce((sum, type) => sum + (real.get(type) ?? 0), 0);
    assert.ok(group.levels.length <= count, `${group.name}: ${group.levels.length} of ${count}`);
    assert.deepEqual(group.levels, [...group.levels].sort((a, b) => a - b));
    const lowest = Math.min(...[...Data.CROPS.values()].filter((crop) => group.types.includes(crop.type)).map((crop) => crop.level));
    assert.ok(group.levels[0] >= lowest, `${group.name} opens with something to plant`);
  }
});

test("seeds from the bank grow, are harvested and planted again until they run out, in the crop's own time", (t) => {
  const p = player(t, 32);
  stock(p, "Ranarr seed", 30);
  assert.equal(Farm.addSeeds(p, "herbs", id("Ranarr seed"), 10, START).taken, 10);
  const farm = Farm.farmOf(p);
  assert.equal(bankOf(p, id("Ranarr seed")), 20);
  assert.equal(farm.groups.herbs.patches.filter(Boolean).length, 4, "four herb patches at level 32");
  assert.equal(farm.groups.herbs.seeds, 6);
  const cycle = herbTime();
  Farm.settle(p, START + cycle - 1, never);
  assert.equal(bankOf(p, id("Grimy ranarr weed")), 0, "not a moment early");
  const xp = farmXp(p);
  const report = Farm.settle(p, START + cycle, never);
  assert.equal(report.crops.get("RANARR"), 4);
  const lives = Model.startingLives(Data.CROPS.get("RANARR"), 0);
  assert.equal(bankOf(p, id("Grimy ranarr weed")), 4 * lives);
  const crop = Data.CROPS.get("RANARR");
  assert.ok(Math.abs(farmXp(p) - xp - 4 * (crop.plant + lives * crop.harvest)) < 0.2, "planting and harvest XP");
  // Ten seeds: 4, 4 and 2 patches, however late it is settled; then nothing.
  const rest = Farm.settle(p, START + 60 * DAY, never);
  assert.equal(rest.crops.get("RANARR"), 6);
  assert.ok(rest.dry.has("herbs"));
  assert.equal(farm.groups.herbs.patches.filter(Boolean).length, 0);
  assert.equal(Farm.view(p, "herbs", START + 60 * DAY).dry, true);
  assert.equal(Farm.settle(p, START + 90 * DAY).crops.size, 0);
  assert.equal(bankOf(p, id("Ranarr seed")), 20, "the bank's own seeds are never touched");
});

test("one settlement after days equals many small ones; twice at once pays once; the clock going back pays nothing", (t) => {
  const setup = () => {
    const p = player(t, 99); // no level gained on the way: that would open patches sooner when settled often
    for (const [group, seed, amount] of [["herbs", "Ranarr seed", 300], ["allotments", "Watermelon seed", 400], ["trees", "Magic seed", 9], ["fruit-trees", "Palm tree seed", 12], ["bushes", "Whiteberry seed", 7], ["cactus", "Cactus seed", 5]]) {
      stock(p, seed, amount);
      assert.equal(Farm.addSeeds(p, group, id(seed), Infinity, START).taken, amount);
    }
    return p;
  };
  const once = setup();
  const often = setup();
  const end = START + 3 * DAY + 17 * MINUTE;
  const paidOnce = Farm.settle(once, end, never).xp;
  let paidOften = 0;
  for (let at = START; at < end; at += 47 * MINUTE) {
    paidOften += Farm.settle(often, at, never).xp;
    assert.equal(Farm.settle(often, at, never).crops.size, 0, "settling again at the same moment");
    assert.equal(Farm.settle(often, at - 5 * DAY, never).crops.size, 0, "a clock set back");
  }
  paidOften += Farm.settle(often, end, never).xp;
  assert.ok(Math.abs(paidOnce - paidOften) < 0.01);
  assert.ok(Math.abs(farmXp(once) - farmXp(often)) < 0.11, "the fraction of a tenth is carried, not dropped");
  const strip = (p) => { const { groups, held, settledAt } = Farm.farmOf(p); return { groups, held, settledAt }; };
  assert.deepEqual(strip(once), strip(often));
  for (const item of ["Grimy ranarr weed", "Watermelon", "Magic roots", "Coconut", "White berries", "Cactus spine"]) {
    assert.ok(bankOf(once, id(item)) > 0, item);
    assert.equal(bankOf(once, id(item)), bankOf(often, id(item)), item);
  }
  // Back in time after that: nothing now, and the crops aren't paid a second time when the clock catches up.
  const before = farmXp(once);
  Farm.settle(once, START, never);
  Farm.settle(once, end, never);
  assert.equal(farmXp(once), before);
});

test("a clock moved back while planting doesn't grow the new crop early", (t) => {
  const p = player(t, 32);
  stock(p, "Ranarr seed", 8);
  Farm.addSeeds(p, "herbs", id("Ranarr seed"), 1, START + DAY);
  Farm.addSeeds(p, "herbs", id("Ranarr seed"), 3, START);
  assert.ok(Farm.farmOf(p).groups.herbs.patches.filter(Boolean).every((patch) => patch.at >= START + DAY));
});

test("closing at any moment keeps both sides or neither: the saved farm carries on where it was", (t) => {
  const p = player(t, 85);
  stock(p, "Torstol seed", 50);
  Farm.addSeeds(p, "herbs", id("Torstol seed"), 50, START);
  Farm.settle(p, START + 100 * MINUTE, never);
  const saved = JSON.parse(JSON.stringify(p.getAttribute(Farm.FARM_ATTRIBUTE)));
  const later = player(t, 85);
  later.setAttribute(Farm.FARM_ATTRIBUTE, saved);
  const a = Farm.settle(p, START + 2 * DAY, never);
  const b = Farm.settle(later, START + 2 * DAY, never);
  assert.deepEqual([...a.items], [...b.items]);
  assert.equal(a.xp, b.xp);
  assert.deepEqual(Farm.farmOf(p), Farm.farmOf(later));
});

test("another crop: the old seeds come back, what grows finishes, then the new one is planted", (t) => {
  const p = player(t, 50);
  stock(p, "Guam seed", 20);
  stock(p, "Ranarr seed", 20);
  Farm.addSeeds(p, "herbs", id("Guam seed"), 20, START);
  Farm.addSeeds(p, "herbs", id("Ranarr seed"), 10, START + MINUTE);
  const farm = Farm.farmOf(p);
  assert.equal(bankOf(p, id("Guam seed")), 15, "five grow, fifteen come back");
  assert.ok(farm.groups.herbs.patches.every((patch) => patch.crop === "GUAM"));
  Farm.settle(p, START + herbTime(), never);
  assert.ok(farm.groups.herbs.patches.every((patch) => patch.crop === "RANARR"));
  Farm.takeBack(p, "herbs", START + herbTime() + MINUTE);
  assert.equal(bankOf(p, id("Ranarr seed")), 15);
  const last = Farm.settle(p, START + 10 * DAY, never);
  assert.equal(last.crops.get("RANARR"), 5);
  assert.equal(farm.groups.herbs.patches.filter(Boolean).length, 0);
  assert.equal(last.dry.size, 0, "taken back on purpose: not 'out of seeds'");
});

test("levels gate crops and patches; saplings, notes and the backpack all count", (t) => {
  const p = player(t, 30);
  stock(p, "Yew seed", 5);
  stock(p, "Teak seed", 5);
  stock(p, "Willow seed", 2);
  assert.match(Farm.addSeeds(p, "trees", id("Yew seed"), 5, START).reason, /level 60/);
  assert.match(Farm.addSeeds(p, "hardwoods", id("Teak seed"), 5, START).reason, /level 35/);
  assert.match(Farm.addSeeds(p, "herbs", id("Willow seed"), 2, START).reason, /doesn't grow/);
  assert.equal(bankOf(p, id("Yew seed")), 5);
  assert.deepEqual(Farm.choices(p, "trees").map((entry) => entry.itemId), [id("Willow seed")]);
  const noted = core.ItemDefinition.forId(id("Willow sapling")).getNoteId();
  p.getInventory().add(new core.Item(noted, 4), true);
  assert.equal(Farm.choices(p, "trees").find((entry) => entry.sapling).amount, 4);
  assert.equal(Farm.addSeeds(p, "trees", id("Willow sapling"), Infinity, START).taken, 4);
  assert.equal(p.getInventory().getAmount(noted), 0);
  assert.equal(Farm.addSeeds(p, "trees", id("Willow seed"), Infinity, START).taken, 2);
  const report = Farm.settle(p, START + 30 * DAY, never);
  assert.equal(report.crops.get("WILLOW"), 6, "a seed and a sapling each make one tree");
  assert.ok(report.items.get(id("Willow logs")) >= 6, "each tree is felled for its logs");
});

test("felled trees give about the logs chopping them would: 8 a tree, 44 a redwood, none from fruit trees", (t) => {
  let seed32 = 7; // the suite pins Math.random; this one spreads evenly and repeats
  const random = () => (seed32 = (seed32 * 1103515245 + 12345) % 2147483648) / 2147483648;
  const p = player(t, 99);
  const kinds = [["trees", "Yew seed", "Yew logs", 8], ["hardwoods", "Mahogany seed", "Mahogany logs", 8], ["redwood", "Redwood tree seed", "Redwood logs", 44]];
  for (const [group, seed, , mean] of kinds) {
    stock(p, seed, 400);
    assert.equal(Farm.addSeeds(p, group, id(seed), 400, START).taken, 400);
    assert.equal(Farm.average(p, Farm.plantableOf(id(seed)).crop).items, mean);
  }
  const report = Farm.settle(p, START + 4000 * DAY, random);
  for (const [, , logs, mean] of kinds) {
    const each = report.items.get(id(logs)) / 400;
    assert.ok(Math.abs(each - mean) < mean * 0.3, `${logs}: ${each} a tree`);
  }
  stock(p, "Papaya tree seed", 7);
  Farm.addSeeds(p, "fruit-trees", id("Papaya tree seed"), 7, START + 4000 * DAY);
  const fruit = Farm.settle(p, START + 4010 * DAY);
  assert.ok([...fruit.items.keys()].every((item) => !/logs/i.test(Farm.itemName(item))));
});

test("compost: the best first, one a patch, only where it adds to the yield", (t) => {
  const p = player(t, 32);
  stock(p, "Ranarr seed", 20);
  stock(p, "Acorn", 3);
  stock(p, "Compost", 10);
  stock(p, "Ultracompost", 3);
  Farm.moveCompost(p, 1, 10, START);
  Farm.moveCompost(p, 3, Infinity, START);
  Farm.addSeeds(p, "trees", id("Acorn"), 3, START);
  assert.deepEqual(Farm.farmOf(p).bin, [0, 10, 0, 3], "trees take none");
  Farm.addSeeds(p, "herbs", id("Ranarr seed"), 4, START);
  assert.deepEqual(Farm.farmOf(p).bin, [0, 9, 0, 0]);
  const crop = Data.CROPS.get("RANARR");
  const report = Farm.settle(p, START + herbTime(), never);
  assert.equal(report.items.get(id("Grimy ranarr weed")), 3 * Model.startingLives(crop, 3) + Model.startingLives(crop, 1));
  Farm.moveCompost(p, 1, -Infinity, START + DAY);
  assert.equal(bankOf(p, id("Compost")), 9);
});

test("a full bank: the harvest waits in the manager, and is banked once there's room", (t) => {
  const p = player(t, 32);
  stock(p, "Ranarr seed", 4);
  Farm.addSeeds(p, "herbs", id("Ranarr seed"), 4, START);
  const real = core.Bank.prototype.getAddableAmount;
  core.Bank.prototype.getAddableAmount = () => 0;
  t.after(() => { core.Bank.prototype.getAddableAmount = real; });
  const report = Farm.settle(p, START + DAY, never);
  const herbs = report.items.get(id("Grimy ranarr weed"));
  const farm = Farm.farmOf(p);
  assert.equal(farm.held[id("Grimy ranarr weed")], herbs);
  assert.equal(bankOf(p, id("Grimy ranarr weed")), 0);
  Farm.settle(p, START + 2 * DAY, never);
  assert.equal(farm.held[id("Grimy ranarr weed")], herbs, "held once, not again");
  core.Bank.prototype.getAddableAmount = () => 3;
  Farm.settle(p, START + 2 * DAY + 1);
  assert.equal(bankOf(p, id("Grimy ranarr weed")), 3);
  core.Bank.prototype.getAddableAmount = real;
  Farm.settle(p, START + 2 * DAY + 2);
  assert.equal(bankOf(p, id("Grimy ranarr weed")), herbs);
  assert.deepEqual(farm.held, {});
});

test("the world's growth rate moves crops on with the growth they have", (t) => {
  const p = player(t, 32);
  stock(p, "Ranarr seed", 4);
  Farm.addSeeds(p, "herbs", id("Ranarr seed"), 4, START);
  const whole = herbTime();
  const rate = Model.growthMultiplier();
  t.after(() => Model.setGrowthMultiplier(rate));
  Model.setGrowthMultiplier(rate * 2);
  Farm.settle(p, START + whole / 2, never);
  assert.ok(Farm.farmOf(p).groups.herbs.patches.filter(Boolean).every((patch) => Math.abs(patch.ready - (START + whole * 0.75)) < 2));
});

/** The items and XP idle mode has measured for the run in progress (without the task's own id). */
function measured(p) {
  const task = Idle.taskFrom(p, Idle.sessions.get(p));
  assert.ok(task, "there is a run to leave");
  const { id: _id, ...rest } = task;
  return rest;
}
/** A hit and its XP, as a fight lands them: a run idle mode measures by what the bank gains. */
function hit(p) {
  PM.emitCustomEvent("idle:fighting", { player: p });
  Idle.experienceGained({ player: p, skill: core.Skill.ATTACK, experience: 40 });
}

test("nothing the farm moves or pays counts for the run idle mode measures, and the run stays safe to leave", (t) => {
  const realNow = Date.now;
  t.after(() => { Date.now = realNow; });
  let clock = realNow();
  Date.now = () => clock;
  const p = player(t, 60);
  stock(p, "Ranarr seed", 200);
  stock(p, "Yew seed", 20);
  stock(p, "Compost", 50);
  Idle.sessions.delete(p);
  // A fight that picks up logs, for ten minutes.
  const logs = id("Yew logs");
  const chop = (rounds) => {
    for (let i = 0; i < rounds; i++) {
      clock += 6_000;
      hit(p);
      p.getInventory().add(new core.Item(logs, 1), true);
      if (p.getInventory().getAmount(logs) >= 20) {
        p.getInventory().delete(logs, 20);
        p.getBank(0).add(new core.Item(logs, 20), true);
      }
    }
  };
  chop(100);
  const session = Idle.sessions.get(p);
  assert.ok(session, "the run is measured");
  const task = measured(p);
  assert.equal(task.items[logs], 100, "the run's own loot is measured");
  const status = JSON.stringify(Idle.awayStatus(p));
  Farm.addSeeds(p, "herbs", id("Ranarr seed"), 150);
  Farm.addSeeds(p, "trees", id("Yew seed"), Infinity);
  Farm.moveCompost(p, 1, Infinity);
  Farm.takeBack(p, "herbs");
  Farm.addSeeds(p, "herbs", id("Ranarr seed"), 100);
  Farm.advance(p, 2 * DAY);
  const report = Farm.settle(p, clock);
  assert.ok(report.xp > 10_000 && report.items.size > 0, "a big harvest landed mid-run");
  assert.equal(Idle.sessions.get(p), session, "the same run");
  assert.deepEqual(measured(p), task, "its rates are what they were");
  assert.equal(JSON.stringify(Idle.awayStatus(p)), status, "and it is as safe to leave");
  chop(20);
  const after = measured(p);
  assert.equal(after.items[logs], 120);
  const text = JSON.stringify(after);
  for (const name of ["Ranarr seed", "Yew seed", "Compost", "Grimy ranarr weed", "Yew roots"]) {
    assert.ok(!new RegExp(`\\b${id(name)}\\b`).test(text), `${name} isn't in the away task`);
  }
  assert.ok(!/Farming/.test(text));
});

test("the Welcome back recap has a Farm row, and what it said isn't said again", (t) => {
  const p = player(t, 60);
  stock(p, "Ranarr seed", 40);
  stock(p, "Yew seed", 6);
  Farm.addSeeds(p, "herbs", id("Ranarr seed"), Infinity);
  Farm.addSeeds(p, "trees", id("Yew seed"), Infinity);
  Farm.advance(p, 2 * DAY);
  const request = { player: p, harvest: null };
  PM.emitCustomEvent("idle-world:farm-away", request);
  assert.match(request.harvest.text, /^[\d,]+ yew logs, \d+ grimy ranarr weed, \+[\d,]+ Farming XP$/);
  const data = Recap.toData({ levels: [], away: 1, elapsed: 1, farm: request.harvest });
  const row = Recap.summaryRows(data).find(({ name }) => name.startsWith("Farm"));
  assert.match(row.name, /^Farm: \+[\d,]+ Farming XP$/);
  assert.ok(textWidth(row.about) < 250, "fits the recap's row");
  const long = { items: new Map([[id("Hespori seed"), 1], [id("Grimy ranarr weed"), 12_345]]), crops: new Map([["RANARR", 1], ["MAHOGANY", 120], ["YEW", 120]]), xp: 1, dry: new Set() };
  assert.ok(textWidth(Farm.summary(long, 2).text) < 250);
  const again = { player: p, harvest: null };
  PM.emitCustomEvent("idle-world:farm-away", again);
  assert.equal(again.harvest, null);
  assert.ok(!Recap.summaryRows(Recap.toData({ levels: [], away: 1, elapsed: 1 })).some(({ name }) => name.startsWith("Farm")));
});

test("logging in after hours away: the run is paid at its own rate, the farm beside it as a row of its own", (t) => {
  const realNow = Date.now;
  t.after(() => { Date.now = realNow; });
  let clock = realNow();
  Date.now = () => clock;
  const logs = id("Yew logs");
  const payout = (farmed) => {
    const p = player(t, 60);
    stock(p, "Ranarr seed", 80);
    for (let i = 0; i < 100; i++) {
      clock += 6_000;
      hit(p);
      p.getBank(0).add(new core.Item(logs, 1), true);
    }
    const task = Idle.taskFrom(p, Idle.sessions.get(p));
    if (farmed) Farm.addSeeds(p, "herbs", id("Ranarr seed"), Infinity);
    p.setAttribute("idle:task", { ...task, id: `farm-test-${farmed}`, logoutAt: clock });
    Idle.sessions.delete(p);
    clock += 5 * 60 * MINUTE;
    const emit = PM.emitCustomEvent;
    let result = null;
    PM.emitCustomEvent = function (name, event, ...rest) { if (name === "idle:paid-out" && event.player === p) result = event.result; return emit.call(this, name, event, ...rest); };
    try {
      // Whichever of the two plugins' login handlers runs first, the recap has the farm.
      if (farmed) Plugin._test.loggedIn({ player: p });
      Idle.loggedIn({ player: p });
    } finally { PM.emitCustomEvent = emit; }
    assert.ok(result, "paid");
    return { p, result };
  };
  const plain = payout(false);
  const farmed = payout(true);
  assert.equal(plain.result.farm, undefined);
  assert.ok(farmed.result.farm.xp > 1_000);
  assert.deepEqual([...farmed.result.made.keys()], [...plain.result.made.keys()], "no herbs or seeds among the run's items");
  assert.deepEqual(farmed.result.levels.map(([name]) => name), ["Attack"]);
  assert.ok(!farmed.result.extras.some((line) => /ranarr/i.test(line)));
  assert.ok(bankOf(farmed.p, id("Grimy ranarr weed")) > 0);
  assert.ok(Recap.summaryRows(Recap.toData(farmed.result)).some(({ name }) => /^Farm: /.test(name)));
});

test("playing: harvests are told in one line now and then, and a level doesn't open the pop-up", (t) => {
  const p = player(t, 15);
  const opened = [];
  const real = p.getPacketSender().sendChatboxInterface;
  p.getPacketSender().sendChatboxInterface = (group) => { opened.push(group); return real?.call(p.getPacketSender(), group); };
  stock(p, "Acorn", 40);
  Farm.addSeeds(p, "trees", id("Acorn"), Infinity);
  const tick = core.World.getProcessCycle;
  t.after(() => { core.World.getProcessCycle = tick; });
  core.World.getProcessCycle = () => 100_000 - p.getIndex(); // the player's turn
  Farm.advance(p, 200 * MINUTE);
  Plugin._test.process({ player: p });
  const lines = () => p.said.filter((line) => /farm manager harvested/.test(line));
  assert.equal(lines().length, 1);
  assert.ok(p.getSkillManager().getMaxLevel(core.Skill.FARMING) > 15, "levelled");
  assert.ok(!opened.includes(233), "no level-up pop-up");
  Farm.advance(p, 200 * MINUTE);
  Plugin._test.process({ player: p });
  assert.equal(lines().length, 1, "bundled for later");
  assert.ok(Farm.farmOf(p).news, "kept in the save until it's told");
});

// ---------------------------------------------------------------- the window

/** Every shown part's box in the window, from the definition, the geometry and the parents. */
function boxesOf(out, size) {
  const { C, uid } = Window._test;
  const defs = new Map(Window._test.definition().widgets.map((widget) => [widget.uid ?? widget.id, widget]));
  const get = (component) => defs.get(uid(component));
  const memo = new Map();
  const boxOf = (component) => {
    if (component === C.ROOT) return { x: 0, y: 0, ...size };
    if (memo.has(component)) return memo.get(component);
    const widget = get(component);
    const parent = boxOf((widget.parentUid ?? widget.parentId ?? uid(C.ROOT)) & 0xffff);
    const place = out.places.get(component);
    let rect;
    if (place) rect = { x: place[0], y: place[1], width: place[2], height: place[3] };
    else {
      const width = widget.widthMode === 1 ? parent.width - widget.rawWidth : widget.rawWidth;
      const height = widget.heightMode === 1 ? parent.height - widget.rawHeight : widget.rawHeight;
      const x = widget.xPositionMode === 2 ? parent.width - width - widget.rawX : widget.xPositionMode === 1 ? (parent.width - width) / 2 + widget.rawX : widget.rawX;
      const y = widget.yPositionMode === 2 ? parent.height - height - widget.rawY : widget.rawY;
      rect = { x, y, width, height };
    }
    const abs = { x: parent.x + rect.x, y: parent.y + rect.y, width: rect.width, height: rect.height, parent, widget };
    memo.set(component, abs);
    return abs;
  };
  return boxOf;
}
const LEAF = (component) => Window._test.layerOf(component) === component;

function checkLayout(p, size, label) {
  const { C, sceneOf } = Window._test;
  const out = sceneOf(p, size, START + 30 * MINUTE);
  const boxOf = boxesOf(out, size);
  const texts = [];
  for (const component of out.shown) {
    const rect = boxOf(component);
    const scrolled = component === C.VIEW || boxChain(rect, boxOf(C.VIEW));
    assert.ok(rect.x >= rect.parent.x - 0.5 && rect.x + rect.width <= rect.parent.x + rect.parent.width + 0.5, `${label}: ${component} is inside its parent's width`);
    if (!(scrolled && LEAF(component))) assert.ok(rect.y >= rect.parent.y - 0.5 && rect.y + rect.height <= rect.parent.y + rect.parent.height + 0.5, `${label}: ${component} is inside its parent's height`);
    const words = out.texts.get(component) ?? "";
    if (!words) continue;
    const lines = String(words).split("<br>");
    const font = rect.widget.fontId;
    for (const line of lines) assert.ok(textWidth(line, font === 496 ? 495 : font) <= rect.width + 0.5, `${label}: "${line}" fits ${rect.width}px`);
    assert.ok(lines.length * 13 <= rect.height + 2, `${label}: "${words}" fits ${rect.height}px high`);
    // Scrolled out of the view: not drawn there.
    if (scrolled && rect.y + rect.height > boxOf(C.VIEW).y + boxOf(C.VIEW).height) continue;
    texts.push({ component, words, x: rect.x, y: rect.y, right: rect.x + Math.max(...lines.map((line) => textWidth(line, font === 496 ? 495 : font))), bottom: rect.y + rect.height, box: rect });
  }
  // Texts never share space (centred ones take their whole box).
  for (let i = 0; i < texts.length; i++) for (let j = i + 1; j < texts.length; j++) {
    const [a, b] = [texts[i], texts[j]];
    const over = Math.min(a.right, b.right) - Math.max(a.x, b.x) > 1 && Math.min(a.bottom, b.bottom) - Math.max(a.y, b.y) > 1;
    assert.ok(!over, `${label}: "${a.words}" over "${b.words}"`);
  }
  return out;
}
function boxChain(rect, view) {
  for (let at = rect.parent; at; at = at.parent) if (at === view) return true;
  return false;
}

test("the window: every text fits its box and nothing overlaps, on a phone, in landscape and on a desktop", (t) => {
  const sizes = { phone: { width: 500, height: 505 }, tall: { width: 500, height: 640 }, landscape: { width: 440, height: 334 }, small: { width: 512, height: 334 }, desktop: { width: 720, height: 600 } };
  const fresh = player(t, 1);
  const mid = player(t, 48);
  const high = player(t, 99);
  for (const crop of Data.CROPS.values()) for (const p of [mid, high]) p.getBank(0).add(new core.Item(crop.seed, 123_456), true);
  for (const p of [mid, high]) for (const group of Farm.GROUPS) {
    const best = Farm.choices(p, group.key)[0];
    if (best) Farm.addSeeds(p, group.key, best.itemId, 10_000, START);
  }
  stock(high, "Ultracompost", 1_000);
  Farm.moveCompost(high, 3, 500, START);
  Farm.farmOf(high).held = { 199: 1_234_567 };
  Farm.farmOf(mid).last = { at: START, text: "1,234 grimy ranarr weed, 56,789 yew logs and 12 more, +1,141,200 Farming XP" };
  for (const [name, size] of Object.entries(sizes)) for (const [who, p] of Object.entries({ fresh, mid, high })) {
    for (const view of [null, "compost", ...Farm.GROUPS.map((group) => group.key)]) {
      Window._test.stateOf(p).view = view;
      checkLayout(p, size, `${name} ${who} ${view ?? "garden"}`);
    }
    Window._test.stateOf(p).view = null;
  }
  for (const group of Farm.GROUPS) {
    const crops = [...Data.CROPS.values()].filter((crop) => group.types.includes(crop.type));
    assert.ok(crops.length + crops.filter((crop) => crop.sapling).length <= Window._test.CHOICES, `${group.name}'s seeds fit the picker`);
  }
  // Every part the window sends to exists (the client drops texts and places for ones that don't).
  const defined = new Set(Window._test.definition().widgets.map((widget) => widget.uid));
  for (const p of [fresh, high]) for (const view of [null, "herbs", "compost"]) {
    Window._test.stateOf(p).view = view;
    const out = Window._test.sceneOf(p, sizes.phone, START);
    for (const component of [...out.shown, ...out.places.keys(), ...out.texts.keys(), Window._test.C.GEOMETRY]) assert.ok(defined.has(Window._test.uid(component)), `${component} exists`);
  }
  Window._test.stateOf(high).view = null;
  // A phone shows all fifteen cards at once.
  const { C } = Window._test;
  assert.equal(Window._test.sceneOf(high, sizes.phone, START).shown.has(C.SCROLLBAR), false);
});

test("the window: a card opens its bed, a seed and an amount plant it, Take back returns the rest", (t) => {
  const { C, card, choice, uid, click, stateOf } = Window._test;
  const p = player(t, 60);
  stock(p, "Ranarr seed", 70);
  stock(p, "Guam seed", 70);
  Window.open({ player: p });
  const press = (component) => click({ player: p, buttonId: uid(component) });
  press(card(0, "HIT"));
  assert.equal(stateOf(p).view, "herbs");
  press(choice(0, "HIT"));
  assert.equal(stateOf(p).seed, id("Ranarr seed"), "the best seed first");
  press(C.TEN + 1);
  press(C.FIFTY + 1);
  const farm = Farm.farmOf(p);
  assert.equal(farm.groups.herbs.seeds + farm.groups.herbs.patches.filter(Boolean).length, 60);
  press(C.TAKE + 1);
  assert.equal(bankOf(p, id("Ranarr seed")), 70 - farm.groups.herbs.patches.filter(Boolean).length);
  // Everything handed over: another Add never swaps the crop for the next seed in the list.
  press(C.ALL + 1);
  press(C.ALL + 1);
  assert.equal(farm.groups.herbs.crop, "RANARR");
  assert.equal(bankOf(p, id("Guam seed")), 70);
  press(C.BACK + 1);
  assert.equal(stateOf(p).view, null);
});

test("the hub: the gardener stands on free ground and opens the window; the menu has him too", (t) => {
  const hub = require("../plugins/world/data/edgeville-hub.json");
  const entry = hub.npcs.find((npc) => npc.role === "open:farm-manager");
  const npc = [...new Set(core.World.getNpcs().stream())].find((candidate) => candidate?.getId?.() === entry.id && candidate.getLocation().getX() === entry.x && candidate.getLocation().getY() === entry.y);
  assert.ok(npc, "he is there");
  const { RegionManager } = core;
  assert.ok([[1, 0], [-1, 0], [0, 1], [0, -1]].filter(([dx, dy]) => RegionManager.canMove(entry.x + dx, entry.y + dy, entry.x, entry.y, 0, 1, 1, null)).length >= 2, "reachable");
  const menu = require("../plugins/hubmenu/data/hub-menu.json").panels.find((panel) => panel.event === "farm-manager:open");
  assert.equal(menu.idleWorldOnly, true);
  assert.equal(entry.idleWorld, true);
  const p = player(t, 10);
  PM.emitCustomEvent("farm-manager:open", { player: p });
  assert.equal(p.getInterfaceId(), Window.GROUP_ID);
});
