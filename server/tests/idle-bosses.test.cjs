// Run after `yarn build`: node --test tests/idle-bosses.test.cjs
// The Idle World's bosses (custom): away kills count in full (plugins/idle/KillCredit.Idle.js),
// star lines and Veteran's Mark (plugins/bossmastery), supplies while idling a boss
// (plugins/idleworld/BossAway.IdleWorld.js), the Boss trial and the Boss log.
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

const KBD = 239;
const HOUR = 3_600_000;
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
  p.setIndex(next++); p.setUsername(`bosses${next}`); p.setRegistered(true); p.setAttribute("bot-skip-persistence", true);
  p.setLocation(new core.Location(3233, 3295, 0));
  const messages = [];
  p.sendMessage = (message) => messages.push(String(message));
  p.messages = messages;
  t.after(() => p.setRegistered(false));
  return p;
}
/** Every `name` event emitted during the test. */
function spy(t, name) {
  const heard = [];
  const emit = PM.emitCustomEvent;
  PM.emitCustomEvent = function (eventName, payload) {
    if (eventName === name) heard.push(payload);
    return emit.apply(this, arguments);
  };
  t.after(() => { PM.emitCustomEvent = emit; });
  return heard;
}
const count = (p, monster) => { const r = { player: p, monster, total: null }; PM.emitCustomEvent("combat-achievements:count", r); return r.total; };
const obtained = (p, itemId) => { const r = { player: p, itemId, count: 0 }; PM.emitCustomEvent("collection-log:obtained", r); return r.count; };

test("away kills count in full: kill count, collection log slots and one idle:kills event per monster", (t) => {
  const p = player(t);
  const heard = spy(t, "idle:kills");
  const fight = { logoutAt: Date.now() - 2 * HOUR, span: HOUR, xp: { Strength: 30000 }, items: {}, activity: "fighting", kills: 150, taskKills: 0, damageTaken: 0, killed: { [KBD]: 150 } };
  const result = Idle._test.payOut(p, fight, 2 * HOUR);
  assert.equal(result.kills, 300);
  assert.equal(count(p, "King Black Dragon"), 300, "every away kill counted");
  assert.deepEqual(result.credited.map((entry) => [entry.monster, entry.kills, entry.total]), [["King Black Dragon", 300, 300]]);
  // Every logged item the run banked (a KBD head, the pet) fills its slot.
  for (const [id] of result.made) {
    const logged = { itemId: id, logged: false };
    PM.emitCustomEvent("collection-log:is-item", logged);
    if (logged.logged) assert.ok(obtained(p, id) > 0, `logged ${id}`);
  }
  assert.equal(heard.filter((event) => event.player === p).length, 1, "one event for 300 kills");
  // Boss mastery heard it: 300 kills crosses two star lines (50, 250) in one message each, not 300.
  const starMessages = p.messages.filter((m) => /King Black Dragon mastery/.test(m));
  assert.equal(starMessages.length, 2, starMessages.join("\n"));
  assert.match(starMessages[1], /250 kills \(star 2 of 4\)/);
});

test("a boss whose plugin counts its own kills (Zulrah) still counts away kills", (t) => {
  const p = player(t);
  const KillCredit = require("../plugins/idle/KillCredit.Idle");
  const credited = KillCredit.credit(p, { 2042: 7 });
  assert.equal(credited[0].monster, "Zulrah");
  assert.equal(count(p, "Zulrah"), 7);
  assert.deepEqual(KillCredit.lines(credited), ["Zulrah kill count: 7 (+7)"]);
});

test("Idle World star lines: 50/250/1,000/2,500, and 25/100/400/1,000 for raids and slow bosses", () => {
  const Data = require("../plugins/bossmastery/mastery/Data.BossMastery");
  assert.deepEqual(Data.milestonesOf("Vorkath"), [50, 250, 1000, 2500]);
  assert.deepEqual(Data.milestonesOf("Theatre of Blood"), [25, 100, 400, 1000]);
  assert.deepEqual(Data.milestonesOf("Corporeal Beast"), [25, 100, 400, 1000]);
  assert.equal(Data.reached(999, "Vorkath"), 2);
  assert.equal(Data.nextMilestone(999, "Vorkath"), 1000);
  assert.deepEqual(Data.bonuses(4), { damage: 10, dropRate: 10 });
  const [, hard, elite] = Data.VARIANTS;
  assert.equal(Data.unlockKillsOf(hard, "Vorkath"), 250);
  assert.equal(Data.unlockKillsOf(elite, "Vorkath"), 1000);
  assert.equal(Data.unlockKillsOf(hard, "Theatre of Blood"), 100);
  assert.equal(Data.suppliesFactor(249, "Vorkath"), 1);
  assert.equal(Data.suppliesFactor(250, "Vorkath"), 0.9);
  for (const boss of [...Data.STARS.raids, ...Data.STARS.slow]) assert.ok(Data.tierOf(boss), `${boss} is a tiered boss`);
});

test("Veteran's Mark: +1% drop rate per 1,000 kills past the last star, up to +10%", (t) => {
  const Data = require("../plugins/bossmastery/mastery/Data.BossMastery");
  assert.equal(Data.veteranMark(2500, "Vorkath"), 0);
  assert.equal(Data.veteranMark(3499, "Vorkath"), 0);
  assert.equal(Data.veteranMark(3500, "Vorkath"), 1);
  assert.equal(Data.veteranMark(7600, "Vorkath"), 5);
  assert.equal(Data.veteranMark(99999, "Vorkath"), 10);
  assert.equal(Data.veteranMark(2000, "Theatre of Blood"), 1);
  // An away roll has no NPC: its source names the boss, and the stars and mark apply.
  const p = player(t);
  p.setAttribute("combat-achievements:kills", { Vorkath: 3500 });
  const request = { player: p, npc: null, npcId: null, source: "Vorkath", rules: [] };
  PM.emitCustomEvent("npc-drops:chance", request);
  const mastery = request.rules.find((rule) => rule.bonus === "Boss mastery");
  assert.ok(mastery, "mastery boosts away rolls");
  assert.ok(Math.abs(mastery.multiplier - 1.11) < 1e-9, `${mastery.multiplier}`);
});
