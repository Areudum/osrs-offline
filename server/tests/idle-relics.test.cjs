// Run after `yarn build`: node --test tests/idle-relics.test.cjs
// The Idle World's Relics (plugins/relics): tiers open by points earned, buying with the points
// left, the last tier's Hard trial gate, a sample of the effects live and away, the talents'
// one-time refund, and every bonus adding together without caps.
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
const Relics = require("../plugins/relics/Relics.plugin");
const Common = require("../plugins/relics/relics/Common.Relics");
const Combat = require("../plugins/relics/relics/Combat.Relics");
const Away = require("../plugins/relics/relics/Away.Relics");
const Talents = require("../plugins/relics/relics/Talents.Relics");
const SecondSelf = require("../plugins/relics/relics/SecondSelf.Relics");
const Interface = require("../plugins/relics/relics/Interface.Relics");
const { press } = require("./helpers/kit-window.cjs");
const GatherAway = require("../plugins/idleworld/GatherAway.IdleWorld");
const SlayerAway = require("../plugins/idleworld/SlayerAway.IdleWorld");
const Caps = require("../plugins/bonuses/Caps.Bonuses");
const Bonuses = require("../plugins/bonuses/Bonuses.plugin");
const NpcDrops = require("../plugins/npcs/NpcDrops.plugin");
const Idle = require("../plugins/idle/Idle.plugin");

let core;
before(async () => {
  await CachePipeline.initialize(path.resolve(__dirname, ".."));
  PM.loadFromDirectory(path.resolve(__dirname, "../plugins"));
  core = PM.getCoreApi();
  PM.emitServerStartup({});
});
after(() => PM.emitServerShutdown({}));

let next = 9800;
function player(t) {
  const ch = { kind: "test", remoteAddress: "127.0.0.1", isOpen: () => true, send: () => true, close() {}, onData() {}, onError() {}, onClose() {} };
  const p = new Player(new PlayerSession(ch));
  p.setIndex(next++); p.setUsername(`relics${next}`); p.setRegistered(true); p.setAttribute("bot-skip-persistence", true);
  p.setLocation(new core.Location(3093, 3493, 0));
  p.messages = [];
  p.sendMessage = (text) => p.messages.push(String(text));
  t.after(() => p.setRegistered(false));
  return p;
}
const earn = (p, points) => p.setAttribute("tasks:points-earned", points);
const own = (p, ...names) => p.setAttribute(Common.OWNED_ATTRIBUTE, [...Common.owned(p), ...names]);
function setLevel(p, skill, level) {
  const xp = SkillManager.getExperienceForLevel(level);
  p.getSkillManager().setCurrentLevel(skill, level, false).setMaxLevels(skill, level, false).setExperience(skill, xp);
}

test("the spec: 12 tiers, 46 relics, the window builds", () => {
  assert.equal(Common.TIERS.length, 12);
  assert.equal(Common.RELICS.length, 46);
  assert.deepEqual(Common.TIERS.map((row) => row.opens), [0, 500, 1500, 3000, 5000, 7500, 12000, 17000, 24000, 33000, 44000, 58000]);
  assert.equal(Common.tierRow(12).relics.filter((relic) => relic.legendary).length, 4);
  assert.equal(typeof Relics.has, "function", "Relics.has is a module export");
});

test("tiers open by points EARNED; spending never closes one", (t) => {
  const p = player(t);
  earn(p, 0);
  assert.deepEqual(Common.openTiers(p), [1]);
  assert.match(Common.tierRefusal(p, 2), /opens at 500/);
  earn(p, 600);
  assert.deepEqual(Common.openTiers(p), [1, 2]);
  assert.equal(Common.buy(p, "Devotion"), null, "a tier 2 relic for 200");
  assert.equal(Common.unspent(p), 400);
  assert.equal(Common.buy(p, "Packrat"), null);
  assert.equal(Common.unspent(p), 200);
  assert.deepEqual(Common.openTiers(p), [1, 2], "still open with fewer points to spend");
  const owned = { player: p, owned: null };
  Common.api.emitCustomEvent("relics:owned", owned);
  assert.ok(owned.owned instanceof Set && owned.owned.has("Devotion") && owned.owned.has("Packrat"), "relics:owned answers a set");
  assert.equal(Relics.has(p, "Devotion"), true);
});

