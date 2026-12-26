// Run after `yarn build`: node --test tests/idle-companion.test.cjs
// The Idle World's companion (plugins/companion): when it joins, levels and abilities, gear power, kills
// an hour with it, the best set for each boss, its moves, and the fights it stays out of (first kills, medals).
const assert = require("node:assert/strict");
const { before, after, test } = require("node:test");
const at = require("./helpers/idle-companion.cjs");

const { player, beat, medal, companion, bank, GRAARDOR, BOSS } = at;
const [VORKATH, ZULRAH, KREE] = [8061, 2042, 3162];
const RAPIER = { WEAPON_SLOT: 22324, HEAD_SLOT: 26382, BODY_SLOT: 26384, LEG_SLOT: 26386, SHIELD_SLOT: 22322, AMULET_SLOT: 19553, HANDS_SLOT: 22981, FEET_SLOT: 13239 };
const SCIMITAR = { WEAPON_SLOT: 4587, HEAD_SLOT: 1163, BODY_SLOT: 1127, LEG_SLOT: 1079, SHIELD_SLOT: 8850, AMULET_SLOT: 1704 };
const FANG = { WEAPON_SLOT: 26219, HEAD_SLOT: 24271, BODY_SLOT: 11832, LEG_SLOT: 11834, SHIELD_SLOT: 22322, AMULET_SLOT: 19553, HANDS_SLOT: 22981, FEET_SLOT: 13239 };
const BOW = { WEAPON_SLOT: 11235, AMMUNITION_SLOT: 11212, BODY_SLOT: 2503, LEG_SLOT: 2497 }; // dark bow, dragon arrows
const KODAI = { WEAPON_SLOT: 21006, HEAD_SLOT: 21018, BODY_SLOT: 21021, LEG_SLOT: 21024, AMULET_SLOT: 12002 };
let core;
let State;
let Gear;
let Fight;
let BossAway;
let Medals;
before(async () => {
  await at.start();
  ({ core, State, Gear, Fight, BossAway, Medals } = at);
});
after(at.stop);
const near = (actual, wanted, part, words) => assert.ok(Math.abs(actual - wanted) <= wanted * part, `${words}: ${actual}, not about ${wanted}`);
const ready = (t, options) => { const p = player(t, options); beat(p, BOSS); medal(p, BOSS, "silver"); return p; };
const rate = (p, npcId = GRAARDOR, options) => BossAway.estimate(p, npcId, options).killsPerHour;
const runes = (p) => { for (const name of ["AIR", "WATER", "EARTH", "FIRE", "MIND", "CHAOS", "DEATH", "BLOOD", "SOUL", "WRATH"]) bank(p, core.ItemIdentifiers[`${name}_RUNE`], 1e6); };

test("it joins once a tier II boss is beaten by hand, and only ever one", (t) => {
  const p = player(t);
  assert.equal(State.join(p), null);
  beat(p, "Obor");
  assert.equal(State.join(p), null, "a tier I boss is not enough");
  beat(p, BOSS);
  assert.equal(State.join(p).name, "Brannock");
  assert.ok(p.said.some((line) => /Brannock joins you/.test(line)));
  beat(p, "Commander Zilyana", "Theatre of Blood", "Nex");
  assert.equal(State.join(p), null);
  const hard = player(t);
  beat(hard, "Theatre of Blood");
  assert.ok(State.join(hard), "a harder one counts too");
  const old = player(t);
  // An account from before gear locks: its kill counts are read once.
  at.PM.emitCustomEvent("combat-achievements:kill", { player: old, monster: BOSS, count: 3 });
  assert.ok(State.earned(old));
  const trial = player(t);
  const { trials } = require("../plugins/idleworld/Trial.IdleWorld")._test;
  trials.set(trial, { boss: BOSS });
  t.after(() => trials.delete(trial));
  at.PM.emitCustomEvent("combat-achievements:kill-added", { player: trial, monster: BOSS, previous: 0, total: 1, idle: false });
  assert.equal(State.earned(trial), false, "trial kills don't");
});

test("its name can be changed, within reason", (t) => {
  const p = ready(t);
  const one = companion(p, 1);
  assert.equal(State.rename(p, "  old <col=1>bob!  "), "Old col1bob");
  assert.equal(one.name, "Old col1bob");
  assert.equal(State.rename(p, "?"), null);
  assert.ok(State.rename(p, "A very long name indeed").length <= 12);
});

