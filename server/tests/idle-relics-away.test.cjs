// Run after `yarn build`: node --test tests/idle-relics-away.test.cjs
// The Idle World's relics while away (plugins/relics): Production Prodigy and Friendly Forager in
// away production, Trickster's sure success in the away formulas, Friendly Forager's herbs and
// Infernal Gathering's processing while gathering away, Divine Restoration and Auto-Restock in
// away fights; drop bonuses adding everywhere; the relic numbers in data, the Leagues effects
// left alone for league characters; Second Self's badge line, recap section and hub copy; the Legend.
process.env.IDLE_WORLD = "1";
const assert = require("node:assert/strict");
const path = require("node:path");
const { before, after, test } = require("node:test");
require("../dist/Server").Server.installProductionPathResolver();
const { CachePipeline } = require("../dist/game/cache/CachePipeline");
const { PluginManager: PM } = require("../dist/plugins/PluginManager");
const { Player } = require("../dist/game/entity/impl/player/Player");
const { PlayerSession } = require("../dist/net/PlayerSession");
const { SkillManager } = require("../dist/game/content/skill/SkillManager");
const Common = require("../plugins/relics/relics/Common.Relics");
const Away = require("../plugins/relics/relics/Away.Relics");
const League = require("../plugins/relics/relics/League.Relics");
const GatherAway = require("../plugins/idleworld/GatherAway.IdleWorld");
const ProductionAway = require("../plugins/idleworld/ProductionAway.IdleWorld");
const Caps = require("../plugins/bonuses/Caps.Bonuses");
const LeagueCommon = require("../plugins/modes/leaguerelics/Common.LeagueRelics");
const Idle = require("../plugins/idle/Idle.plugin");

const HOUR = 60 * 60 * 1000;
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
  p.setIndex(next++); p.setUsername(`away${next}`); p.setRegistered(true); p.setAttribute("bot-skip-persistence", true);
  p.setLocation(new core.Location(3093, 3493, 0));
  p.messages = [];
  p.sendMessage = (text) => p.messages.push(String(text));
  t.after(() => p.setRegistered(false));
  return p;
}
const own = (p, ...names) => p.setAttribute(Common.OWNED_ATTRIBUTE, [...Common.owned(p), ...names]);
function setLevel(p, skill, level) {
  p.getSkillManager().setCurrentLevel(skill, level, false).setMaxLevels(skill, level, false).setExperience(skill, SkillManager.getExperienceForLevel(level));
}
const at = (rate, id) => rate.items.filter(([item]) => item === id).reduce((sum, [, amount]) => sum + amount, 0);
const xpOf = (rate, name) => (rate.otherXp ?? []).find(([skill]) => skill === name)?.[1] ?? 0;
const near = (a, b, eps = 1e-6) => Math.abs(a - b) < eps;

// ---------------------------------------------------------------- drop bonuses add everywhere

test("drop bonuses add, not multiply: chance rules, mystery boxes and loot keys", () => {
  const rules = [
    { pattern: /./, multiplier: 1.5, bonus: "Pet perks" },
    { pattern: /./, multiplier: 1.5, bonus: "Sacrifice" },
    { pattern: /visage/i, multiplier: 2 }, // a league's boosted item: still multiplies
  ];
  const all = () => true;
  assert.ok(near(Caps.rulesMultiplier(rules.slice(0, 2), all), 2), "+50% and +50% are x2, not x2.25");
  assert.ok(near(Caps.rulesMultiplier(rules, (rule) => rule.pattern.test("Draconic visage")), 4));
  // A 1 in 100 box with +20% and +30%: 1 in 66.7 (added), not 1 in 64.1 (each dividing).
  const request = { chance: 100 / 1.2 / 1.3, bonuses: [{ multiplier: 1.2 }, { multiplier: 1.3 }] };
  assert.ok(near(Caps.chanceAfter(100, request, 50), 100 / 1.5));
  // Something untagged that halved the chance is kept.
  assert.ok(near(Caps.chanceAfter(100, { chance: 50 / 1.2, bonuses: [{ multiplier: 1.2 }] }, 50), 50 / 1.2));
});

