"use strict";
// Bank sorting: one click puts every item in its category tab, laid out on the bank's 8-wide grid.
const assert = require("node:assert/strict");
const path = require("node:path");
const { before, after, test } = require("node:test");
require("../dist/Server").Server.installProductionPathResolver();
const { CachePipeline } = require("../dist/game/cache/CachePipeline");
const { PluginManager: PM } = require("../dist/plugins/PluginManager");
const { Player } = require("../dist/game/entity/impl/player/Player");
const { PlayerSession } = require("../dist/net/PlayerSession");
const Sort = require("../plugins/banksort/BankSort.plugin");
const Layout = require("../plugins/banksort/Layout.BankSort");

let core;
before(async () => {
  await CachePipeline.initialize(path.resolve(__dirname, ".."));
  PM.loadFromDirectory(path.resolve(__dirname, "../plugins"));
  core = PM.getCoreApi();
  PM.emitServerStartup({});
});
after(() => PM.emitServerShutdown({}));

function player(t) {
  const ch = { kind: "test", remoteAddress: "127.0.0.1", isOpen: () => true, send: () => true, close() {}, onData() {}, onError() {}, onClose() {} };
  const p = new Player(new PlayerSession(ch));
  p.setIndex(9993); p.setUsername("banksort"); p.setRegistered(true); p.setAttribute("bot-skip-persistence", true);
  p.setLocation(new core.Location(4384, 5018, 0));
  p.sendMessage = () => {};
  t.after(() => p.setRegistered(false));
  return p;
}

const VORKI = 21992;

const CASES = {
  995: "main", 50027: "main", 1127: "combat", 4151: "combat", 892: "combat", 12695: "supplies", 385: "supplies",
  563: "magic", 8007: "magic", 207: "herblore", 5295: "herblore", 1515: "materials", 1275: "skilling", 536: "materials", 383: "materials",
  11286: "loot", 6: "slayer", 11865: "slayer", 11850: "skilling", 11978: "magic", 13280: "main", 13441: "supplies", 2722: "main", 1438: "magic", 187: "herblore", 950: "materials", 3827: "loot",
};

test("items fall into the usual tabs", () => {
  for (const [id, category] of Object.entries(CASES)) {
    const name = core.ItemDefinition.forId(Number(id)).getName();
    assert.equal(Sort._test.categoryOf(Number(id)), category, `${name} (${id})`);
  }
});

const namesIn = (p, tab) => p.getBank(tab).getValidItems().map((item) => item.getDefinition().getName());
function fill(p, ids) {
  ids.forEach((id, index) => p.getBank(index % 3).add(new core.Item(id, 1), false));
}

test("sorting puts each category in its own tab, in order, every time", (t) => {
  const p = player(t);
  fill(p, [385, 4151, 1127, 995, 12695, 563, 207, 1515, 1275, 11286, 11865]);
  const names = Sort._test.sortBank(p);
  assert.deepEqual(names, ["Main", "Combat gear", "Teleports & runes", "Potions & food", "Boss & rare loot", "Skilling", "Materials", "Herblore & farming", "Slayer"]);
  assert.equal(p.getBank(0).getValidItems()[0].getId(), 995);
  const before = names.map((_, tab) => namesIn(p, tab));
  assert.deepEqual(Sort._test.sortBank(p), names);
  assert.deepEqual(names.map((_, tab) => namesIn(p, tab)), before, "the same layout every time");
  const request = { player: p, itemId: 379, tab: null }; // lobster: food, which is tab 3
  Sort._test.newItemTab(request);
  assert.equal(request.tab, 3);
});

