// Run after `yarn build`: node --test tests/idle-loot-tracker.test.cjs
// The Welcome back recap's Loot tab: away loot told apart by monster (nothing lost or made up), tidy on
// every screen and in pages; it stays open while monsters hit you, ignores a login's second tap, and
// opens again from the page's button for five minutes.
process.env.IDLE_WORLD = "1";
const assert = require("node:assert/strict");
const path = require("node:path");
const { before, after, test } = require("node:test");
const { flawsOf, SIZES, textsOf } = require("./helpers/kit-window.cjs");
require("../dist/Server").Server.installProductionPathResolver();
const { CachePipeline } = require("../dist/game/cache/CachePipeline");
const { PluginManager: PM } = require("../dist/plugins/PluginManager");
const { Player } = require("../dist/game/entity/impl/player/Player");
const { PlayerSession } = require("../dist/net/PlayerSession");
const Loot = require("../plugins/idle/Loot.Idle");
const Recap = require("../plugins/idle/Recap.Idle");

let core;
before(async () => {
  await CachePipeline.initialize(path.resolve(__dirname, ".."));
  PM.loadFromDirectory(path.resolve(__dirname, "../plugins"));
  core = PM.getCoreApi();
  PM.emitServerStartup({});
});
after(() => PM.emitServerShutdown({}));

let next = 9900;
function player(t) {
  const ch = { kind: "test", remoteAddress: "127.0.0.1", isOpen: () => true, send: () => true, close() {}, onData() {}, onError() {}, onClose() {} };
  const p = new Player(new PlayerSession(ch));
  p.setIndex(next++); p.setUsername(`loot${next}`); p.setRegistered(true); p.setAttribute("bot-skip-persistence", true);
  p.setLocation(new core.Location(3233, 3295, 0));
  p.sendMessage = () => {};
  t.after(() => p.setRegistered(false));
  return p;
}
const HOUR = 3_600_000;
const base = { away: 8 * HOUR, elapsed: 8 * HOUR, effective: 8 * HOUR, activity: "doing 2 Slayer tasks", levels: [["Slayer", 50_000, 80, 81]], used: new Map([[385, 120]]), extras: [] };

test("items are shared out over the monsters that rolled them, and add up to what was banked", () => {
  const made = new Map([[526, 100], [995, 1000], [4151, 1], [1333, 7]]);
  Loot.record(made, [
    { name: "Abyssal demon", kills: 60, rolled: new Map([[526, 60], [995, 1000], [4151, 1]]) },
    { name: "Greater demon", kills: 41, rolled: new Map([[526, 40]]) },
  ], made); // the scimitars came from no table: a boon's
  const [abyssal, greater] = Loot.of(made);
  assert.deepEqual([abyssal.kills, greater.kills], [60, 41]);
  assert.deepEqual(Object.fromEntries(abyssal.items), { 526: 60, 995: 1000, 4151: 1, 1333: 7 });
  assert.deepEqual(greater.items, [[526, 40]]);
  assert.equal(Loot.shareOut(10, [["a", 1], ["b", 1], ["c", 1]]).reduce((sum, [, n]) => sum + n, 0), 10);
});

test("a real roll of two monsters gives each its own section, all of it on the tab", (t) => {
  const p = player(t);
  const made = new Map();
  PM.emitCustomEvent("idle:plain-loot", { player: p, killed: { 415: 150, 2025: 90 }, kills: 240, made, credited: [], full: null });
  const data = Recap.toData({ ...base, made });
  assert.equal(data.loot.length, 2);
  assert.equal(data.loot.reduce((sum, group) => sum + group.kills, 0), 240);
  const shown = new Map();
  const groups = Recap.lootGroups(data);
  for (const group of groups.filter(({ used }) => !used)) for (const [id, amount] of group.items) shown.set(id, (shown.get(id) ?? 0) + amount);
  assert.deepEqual([...shown].sort(), [...made].sort());
  assert.ok(!groups.some(({ name }) => name === "Also banked"));
  assert.equal(groups.at(-1).name, "Supplies used");
});