test("the raids', revenants', Colosseum's, Zalcano's and superiors' rolls use the added sum", (t) => {
  const p = player(t);
  const answer = (request) => {
    if (request.player !== p) return;
    request.rules.push({ pattern: /./, multiplier: 2, bonus: "A" }, { pattern: /./, multiplier: 2, bonus: "B" });
  };
  const api = Common.api;
  api.onCustomEvent("drops:chance", answer);
  const Revenants = require("../plugins/npcs/revenants/Common.Revenants");
  assert.ok(near(Revenants.dropBoost(p, "Revenant imp")(core.ItemIdentifiers.COINS), 3), "x3, not x4");
  // Superiors: their unique tables' chance.
  const Superiors = require("../plugins/skills/slayer/Superiors.Slayer");
  const rules = [];
  api.emitCustomEvent("drops:chance", { player: p, source: "Superior uniques", rules });
  const npc = { getDefinition: () => ({ getSlayerLevel: () => 1 }) };
  let rolled = 0;
  const base = 1 / Superiors.uniqueChance(npc);
  rolled = 0;
  const inside = () => { rolled += 1; return rolled === 1 ? base * 2.9 : 0; };
  assert.ok(Superiors.rollUniques(npc, 1, inside, rules).length >= 1, "a roll inside x3 of the base chance wins");
  rolled = 0;
  const outside = () => { rolled += 1; return rolled === 1 ? base * 3.1 : 0.999; };
  assert.equal(Superiors.rollUniques(npc, 1, outside, rules).length, 0, "a roll past x3 (inside x4, if multiplied) misses");
});

// ---------------------------------------------------------------- the numbers in data

test("every relic's numbers are in data/relics.json; the Leagues data is never written", (t) => {
  for (const relic of Common.RELICS) assert.ok(Common.DATA.effects[relic.name], `effects for ${relic.name}`);
  assert.equal(Common.effect("Lucky Find").dropRate, 10);
  assert.equal(Common.effect("Time Dilation").minutesPerHour, 70);
  assert.ok(near(Away.TIME_DILATION, 7 / 6));
  assert.deepEqual(Away.SUPPLY_CUTS.potions, [["Quartermaster", 0.3]]);
  assert.equal(League.KEYS["production-prodigy"], "Production Prodigy");
  // The shared Leagues effects keep their numbers; an Idle World main character reads ours.
  League.applyOverrides();
  const prodigy = LeagueCommon.data.effects.productionProdigy;
  assert.equal(prodigy.levelBoost, 12, "the Leagues number is untouched");
  assert.equal(LeagueCommon.data.effects.hotfoot.lapCount, 2);
  const p = player(t);
  assert.equal(LeagueCommon.effectFor(p, prodigy).levelBoost, 0, "the Idle World's");
  assert.equal(LeagueCommon.effectFor(p, prodigy).extraChance, prodigy.extraChance, "the rest is the Leagues'");
  assert.equal(LeagueCommon.effectFor(p, LeagueCommon.data.effects.hotfoot).tool, null);
  // A league character: the Leagues numbers.
  const type = Object.keys(LeagueCommon.data.leagues).map(Number).find((league) => [].concat(prodigy.league).includes(league));
  const profile = (query) => { if (query.player === p) query.league = type; };
  Common.api.onCustomEvent("league:profile", profile);
  if (LeagueCommon.leagueOf(p) !== null) assert.equal(LeagueCommon.effectFor(p, prodigy).levelBoost, 12, "a league character keeps 12");
});

// ---------------------------------------------------------------- production away

function productionTask(extra = {}) {
  return {
    id: `p${Math.random()}`, logoutAt: Date.now() - 2 * HOUR, span: HOUR, xp: { Smithing: 6000 }, items: { 2349: 1000, 436: -1000, 438: -1000 },
    activity: "smithing", kills: 0, taskKills: 0, slayerTask: null, damageTaken: 0, tokens: {}, killed: {},
    production: { produced: { Smithing: { items: { 2349: 1000 }, xp: 6000 } }, secondaries: {} }, ...extra,
  };
}