test("99 takes about 300 hours of bossing together: 17 to 70, 46 to 80, 123 to 90", (t) => {
  const p = ready(t);
  for (const boss of [BOSS, "Vorkath", "Zulrah", "Chambers of Xeric"]) {
    const npcId = at.Solo.npcOf(boss);
    const hours = (level) => ((State.xpFor(level) / State.xpPerKill(boss, npcId)) * State.parSeconds(boss, npcId)) / 3600;
    for (const [level, wanted] of [[70, 17], [80, 46], [90, 123], [99, 300]]) near(hours(level), wanted, 0.02, `${boss} to ${level}`);
  }
  const one = companion(p, 1);
  State.addXp(p, one, State.xpFor(20));
  assert.equal(State.levelOf(one), 20);
  assert.ok(p.said.some((line) => /level 20/.test(line)) && p.said.some((line) => /Looter/.test(line)));
  State.addXp(p, one, 1e12);
  assert.equal(State.levelOf(one), 99);
});

test("gear power: 20, 30, 50 and 75% for the four reference sets, whatever the level", (t) => {
  const p = ready(t);
  for (const level of [1, 99]) {
    for (const [gear, wanted] of [[SCIMITAR, 0.2], [at.MELEE, 0.3], [FANG, 0.5], [RAPIER, 0.75]]) {
      const power = Gear.powerOf(companion(p, level, gear), "melee");
      assert.ok(Math.abs(power - wanted) <= 0.015, `${power}, not about ${wanted}`);
    }
  }
});

test("a better piece in a slot always adds power, a forged one a little more", () => {
  const { partOf } = Gear.Power;
  const orders = {
    melee: [[1277, 4587, 4151, 26219, 22324], [1155, 1163, 10828, 24271, 26382], [1117, 1127, 10551, 11832, 26384], [1075, 1079, 4087, 11834, 26386], [8850, 12954, 22322], [1704, 6585, 19553, 29801], [7462, 22981], [11840, 13239], [6570, 21295]],
    ranged: [[841, 9185, 11785, 20997], [1129, 2503, 11828, 27238], [1704, 19547]],
    magic: [[1381, 12899, 22323, 27275], [4091, 4712, 21021], [1704, 12002]],
  };
  for (const [style, slots] of Object.entries(orders)) {
    for (const ids of slots) {
      for (let index = 1; index < ids.length; index++) {
        assert.ok(partOf(ids[index], style) > partOf(ids[index - 1], style), `${style}: ${Gear.itemName(ids[index])} over ${Gear.itemName(ids[index - 1])}`);
      }
    }
  }
  const Forge = require("../plugins/forge/forge/Items.Forge");
  for (const item of Forge.ITEMS) {
    for (const style of State.STYLES) {
      const plain = partOf(item.id, style);
      const parts = [1, Forge.MAX_TIER].map((tier) => partOf(Forge.itemId(item, tier), style));
      assert.ok(parts[0] >= plain && parts[1] >= parts[0], `${item.name}, ${style}: ${plain} then ${parts}`);
      if (item.id === 4151 && style === "melee") assert.ok(parts[1] > plain && parts[1] <= plain * 1.15 + 1e-9);
    }
  }
});

test("kills an hour at level 1 go by the gear alone; levels add abilities on top", (t) => {
  const table = [[GRAARDOR, BOSS, [12.8, 14.1, 15.3, 18.0, 21.1]], [VORKATH, "Vorkath", [5.6, 6.5, 7.0, 11.2, 14.8]], [5862, "Cerberus", [13.0, 14.4, 15.8, 19.4, 23.4]]];
  for (const [npcId, boss, wanted] of table) {
    [null, SCIMITAR, at.MELEE, FANG, RAPIER].forEach((gear, index) => {
      const p = ready(t);
      beat(p, boss);
      medal(p, boss, "silver");
      if (gear) companion(p, 1, gear);
      near(rate(p, npcId), wanted[index], 0.025, `${boss}, set ${index}`);
      if (!gear) return;
      const own = BossAway.estimate(p, npcId).companion.parts[0].perTick;
      companion(p, 39, gear);
      assert.equal(BossAway.estimate(p, npcId).companion.parts[0].perTick, own, "its own damage doesn't grow with levels");
    });
  }
});