test("tidy on every screen, on every page", (t) => {
  const p = player(t);
  const ids = Array.from({ length: 5000 }, (_, id) => id + 300).filter((id) => { const d = core.ItemDefinition.forId(id); return d?.getName?.() && !d.isNoted?.(); });
  const items = (from, count) => ids.slice(from, from + count).map((id, index) => [id, (index + 1) * 4321]);
  const loot = [{ name: "Blood-starved venator", kills: 4618, items: items(0, 130) }, { name: "Venator", kills: 15, items: items(130, 7) }, { name: "Ghost", kills: 3, items: [] }];
  const data = { ...Recap.toData({ ...base, made: new Map(loot.flatMap(({ items: list }) => list)) }), loot };
  Recap.show(p, data);
  assert.equal(Recap.WINDOW.stateOf(p).view.tab, 1, "a fight opens on its loot");
  for (const [name, size] of Object.entries(SIZES)) {
    for (const pick of [null, { group: "Venator", id: items(130, 7)[0][0], amount: 5, used: false }]) {
      Recap.WINDOW.stateOf(p).view = { tab: 1, pick };
      const pages = (Recap.WINDOW.sceneOf(p, size), Recap.WINDOW.stateOf(p).view.pages);
      assert.ok(pages >= 2, `${name}: pages`);
      for (let page = 0; page < pages; page++) {
        Recap.WINDOW.stateOf(p).view.page = page;
        assert.deepEqual(flawsOf(Recap.WINDOW.sceneOf(p, size)), [], `${name}, page ${page + 1}`);
      }
    }
  }
  Recap.WINDOW.stateOf(p).view = { tab: 1 };
  assert.ok(textsOf(Recap.WINDOW, p).some((words) => /Blood-starved venator x 4,618/.test(words)));
});

test("a skilling trip opens on the summary, and its catch is one section", (t) => {
  const p = player(t);
  const data = Recap.toData({ ...base, activity: "fishing sharks", made: new Map([[383, 900]]) });
  Recap.show(p, data);
  assert.notEqual(Recap.WINDOW.stateOf(p).view.tab, 1);
  assert.deepEqual(Recap.lootGroups(data).map(({ name }) => name), ["Fishing sharks", "Supplies used"]);
});

test("a hit doesn't close it, nor a second tap as it opens; Play does", (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: 1_800_000_000_000 });
  const p = player(t);
  Recap.show(p, Recap.toData({ ...base, made: new Map([[526, 5]]) }));
  p.getPacketSender().sendInterfaceRemoval(true);
  assert.ok(Recap.WINDOW.isOpen(p), "hit");
  Recap.leave(p);
  assert.ok(Recap.WINDOW.isOpen(p), "second tap");
  t.mock.timers.tick(1_100);
  Recap.leave(p);
  assert.ok(!Recap.WINDOW.isOpen(p));
});

test("the page's button is there for five minutes, not while a window is open", (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: 1_800_000_000_000 });
  const p = player(t);
  const seen = [];
  globalThis.__idleWorldRecap = (on) => seen.push(on);
  t.after(() => { delete globalThis.__idleWorldRecap; });
  const { offerAgain } = require("../plugins/idle/Idle.plugin")._test;
  const data = Recap.toData({ ...base, made: new Map([[526, 5]]) });
  p.setAttribute("idle:last-report", { at: Date.now(), lines: ["x"], data });
  Recap.show(p, data);
  offerAgain(p);
  Recap.close(p);
  offerAgain(p);
  assert.deepEqual(seen, [false, true]);
  globalThis.__idleWorldHooks.recap(p);
  assert.ok(Recap.WINDOW.isOpen(p), "opened again");
  Recap.close(p);
  t.mock.timers.tick(5 * 60_000 + 1);
  offerAgain(p);
  assert.equal(seen.at(-1), false);
});