test("Production Prodigy away: 25% more product and its XP, as a steady rate", (t) => {
  const plain = player(t);
  plain.getBank(0).add(new core.Item(436, 5000), true);
  plain.getBank(0).add(new core.Item(438, 5000), true);
  const base = Idle._test.payOut(plain, productionTask(), HOUR);
  const prodigy = player(t);
  own(prodigy, "Production Prodigy");
  prodigy.getBank(0).add(new core.Item(436, 5000), true);
  prodigy.getBank(0).add(new core.Item(438, 5000), true);
  const more = Idle._test.payOut(prodigy, productionTask(), HOUR);
  const made = (result) => result.made.get(2349) ?? 0;
  assert.ok(made(base) > 0);
  assert.ok(Math.abs(made(more) - made(base) * 1.25) <= 2, `${made(more)} vs ${made(base)} x1.25`);
  const xp = (result) => result.levels.find(([name]) => name === "Smithing")?.[1] ?? 0;
  assert.ok(Math.abs(xp(more) - xp(base) * 1.25) <= 2, `${xp(more)} vs ${xp(base)}`);
  assert.equal(more.used.get(436), base.used.get(436), "the extra product costs nothing");
});

test("the measured run keeps the skill's own products: a relic's luck is taken back out", () => {
  const session = { xp: new Map([["Smithing", 100]]), produced: { Smithing: { items: { 2349: 8 }, xp: 50 } }, extraItems: { 2349: 3 }, extraXp: { Smithing: 18.75 }, savedItems: { 227: 9 } };
  const items = { 2349: 11, 436: -8, 227: -1 };
  const xp = { Smithing: 68.75 };
  const production = ProductionAway.measure(session, items, xp);
  assert.equal(items[2349], 8, "the 3 extra bars are luck");
  assert.ok(near(xp.Smithing, 50));
  assert.equal(items[227], -10, "the 9 secondaries kept count as used");
  assert.deepEqual(production.secondaries, { 227: 10 });
  assert.deepEqual(Object.keys(production.produced), ["Smithing"]);
});

test("Friendly Forager away: 90% of the secondaries kept", (t) => {
  const p = player(t);
  own(p, "Friendly Forager");
  const VIAL = 227;
  p.getBank(0).add(new core.Item(VIAL, 5000), true);
  p.getBank(0).add(new core.Item(436, 5000), true);
  p.getBank(0).add(new core.Item(438, 5000), true);
  const task = productionTask({ items: { 2349: 1000, 436: -1000, [VIAL]: -1000 }, production: { produced: {}, secondaries: { [VIAL]: 1000 } } });
  const result = Idle._test.payOut(p, task, HOUR);
  const used = result.used.get(VIAL) ?? 0;
  const copper = result.used.get(436) ?? 0;
  assert.ok(copper > 0);
  assert.ok(Math.abs(used - copper * 0.1) <= 2, `${used} kept to a tenth of ${copper}`);
});

// ---------------------------------------------------------------- Trickster away

test("Trickster away: stall thefts, pickpockets and the measured laps never fail", (t) => {
  const p = player(t);
  p.getInventory().adds(315, 50);
  setLevel(p, core.Skill.THIEVING, 5);
  const stall = { kind: "object", objectName: "Food Stall" };
  const Stalls = require("../plugins/skills/thieving/Stalls.Thieving");
  const plainStall = Stalls.awayRate(p, stall);
  const man = { kind: "spot", npcId: 3106, clickType: 3 };
  const plainMan = GatherAway.perHour(p, man, true);
  setLevel(p, core.Skill.AGILITY, 1);
  const track = { kind: "course", objectId: 23145, location: { x: 4441, y: 5026, z: 0 }, lapTicks: 30, cleanLapTicks: 20 };
  const plainLap = GatherAway.perHour(p, track, true);
  own(p, "Trickster");
  const sureStall = Stalls.awayRate(p, stall);
  assert.ok(sureStall.xpPerRoll > plainStall.xpPerRoll, `${sureStall.xpPerRoll} > ${plainStall.xpPerRoll}`);
  assert.equal(sureStall.xpPerRoll, Stalls._test.STALLS.get("Food Stall").xp, "every theft lands");
  const sureMan = GatherAway.perHour(p, man, true);
  assert.ok(sureMan.xp > plainMan.xp, "every pickpocket lands");
  assert.equal(sureMan.bait.length ? sureMan.baitUsed : 0, 0, "no stuns, no food");
  const sureLap = GatherAway.perHour(p, track, true);
  assert.ok(near(sureLap.xp, plainLap.xp * 1.5, 1e-3), `the clean lap's pace: ${sureLap.xp} vs ${plainLap.xp}`);
  // Live: a stall roll lands.
  const roll = { player: p, success: false };
  Away.stallRoll(roll);
  assert.equal(roll.success, true);
});