test("with the best melee set at 99 it ends a little above the old full squad", (t) => {
  for (const [npcId, boss, was] of [[GRAARDOR, BOSS, 25.3], [VORKATH, "Vorkath", 17.5]]) {
    const p = ready(t);
    beat(p, boss);
    medal(p, boss, "silver");
    companion(p, 99, RAPIER);
    const now = rate(p, npcId);
    assert.ok(now > was * 0.99 && now < was * 1.1, `${boss}: ${now} against ${was}`);
  }
});

test("Looter saves 10 seconds a kill, never more than there is", (t) => {
  const p = ready(t);
  const [low, high] = [19, 20].map((level) => { companion(p, level); return BossAway.estimate(p, GRAARDOR); });
  near((low.ticksPerKill - low.fightTicks) - (high.ticksPerKill - high.fightTicks), 10 / 0.6, 0.001, "ticks saved");
  const all = BossAway.estimate(p, GRAARDOR, { team: { fight: () => null, lootTicks: 1e6 } });
  assert.equal(all.ticksPerKill, all.fightTicks);
});

test("it wears the best set for each boss, and never one that can't hit", (t) => {
  const p = ready(t, { gear: BOW });
  bank(p, 11212, 1e6);
  runes(p);
  beat(p, "Vorkath", "Zulrah", "Kree'arra", "Chambers of Xeric");
  companion(p, 1, { melee: RAPIER, ranged: BOW, magic: KODAI });
  const styleAt = (npcId) => BossAway.estimate(p, npcId).companion?.parts[0].style;
  assert.equal(styleAt(VORKATH), "melee");
  assert.notEqual(styleAt(ZULRAH), "melee");
  assert.notEqual(styleAt(KREE), "melee");
  companion(p, 1, { melee: RAPIER });
  assert.equal(BossAway.estimate(p, ZULRAH).companion, null, "only melee: no help, but the fight goes on");
  assert.ok(rate(p, ZULRAH) > 0);
});

test("a Kodai companion casts the best spell the player could, on any open spellbook, with the bank's runes", (t) => {
  const p = ready(t, { level: 99 });
  const one = companion(p, 1, KODAI);
  assert.equal(Gear.fightOf(p, one, "magic", GRAARDOR).killsPerHour, 0, "no runes: it doesn't hit with the wand");
  assert.equal(BossAway.estimate(p, GRAARDOR).companion, null);
  runes(p);
  Gear.forgetFights(p);
  const book = p.getSpellbook();
  const fight = Gear.fightOf(p, one, "magic", GRAARDOR);
  assert.equal(fight.loadout.style, "magic");
  assert.ok(fight.killsPerHour > 0 && fight.way.autocast.maximumHit() >= 23, "a surge or a barrage");
  assert.ok(fight.loadout.runes.length >= 2);
  assert.equal(p.getSpellbook(), book);
  p.setSpellbook(core.MagicSpellbook.LUNAR);
  Gear.forgetFights(p);
  assert.equal(Gear.fightOf(p, one, "magic", GRAARDOR).killsPerHour, fight.killsPerHour, "whatever book the player is on");
  assert.equal(p.getSpellbook(), core.MagicSpellbook.LUNAR);
  p.setSpellbook(book);
});

test("signature moves: the set's own from 40, any from 60, stronger from 80, two at once from 95", (t) => {
  assert.deepEqual(Fight.movesFor(39, "melee"), [[]]);
  assert.deepEqual(Fight.movesFor(40, "melee").map((moves) => moves.map(({ kind }) => kind)), [[], ["sunder"]]);
  assert.equal(Fight.movesFor(60, "magic").length, 4);
  assert.equal(Fight.movesFor(95, "magic").length, 7);
  for (const style of State.STYLES) {
    const [weak, strong] = [79, 80].map((level) => Fight.moveOf(level, style));
    assert.ok((strong.defence ?? strong.hits ?? 1 / strong.everyTicks) > (weak.defence ?? weak.hits ?? 1 / weak.everyTicks), style);
  }
  const p = ready(t);
  let before_ = 0;
  for (const level of [39, 40, 60, 80, 95]) {
    companion(p, level);
    const fight = BossAway.estimate(p, GRAARDOR);
    assert.ok(fight.killsPerHour >= before_, `level ${level}`);
    if (level !== 60) assert.ok(fight.killsPerHour > before_, `more at ${level}`);
    before_ = fight.killsPerHour;
    assert.equal(fight.companion.moves.length, level < 40 ? 0 : level < 95 ? 1 : 2);
  }
});

