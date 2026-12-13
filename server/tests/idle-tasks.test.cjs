// Run after `yarn build`: node --test tests/idle-tasks.test.cjs
// The Idle World's Tasks (plugins/tasks): the generated list and its points per tab, the first
// login's credit, paying once, rewards for the hard tasks, collection slots by rarity, trials,
// the Rested bounty, the progress shop refund and the old systems' perks switched off.
process.env.IDLE_WORLD = "1";
const assert = require("node:assert/strict");
const path = require("node:path");
const { before, after, test } = require("node:test");
require("../dist/Server").Server.installProductionPathResolver();
const { CachePipeline } = require("../dist/game/cache/CachePipeline");
const { PluginManager: PM } = require("../dist/plugins/PluginManager");
const { Player } = require("../dist/game/entity/impl/player/Player");
const { PlayerSession } = require("../dist/net/PlayerSession");
const Catalog = require("../plugins/tasks/tasks/Catalog.Tasks");
const Ledger = require("../plugins/tasks/tasks/Ledger.Tasks");
const Bounty = require("../plugins/tasks/tasks/Bounty.Tasks");
const Refund = require("../plugins/tasks/tasks/Refund.Tasks");
const Interface = require("../plugins/tasks/tasks/Interface.Tasks");
const RATES = require("../plugins/tasks/data/collection-rates.json");
const DATA = require("../plugins/tasks/data/tasks.json");

let core;
before(async () => {
  await CachePipeline.initialize(path.resolve(__dirname, ".."));
  PM.loadFromDirectory(path.resolve(__dirname, "../plugins"));
  core = PM.getCoreApi();
  PM.emitServerStartup({});
});
after(() => PM.emitServerShutdown({}));

let next = 9700;
function player(t) {
  const ch = { kind: "test", remoteAddress: "127.0.0.1", isOpen: () => true, send: () => true, close() {}, onData() {}, onError() {}, onClose() {} };
  const p = new Player(new PlayerSession(ch));
  p.setIndex(next++); p.setUsername(`tasks${next}`); p.setRegistered(true); p.setAttribute("bot-skip-persistence", true);
  p.setLocation(new core.Location(3093, 3493, 0));
  p.messages = [];
  p.sendMessage = (text) => p.messages.push(String(text));
  t.after(() => p.setRegistered(false));
  return p;
}
function levels(p, level) {
  for (const skill of core.Skill.values()) p.getSkillManager().setMaxLevel(skill, skill === core.Skill.HITPOINTS ? Math.max(10, level) : level, true);
}
const sum = (list) => list.reduce((total, task) => total + task.points, 0);
const count = (p, id) => p.getInventory().getAmount(id) + p.getBank(0).getAmount?.(id);

test("the list: counts and points per tab (plan: Skills ~13,000, Quests ~12,000, Bosses ~29,400, Combat ~13,500, Collection ~19,500, General ~9,400)", (t) => {
  const p = player(t);
  const tasks = Catalog.tasks(p);
  const byGroup = {};
  for (const task of tasks) (byGroup[task.group] ??= []).push(task);
  const report = Object.fromEntries(Object.entries(byGroup).map(([group, list]) => [group, { tasks: list.length, points: sum(list) }]));
  report.collection.slotPoints = RATES.total;
  console.log(`# tasks per tab: ${JSON.stringify(report)}; all: ${tasks.length} tasks, ${sum(tasks) + RATES.total} points with slots`);
  assert.equal(byGroup.skills.length, 23 * 10 + DATA.skills.totalLevels.length, "23 skills x 10 levels + total levels");
  assert.equal(byGroup.bosses.length, 64 * 7, "64 bosses x (3 trials + 4 stars)");
  assert.equal(sum(byGroup.bosses) / 64, 460, "460 a boss");
  assert.equal(byGroup.combat.length, 655, "every combat achievement");
  assert.ok(byGroup.quests.length > 100, `quests: ${byGroup.quests.length}`);
  assert.ok(byGroup.general.length >= 90 && byGroup.general.length <= 150, `general: ${byGroup.general.length}`);
  assert.equal(byGroup.collection.length, 6);
  assert.ok(tasks.length < 1984, "every task has a completion bit in the list (1,984 at most)");
  assert.equal(new Set(tasks.map((task) => task.id)).size, tasks.length, "ids are unique");
  for (const task of byGroup.combat) assert.ok(task.points >= 5 && task.points <= 30);
  assert.ok(!byGroup.general.some((task) => /talent|prestige/i.test(task.name)), "no dead talent or prestige tasks");
  assert.ok(!byGroup.general.some((task) => task.id.startsWith("ach-bosses")), "no boss kill-count achievements");
  // The list's rows and enums for the client.
  const rows = Interface.dbRows(tasks);
  assert.equal(rows.length, tasks.length);
  const enums = Interface.enumRows(tasks);
  assert.deepEqual(enums.find((row) => row.enumId === 2671).entries.slice(0, 5), [[1, 10], [2, 30], [3, 80], [4, 200], [5, 400]]);
});