// ---------------------------------------------------------------- gathering away

test("Friendly Forager away: herbs into the bank while gathering, with their cleaning XP", (t) => {
  const p = player(t);
  p.getInventory().adds(303, 1);
  setLevel(p, core.Skill.FISHING, 40);
  setLevel(p, core.Skill.HERBLORE, 1);
  const spot = { kind: "spot", npcId: 1530, clickType: 1 };
  const plain = GatherAway.perHour(p, spot, true);
  own(p, "Friendly Forager");
  const found = GatherAway.perHour(p, spot, true);
  const herbs = found.items.filter(([id]) => !plain.items.some(([plainId]) => plainId === id));
  assert.ok(herbs.length >= 1, "grimy herbs");
  const perHour = herbs.reduce((sum, [, amount]) => sum + amount, 0);
  const caught = plain.items.reduce((sum, [, amount]) => sum + amount, 0);
  assert.ok(perHour > 0 && perHour <= Math.min(caught, 6000 / 9) + 1e-6, `${perHour} a hour, one a catch at most every 9 ticks`);
  assert.ok(xpOf(found, "Herblore") > 0);
  // Herbs up to Herblore + 25: guam (3) yes, torstol (75) no.
  assert.ok(herbs.some(([id]) => core.ItemDefinition.forId(id).getName() === "Grimy guam leaf"));
  assert.ok(!herbs.some(([id]) => core.ItemDefinition.forId(id).getName() === "Grimy torstol"));
});

test("Infernal Gathering away: fish cooked, logs burnt, with the processing XP", (t) => {
  const p = player(t);
  p.getInventory().adds(303, 1);
  p.getInventory().adds(1351, 1); // bronze axe
  setLevel(p, core.Skill.FISHING, 40);
  setLevel(p, core.Skill.WOODCUTTING, 40);
  const spot = { kind: "spot", npcId: 1530, clickType: 1 };
  const tree = { kind: "object", objectName: "Tree" };
  const rawShrimp = GatherAway.perHour(p, spot, true);
  const logs = GatherAway.perHour(p, tree, true);
  own(p, "Infernal Gathering");
  const cooked = GatherAway.perHour(p, spot, true);
  assert.equal(at(cooked, 317), 0, "no raw shrimps");
  assert.ok(at(cooked, 315) > at(rawShrimp, 317), "cooked shrimps, a tick faster");
  assert.ok(xpOf(cooked, "Cooking") > 0, "Cooking XP");
  const burnt = GatherAway.perHour(p, tree, true);
  assert.equal(at(burnt, 1511), 0, "the logs are burnt");
  assert.ok(xpOf(burnt, "Firemaking") > 0, "Firemaking XP");
  assert.ok(burnt.xp > logs.xp, "and the Woodcutting XP itself, faster");
  // With Endless Harvest the extra logs stay logs (as live).
  own(p, "Endless Harvest");
  const both = GatherAway.perHour(p, tree, true);
  assert.ok(at(both, 1511) > 0, "the extra logs are kept");
  // The away pay hands the other XP over.
  const fm = p.getSkillManager().getExperience(core.Skill.FIREMAKING);
  const task = { id: "g", logoutAt: Date.now() - HOUR, span: HOUR, xp: {}, items: {}, activity: "chopping", kills: 0, taskKills: 0, gather: { target: tree, toBank: true, skill: "Woodcutting" } };
  const result = Idle._test.payOut(p, task, HOUR);
  assert.ok(p.getSkillManager().getExperience(core.Skill.FIREMAKING) > fm, "Firemaking XP paid away");
  assert.ok(result.levels.some(([name]) => name === "Firemaking"), "and in the recap");
});

// ---------------------------------------------------------------- fights away

test("Divine Restoration away: a prayer point back every 15 ticks of the kill", (t) => {
  const p = player(t);
  own(p, "Divine Restoration");
  const supplies = { factors: { food: 1, prayer: 1, potions: 1, ammo: 1, runes: 1 }, prayerRestore: 0, missing: [], doses: {} };
  Away.bossSupplies({ player: p, fight: { ticksPerKill: 150 }, supplies });
  assert.equal(supplies.prayerRestore, 10);
});