test("one set for a whole raid or Barrows until 50, then the best for each monster", (t) => {
  const p = ready(t);
  bank(p, 11212, 1e6);
  runes(p);
  for (const boss of ["Barrows", "Theatre of Blood"]) {
    beat(p, boss);
    medal(p, boss, "silver");
    const npcId = at.Solo.npcOf(boss);
    const sets = { melee: at.MELEE, ranged: BOW, magic: { WEAPON_SLOT: 12899 } }; // a trident
    companion(p, 49, sets).items[12899].meta = { "trident-charges": 2500 };
    const one = BossAway.estimate(p, npcId);
    companion(p, 50, sets).items[12899].meta = { "trident-charges": 2500 };
    const many = BossAway.estimate(p, npcId);
    assert.equal(one.companion.parts.length, 1, boss);
    assert.ok(many.companion.parts.length > (boss === "Barrows" ? 1 : 0), boss);
    assert.ok(many.killsPerHour >= one.killsPerHour && one.killsPerHour > rate(p, npcId, { team: null }), boss);
  }
});

test("Pierce takes a part of what's left, at most 20", () => {
  const move = { kind: "pierce", share: 0.05, max: 20, everyTicks: 100 };
  assert.deepEqual(Fight.lasting(200, 1, null), { ticks: 200, pierced: 0 });
  // 200: 10 taken, 100 dealt, 90 left: 4 taken, 86 to go.
  assert.deepEqual(Fight.lasting(200, 1, move), { ticks: 186, pierced: 14 });
  assert.equal(Fight.lasting(1000, 100, move).pierced, 20);
  assert.ok(Fight.lasting(100_000, 0.0001, move).ticks > 0, "ends whatever the numbers");
});

test("damage is split: your XP is for your part, and shorter fights hurt less", (t) => {
  const p = ready(t);
  const alone = BossAway.estimate(p, GRAARDOR);
  companion(p, 80);
  const fight = BossAway.estimate(p, GRAARDOR);
  const [part] = fight.companion.parts;
  const hitpoints = core.NpcDefinition.forId(GRAARDOR).getHitpoints();
  near(fight.xpPerKill.Attack / alone.xpPerKill.Attack, 1 - part.damage / hitpoints, 0.001, "XP by damage");
  assert.ok(fight.damagePerKill < alone.damagePerKill);
  assert.equal(rate(p, GRAARDOR, { team: null }), alone.killsPerHour, "asked without it");
});

test("it doesn't join at a boss you haven't beaten", (t) => {
  const p = player(t);
  companion(p, 99);
  assert.equal(BossAway.estimate(p, GRAARDOR).companion, null);
  beat(p, BOSS);
  assert.ok(BossAway.estimate(p, GRAARDOR).companion);
});

test("clue scrolls come twice as often from bosses beaten together, from level 75", (t) => {
  const p = ready(t);
  const { Fight: F } = at;
  const ask = (npc = null) => { const rules = []; at.PM.emitCustomEvent("npc-drops:tertiary-chance", { player: p, npc, npcId: GRAARDOR, rules }); return rules.filter(({ pattern }) => pattern.test("Clue scroll (hard)")).reduce((all, { multiplier }) => all * multiplier, 1); };
  companion(p, 75);
  assert.equal(ask(), 1, "not from what it isn't in");
  F.lootShare({ player: p, share: 1 });
  assert.equal(ask(), 2);
  F.lootShare({ player: p, share: 0.5 });
  assert.equal(ask(), 1.5, "half the kills together");
  F.lootShare({ player: p, share: 0 });
  State.stateOf(p).alone = false;
  start(p);
  const foe = new core.NPC(GRAARDOR, new core.Location(3233, 3296, 0));
  assert.equal(ask(foe), 2, "a kill online");
  companion(p, 74);
  assert.equal(ask(foe), 1);
});

