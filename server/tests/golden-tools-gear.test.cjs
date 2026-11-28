// Run after `yarn build`: node --test tests/golden-tools-gear.test.cjs
// Golden tools (custom): each stands in as its dragon tool and doubles what its skill gathers. Custom gear:
// recoloured OSRS items with their own all-style bonuses. Real engine, every plugin loaded.
const assert = require("node:assert/strict");
const path = require("node:path");
const { before, after, test } = require("node:test");
require("../dist/Server").Server.installProductionPathResolver();
const { CachePipeline } = require("../dist/game/cache/CachePipeline");
const { PluginManager: PM } = require("../dist/plugins/PluginManager");
const { Player } = require("../dist/game/entity/impl/player/Player");
const { PlayerSession } = require("../dist/net/PlayerSession");

const [GOLDEN_AXE, GOLDEN_PICKAXE, GOLDEN_HARPOON] = [50018, 50019, 50020];
const [YEW_LOGS, RUNITE_ORE, SHARK] = [1515, 451, 383];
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
  p.setIndex(next++); p.setUsername("gt" + p.getIndex()); p.setRegistered(true); p.setAttribute("bot-skip-persistence", true);
  p.setLocation(new core.Location(3222, 3218, 0));
  p.sendMessage = () => {};
  t.after(() => p.setRegistered(false));
  return p;
}
const tick = () => new Promise((resolve) => setImmediate(resolve));
const gather = (p, itemId, skill) => PM.emitCustomEvent("storage:gather", { player: p, itemId, amount: 1, stored: 0, skill, xp: 0 });

test("the golden tools are named, recoloured dragon tools", () => {
  assert.equal(core.ItemDefinition.forId(GOLDEN_AXE).getName(), "Golden axe");
  assert.equal(core.ItemDefinition.forId(GOLDEN_PICKAXE).getName(), "Golden pickaxe");
  assert.equal(core.ItemDefinition.forId(GOLDEN_HARPOON).getName(), "Golden harpoon");
});

test("a golden tool doubles its own skill's gathering only", async (t) => {
  const p = player(t);
  p.getInventory().add(new core.Item(GOLDEN_AXE, 1));
  gather(p, YEW_LOGS, core.Skill.WOODCUTTING);
  await tick();
  assert.equal(p.getInventory().getAmount(YEW_LOGS), 1, "the extra log (the skill itself gives the first)");
  gather(p, RUNITE_ORE, core.Skill.MINING);
  await tick();
  assert.equal(p.getInventory().getAmount(RUNITE_ORE), 0, "an axe doesn't double ore");
});

test("no golden tool, no extra", async (t) => {
  const p = player(t);
  gather(p, SHARK, core.Skill.FISHING);
  await tick();
  assert.equal(p.getInventory().getAmount(SHARK), 0);
});

test("the golden axe and pickaxe stand in as dragon tools when no OSRS tool is carried", (t) => {
  const p = player(t);
  p.getInventory().add(new core.Item(GOLDEN_AXE, 1));
  p.getInventory().add(new core.Item(GOLDEN_PICKAXE, 1));
  const axes = [{ id: 6739, tier: 7, requiredLevel: 61, animation: 2846 }];
  const axe = { player: p, axes, axe: null };
  PM.emitCustomEvent("woodcutting:tool", axe);
  assert.deepEqual(axe.axe, { id: GOLDEN_AXE, tier: 7, requiredLevel: 61, animation: 2846 });
  const pickaxes = [{ id: 11920, requiredLevel: 61 }];
  const pick = { player: p, pickaxes, pickaxe: null };
  PM.emitCustomEvent("mining:tool", pick);
  assert.equal(pick.pickaxe.id, GOLDEN_PICKAXE);
});

test("custom gear beats its OSRS slot counterpart", () => {
  const bonus = (id) => core.ItemDefinition.forId(id).getBonuses();
  assert.equal(core.ItemDefinition.forId(50023).getName(), "Amulet of ruin");
  assert.ok(bonus(50022)[10] > bonus(7462)[10], "gauntlets out-strength barrows gloves");
  assert.ok(bonus(50021)[10] > bonus(6570)[10], "Warden's cape out-strengths a fire cape");
  assert.equal(bonus(50023)[12], 3);
});