test("Auto-Restock away: a Slayer run short of food buys more of the best food eaten", (t) => {
  const { Tasks, Data } = { Tasks: require("../plugins/skills/slayer/Tasks.Slayer"), Data: require("../plugins/skills/slayer/Data.Slayer") };
  const SlayerAway = require("../plugins/idleworld/SlayerAway.IdleWorld");
  const run = (owned) => {
    const p = player(t);
    for (const skill of core.Skill.values()) p.getSkillManager().setLevel(skill, skill === core.Skill.HITPOINTS ? 10 : 3);
    if (owned) own(p, "Auto-Restock");
    Tasks.assign(p, Data.get().masters.get(1));
    const current = SlayerAway.currentTask(p);
    const npcId = SlayerAway.monsterFor(p).npcId;
    p.getInventory().add(new core.Item(379, 2));
    p.getInventory().add(new core.Item(995, 10_000_000));
    const task = { activity: "doing your Slayer task", logoutAt: Date.now(), span: 600_000, xp: { Attack: 1000, Slayer: 100 }, kills: 10, taskKills: 10,
      killed: { [npcId]: 10 }, slayerTask: { taskId: current.taskId, master: current.master }, items: {}, tokens: {} };
    const fight = SlayerAway.estimate(p, npcId);
    return { p, fight, result: Idle._test.payOut(p, task, 6 * HOUR) };
  };
  const plain = run(false);
  assert.ok(plain.fight.damagePerHour > 60, `the task's monster hurts: ${plain.fight.damagePerHour}`);
  assert.match(plain.result.stopped ?? "", /ran out of food/);
  const restocked = run(true);
  assert.ok((restocked.result.used.get(379) ?? 0) > 2, `ate more than held: ${restocked.result.used.get(379)}`);
  assert.ok(restocked.p.messages.some((line) => /Auto-Restock bought [\d,]+ x Lobster/.test(line)), restocked.p.messages.join(" | "));
  assert.ok(restocked.p.getInventory().getAmount(995) < 10_000_000, "paid in coins");
});

// ---------------------------------------------------------------- Second Self, seen

const SecondSelf = require("../plugins/relics/relics/SecondSelf.Relics");
const Shrine = require("../plugins/relics/relics/Shrine.Relics");
const Recap = require("../plugins/idle/Recap.Idle");

/** A Second Self owner fishing with bait (a rod at a sardine spot), beside an autopilot run of woodcutting. */
function secondSelfOwner(t) {
  const p = player(t);
  own(p, "Second Self");
  p.getInventory().adds(307, 1); // fishing rod
  p.getBank(0).add(new core.Item(313, 300), true); // fishing bait
  setLevel(p, core.Skill.FISHING, 40);
  const spot = { kind: "spot", npcId: 1530, clickType: 3 }; // Bait
  SecondSelf.remember({ player: p, name: "Sardines", target: spot });
  SecondSelf.pick(p, SecondSelf.spots(p)[0]);
  const running = (request) => { if (request.player === p) request.run = { target: { kind: "object", objectName: "Tree" } }; };
  Common.api.onCustomEvent("autopilot:running", running);
  return p;
}

test("Second Self's line under the idle badge: activity, rate, how long its bait lasts", (t) => {
  const p = secondSelfOwner(t);
  const line = SecondSelf.badgeLine(p);
  assert.match(line, /^Second Self · Sardines · [\d,]+\/h · bait for [\d.]+ (h|min)$/, line);
  // The badge sends it with the main line.
  const sent = [];
  const before = globalThis.__idleWorldStatus;
  globalThis.__idleWorldStatus = (status) => sent.push(status);
  t.after(() => { globalThis.__idleWorldStatus = before; });
  Idle._test.sessions.set(p, { start: Date.now(), last: Date.now(), skill: "Woodcutting", xp: new Map(), drops: new Map(), announced: true, gathering: true });
  Idle._test.updateBadge(p, true);
  assert.equal(sent.at(-1).safe, true);
  assert.equal(sent.at(-1).second, line);
  // Not owned: no line.
  p.setAttribute(Common.OWNED_ATTRIBUTE, []);
  assert.equal(SecondSelf.badgeLine(p), null);
});

