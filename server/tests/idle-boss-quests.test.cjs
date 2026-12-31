// Run after `yarn build`: node --test tests/idle-boss-quests.test.cjs
// Bosses locked behind their quest in the Idle World (plugins/bossmastery Quests.BossMastery.js).
process.env.IDLE_WORLD = "1";
const assert = require("node:assert/strict");
const path = require("node:path");
const { before, after, test } = require("node:test");
require("../dist/Server").Server.installProductionPathResolver();
const { CachePipeline } = require("../dist/game/cache/CachePipeline");
const { PluginManager: PM } = require("../dist/plugins/PluginManager");
const { Player } = require("../dist/game/entity/impl/player/Player");
const { PlayerSession } = require("../dist/net/PlayerSession");
const Quests = require("../plugins/bossmastery/mastery/Quests.BossMastery");
const BossLog = require("../plugins/bossmastery/mastery/BossLog.BossMastery");
const Trial = require("../plugins/idleworld/Trial.IdleWorld");
const { press, partOf } = require("./helpers/kit-window.cjs");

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
  p.setIndex(next++); p.setUsername(`bossquest${next}`); p.setRegistered(true); p.setAttribute("bot-skip-persistence", true);
  p.setLocation(new core.Location(3233, 3295, 0));
  p.messages = [];
  p.sendMessage = (message) => p.messages.push(String(message));
  t.after(() => p.setRegistered(false));
  return p;
}
const ask = (name, request) => { PM.emitCustomEvent(name, request); return request; };
const complete = (p, name) => {
  const { quests } = ask("quests:admin", { player: p });
  const quest = quests.find((entry) => entry.name === name);
  assert.ok(quest, name);
  ask("quests:admin", { player: p, action: "complete", key: quest.key });
};
const attack = (p, npcId) => PM.emitCanAttackDecision(p, new core.NPC(npcId, new core.Location(2272, 4065, 0)));

test("every boss's quest is one the Quest Broker sells", (t) => {
  const p = player(t);
  const names = new Set(ask("quests:admin", { player: p }).quests.map((quest) => quest.name));
  for (const { quest } of [...Object.values(Quests.BOSSES), ...Object.values(Quests.PLACES)]) assert.ok(names.has(quest), quest);
  const known = new Set(BossLog.BOSSES.map((boss) => boss.name));
  for (const boss of Object.keys(Quests.BOSSES)) assert.ok(known.has(boss), boss);
});

test("Vorkath without Dragon Slayer II: no teleport, trial or attack; the quest opens all three", (t) => {
  const p = player(t);
  assert.deepEqual(Quests.lockOf(p, "Vorkath"), { quest: "Dragon Slayer II" });
  assert.deepEqual(Quests.teleportLock(p, { kc: "Vorkath" }), { quest: "Dragon Slayer II" });
  ask("boss-trial:start", { player: p, boss: "Vorkath" });
  assert.equal(Trial._test.readied.has(p), false);
  assert.match(p.messages.at(-1), /needs Dragon Slayer II/);
  assert.equal(attack(p, 8061).allow, false);
  complete(p, "Dragon Slayer II");
  assert.equal(Quests.lockOf(p, "Vorkath"), null);
  assert.equal(Quests.teleportLock(p, { kc: "Vorkath" }), null);
  assert.notEqual(attack(p, 8061).allow, false);
  ask("boss-trial:start", { player: p, boss: "Vorkath" });
  assert.equal(Trial._test.readied.get(p), "Vorkath");
});

test("a boss killed before stays open, with its other modes; bosses with no quest are open", (t) => {
  const p = player(t);
  p.setAttribute("gear-locks:beaten", { Zulrah: 1, "EM: Tombs of Amascut": 1 });
  assert.equal(Quests.lockOf(p, "Zulrah"), null);
  assert.equal(Quests.lockOf(p, "XM: Tombs of Amascut"), null);
  assert.equal(Quests.teleportLock(p, { kc: "Tombs of Amascut" }), null);
  assert.ok(Quests.lockOf(p, "Theatre of Blood"));
  for (const boss of ["King Black Dragon", "Corporeal Beast", "Chambers of Xeric", "Kraken"]) assert.equal(Quests.lockOf(p, boss), null, boss);
});

test("a raid's entrance is shut without its quest", (t) => {
  const p = player(t);
  const enter = () => { const event = { player: p, objectId: 1, option: "Enter", location: { x: 3677, y: 3219, z: 0 }, handled: false }; Quests._test.enterRaid(event); return event.handled; };
  assert.equal(enter(), true);
  complete(p, "Priest in Peril");
  assert.equal(enter(), false);
});

test("the Boss log greys Trial and Teleport and offers the quest instead", (t) => {
  const p = player(t);
  const vorkath = BossLog.BOSSES.find((boss) => boss.name === "Vorkath");
  assert.equal(BossLog.cardOf(p, vorkath).quest, "Dragon Slayer II");
  const opened = [];
  const emit = PM.emitCustomEvent;
  PM.emitCustomEvent = function (name, payload) { if (name === "quest-broker:open") opened.push(payload.quest); return emit.apply(this, arguments); };
  t.after(() => { PM.emitCustomEvent = emit; });
  const { kit, open } = BossLog._test;
  open({ player: p, boss: "Vorkath" });
  const before = p.getLocation().clone();
  press(kit, p, /^Teleport$/);
  assert.match(p.messages.at(-1), /needs Dragon Slayer II/);
  assert.equal(p.getLocation().getX(), before.getX());
  press(kit, p, /^Trial$/);
  assert.equal(Trial._test.readied.has(p), false);
  press(kit, p, /^Buy quest$/);
  assert.deepEqual(opened, ["Dragon Slayer II"]);
});
