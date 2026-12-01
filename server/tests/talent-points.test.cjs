// Run after `yarn build`: node --test tests/talent-points.test.cjs
// Talent points (custom): levels and prestige are the main sources; achievement orbs are capped
// per tree, and every prestige also pays Utility points. Real engine, every plugin loaded.
const assert = require("node:assert/strict");
const path = require("node:path");
const { before, after, test } = require("node:test");
require("../dist/Server").Server.installProductionPathResolver();
const { CachePipeline } = require("../dist/game/cache/CachePipeline");
const { PluginManager: PM } = require("../dist/plugins/PluginManager");
const { Player } = require("../dist/game/entity/impl/player/Player");
const { PlayerSession } = require("../dist/net/PlayerSession");
const Common = require("../plugins/talents/talents/Common.Talents");
const Prestige = require("../plugins/prestige/Prestige.plugin");

let core;
before(async () => {
  await CachePipeline.initialize(path.resolve(__dirname, ".."));
  PM.loadFromDirectory(path.resolve(__dirname, "../plugins"));
  core = PM.getCoreApi();
  PM.emitServerStartup({});
});
after(() => PM.emitServerShutdown({}));

let next = 9400;
function player(t) {
  const ch = { kind: "test", remoteAddress: "127.0.0.1", isOpen: () => true, send: () => true, close() {}, onData() {}, onError() {}, onClose() {} };
  const p = new Player(new PlayerSession(ch));
  p.setIndex(next++); p.setUsername("tp" + p.getIndex()); p.setRegistered(true); p.setAttribute("bot-skip-persistence", true);
  p.setLocation(new core.Location(3222, 3218, 0));
  const messages = [];
  p.sendMessage = (message) => messages.push(String(message));
  t.after(() => p.setRegistered(false));
  return { p, messages };
}

test("orbs stop adding points at the tree's cap and aren't used up past it", (t) => {
  const { p, messages } = player(t);
  const cap = Common.ORB_CAP.pvm;
  for (let i = 0; i < cap; i++) {
    const request = { player: p, tree: "pvm", points: 1, source: "orb" };
    PM.emitCustomEvent("talents:add-points", request);
    assert.equal(request.handled, true);
  }
  const over = { player: p, tree: "pvm", points: 1, source: "orb" };
  PM.emitCustomEvent("talents:add-points", over);
  assert.equal(over.capped, true);
  assert.equal(Common.orbPoints(p, "pvm"), cap);
  p.getInventory().adds(50002, 1);
  PM.emitItemAction?.({ player: p, itemId: 50002, slot: 0, clickType: 1, option: "Absorb" });
  assert.ok(!messages.some((m) => m.includes("+1 PvM")), messages.join("\n"));
});

test("prestige pays a tree's points (uncapped) and Utility points too", (t) => {
  const { p, messages } = player(t);
  const skill = core.Skill.ATTACK;
  p.getSkillManager().setExperience?.(skill, 14000000);
  p.getSkillManager().setMaxLevel?.(skill, 99);
  p.getSkillManager().setCurrentLevel?.(skill, 99);
  const before = { pvm: Common.earned(p, "pvm"), utility: Common.earned(p, "utility") };
  Prestige._test.prestige(p, skill);
  const line = messages.find((m) => m.includes("You prestige Attack"));
  assert.ok(line, messages.join("\n"));
  assert.ok(Common.earned(p, "utility") > before.utility - 3, "Utility points from prestige make up for the levels reset");
  assert.match(line, /\+\d+ PvM and \+\d+ Utility/);
  const utility = Number(line.match(/\+(\d+) Utility/)[1]);
  const pvm = Number(line.match(/\+(\d+) PvM/)[1]);
  assert.ok(utility > 0 && utility <= Math.ceil(pvm / 2), `${pvm} PvM, ${utility} Utility`);
});

test("the prestige window's preview matches what a prestige pays", (t) => {
  const { p, messages } = player(t);
  const skill = core.Skill.STRENGTH;
  p.getSkillManager().setExperience?.(skill, 14000000);
  p.getSkillManager().setMaxLevel?.(skill, 99);
  const view = Prestige._test.preview(p, skill);
  assert.equal(view.tree, "pvm");
  assert.equal(view.gained, 98);
  Prestige._test.prestige(p, skill);
  const line = messages.find((m) => m.includes("You prestige Strength"));
  assert.match(line, new RegExp(`\\+${view.points} PvM and \\+${view.utility} Utility`));
});

test("PvM: no style locks, a full tree of 508, points from combat levels and boss milestones", (t) => {
  const { p } = player(t);
  const pvm = Common.TALENTS.filter((talent) => talent.tree === "pvm");
  assert.ok(pvm.every((talent) => !(talent.excludes ?? []).length), "no PvM talent excludes another");
  assert.equal(pvm.reduce((sum, talent) => sum + Common.costOf(talent) * talent.max, 0), 508);
  assert.equal(Common.fullCost("pvm"), 508);
  const base = Common.earned(p, "pvm");
  p.setAttribute("combat-achievements:kills", { Vorkath: 120, Zulrah: 60 }); // 2 + 1 milestones
  assert.equal(Common.earned(p, "pvm") - base, 3, "a PvM point per boss mastery milestone");
  // All three attack-speed talents and Key Stones together.
  Common.addPoints({ player: p, tree: "pvm", points: 400 });
  for (const key of ["fluid_strikes", "quick_shot", "double_cast"]) assert.equal(Common.buy(p, Common.byKey(key)), null, key);
  assert.equal(Common.rank(p, "fluid_strikes") + Common.rank(p, "quick_shot") + Common.rank(p, "double_cast"), 3);
  assert.match(Common.describe(Common.byKey("vanguard"), 1), /\+15% melee damage/);
});