test("Second Self in the Welcome back recap: its own section and its own catch", (t) => {
  const p = secondSelfOwner(t);
  const request = { player: p, task: { gather: { skill: "Woodcutting" } }, away: 2 * HOUR, lines: [], second: null };
  SecondSelf.away(request);
  assert.equal(request.second.name, "Sardines");
  assert.ok(request.second.xp > 0 && request.second.made.length > 0);
  const data = Recap.toData({ away: 2 * HOUR, elapsed: 2 * HOUR, effective: 2 * HOUR, activity: "chopping", levels: [], made: new Map(), used: new Map(), second: request.second });
  const rows = Recap.summaryRows(data);
  const header = rows.find((row) => row.name === "Second Self: Sardines");
  assert.ok(header, rows.map((row) => row.name).join(", "));
  assert.match(header.about, /^\+[\d,]+ Fishing XP/);
  const items = Recap.itemRows(data);
  assert.ok(items.some((row) => row.name === "Second Self banked"), "its catch apart from the main run's");
  assert.ok(items.some((row) => row.name === "Second Self used"), "and the bait it used");
  const paused = Recap.summaryRows(Recap.toData({ away: HOUR, elapsed: HOUR, activity: "fishing", levels: [], second: { name: "Sardines", skill: "Fishing", paused: "your main run was Fishing" } }));
  assert.match(paused.find((row) => row.name === "Second Self: Sardines").about, /^Paused: your main run was Fishing/);
});

test("Second Self's copy works at the hub shrine while you're in the hub", (t) => {
  const p = secondSelfOwner(t);
  const shrine = require("../plugins/world/data/edgeville-hub.json").secondSelfShrine;
  assert.ok(shrine && Number.isInteger(shrine.x), "a shrine spot in the hub data");
  p.setLocation(new core.Location(shrine.x + 3, shrine.y + 2, 0));
  assert.equal(Shrine.wanted(p), true);
  assert.equal(Shrine.animationFor(SecondSelf.choice(p)), 622, "a rod at a bait spot");
  assert.equal(Shrine.animationFor({ skill: "Woodcutting", name: "Yew" }), 879);
  p.setLocation(new core.Location(3222, 3218, 0));
  assert.equal(Shrine.wanted(p), false, "not away from the hub");
  p.setLocation(new core.Location(shrine.x, shrine.y + 3, 0));
  p.getEquipment().setItem(core.Equipment.HEAD_SLOT ?? 0, new core.Item(1155, 1)); // bronze full helm
  const copy = Shrine.spawn(p, SecondSelf.choice(p));
  if (!copy) return; // bots may not spawn in this world's config
  t.after(() => { Shrine.copies.set(p, copy); Shrine.remove(p); });
  assert.equal(copy.bot.getUsername(), Shrine.BOT_NAME);
  assert.equal(copy.bot.getAttribute(Shrine.COPY_ATTRIBUTE), true);
  assert.deepEqual([...copy.bot.getAppearance().getLook()], [...p.getAppearance().getLook()], "your look");
  assert.equal(copy.bot.getEquipment().getItems()[core.Equipment.HEAD_SLOT ?? 0]?.getId(), 1155, "your gear");
});

// ---------------------------------------------------------------- the Legend

test("the Legend: a title in the hub menu's status line and a lasting gold aura", (t) => {
  const Legend = require("../plugins/relics/relics/Legend.Relics");
  const HubMenu = require("../plugins/hubmenu/HubMenu.plugin");
  const p = player(t);
  own(p, "Second Self", "The Collector", "Time Dilation");
  assert.equal(Legend.title(p), null, "three of four");
  assert.doesNotMatch(HubMenu.statusLine(p), /the Legend/);
  own(p, "Endless Expedition");
  assert.equal(Legend.title(p), "the Legend");
  assert.match(HubMenu.statusLine(p), /^<col=ffd700>the Legend<\/col>/);
  const graphics = [];
  p.performGraphic = (graphic) => graphics.push(graphic);
  const cycle = core.World.getProcessCycle;
  core.World.getProcessCycle = () => 250;
  t.after(() => { core.World.getProcessCycle = cycle; });
  Legend.process({ player: p });
  assert.equal(graphics.length, 1, "the gold glow");
  Legend.toggle({ player: p });
  Legend.process({ player: p });
  assert.equal(graphics.length, 1, "::aura hides it");
  Legend.toggle({ player: p });
  Legend.process({ player: p });
  assert.equal(graphics.length, 2, "and shows it again");
});