const emit = (name, event) => { at.PM.emitCustomEvent(name, event); return event; };
const start = (p, boss = BOSS) => emit("boss-mastery:fight-start", { player: p, monster: boss, npc: null, trial: false });
const helping = (p, boss = BOSS) => emit("companion:helping", { player: p, boss, start: false, helping: false }).helping;
const timed = (p, ms, boss = BOSS) => emit("boss-mastery:fight-timed", { player: p, monster: boss, ms, trial: false, previous: null });

test("the first kill and medal kills are fought alone; a kill together never earns a medal", (t) => {
  const p = player(t);
  const one = companion(p, 50);
  start(p);
  assert.equal(helping(p), false);
  assert.ok(p.said.some((line) => /once you've beaten it/.test(line)), "says why");
  beat(p, BOSS);
  p.said.length = 0;
  start(p);
  assert.equal(helping(p), false, "Fight alone is on until gold");
  assert.ok(p.said.some((line) => /You fight alone.*medal/.test(line)));
  timed(p, Medals.timesOf(BOSS).bronze);
  assert.equal(Medals.medalOf(p, BOSS), "bronze", "alone, it counts");
  State.stateOf(p).alone = false;
  p.said.length = 0;
  start(p);
  assert.equal(helping(p), true);
  assert.ok(p.said.some((line) => /beside you.*can't earn a medal/.test(line)));
  State.stateOf(p).alone = true; // too late for this fight
  timed(p, Medals.timesOf(BOSS).gold);
  assert.equal(Medals.medalOf(p, BOSS), "bronze", "helped: no medal");
  const { sets } = one;
  one.sets = { melee: {}, ranged: {}, magic: {} }; // no weapon: it stays out
  start(p);
  timed(p, Medals.timesOf(BOSS).gold);
  assert.equal(Medals.medalOf(p, BOSS), "gold");
  one.sets = sets;
  start(p);
  assert.equal(helping(p), true, "nothing left to win: it joins though Fight alone is on");
});

test("the autopilot brings it whatever the switch says", (t) => {
  const p = ready(t);
  companion(p, 50);
  const { runs } = require("../plugins/idleworld/Autopilot.IdleWorld")._test;
  runs.set(p, { kind: "boss", name: BOSS });
  t.after(() => runs.delete(p));
  assert.equal(Fight.aloneFor(p, BOSS), null);
  runs.delete(p);
  assert.equal(Fight.aloneFor(p, BOSS), "medal");
});

test("a raid run is one fight, settled at its first room; its best time is only your own", (t) => {
  const p = ready(t);
  const raid = "Theatre of Blood";
  beat(p, raid);
  companion(p, 50);
  State.stateOf(p).alone = false;
  const Runs = require("../plugins/idleworld/RaidRuns.IdleWorld");
  Runs._test.runs.set(p, { raid, tier: "Normal", tierSettings: {}, boons: [], rooms: [] });
  t.after(() => Runs._test.runs.delete(p));
  emit("raid-runs:room-entered", { player: p, raid, index: 0 });
  assert.equal(helping(p, raid), true);
  State.stateOf(p).alone = true;
  emit("raid-runs:room-entered", { player: p, raid, index: 1 });
  assert.equal(helping(p, raid), true, "the whole run");
  emit("raid-runs:completed", { player: p, raid, ms: 60_000 });
  assert.deepEqual(Runs.recordOf(p, raid), { tier: "Normal", ms: null });
  assert.equal(Medals.medalOf(p, raid), null);
});

test("a kill together gives it XP once; a kill without it doesn't", (t) => {
  const p = ready(t);
  const one = companion(p, 1);
  State.stateOf(p).alone = false;
  const foe = new core.NPC(GRAARDOR, new core.Location(3233, 3296, 0));
  foe.isRegistered = () => true;
  foe.getCombat().getHitQueue().addPendingDamage = () => {};
  const hit = { getTotalDamage: () => 5 };
  const kill = (total) => emit("combat-achievements:kill-added", { player: p, monster: BOSS, previous: total - 1, total, idle: false });
  kill(2);
  assert.equal(one.xp, 0, "no fight of its");
  start(p);
  emit("combat:hit-queued", { player: p, target: foe, hit });
  Fight.process({ player: p });
  kill(3);
  const each = State.xpPerKill(BOSS, GRAARDOR);
  near(one.xp, each, 0.001, "one kill");
  kill(4);
  near(one.xp, each, 0.001, "the next kill needs a new fight");
});

test("beside you for real it hits what you hurt, at the pace the maths say", (t) => {
  const p = ready(t);
  companion(p, 50);
  State.stateOf(p).alone = false;
  const foe = new core.NPC(GRAARDOR, new core.Location(3233, 3296, 0));
  foe.isRegistered = () => true;
  let dealt = 0;
  foe.getCombat().getHitQueue().addPendingDamage = (hits) => { dealt += hits.reduce((sum, one) => sum + one.getDamage(), 0); };
  let cycle = 1000;
  const real = core.World.getProcessCycle;
  core.World.getProcessCycle = () => cycle;
  t.after(() => { core.World.getProcessCycle = real; });
  Fight.process({ player: p });
  assert.equal(dealt, 0, "not before you've hurt it");
  start(p);
  const swing = () => emit("combat:hit-queued", { player: p, target: foe, hit: { getTotalDamage: () => 9 } });
  const ticks = 20_000;
  for (let tick = 0; tick < ticks; tick++, cycle++) {
    if (tick % 4 === 0) swing();
    Fight.process({ player: p });
  }
  const { companion: side, fightTicks } = BossAway.estimate(p, GRAARDOR);
  near(dealt / ticks, side.parts[0].damage / fightTicks, 0.06, "damage a tick");
  const after_ = dealt;
  for (let tick = 0; tick < 50; tick++, cycle++) Fight.process({ player: p });
  const more = dealt;
  for (let tick = 0; tick < 200; tick++, cycle++) Fight.process({ player: p });
  assert.equal(dealt, more, "it stops when it can't be hurt");
  assert.ok(more - after_ < 200);
  assert.equal(Fight.active.size, 1);
  Fight.forget(p);
  assert.equal(Fight.active.size, 0);
});

test("the autopilot's fights go as fast as the away estimate says", (t) => {
  const BossFight = require("../plugins/idleworld/BossFight.IdleWorld");
  const times = [null, 99].map((level) => {
    const p = ready(t);
    if (level) companion(p, level);
    p.getSkillManager().setMaxLevel(core.Skill.HITPOINTS, 9_999_999).setCurrentLevel(core.Skill.HITPOINTS, 9_999_999, true);
    const foe = new core.NPC(GRAARDOR, new core.Location(3233, 3296, 0));
    foe.isRegistered = () => true;
    foe.showHitsplat = () => {};
    const fight = BossFight.start(p, foe);
    const member = State.companionOf(p);
    let kills = 0;
    let alive = 0;
    let up = false;
    for (let now = 0; kills < 60 && now < 60_000; now++) {
      BossFight.tick(p, fight, now);
      if (up && fight.bossHp <= 0) kills += 1;
      up = fight.bossHp > 0;
      if (up) alive += 1;
    }
    if (member) near(member.xp - State.xpFor(99), kills * State.xpPerKill(BOSS, GRAARDOR), 0.001, "XP a kill");
    return { ticks: alive / kills, wanted: BossAway.estimate(p, GRAARDOR).fightTicks };
  });
  near(times[1].ticks / times[0].ticks, times[1].wanted / times[0].wanted, 0.12, "how much shorter with it");
});

test("the Boss log's switch: with it, without it, and why it can't come", (t) => {
  const p = ready(t);
  companion(p, 60);
  const side = (set) => { const request = { player: p, boss: BOSS, set, side: null }; at.PM.emitCustomEvent("companion:idle-side", request); return request.side; };
  const rate = () => BossAway.estimate(p, GRAARDOR).killsPerHour;
  assert.equal(side().joins, true, "on from the start");
  const together = rate();
  assert.equal(side(false).joins, false);
  const alone = rate();
  assert.ok(together > alone);
  assert.ok(Math.abs(BossAway.estimate(p, GRAARDOR, { team: side().team }).killsPerHour - together) < 1e-9, "the log still shows what it would add");
  const sim = { player: p, npc: new core.NPC(GRAARDOR, new core.Location(3233, 3296, 0)), companion: null };
  at.PM.emitCustomEvent("idle-boss:sim-companion", sim);
  assert.deepEqual(sim.companion.names, [], "nor in the autopilot's fight");
  side(true);
  p.setAttribute("gear-locks:beaten", {});
  assert.deepEqual([side().joins, side().why, side().team], [false, "first", null]);
});
