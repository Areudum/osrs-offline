// Run after `yarn build`: node --test tests/slayer-upgrades.test.cjs
// Slayer upgrades (custom): superiors 1 in 50 with no unlock, a slayer core per superior, a task streak that
// raises PvM tokens (reset by a cancel), and the forged Slayer helmet (i), which counts as the imbued helmet.
const assert = require("node:assert/strict");
const path = require("node:path");
const { before, after, test } = require("node:test");
require("../dist/Server").Server.installProductionPathResolver();
const { CachePipeline } = require("../dist/game/cache/CachePipeline");
const { PluginManager: PM } = require("../dist/plugins/PluginManager");
const { Player } = require("../dist/game/entity/impl/player/Player");
const { PlayerSession } = require("../dist/net/PlayerSession");
const Items = require("../plugins/forge/forge/Items.Forge");
const Upgrade = require("../plugins/forge/forge/Upgrade.Forge");
const SlayerData = require("../plugins/skills/slayer/Data.Slayer");
const SlayerState = require("../plugins/skills/slayer/State.Slayer");
const Tasks = require("../plugins/skills/slayer/Tasks.Slayer");

const SLAYER_CORE = 50017;
const SLAYER_HELMET_I = 11865;
let core;
before(async () => {
  await CachePipeline.initialize(path.resolve(__dirname, ".."));
  PM.loadFromDirectory(path.resolve(__dirname, "../plugins"));
  core = PM.getCoreApi();
  PM.emitServerStartup({});
});
after(() => PM.emitServerShutdown({}));

let next = 9500;
function player(t) {
  const ch = { kind: "test", remoteAddress: "127.0.0.1", isOpen: () => true, send: () => true, close() {}, onData() {}, onError() {}, onClose() {} };
  const p = new Player(new PlayerSession(ch));
  p.setIndex(next++); p.setUsername("su" + p.getIndex()); p.setRegistered(true); p.setAttribute("bot-skip-persistence", true);
  p.setLocation(new core.Location(3222, 3218, 0));
  p.sendMessage = () => {};
  t.after(() => p.setRegistered(false));
  return p;
}
const helmet = () => Items.ITEMS.find((item) => item.id === SLAYER_HELMET_I);

test("superiors need no unlock and come 1 in 50", (t) => {
  const rule = { player: player(t), npc: null, unlocked: false, chance: 200 };
  PM.emitCustomEvent("slayer:superior-spawn", rule);
  assert.equal(rule.unlocked, true);
  assert.equal(rule.chance, 50);
});

test("a slain superior gives a slayer core", (t) => {
  const p = player(t);
  PM.emitCustomEvent("slayer:superior-killed", { player: p, npc: null });
  assert.equal(p.getInventory().getAmount(SLAYER_CORE), 1);
  assert.equal(core.ItemDefinition.forId(SLAYER_CORE).getName(), "Slayer core");
});

test("each task in a row adds 5% PvM tokens; a cancel resets the streak", (t) => {
  const p = player(t);
  for (let i = 0; i < 3; i++) PM.emitCustomEvent("slayer:task-completed", { player: p, master: 0 });
  const pvm = { player: p, npc: null, kind: "pvm", multiplier: 1 };
  PM.emitCustomEvent("rewards:token-multiplier", pvm);
  assert.ok(Math.abs(pvm.multiplier - 1.15) < 1e-9, String(pvm.multiplier));
  const boss = { player: p, npc: null, kind: "boss", multiplier: 1 };
  PM.emitCustomEvent("rewards:token-multiplier", boss);
  assert.equal(boss.multiplier, 1);
  // A cancel the Slayer skill refuses (no task) keeps the streak; a real one resets it.
  PM.emitCustomEvent("slayer:cancel-task", { player: p, quiet: true });
  const kept = { player: p, npc: null, kind: "pvm", multiplier: 1 };
  PM.emitCustomEvent("rewards:token-multiplier", kept);
  assert.ok(kept.multiplier > 1);
  const turael = [...SlayerData.get().masters.values()].find((master) => master.names.includes("Turael"));
  assert.ok(Tasks.assign(p, turael, () => 0.1).line, "Turael gives a task");
  SlayerState.setVarbit(p, "slayer_points", 1000);
  const cancel = { player: p, quiet: true, cancelled: false };
  PM.emitCustomEvent("slayer:cancel-task", cancel);
  assert.equal(cancel.cancelled, true);
  const after = { player: p, npc: null, kind: "pvm", multiplier: 1 };
  PM.emitCustomEvent("rewards:token-multiplier", after);
  assert.equal(after.multiplier, 1);
});

test("the streak stops at +50%", (t) => {
  const p = player(t);
  for (let i = 0; i < 14; i++) PM.emitCustomEvent("slayer:task-completed", { player: p, master: 0 });
  const pvm = { player: p, npc: null, kind: "pvm", multiplier: 1 };
  PM.emitCustomEvent("rewards:token-multiplier", pvm);
  assert.equal(pvm.multiplier, 1.5);
});

test("the Slayer helmet (i) forges with slayer cores per tier and counts as the imbued helmet", (t) => {
  const p = player(t);
  assert.deepEqual(Upgrade.materialsOf(helmet(), 2), [{ id: SLAYER_CORE, amount: 10 }]);
  assert.deepEqual(Upgrade.materialsOf(helmet(), 3), [{ id: 52000, amount: 5 }, { id: SLAYER_CORE, amount: 15 }]);
  p.getEquipment().setItem(core.Equipment.HEAD_SLOT, new core.Item(Items.itemId(helmet(), 2), 1));
  const request = { player: p, worn: null };
  PM.emitCustomEvent("slayer:helmet", request);
  assert.equal(request.worn, "imbued");
});