test("the list's Leagues words are ours while it is open: title, rewards and the relic line", (t) => {
  const p = player(t);
  const rows = Interface.textRows(p);
  const to = (scriptId, from) => rows.find((row) => row.scriptId === scriptId && row.from === from)?.to;
  assert.equal(to(3204, "League Tasks <col=ffffff>"), "Tasks <col=ffffff>");
  assert.equal(to(9428, "League Tasks <col=ffffff>"), "Tasks <col=ffffff>");
  assert.equal(to(9429, " League Points"), " relic points");
  const bar = "You have enough points to unlock your next Relic!";
  assert.equal(to(3182, bar), "Complete tasks to earn relic points.", "nothing to spend");
  p.setAttribute("tasks:points-earned", 1234);
  assert.equal(Interface.relicMessage(p), "You have 1,234 relic points to spend.");
  p.setAttribute("relics:spent", 1233);
  assert.equal(Interface.relicMessage(p), "You have 1 relic point to spend.");
  // What the window sends on open, and clears on close.
  const sent = [];
  const sender = p.getPacketSender();
  const original = sender.sendContentData.bind(sender);
  sender.sendContentData = (source, datasets) => { sent.push(...datasets.filter((set) => set.key === "scriptStringOverrides")); return original(source, datasets); };
  Interface.open({ player: p });
  assert.ok(sent.at(-1).rows.some((row) => row.to === "Tasks <col=ffffff>"), "sent on open");
  Interface.close({ player: p });
  assert.deepEqual(sent.at(-1).rows, [], "cleared on close");
});

test("generated collection rates: the committed file pays every slot by the bands", () => {
  const items = Object.values(RATES.items);
  assert.ok(items.length > 1500, `${items.length} slots`);
  for (const [points, rate, source] of items) {
    if (source === "pet") assert.equal(points, 100);
    else if (rate > 0) {
      const band = DATA.collection.bands.find((entry) => rate <= entry.rarerThan) ?? DATA.collection.bands.at(-1);
      // rarerThan is exclusive of the rate itself at the edge (1/100 is still "common")
      assert.ok([band.points, DATA.collection.bands[Math.max(0, DATA.collection.bands.indexOf(band) - 1)].points].includes(points), `${rate} pays ${points}`);
    }
  }
  assert.equal(RATES.items[20997]?.[0], 15, "a Twisted bow is rare per raid (1/1,196 at 25,000 points)");
  assert.equal(RATES.items[11832]?.[0], 5, "a Bandos chestplate (1/381) pays 5");
});

test("first login credits everything done before, points only, in one message", (t) => {
  const p = player(t);
  levels(p, 55);
  p.setAttribute("clog.items", { 11832: 1, 995: 0 });
  const result = Ledger.start(p);
  assert.ok(result.tasks > 0);
  assert.equal(result.slots, 1);
  const skillPoints = 23 * (4 * 10 + 30) + 4 * 10 + 30; // 10-50 in each skill, total levels 300-1,250 (total 1,265)
  assert.ok(Ledger.points(p) >= skillPoints, `${Ledger.points(p)} >= ${skillPoints}`);
  assert.equal(p.messages.filter((line) => /credited/.test(line)).length, 1);
  assert.ok(!p.messages.some((line) => /Task complete/.test(line)), "no line per task");
  assert.equal(count(p, 51002), 0, "no boxes for what the old systems already paid");
  const points = Ledger.points(p);
  Ledger.start(p);
  Ledger.check(p);
  assert.equal(Ledger.points(p), points, "a second login pays nothing again");
});

test("a task pays once, and Hard tasks pay a mystery box", (t) => {
  const p = player(t);
  levels(p, 1);
  Ledger.start(p);
  const before = Ledger.points(p);
  p.getSkillManager().setMaxLevel(core.Skill.ATTACK, 70, true);
  const paid = Ledger.check(p, ["skills"]);
  assert.deepEqual(paid.map((task) => task.id).sort(), ["skill-attack-10", "skill-attack-20", "skill-attack-30", "skill-attack-40", "skill-attack-50", "skill-attack-60", "skill-attack-70"].sort());
  assert.equal(Ledger.points(p) - before, 4 * 10 + 2 * 30 + 80);
  assert.equal(count(p, 51002), 1, "one Uncommon box for the Hard task");
  assert.deepEqual(Ledger.check(p, ["skills"]), [], "nothing twice");
  assert.equal(Ledger.points(p) - before, 180);
  let heard = null;
  PM.emitCustomEvent("tasks:points-earned", heard = { player: p });
  assert.equal(heard.points, Ledger.points(p));
});

