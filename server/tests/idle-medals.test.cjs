// Run after `yarn build`: node --test tests/idle-medals.test.cjs
// The Idle World's kill-time medals (plugins/idleworld/Medals.IdleWorld.js): a boss's best kill time
// you made yourself sets the share of the idle (away) kill speed: none 60%, bronze 80%, silver 100%,
// gold 120%; trial kills don't count; Momentum stacks on top; the Boss log, the recap and the
// fight's top line show it.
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
const Medals = require("../plugins/idleworld/Medals.IdleWorld");
const Momentum = require("../plugins/idleworld/Momentum.IdleWorld");
const Trial = require("../plugins/idleworld/Trial.IdleWorld");
const PrayerHint = require("../plugins/idleworld/PrayerHint.IdleWorld");
const BossAway = require("../plugins/idleworld/BossAway.IdleWorld");
const Times = require("../plugins/bossmastery/mastery/Times.BossMastery");
const BossLog = require("../plugins/bossmastery/mastery/BossLog.BossMastery");

const HOUR = 3_600_000;
const VORKATH = 8061;
const [SHARK, DHCB, RUBY_BOLTS_E, ASSEMBLER, PRAYER_POTION, EXT_SUPER_ANTIFIRE, DIVINE_RANGING] = [385, 21012, 21944, 22109, 2434, 22209, 23733];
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
  p.setIndex(next++); p.setUsername(`medals${next}`); p.setRegistered(true); p.setAttribute("bot-skip-persistence", true);
  p.setLocation(new core.Location(2272, 4054, 0));
  const messages = [];
  p.sendMessage = (message) => messages.push(String(message));
  p.messages = messages;
  t.after(() => p.setRegistered(false));
  return p;
}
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
const bank = (p, id, amount) => p.getBank(core.Bank.getTabForItem(p, id)).add(new core.Item(id, amount), true);
const plain = (text) => String(text).replace(/<[^>]*>/g, "").replace(/\s+/g, " ").trim();

/** 99s, a dragon hunter crossbow with ruby bolts (e), Ava's assembler and a bank of supplies; medals migrated (none). */
function vorkathSetup(t, { unlocked = true } = {}) {
  const p = player(t);
  for (const skill of core.Skill.values()) p.getSkillManager().setMaxLevel(skill, 99).setCurrentLevel(skill, 99, true);
  const equipment = p.getEquipment();
  equipment.setItem(core.Equipment.WEAPON_SLOT, new core.Item(DHCB, 1));
  equipment.setItem(core.Equipment.AMMUNITION_SLOT, new core.Item(RUBY_BOLTS_E, 50000));
  equipment.setItem(core.Equipment.CAPE_SLOT, new core.Item(ASSEMBLER, 1));
  p.getInventory().adds(DIVINE_RANGING, 2);
  p.getInventory().adds(PRAYER_POTION, 4);
  p.getInventory().adds(EXT_SUPER_ANTIFIRE, 1);
  p.getInventory().adds(SHARK, 10);
  bank(p, SHARK, 20000);
  bank(p, PRAYER_POTION, 20000);
  bank(p, EXT_SUPER_ANTIFIRE, 2000);
  bank(p, DIVINE_RANGING, 2000);
  core.BonusManager.update(p);
  if (unlocked) p.setAttribute("boss-trial:wins", { Vorkath: { normal: Date.now() } });
  Medals.migrate(p);
  return p;
}
const setBest = (p, boss, ms) => p.setAttribute(Medals.BEST_ATTRIBUTE, { ...(p.getAttribute(Medals.BEST_ATTRIBUTE) ?? {}), [boss]: ms });
const awayTask = () => ({ logoutAt: Date.now() - 2 * HOUR, span: HOUR, xp: { Ranged: 1 }, items: {}, activity: "fighting Vorkath", kills: 20, taskKills: 0, damageTaken: 0, killed: { [VORKATH]: 20 }, tokens: {}, boss: { npcId: VORKATH, boss: "Vorkath" } });
const vorkathNpc = () => new core.NPC(VORKATH, new core.Location(2272, 4065, 0));

/** A fight timed by boss mastery: a hit on `npc`, then its kill counted `seconds` later. */
function timedKill(p, npc, seconds) {
  Times._test.hit({ player: p, target: npc });
  const fight = Times._test.fights.get(p)?.get("Vorkath");
  assert.ok(fight, "the hit started a timed fight");
  fight.start -= seconds * 1000;
  PM.emitCustomEvent("combat-achievements:kill-added", { player: p, monster: "Vorkath" });
}