test("buying: one at a time, never twice, never a shut tier, never past the points left", (t) => {
  const p = player(t);
  earn(p, 500);
  assert.match(Common.buy(p, "Contract Killer"), /Tier 3 opens/);
  p.setAttribute(Common.SPENT_ATTRIBUTE, 100); // 400 left
  assert.equal(Common.buy(p, "Endless Harvest"), null);
  assert.match(Common.buy(p, "Endless Harvest"), /already own/);
  assert.equal(Common.buy(p, "Konar's Blessing"), null); // 100 + 75 + 200 = 375 of 500
  assert.match(Common.buy(p, "Arcane Conduit"), /costs 200 relic points; you have 125/);
  assert.equal(Common.spent(p), 375);
  let heard = null;
  Common.api.onCustomEvent("relics:unlocked", (event) => { if (event.player === p) heard = event.relic; });
  earn(p, 1000);
  assert.equal(Common.buy(p, "Arcane Conduit"), null);
  assert.equal(heard, "Arcane Conduit", "relics:unlocked heard");
  // Everything can be owned.
  earn(p, 1e9);
  p.setAttribute("tasks:trials", Object.fromEntries(require("../plugins/bossmastery/mastery/Data.BossMastery").TIERS.flatMap((tier) => tier.bosses).slice(0, 10).map((boss) => [boss, "hard"])));
  for (const relic of Common.RELICS) if (!Common.owned(p).has(relic.name)) assert.equal(Common.buy(p, relic.name), null, relic.name);
  assert.equal(Common.owned(p).size, 46);
  assert.equal(Common.legend(p), true, "the four Legendary relics: the Legend");
  assert.match(Interface.headerLines(p).right, /the Legend/);
});

test("tier 12 also needs 10 Hard trial wins", (t) => {
  const p = player(t);
  earn(p, 60000);
  assert.match(Common.tierRefusal(p, 12), /10 Hard trial wins \(you have 0\)/);
  assert.ok(Common.tierOpen(p, 11));
  const bosses = require("../plugins/bossmastery/mastery/Data.BossMastery").TIERS.flatMap((tier) => tier.bosses);
  p.setAttribute("tasks:trials", Object.fromEntries(bosses.slice(0, 9).map((boss) => [boss, "hard"])));
  assert.ok(!Common.tierOpen(p, 12), "9 wins");
  p.setAttribute("tasks:trials", Object.fromEntries(bosses.slice(0, 10).map((boss, i) => [boss, i % 2 ? "master" : "hard"])));
  assert.ok(Common.tierOpen(p, 12), "10 wins (Master counts)");
  earn(p, 57999);
  assert.ok(!Common.tierOpen(p, 12), "and the points");
});

test("Endless Harvest gives 10% more fish away, adding to the other bonuses", (t) => {
  const p = player(t);
  p.getInventory().adds(303, 1); // small fishing net
  setLevel(p, core.Skill.FISHING, 40);
  const spot = { kind: "spot", npcId: 1530, clickType: 1 };
  const plain = GatherAway.perHour(p, spot, true);
  own(p, "Endless Harvest");
  const more = GatherAway.perHour(p, spot, true);
  const total = (rate) => rate.items.reduce((sum, [, amount]) => sum + amount, 0);
  assert.ok(Math.abs(total(more) - 1.1 * total(plain)) < 1e-6, `${total(more)} vs ${total(plain)}`);
  assert.ok(Math.abs(more.xp - plain.xp) < 1e-6, "XP for one");
  assert.deepEqual(more.extra.map((entry) => entry.name), ["Endless Harvest"]);
  // Packrat halves the hub bank trips outside the AFK zone.
  const outside = GatherAway.perHour(p, spot, false).xp;
  own(p, "Packrat");
  const packrat = GatherAway.perHour(p, spot, false).xp;
  assert.ok(outside < packrat && packrat < more.xp, `${outside} < ${packrat} < ${more.xp}`);
});

test("the style relics: one tick faster in their own style, never under 2 ticks", (t) => {
  const p = player(t);
  assert.equal(Combat.speed(p, "RANGED", 5), 5);
  own(p, "Archer's Embrace");
  assert.deepEqual([6, 5, 4, 3, 2].map((base) => Combat.speed(p, "RANGED", base)), [5, 4, 3, 2, 2]);
  assert.equal(Combat.speed(p, "MELEE", 4), 4);
  own(p, "Superior Sorcerer");
  assert.equal(Combat.speed(p, "MAGIC", 5), 4);
  // Away fights use it too.
  const fx = Combat.expectedEffects(p, core.CombatType?.RANGED ?? "RANGED", null);
  assert.equal(fx.ticksPerAttack(4), 3);
});