test("collection slots pay by rarity once; idle drops count through the same log", (t) => {
  const p = player(t);
  Ledger.start(p);
  const before = Ledger.points(p);
  PM.emitCustomEvent("collection-log:obtain", { player: p, itemId: 11832, amount: 1 });
  assert.equal(Ledger.points(p) - before, 5);
  PM.emitCustomEvent("collection-log:obtain", { player: p, itemId: 11832, amount: 1 });
  assert.equal(Ledger.paySlot(p, 11832), 0);
  assert.equal(Ledger.points(p) - before, 5);
});

test("trials: a Hard win completes the normal and Hard trial tasks and counts as a Hard win", async (t) => {
  const p = player(t);
  Ledger.start(p);
  PM.emitCustomEvent("bosstrial:won", { player: p, boss: "Vorkath", difficulty: "hard" });
  await new Promise((resolve) => setImmediate(resolve));
  const done = Ledger.completed(p);
  assert.ok(done.has("boss-vorkath-trial") && done.has("boss-vorkath-trial-hard"));
  assert.ok(!done.has("boss-vorkath-trial-master"));
  const request = { player: p };
  PM.emitCustomEvent("tasks:hard-trial-wins", request);
  assert.equal(request.wins, 1);
  assert.equal(count(p, 51002), 1, "the Hard trial pays a box");
});

test("stars count from the boss log, so the order of updates doesn't matter", (t) => {
  const p = player(t);
  p.setAttribute("combat-achievements:kills", { Vorkath: 5000 });
  Ledger.start(p);
  const done = Ledger.completed(p);
  for (const star of [1, 2, 3, 4]) assert.ok(done.has(`boss-vorkath-star-${star}`), `star ${star}`);
});

test("Rested bounty: one a day, up to 7, kills fill it, cash in whenever for loot keys", (t) => {
  const p = player(t);
  const day = 20000 * 86_400_000;
  let value = Bounty.refresh(p, day, () => 0);
  assert.equal(value.list.length, 1);
  assert.equal(Bounty.refresh(p, day + 3_600_000).list.length, 1, "same day: nothing new");
  value = Bounty.refresh(p, day + 30 * 86_400_000, () => 0);
  assert.equal(value.list.length, 7, "a month away fills it to 7, no more");
  const entry = value.list[0];
  assert.equal(Bounty.cashIn(p).size, 0, "nothing ready yet");
  PM.emitCustomEvent("combat-achievements:kill-added", { player: p, monster: entry.boss, previous: 0, total: entry.need });
  const keys = Bounty.cashIn(p);
  assert.ok([...keys.keys()].every((itemId) => itemId >= 50027 && itemId <= 50029), "loot keys, no tokens");
  assert.ok([...keys.values()].reduce((sum, n) => sum + n, 0) > 0);
  assert.equal(Bounty.state(p).list.length, 6);
});

test("the progress shop's unspent points are refunded once as boss tokens", (t) => {
  const p = player(t);
  const Shop = require("../plugins/achievements/achievements/Shop.Achievements");
  const points = Shop.points(p);
  const tokens = Refund.refund(p);
  assert.equal(tokens, Refund.tokensFor(points));
  assert.equal(Refund.refund(p), 0, "once");
  assert.equal(Shop.points(p), 0);
});

test("Idle World: the old achievement tier drop rate, progress shop perks and feat perks are off", (t) => {
  const p = player(t);
  const Shop = require("../plugins/achievements/achievements/Shop.Achievements");
  p.setAttribute("achievements:perks", { "token-surge": 4, "double-drop": 3 });
  assert.equal(Shop.effect(p, "tokens"), 0);
  assert.equal(Shop.tierDropRate(p), 0);
  p.setAttribute("feats:done", ["dragon:0", "dragon:1"]);
  assert.deepEqual(require("../plugins/feats/Feats.plugin")._test.effects(p), []);
});

test("the collection rates file is what the generator makes from the same inputs", () => {
  const { spawnSync } = require("node:child_process");
  const run = spawnSync(process.execPath, [path.join(__dirname, "../scripts/generate-task-collection-rates.cjs"), "--check"], { cwd: path.resolve(__dirname, ".."), encoding: "utf8" });
  assert.equal(run.status, 0, run.stderr || run.stdout);
});