test("the medal times: every boss the Boss log can idle has bronze > silver > gold; the rest have none", () => {
  const none = [];
  for (const boss of BossLog.BOSSES) {
    const times = Medals.timesOf(boss.name);
    if (!Number.isInteger(BossLog.idleNpcOf(boss.name))) {
      assert.equal(times, null, `${boss.name} can't be idled: no medals`);
      none.push(boss.name);
      continue;
    }
    assert.ok(times, `${boss.name} has medal times`);
    assert.ok(times.bronze > times.silver && times.silver > times.gold && times.gold > 0, boss.name);
  }
  for (const boss of Object.keys(Medals.DATA.times)) assert.ok(BossLog.BOSSES.some((entry) => entry.name === boss), `${boss} is a Boss log name`);
  assert.ok(none.includes("HM: Theatre of Blood") && !none.includes("Barrows"), "Barrows (a set of the brothers) has medals");
  assert.deepEqual(Medals.DATA.factors, { none: 0.6, bronze: 0.8, silver: 1.0, gold: 1.2 });
});

test("the idle kill speed is 60% with no medal, then 80%, 100% and 120% for bronze, silver and gold", (t) => {
  const p = vorkathSetup(t);
  const { bronze, silver, gold } = Medals.timesOf("Vorkath");
  const rateAt = (ms) => {
    if (ms === null) p.setAttribute(Medals.BEST_ATTRIBUTE, {});
    else setBest(p, "Vorkath", ms);
    return BossAway.estimate(p, VORKATH);
  };
  const none = rateAt(null);
  assert.equal(Medals.factorOf(p, "Vorkath"), 0.6);
  assert.deepEqual([none.speed.medal, none.speed.percent, none.speed.text], [null, 60, "60% (no medal)"]);
  const base = none.killsPerHour / 0.6;
  for (const [ms, medal, factor] of [[bronze + 1000, null, 0.6], [bronze, "bronze", 0.8], [silver, "silver", 1.0], [gold + 500, "silver", 1.0], [gold, "gold", 1.2], [1000, "gold", 1.2]]) {
    const fight = rateAt(ms);
    assert.equal(Medals.medalOf(p, "Vorkath"), medal, `${ms} ms`);
    assert.equal(Medals.factorOf(p, "Vorkath"), factor);
    assert.ok(Math.abs(fight.killsPerHour - base * factor) < 1e-9, `${ms} ms: ${fight.killsPerHour} vs ${base * factor}`);
    assert.equal(fight.ticksPerKill, none.ticksPerKill, "the fight itself (and its supplies a kill) is the maths' own");
  }
});

test("Momentum still stacks on the medal's speed: its hours at +25% on top", (t) => {
  const p = vorkathSetup(t);
  setBest(p, "Vorkath", Medals.timesOf("Vorkath").bronze);
  const msPerKill = HOUR / BossAway.estimate(p, VORKATH).killsPerHour;
  Momentum._test.setFor(p, "Vorkath", HOUR);
  const result = Idle._test.payOut(p, awayTask(), 2 * HOUR);
  assert.equal(result.kills, Math.floor((1.25 * HOUR + HOUR) / msPerKill + 1e-9), "the first hour at 1.25 x 80%, the second at 80%");
  assert.deepEqual([result.speed.boss, result.speed.medal, result.speed.percent], ["Vorkath", "bronze", 80]);
  const gold = vorkathSetup(t);
  setBest(gold, "Vorkath", Medals.timesOf("Vorkath").gold);
  const fast = Idle._test.payOut(gold, awayTask(), 2 * HOUR);
  assert.ok(fast.kills > result.kills * 1.2, `gold ${fast.kills} against bronze with momentum ${result.kills}`);
});

test("bosses with no medal times stay at 100% and show no speed", (t) => {
  const p = vorkathSetup(t);
  for (const boss of ["HM: Theatre of Blood", "XM: Tombs of Amascut", "Fortis Colosseum", "Not a boss"]) {
    assert.equal(Medals.timesOf(boss), null);
    assert.equal(Medals.factorOf(p, boss), 1, boss);
    assert.equal(Medals.speedOf(p, boss), null);
    assert.equal(Medals.boardLine(p, boss), null);
  }
  assert.equal(Medals.recapLine("HM: Theatre of Blood", null), null);
});