const Growth = require("../plugins/relics/relics/Growth.Relics");
const boss = () => require("../plugins/bossmastery/mastery/Data.BossMastery").TIERS[0].bosses[0];

test("a relic grows by its goal: past progress counts, and only its own numbers change", (t) => {
  const p = player(t);
  own(p, "Trickster", "Nature's Accord");
  assert.equal(Common.effect("Trickster", p).better, 10);
  Common.api.emitCustomEvent("idle:gathered", { player: p, skill: "Fishing", caught: 9000 });
  Common.api.emitCustomEvent("idle:gathered", { player: p, skill: "Hunter", caught: 4999 });
  Growth.check(p);
  assert.equal(Common.effect("Trickster", p).better, 10, "4,999 creatures");
  Common.api.emitCustomEvent("hunter:success", { player: p, skill: core.Skill.HUNTER, method: "box", npcId: 1, xp: 1 });
  Growth.check(p);
  assert.equal(Common.effect("Trickster", p).better, 15);
  assert.ok(p.messages.some((line) => /Trickster grew to level 2: 15% better/.test(line)), p.messages.join(" | "));
  assert.match(Growth.nextText(p, "Trickster"), /^Level 3: catch 20,000 creatures with Hunter \(5,000\/20,000\)$/);
  assert.equal(Common.effect("Trickster").better, 10, "without a player: the first numbers");
  // A league number grows for the player alone.
  const L = require("../plugins/modes/leaguerelics/Common.LeagueRelics");
  require("../plugins/relics/relics/League.Relics").applyOverrides();
  assert.equal(L.effectFor(p, L.data.effects.naturesAccord).yieldMultiplier, 1.5);
  setLevel(p, core.Skill.FARMING, 92);
  Growth.check(p);
  assert.equal(L.effectFor(p, L.data.effects.naturesAccord).yieldMultiplier, 1.75, "both levels at once");
  assert.equal(L.effectFor(player(t), L.data.effects.naturesAccord).yieldMultiplier, 1.5);
});

test("Hard trials won in a style grow that style's relic only", (t) => {
  const p = player(t);
  own(p, "Brawler's Resolve", "Archer's Embrace");
  const win = (difficulty) => Common.api.emitCustomEvent("bosstrial:won", { player: p, boss: boss(), difficulty, first: false });
  for (let n = 0; n < 5; n++) { win("normal"); win("master"); }
  Growth.check(p);
  assert.equal(Common.effect("Brawler's Resolve", p).accuracy, 0.15, "a win counts once, by its Hard");
  for (let n = 0; n < 5; n++) win("hard");
  Growth.check(p);
  assert.equal(Common.effect("Brawler's Resolve", p).accuracy, 0.25);
  assert.equal(Common.effect("Archer's Embrace", p).accuracy, 0.15);
});