test("prestige ranks keep paying: perks, drop rate, a box by rank, and spare talent points", (t) => {
  const Perks = require("../plugins/prestige/Perks.Prestige");
  const Points = require("../plugins/achievements/achievements/Points.Achievements");
  const { p } = player(t);
  p.setAttribute("prestige:ranks", { Strength: 3, Attack: 2, Defence: 2, Prayer: 4, Woodcutting: 2 });
  assert.equal(Perks.describe(core.Skill.STRENGTH, 3), "+6% melee damage");
  let damage = 100;
  Perks._test.damageDealt({ attacker: p, combatType: core.CombatType.MELEE, damage: { getDamage: () => damage, setDamage: (v) => { damage = v; } } });
  assert.equal(damage, 109, "Strength 3 (+6%) and Attack 2 (+3%)");
  let taken = 100;
  Perks._test.damageTaken({ player: p, hit: { getTotalDamage: () => taken, setTotalDamage: (v) => { taken = v; } } });
  assert.equal(taken, 98, "Defence 2");
  assert.equal(Perks._test.prayerDrain(p, 20), 16, "Prayer 4: 20% slower");
  const tokens = { player: p, kind: "skilling", skill: core.Skill.WOODCUTTING, multiplier: 1 };
  Perks._test.tokenMultiplier(tokens);
  assert.ok(Math.abs(tokens.multiplier - 1.06) < 1e-9, "Woodcutting 2: +6% skilling tokens");
  const drops = { player: p, rules: [] };
  Perks._test.dropChance(drops);
  assert.ok(Math.abs(drops.rules[0].multiplier - (1 + 11 * 0.0025)) < 1e-9, "11 combat ranks");
  assert.deepEqual(Perks.boxFor(1), [51003, 1], "rank 1: a rare box");
  assert.deepEqual(Perks.boxFor(7), [51005, 2], "rank 7: two legendary boxes");
  const before = p.getInventory().getAmount(51004);
  Perks._test.prestiged({ player: p, skill: core.Skill.STRENGTH, rank: 3 });
  assert.equal(p.getInventory().getAmount(51004) - before, 1, "rank 3: an epic box");
  const progress = Points.earned(p);
  Common.addPoints({ player: p, tree: "pvm", points: 600 });
  const spare = Common.spare(p, "pvm");
  assert.ok(spare > 0);
  assert.equal(Points.earned(p) - progress, spare * Points.SPARE_TALENT_POINT_VALUE, "spare talent points are progress points");
});

test("prestige: re-climb XP, progress points, sets and the Ascended variant", (t) => {
  const Perks = require("../plugins/prestige/Perks.Prestige");
  const Points = require("../plugins/achievements/achievements/Points.Achievements");
  const Sets = require("../plugins/prestige/Sets.Prestige");
  const Kills = require("../plugins/bossmastery/mastery/Kills.BossMastery");
  const { p } = player(t);
  // Re-climb: rank 2 Woodcutting at level 1 gains 20% more XP until 99.
  p.setAttribute("prestige:ranks", { Woodcutting: 2 });
  const xp = { player: p, skill: core.Skill.WOODCUTTING, multiplier: 1 };
  Perks._test.experience(xp);
  assert.ok(Math.abs(xp.multiplier - 1.2) < 1e-9, `re-climb ${xp.multiplier}`);
  // Progress points: rank 2 paid 25 + 50.
  assert.equal(Points.prestigePoints(p), 75);
  // Combat set at rank 3: Ascended unlocked (with Elite's kills), boss tokens and cores.
  const combat = Object.fromEntries(["Attack", "Strength", "Defence", "Ranged", "Magic", "Hitpoints", "Prayer"].map((name) => [name, 3]));
  p.setAttribute("prestige:ranks", combat);
  const set = require("../plugins/prestige/data/prestige.json").sets[0];
  assert.equal(Perks.setRank(p, set), 3);
  assert.equal(Kills.combatSetRank(p), 3);
  p.setAttribute("combat-achievements:kills", { Vorkath: 260 });
  assert.ok(Kills.unlockedFor(p, "Vorkath").some((variant) => variant.name === "Ascended"));
  p.setAttribute("prestige:ranks", { ...combat, Prayer: 2 });
  assert.ok(!Kills.unlockedFor(p, "Vorkath").some((variant) => variant.name === "Ascended"), "one skill short: no Ascended");
  p.setAttribute("prestige:ranks", { ...combat, Attack: 5, Strength: 5, Defence: 5, Ranged: 5, Magic: 5, Hitpoints: 5, Prayer: 5 });
  const tokens = { player: p, kind: "boss", multiplier: 1 };
  Perks._test.tokenMultiplier(tokens);
  assert.ok(Math.abs(tokens.multiplier - 1.1) < 1e-9, "boss hunter +10% boss tokens");
  const cores = { player: p, multiplier: 1 };
  Perks._test.coreChance(cores);
  assert.equal(cores.multiplier, 2, "core seeker");
  // The sets window: the overview and a row per tier, the reached ones done.
  const rows = Sets.rows(p, 0);
  assert.equal(rows.length, 5);
  assert.match(rows[0].name, /Combat set: rank 5/);
  assert.equal(rows.filter((row) => row.done).length, 3, "ranks 1, 3, 5 reached");
});