test("a normal kill is timed for medals: said at its start, a new medal announced with its speed", (t) => {
  const p = vorkathSetup(t);
  const npc = vorkathNpc();
  Times._test.hit({ player: p, target: npc });
  assert.ok(p.messages.some((m) => plain(m) === "Vorkath: a normal kill, timed for medals (bronze at 2:30)."), p.messages.join("\n"));
  assert.equal(PrayerHint.statusOf(p), "Vorkath: bronze at 2:30", "the target on the fight's line at the top");
  Times._test.fights.get(p).get("Vorkath").start -= 100_000; // 1:40
  PM.emitCustomEvent("combat-achievements:kill-added", { player: p, monster: "Vorkath" });
  assert.equal(PrayerHint.statusOf(p), null, "the kill clears the line");
  assert.ok(p.messages.some((m) => /^Silver medal for Vorkath \(1:40(\.\d)?\)! Idle speed against it is now 100%\.$/.test(plain(m))), p.messages.join("\n"));
  assert.equal(Medals.medalOf(p, "Vorkath"), "silver");
  // A slower kill: no news, the medal is kept.
  p.messages.length = 0;
  timedKill(p, vorkathNpc(), 200);
  assert.ok(!p.messages.some((m) => /medal for/.test(m)));
  assert.equal(Medals.medalOf(p, "Vorkath"), "silver", "a medal is never lost");
  assert.match(Medals.targetText(p, "Vorkath"), /^best 1:40(\.\d)?, gold at 1:20$/);
  // The line at the next fight's start shows the best and the next target.
  PM.emitCustomEvent("boss-mastery:fight-start", { player: p, monster: "Vorkath", npc, trial: false });
  assert.match(PrayerHint.statusOf(p), /^Vorkath: best 1:40(\.\d)?, gold at 1:20$/);
  PrayerHint.clearStatus(p);
});