test("every goal can be read, and every text fits its level's numbers", (t) => {
  const p = player(t);
  for (const relic of Common.RELICS) {
    const grows = Growth.growsOf(relic.name);
    assert.ok([0, 2].includes(grows.length), relic.name);
    assert.ok(grows.every(({ goal, text }) => Number.isFinite(Growth.progress(p, goal)) && goal.count > 0 && text), relic.name);
    if (grows.length) assert.ok(grows[1].goal.count > grows[0].goal.count, relic.name);
    assert.doesNotMatch(Growth.nextText(p, relic.name) ?? "", /undefined|NaN|Level 2: \(/, relic.name);
  }
});

test("Trophy Hunter: half a percent for each gold medal, to 10%", (t) => {
  const p = player(t);
  const Medals = require("../plugins/idleworld/Medals.IdleWorld");
  const bosses = Object.keys(Medals.DATA.times);
  own(p, "Trophy Hunter");
  const percent = () => {
    Growth.refresh(p);
    const rule = NpcDrops.__internals.chanceRules(p, null, null).find((entry) => entry.bonus === "Trophy Hunter");
    return rule ? Math.round((rule.multiplier - 1) * 1000) / 10 : 0;
  };
  assert.equal(percent(), 0);
  const gold = (count) => p.setAttribute(Medals.BEST_ATTRIBUTE, Object.fromEntries(bosses.slice(0, count).map((name) => [name, 1])));
  gold(3);
  assert.equal(percent(), 1.5);
  gold(bosses.length);
  assert.equal(percent(), Math.min(10, bosses.length / 2));
});

test("Specialist's Eye: a level or skill task makes that gathering skill 10% faster for a day, away only while it lasts", (t) => {
  const Eye = require("../plugins/relics/relics/Eye.Relics");
  const p = player(t);
  p.getInventory().adds(303, 1);
  setLevel(p, core.Skill.FISHING, 40);
  Common.api.emitCustomEvent("tasks:completed", { player: p, task: "skill-fishing-40", points: 1 });
  own(p, "Specialist's Eye");
  assert.equal(Eye.paceOf(p, "Fishing"), 1, "nothing kept from before it was owned");
  Common.api.emitCustomEvent("tasks:completed", { player: p, task: "skill-cooking-40", points: 1 });
  assert.equal(Eye.runningText(p), null);
  const spot = { kind: "spot", npcId: 1530, clickType: 1 };
  const plain = GatherAway.perHour(p, spot, true).xp;
  Common.api.emitCustomEvent("tasks:completed", { player: p, task: "skill-fishing-40", points: 1 });
  assert.equal(Eye.runningText(p), "Fishing 24 h");
  assert.ok(Math.abs(GatherAway.perHour(p, spot, true).xp / plain - 1.1) < 1e-6);
  assert.ok(Math.abs(GatherAway.perHour(p, spot, true, Date.now() + 25 * 3600_000).xp / plain - 1) < 1e-6, "after the day");
  let ticks = 0;
  for (let n = 0; n < 4000; n++) { const request = { player: p, ticks: 5 }; Common.api.emitCustomEvent("fishing:interval", request); ticks += request.ticks; }
  assert.ok(Math.abs(ticks / 4000 - 5 / 1.1) < 0.06, `${ticks / 4000}`);
});

test("a relic toned down can be returned once; one bought afterwards can't", (t) => {
  const p = player(t);
  earn(p, 8000);
  own(p, "Trickster", "Lucky Find");
  p.setAttribute(Common.SPENT_ATTRIBUTE, 1000);
  Common.noteReturnable(p);
  assert.equal(Common.giveBack(p, "Lucky Find"), 0, "not toned down");
  const price = Common.BY_NAME.get("Trickster").price;
  assert.equal(Common.giveBack(p, "Trickster"), price);
  assert.equal(Common.spent(p), 1000 - price);
  assert.ok(!Common.has(p, "Trickster"));
  assert.equal(Common.buy(p, "Trickster"), null);
  Common.noteReturnable(p);
  assert.equal(Common.giveBack(p, "Trickster"), 0, "once");
});

test("Time Dilation: every hour away pays 7/6", (t) => {
  const p = player(t);
  assert.equal(SlayerAway.awayModifiers(p).timeFactor, 1);
  own(p, "Time Dilation");
  assert.equal(SlayerAway.awayModifiers(p).timeFactor, 7 / 6);
  // A measured run's payout: two hours away pay as two hours twenty.
  const HOUR = 60 * 60 * 1000;
  const task = { id: "t", logoutAt: Date.now() - 2 * HOUR, span: HOUR, xp: { Crafting: 6000 }, items: {}, activity: "crafting", kills: 0, taskKills: 0, slayerTask: null, damageTaken: 0, tokens: {}, killed: {} };
  const result = Idle._test.payOut(p, task);
  assert.ok(result, "paid");
  assert.ok(Math.abs(result.away - (2 * HOUR * 7) / 6) < 5000, `away ${result.away}`);
  assert.ok(Math.abs(result.dilated - (2 * HOUR) / 6) < 5000, `dilated ${result.dilated}`);
});

test("Lucky Find, Task Treasure and the others ADD to the drop rate, uncapped", (t) => {
  const p = player(t);
  const { chanceRules, rulesMultiplier } = NpcDrops.__internals;
  const entry = { name: "Bones", out_of: 1, weight: 1 };
  assert.equal(rulesMultiplier(entry, chanceRules(p, null, null)), 1);
  own(p, "Lucky Find");
  const rules = chanceRules(p, null, null);
  assert.ok(rules.some((rule) => rule.bonus === "Lucky Find" && rule.additive), "tagged and additive");
  assert.ok(Math.abs(rulesMultiplier(entry, rules) - 1.1) < 1e-9);
  // Two more bonuses: 10% + 100% + 100% = x3.1, not x4.4, and no 50% cap.
  const more = [...rules, { pattern: /./, multiplier: 2, bonus: "A" }, { pattern: /./, multiplier: 2, bonus: "B" }];
  Caps.capDropRules(more);
  assert.ok(Math.abs(rulesMultiplier(entry, more) - 3.1) < 1e-9, `${rulesMultiplier(entry, more)}`);
  // An untagged rule (a league's boosted item) still multiplies.
  assert.ok(Math.abs(rulesMultiplier(entry, [...more, { pattern: /Bones/, multiplier: 2 }]) - 6.2) < 1e-9);
  // Pet Chaser: pets only.
  own(p, "Pet Chaser");
  const petRule = chanceRules(p, null, null).find((rule) => rule.bonus === "Pet Chaser");
  assert.ok(petRule.pattern.test("Baby mole") && !petRule.pattern.test("Bones"));
});

test("additive totals in the Bonuses window, each with its source", (t) => {
  const p = player(t);
  assert.equal(Caps.combine([1.1, 1.15]), 1 + 0.1 + 0.15);
  own(p, "Lucky Find", "Konar's Blessing", "Giant Slayer", "Xeric's Resilience", "Quartermaster", "Arcane Conduit", "Sharp Eye");
  const drops = Bonuses._test.dropRow(p);
  assert.match(drops.about, /Lucky Find \+10%/);
  assert.match(drops.barText, /^\+10%$/);
  const damage = Bonuses._test.damageRow(p);
  assert.match(damage.about, /Konar's Blessing \+5%/);
  const reduction = Bonuses._test.reductionRow(p);
  assert.match(reduction.barText, /-15% damage taken/);
  const supplies = Bonuses._test.suppliesRow(p);
  assert.match(supplies.about, /Quartermaster -30% potions/);
  assert.match(Bonuses._test.doubleRow(p).about, /Sharp Eye \+5%/);
  // Tokens add too: a x2 tier with +20% and +30% bonuses is x3, not x3.12.
  const request = { multiplier: 2 * 1.2 * 1.3, bonuses: [{ name: "a", multiplier: 1.2 }, { name: "b", multiplier: 1.3 }] };
  Caps.capTokens(request);
  assert.ok(Math.abs(request.multiplier - 3) < 1e-9, `${request.multiplier}`);
  // Live damage taken: Xeric's.
  assert.equal(Combat.damageTakenFactor(p), 0.85);
});

test("idle boss supplies: the relics' cuts add to the stars' cut; Iron Will drops antifire and antivenom", (t) => {
  const p = player(t);
  own(p, "Quartermaster", "Arcane Conduit", "Hearty Meals", "Devotion", "Iron Will");
  const supplies = {
    factors: { food: 0.9, prayer: 0.9, potions: 0.9, ammo: 0.9, runes: 0.9 },
    missing: ["antifire"], needs: ["antifire", "antivenom"], doses: { "Anti-venom+": 1, "Ranging potion": 1 },
  };
  Away.bossSupplies({ player: p, supplies });
  const near = (a, b) => Math.abs(a - b) < 1e-9;
  assert.ok(near(supplies.factors.potions, 0.6) && near(supplies.factors.ammo, 0.55) && near(supplies.factors.runes, 0.55));
  assert.ok(near(supplies.factors.food, 0.7) && near(supplies.factors.prayer, 0.6));
  assert.deepEqual(supplies.missing, []);
  assert.deepEqual(Object.keys(supplies.doses), ["Ranging potion"]);
});

test("Second Self: a spot worked by hand, half speed beside another run, paused on the same skill", (t) => {
  const p = player(t);
  own(p, "Second Self");
  p.getInventory().adds(303, 1);
  setLevel(p, core.Skill.FISHING, 40);
  const spot = { kind: "spot", npcId: 1530, clickType: 1 };
  SecondSelf.remember({ player: p, name: "Shrimps", target: spot });
  const listed = SecondSelf.spots(p);
  assert.equal(listed.length, 1);
  assert.equal(listed[0].skill, "Fishing");
  SecondSelf.pick(p, listed[0]);
  const HOUR = 60 * 60 * 1000;
  const full = GatherAway.perHour(p, spot, true);
  const xpBefore = p.getSkillManager().getExperience(core.Skill.FISHING);
  const lines = { player: p, task: { gather: null }, away: 2 * HOUR, lines: [] };
  SecondSelf.away(lines);
  const gained = p.getSkillManager().getExperience(core.Skill.FISHING) - xpBefore;
  // Two hours away is one hour of fishing (the level may rise on the way: a little more).
  assert.ok(gained >= Math.floor(full.xp) - 1 && gained < full.xp * 1.3, `${gained} vs ${full.xp}`);
  assert.match(lines.lines[0], /^Second Self \(Shrimps\): [\d,]+ Fishing XP, /);
  const banked = p.getBank(0).getAmount(317) + p.getBank(0).getAmount(321);
  assert.ok(banked > 0, "the catch is in the bank");
  // The main run fishing too: paused.
  const paused = { player: p, task: { gather: { skill: "Fishing" } }, away: HOUR, lines: [] };
  SecondSelf.away(paused);
  assert.match(paused.lines[0], /paused/);
});

test("talents are replaced: the points spent are refunded once, and no rank counts", (t) => {
  const p = player(t);
  const T = require("../plugins/talents/talents/Common.Talents");
  const talent = T.TALENTS.find((entry) => entry.tree === "pvm");
  p.setAttribute(T.RANKS_ATTRIBUTE, { [talent.key]: 1 });
  const spent = T.spent(p, "pvm");
  assert.ok(spent > 0);
  assert.equal(T.value(p, talent.key), 0, "no talent applies in the Idle World");
  const credit = Talents.refund(p);
  assert.equal(credit, spent * Common.DATA.talentCredit.perPoint);
  assert.equal(Common.talentCredit(p), credit);
  assert.equal(Talents.refund(p), 0, "once");
  assert.equal(Common.talentCredit(p), credit);
  earn(p, 0);
  assert.equal(Common.unspent(p), credit, "spendable");
  assert.deepEqual(Common.openTiers(p), [1], "but no tier opens by it");
});

test("Second Self's copy at the shrine holds the activity's tool: the best owned, else a standard one for the level", (t) => {
  const Shrine = require("../plugins/relics/relics/Shrine.Relics");
  const p = player(t);
  const wc = { skill: "Woodcutting", name: "Willow", target: { kind: "object", objectName: "Willow tree" } };
  setLevel(p, core.Skill.WOODCUTTING, 1);
  assert.equal(Shrine.toolFor(p, wc).itemId, 1349, "an iron axe (level 1) with no axe owned");
  setLevel(p, core.Skill.WOODCUTTING, 70);
  assert.equal(Shrine.toolFor(p, wc).itemId, 6739, "the dragon axe a level 70 could use, owned or not");
  p.getBank(0).add(new core.Item(1359, 1), true); // rune axe, banked
  const rune = Shrine.toolFor(p, wc);
  assert.equal(rune.itemId, 1359, "the best owned axe, from the bank");
  assert.equal(rune.animation, 867, "chopping with the rune axe's own animation");
  setLevel(p, core.Skill.MINING, 40);
  assert.equal(Shrine.toolFor(p, { skill: "Mining", target: { kind: "object", objectName: "Iron rocks" } }).itemId, 1271, "an adamant pickaxe at level 40");
  const net = Shrine.toolFor(p, { skill: "Fishing", target: { kind: "spot", npcId: 1530, clickType: 1 } });
  assert.equal(net.itemId, 303, "a small fishing net for the net spot");
  assert.equal(Shrine.toolFor(p, { skill: "Thieving", target: { kind: "spot", npcId: 3086 } }), null, "no tool to pick a pocket");
});

test("a relic of a shut tier is refused whatever the saved numbers say", (t) => {
  const p = player(t);
  p.setAttribute(Common.TALENT_CREDIT_ATTRIBUTE, 1e9); // plenty to spend, nothing earned
  for (const odd of [0, -5000, "lots", NaN, Infinity, "Infinity", null, { points: 99999 }, [99999]]) {
    earn(p, odd);
    assert.match(String(Common.buy(p, "Contract Killer")), /Tier 3 opens/, `earned ${String(odd)}`);
  }
  p.setAttribute(Common.SPENT_ATTRIBUTE, -1e9);
  earn(p, 1499);
  assert.match(Common.buy(p, "Contract Killer"), /Tier 3 opens at 1,500/);
  assert.equal(Common.owned(p).size, 0, "nothing bought");
  // The window's Unlock goes through the same check, even with the tier shown set to a shut one.
  p.setAttribute(Common.TIER_ATTRIBUTE, 3);
  Interface.open({ player: p });
  assert.ok(Interface.WINDOW.isOpen(p), "the window is open");
  press(Interface.WINDOW, p, /^Contract Killer$/);
  press(Interface.WINDOW, p, /^Unlock Contract Killer/);
  assert.equal(Common.owned(p).has("Contract Killer"), false);
  assert.match(p.messages.at(-1), /Tier 3 opens/);
  earn(p, 1500);
  assert.equal(Common.buy(p, "Contract Killer"), null, "open at 1,500 earned");
});