test("armour sets stand in columns with the other gear beside them, and no slot is left empty", (t) => {
  const p = player(t);
  const rune = [1163, 1127, 1079, 4131], adamant = [1161, 1123, 1073]; // rune with boots, adamant without
  const other = [1725, 1731, 1712, 1201, 1199, 1185, 4151, 1333, 1215, 861, 859, 892, 890, 888, 1381, 1383, 1385, 1387, 1093, 1059, 1061, 1063, 1007, 1019, 1021, 1023, 1027, 1031];
  fill(p, [...other, ...adamant, ...rune]);
  Sort._test.sortBank(p);
  const names = namesIn(p, 1);
  const column = (index) => [0, 1, 2, 3].map((row) => names[row * 8 + index]);
  assert.deepEqual(column(0), ["Rune full helm", "Rune platebody", "Rune platelegs", "Rune boots"]);
  assert.deepEqual(column(1).slice(0, 3), ["Adamant full helm", "Adamant platebody", "Adamant platelegs"]);
  assert.ok(p.getBank(1).getItems().slice(0, names.length).every((item) => item.getId() >= 0), "no gap the bank would close up");
});

test("a sort keeps every item, amount and placeholder", (t) => {
  const p = player(t);
  const ids = [995, 2434, 139, 141, 143, 385, 379, 373, 7946, 207, 257, 99, 5295, 4131, 1163, 1127, 1079, 6, 8, 10, 12, 1515, 451];
  ids.forEach((id, index) => p.getBank(0).add(new core.Item(id, index + 1), false));
  p.getBank(0).getItems()[3].setAmount(0); // a placeholder
  const held = () => Array.from({ length: 10 }, (_, tab) => p.getBank(tab).getValidItems().map((item) => `${item.getId()}x${item.getAmount()}`)).flat().sort();
  const before = held();
  Sort._test.sortBank(p);
  assert.deepEqual(held(), before);
});

test("the layout never loses or repeats an entry, whatever the bank holds", () => {
  const pool = ["Rune full helm", "Rune platebody", "Rune platelegs", "Rune boots", "Prayer potion(4)", "Prayer potion(3)", "Prayer potion(2)", "Shark", "Lobster", "Grimy guam leaf", "Guam leaf", "Guam seed", "Knife"];
  const slots = [0, 4, 7, 10, -1, -1, -1, -1, -1, -1, -1, -1, -1];
  for (const layout of ["sets", "supplies", "herbs", "list"]) {
    for (let size = 0; size <= 60; size++) {
      const entries = Array.from({ length: size }, (_, i) => {
        const pick = (i * 7 + size) % pool.length;
        return { id: i, name: pool[pick], slot: slots[pick], value: i % 5, level: i % 3, style: i % 3, rank: i % 4 ? Layout.UNRANKED : i, food: pick === 7 || pick === 8 };
      });
      const out = Layout.arrange(layout, entries, { herbs: ["guam"] });
      assert.equal(out.length, size, `${layout} ${size}`);
      assert.equal(new Set(out).size, size, `${layout} ${size}`);
      assert.ok(out.every(Boolean), `${layout} ${size}: no holes`);
    }
  }
});

test("the Idle World's bank tidies itself on open, and ::autosort turns that off", (t) => {
  const before = process.env.IDLE_WORLD;
  t.after(() => { if (before === undefined) delete process.env.IDLE_WORLD; else process.env.IDLE_WORLD = before; });
  const p = player(t);
  const mess = () => { p.getBank(2).add(new core.Item(4151, 1), false); };
  const { bankOpened, autoCommand } = Sort._test;
  delete process.env.IDLE_WORLD;
  mess(); bankOpened({ player: p });
  assert.equal(p.getBank(2).getValidItems().length, 1, "the normal game leaves the bank alone");
  process.env.IDLE_WORLD = "1";
  bankOpened({ player: p });
  assert.equal(p.getBank(2).getValidItems().length, 0);
  autoCommand({ player: p });
  mess(); bankOpened({ player: p });
  assert.equal(p.getBank(2).getValidItems().length, 1, "off after ::autosort");
  autoCommand({ player: p });
  bankOpened({ player: p });
  assert.equal(p.getBank(2).getValidItems().length, 0, "and on again");
});