test("Boss trial kills don't count for medals, and their fight says so in chat and at the top", (t) => {
  const p = vorkathSetup(t, { unlocked: false });
  const npc = vorkathNpc();
  const request = { player: p, npc, claimed: false };
  PM.emitCustomEvent("boss-trial:attack", request);
  assert.equal(request.claimed, true, "a locked boss: its trial");
  assert.ok(p.messages.some((m) => /Vorkath trial \(Normal\): .*doesn't count for medals/.test(plain(m))), p.messages.join("\n"));
  assert.equal(PrayerHint.statusOf(p), "Boss trial (Normal): not timed for medals");
  const probe = { player: p, npc, trial: false };
  PM.emitCustomEvent("boss-trial:in-attempt", probe);
  assert.equal(probe.trial, true);
  p.messages.length = 0;
  timedKill(p, npc, 30); // a 0:30 trial kill
  assert.ok(!p.messages.some((m) => /timed for medals \(|medal for/.test(m)), "no medal talk for a trial");
  assert.ok(Math.abs(Times.bestOf(p, "Vorkath") - 30_000) < 100, "boss mastery's personal best has it");
  assert.equal(Medals.bestOf(p, "Vorkath"), null, "the medals don't");
  assert.equal(Medals.factorOf(p, "Vorkath"), 0.6);
  Trial._test.npcDied({ killer: p, npc });
  assert.equal(PrayerHint.statusOf(p), null, "the win clears the trial's line");
});

test("bests from before medals count once (retroactive); a trial kill on top of them doesn't", (t) => {
  const old = player(t);
  old.setAttribute("boss-mastery:best-times", { Vorkath: 85_000, Zulrah: 400_000 });
  assert.equal(Medals.medalOf(old, "Vorkath"), "silver", "1:25 old best: silver");
  assert.equal(Medals.medalOf(old, "Zulrah"), null, "6:40: no medal");
  assert.equal(old.getAttribute(Medals.MIGRATED_ATTRIBUTE), true);
  // Migrated once: a later personal best from a trial doesn't reach the medals.
  old.setAttribute("boss-mastery:best-times", { Vorkath: 85_000, Zulrah: 60_000 });
  assert.equal(Medals.medalOf(old, "Zulrah"), null);
  // Not migrated yet when its first fight is a trial: the best before that fight migrates, not the trial's.
  const fresh = player(t);
  fresh.setAttribute("boss-mastery:best-times", { Vorkath: 70_000 }); // the trial's kill, already saved
  Medals._test.fightTimed({ player: fresh, monster: "Vorkath", ms: 70_000, trial: true, previous: 140_000 });
  assert.equal(Medals.bestOf(fresh, "Vorkath"), 140_000);
  assert.equal(Medals.medalOf(fresh, "Vorkath"), "bronze");
});

test("a readied trial can be cancelled: the Boss log says what the next fight is, Teleport and Cancel drop it", (t) => {
  const p = vorkathSetup(t);
  const vorkath = BossLog.BOSSES.find((boss) => boss.name === "Vorkath");
  const { open, click, C, uid } = BossLog._test;
  const sender = p.getPacketSender();
  const strings = new Map();
  const sendString = sender.sendString.bind(sender);
  sender.sendString = (value, target) => { strings.set(target, String(value)); return sendString(value, target); };
  open({ player: p, boss: "Vorkath" });
  assert.equal(strings.get(uid(C.TRIAL_LABEL)), "Trial");
  click({ player: p, buttonId: uid(C.TRIAL), opId: 1 });
  assert.match(p.messages.at(-1), /next fight with it is a trial \(not timed for medals\)/);
  assert.match(plain(BossLog.panelOf(p, vorkath, false).status.join(" ")), /Trial: ready \(Normal\), next fight is a trial/);
  assert.equal(strings.get(uid(C.TRIAL_LABEL)), "Cancel", "the Trial button cancels it now");
  click({ player: p, buttonId: uid(C.TRIAL), opId: 1 });
  assert.match(plain(p.messages.at(-1)), /Vorkath trial cancelled: your next fight with it is a normal kill, timed for medals/);
  assert.equal(Trial._test.readied.has(p), false);
  assert.equal(strings.get(uid(C.TRIAL_LABEL)), "Trial");
  // Hints off: a Hard trial readied; Teleport drops it, and the next attack is a normal fight.
  PM.emitCustomEvent("boss-trial:toggle-hints", { player: p });
  click({ player: p, buttonId: uid(C.TRIAL), opId: 1 });
  assert.match(plain(BossLog.panelOf(p, vorkath, false).status.join(" ")), /ready \((Hard|Master)\), next fight is a trial/);
  click({ player: p, buttonId: uid(C.TELEPORT), opId: 1 });
  assert.equal(Trial._test.readied.has(p), false, "Teleport cancels the readied trial");
  const attack = { player: p, npc: vorkathNpc(), claimed: false };
  PM.emitCustomEvent("boss-trial:attack", attack);
  assert.equal(attack.claimed, false, "a normal fight");
  PM.emitCustomEvent("boss-trial:toggle-hints", { player: p });
});

test("the Boss log shows the medals lit, the best and next target, the idle speed and the help", (t) => {
  const p = vorkathSetup(t);
  const vorkath = BossLog.BOSSES.find((boss) => boss.name === "Vorkath");
  setBest(p, "Vorkath", 118_200);
  let panel = BossLog.panelOf(p, vorkath);
  assert.equal(plain(panel.medals), "Bronze Silver Gold Best 1:58.2, silver at 1:45");
  assert.equal(Medals.clock(105_000, true), "1:45");
  assert.equal(Medals.medalFor("Vorkath", 105_200), "silver", "times go by whole game ticks, as the fight duration has them");
  assert.equal(Medals.medalFor("Vorkath", 105_400), "bronze");
  assert.match(panel.medals, /<col=d08a4a>Bronze<\/col> <col=5a5247>Silver<\/col> <col=5a5247>Gold<\/col>/, "bronze lit");
  assert.match(plain(panel.idling.join(" ")), /Idle speed: 80% \(bronze\)/);
  setBest(p, "Vorkath", 72_000);
  panel = BossLog.panelOf(p, vorkath);
  assert.equal(plain(panel.medals), "Bronze Silver Gold Best 1:12");
  assert.match(panel.medals, /<col=ffd700>Gold/);
  assert.match(plain(panel.idling.join(" ")), /Idle speed: 120% \(gold\)/);
  const help = plain(BossLog._test.helpLines(p).join(" "));
  assert.match(help, /Medals: .*80%, 100% or 120% speed \(60% without a medal\)\. Trial kills and kills with your companion don't count\./);
});

test("the recap and the check-in card of a boss run say its idle speed", (t) => {
  const p = vorkathSetup(t);
  setBest(p, "Vorkath", Medals.timesOf("Vorkath").bronze);
  const card = Idle._test.checkinOf(p, { ...awayTask(), logoutAt: Date.now() });
  assert.equal(card.speed, "Vorkath at 80% idle speed (bronze)");
  const paid = spy(t, "idle:paid-out");
  p.setAttribute("idle:task", awayTask());
  Idle._test.loggedIn({ player: p });
  const result = paid.find((event) => event.player === p)?.result;
  assert.ok(result, "paid out");
  assert.ok(result.extras.includes("Vorkath at 80% idle speed (bronze)"), result.extras.join("\n"));
  const none = vorkathSetup(t);
  assert.equal(Idle._test.checkinOf(none, { ...awayTask(), logoutAt: Date.now() }).speed, "Vorkath at 60% idle speed (no medal)");
});
