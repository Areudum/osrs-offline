// Run after `yarn build`: node --test tests/idle-trade-goods.test.cjs
// What the trade caravans' goods do in the Idle World (plugins/tradegoods; docs/trading.md), live and away.
process.env.IDLE_WORLD = "1";
const assert = require("node:assert/strict");
const path = require("node:path");
const { before, after, test } = require("node:test");
require("../dist/Server").Server.installProductionPathResolver();
const { CachePipeline } = require("../dist/game/cache/CachePipeline");
const { NpcDefinitionLoader } = require("../dist/game/definition/loader/impl/NpcDefinitionLoader");
const { PluginManager: PM } = require("../dist/plugins/PluginManager");
const Targets = require("./helpers/away-gathering-targets.cjs");

const HOUR = 3_600_000;
const [SHARK, PRAYER_POTION, SUPER_COMBAT, SUPER_ANTIFIRE] = [385, 2434, 12695, 22209];
const [WHIP, ABYSSAL_DEMON, VORKATH, COINS] = [4151, 415, 8061, 995];
const [RANGED_VIAL, MELEE_VIAL, MAGIC_VIAL, PRAYER_VIAL, FROSTFIRE, BAIT, SEA_GLASS] = [56110, 56130, 56150, 56151, 56152, 56111, 56103];
const [TIDE, EMBER, FROST, GEM, HOURGLASS] = [56117, 56138, 56158, 56173, 56136];
const [EMBERS, TIDE_STEEL, FROSTGLASS, HEART] = [56134, 56114, 56153, 56172];
const MAX = { WEAPON_SLOT: WHIP, HEAD_SLOT: 10828, BODY_SLOT: 11832, LEG_SLOT: 11834, SHIELD_SLOT: 11283, AMULET_SLOT: 6585, CAPE_SLOT: 6570 };

let core, Idle, SlayerAway, FightSupplies, BossAway, BossFight, Drinks, Enchantments, Owned, Items, Upgrade;
before(async () => {
  await CachePipeline.initialize(path.resolve(__dirname, ".."));
  new NpcDefinitionLoader().load();
  PM.loadFromDirectory(path.resolve(__dirname, "../plugins"));
  core = PM.getCoreApi();
  PM.emitServerStartup({});
  Idle = require("../plugins/idle/Idle.plugin")._test;
  SlayerAway = require("../plugins/idleworld/SlayerAway.IdleWorld");
  FightSupplies = require("../plugins/idleworld/FightSupplies.IdleWorld");
  BossAway = require("../plugins/idleworld/BossAway.IdleWorld");
  BossFight = require("../plugins/idleworld/BossFight.IdleWorld");
  Drinks = require("../plugins/tradegoods/tradegoods/Drinks.TradeGoods");
  Enchantments = require("../plugins/tradegoods/tradegoods/Enchantments.TradeGoods");
  Owned = require("../plugins/trading/trading/Owned.Trading");
  Items = require("../plugins/forge/forge/Items.Forge");
  Upgrade = require("../plugins/forge/forge/Upgrade.Forge");
});
after(() => PM.emitServerShutdown({}));

function player(t, gear = MAX, kit = false) {
  const p = Targets.testPlayer(core, 99);
  p.messages = [];
  p.sendMessage = (line) => p.messages.push(String(line));
  if (!kit) p.getInventory().resetItems();
  for (const skill of core.Skill.values()) p.getSkillManager().setMaxLevel(skill, 99).setCurrentLevel(skill, 99, true);
  for (const [slot, item] of Object.entries(gear)) p.getEquipment().setItem(core.Equipment[slot], typeof item === "number" ? new core.Item(item, 1) : item);
  core.EquipPacketListener.resetWeapon(p, true);
  core.BonusManager.update(p);
  t.after(() => p.setRegistered(false));
  return p;
}
const banked = (p, id) => p.getBanks().reduce((sum, tab) => sum + (tab?.getAmount?.(id) ?? 0), 0);
const bank = (p, id, amount) => p.getBank(core.Bank.getTabForItem(p, id)).add(new core.Item(id, amount), true);
const bag = (p, id, amount = 1) => p.getInventory().add(new core.Item(id, amount), true);
const inBag = (p, id) => p.getInventory().getAmount(id);
const level = (p, skill) => p.getSkillManager().getCurrentLevel(core.Skill[skill]);
const setLevel = (p, skill, value) => p.getSkillManager().setCurrentLevel(core.Skill[skill], value, true);
const ticks = (p, count) => { for (let i = 0; i < count; i++) Drinks.process({ player: p }); };
/** Clicks an item's option as the client does. */
function click(p, id, option) {
  const slot = p.getInventory().getSlotForItemId(id);
  const event = { player: p, itemId: id, slot, clickType: 1, interfaceId: 149, option, item: p.getInventory().getItems()[slot], handled: false };
  PM.emitItemAction(event);
  return event.handled;
}
const forged = (name, tier) => new core.Item(Items.itemId(Items.ITEMS.find((each) => each.name === name), tier), 1);
const enchanted = (name, tier, ...kinds) => {
  const item = forged(name, tier).setMetaValue("trade-goods:enchantments", kinds);
  return kinds.length > 1 ? item.setMetaValue("trade-goods:slots", 2) : item;
};
/** A plain fight measured at the maths' own pace without anything on. */
function fight(p, npcId, kph = SlayerAway.estimate(p, npcId).killsPerHour) {
  return { activity: "fighting (Attack)", logoutAt: Date.now() - HOUR, span: HOUR, xp: { Attack: 4 * kph * 50 }, kills: kph, taskKills: 0, killed: { [npcId]: kph }, damageTaken: 0, items: {}, tokens: {} };
}
const withRandom = (value, fn) => { const real = Math.random; Math.random = () => value; try { return fn(); } finally { Math.random = real; } };

// ---------------------------------------------------------------- overloads

test("a drunk overload holds the best real boost, tops it up, keeps its time in the save and wears off", (t) => {
  const p = player(t);
  bag(p, MELEE_VIAL, 2);
  assert.ok(click(p, MELEE_VIAL, "Drink"));
  assert.equal(inBag(p, MELEE_VIAL), 1);
  // Super combat at 99: 99 + 14 + 5.
  for (const skill of ["ATTACK", "STRENGTH", "DEFENCE"]) assert.equal(level(p, skill), 118, skill);
  assert.equal(level(p, "HITPOINTS"), 99, "it costs no Hitpoints");
  setLevel(p, "STRENGTH", 100);
  ticks(p, 25);
  assert.equal(level(p, "STRENGTH"), 118, "topped up");
  ticks(p, 1475);
  assert.equal(p.getAttribute(Drinks.ACTIVE_ATTRIBUTE).melee, 1500, "half of it left, on the player's saved attribute");
  click(p, MELEE_VIAL, "Drink");
  assert.equal(Drinks.left(p, "melee"), 4500, "a second one adds its time");
  ticks(p, 4500);
  assert.equal(Drinks.left(p, "melee"), 0);
  assert.equal(level(p, "STRENGTH"), 99, "worn off");
  for (const [vial, skill, boosted] of [[RANGED_VIAL, "RANGED", 112], [MAGIC_VIAL, "MAGIC", 112]]) {
    bag(p, vial);
    click(p, vial, "Drink");
    assert.equal(level(p, skill), boosted);
  }
});

test("flasks: Drink never uses them up; used on each other the three become the Endless overload", (t) => {
  const p = player(t);
  for (const [id, key] of [[56120, "endless_ranged_flask"], [56140, "endless_melee_flask"], [56160, "endless_magic_flask"]]) { bag(p, id); Owned.give(p, key); }
  assert.ok(click(p, 56120, "Drink"));
  assert.equal(level(p, "RANGED"), 112);
  assert.equal(inBag(p, 56120), 1);
  ticks(p, 3001);
  assert.ok(Drinks.left(p, "ranged") > 2900, "it starts over by itself");
  const slots = [56120, 56140].map((id) => p.getInventory().getSlotForItemId(id));
  const [usedItem, usedWithItem] = slots.map((slot) => p.getInventory().getItems()[slot]);
  PM.emitItemOnItem({ player: p, usedItem, usedItemId: 56120, usedItemSlot: slots[0], usedWithItem, usedWithItemId: 56140, usedWithItemSlot: slots[1], handled: false });
  assert.equal(inBag(p, 56170), 1);
  for (const id of [56120, 56140, 56160]) assert.equal(inBag(p, id), 0);
  assert.ok(Owned.has(p, "endless_overload"));
  for (const style of ["ranged", "melee", "magic"]) assert.ok(Drinks.endless(p, style), style);
});

test("the autopilot opens the style's overload from the bank, and a Prayer overload once Prayer is low", (t) => {
  const p = player(t);
  bank(p, MELEE_VIAL, 3);
  bank(p, RANGED_VIAL, 3);
  bank(p, PRAYER_VIAL, 3);
  assert.equal(Drinks.autopilot(p, "melee"), true);
  assert.equal(level(p, "ATTACK"), 118);
  assert.equal(banked(p, MELEE_VIAL), 2);
  assert.equal(banked(p, RANGED_VIAL), 3, "only the style fought in");
  assert.equal(Drinks.autopilot(p, "melee"), false, "one is running, and Prayer is full");
  setLevel(p, "PRAYER", 50);
  assert.equal(Drinks.autopilot(p, "melee"), true);
  assert.equal(banked(p, PRAYER_VIAL), 2);
  ticks(p, 100);
  assert.equal(level(p, "PRAYER"), 60, "a point every ten ticks");
});

test("the autopilot drinks nothing while it waits for an enemy", (t) => {
  const { drink } = require("../plugins/idleworld/Autopilot.IdleWorld")._test;
  const p = player(t);
  bank(p, MELEE_VIAL, 3);
  let target = null;
  t.mock.method(p.getCombat(), "getTarget", () => target);
  const run = { kind: "combat", npcId: 3106, lastDrink: -1000 };
  drink(p, run);
  assert.equal(banked(p, MELEE_VIAL), 3, "a resumed run, or a respawn");
  target = p;
  drink(p, run);
  assert.equal(banked(p, MELEE_VIAL), 2);
});

test("a plain fight away uses the overload by the clock, faster, and goes on without it once it's out", (t) => {
  const p = player(t);
  bank(p, SHARK, 5000);
  const plainTask = fight(p, ABYSSAL_DEMON);
  const plain = Idle.payOut(p, plainTask, 2 * HOUR);
  const q = player(t);
  bank(q, SHARK, 5000);
  bank(q, MELEE_VIAL, 20);
  q.getInventory().add(new core.Item(SUPER_COMBAT, 2));
  const boosted = Idle.payOut(q, plainTask, 2 * HOUR);
  assert.ok(boosted.kills > plain.kills * 1.03, `${boosted.kills} kills against ${plain.kills}`);
  assert.ok(boosted.used.get(MELEE_VIAL) >= 4 && boosted.used.get(MELEE_VIAL) <= 5, `${boosted.used.get(MELEE_VIAL)} vials in 2 hours`);
  assert.equal(boosted.used.get(SUPER_COMBAT) ?? 0, 0, "no ordinary potion beside it");
  assert.equal(20 - banked(q, MELEE_VIAL), boosted.used.get(MELEE_VIAL));
  const r = player(t);
  bank(r, SHARK, 5000);
  bank(r, MELEE_VIAL, 1);
  const half = Idle.payOut(r, plainTask, 2 * HOUR);
  assert.equal(half.used.get(MELEE_VIAL), 1);
  assert.equal(half.stopped, null, `${half.stopped}`);
  assert.ok(half.kills >= plain.kills && half.kills < boosted.kills, `${plain.kills} <= ${half.kills} < ${boosted.kills}`);
  assert.ok((half.notes ?? []).some((line) => /Melee overload ran out/.test(line)), JSON.stringify(half.notes));
  assert.ok(half.elapsed > 1.99 * HOUR);
});

test("a run measured with an overload running drops to its own pace once they're out", (t) => {
  const p = player(t);
  bank(p, SHARK, 5000);
  const slow = SlayerAway.estimate(p, ABYSSAL_DEMON).killsPerHour;
  Drinks.setLeft(p, "melee", 1500);
  for (const skill of ["ATTACK", "STRENGTH", "DEFENCE"]) setLevel(p, skill, 118);
  const boosted = SlayerAway.estimate(p, ABYSSAL_DEMON);
  assert.ok(boosted.overload.pace > 1.02);
  const result = Idle.payOut(p, fight(p, ABYSSAL_DEMON, boosted.killsPerHour), 4 * HOUR);
  assert.equal(Drinks.left(p, "melee"), 0);
  const expected = boosted.killsPerHour * 0.25 + slow * 3.75;
  assert.ok(Math.abs(result.kills - expected) <= expected * 0.02 + 2, `${result.kills} kills, expected ${expected.toFixed(1)}`);
});

const vorkath = (t) => {
  const p = player(t, { WEAPON_SLOT: 21012, CAPE_SLOT: 22109, AMMUNITION_SLOT: new core.Item(21944, 100_000) });
  p.setAttribute("boss-trial:wins", { Vorkath: { normal: Date.now() } });
  bank(p, SHARK, 20_000);
  bank(p, PRAYER_POTION, 2000);
  return p;
};
const bossTask = (npcId = VORKATH, boss = "Vorkath") => ({ logoutAt: Date.now() - 10 * HOUR, span: HOUR, xp: { Ranged: 1 }, items: {}, activity: `fighting ${boss}`, kills: 20, taskKills: 0, damageTaken: 0, killed: { [npcId]: 20 }, tokens: {}, boss: { npcId, boss } });

test("a boss away: the overload in place of ranging potions, by fighting time, and on without it", (t) => {
  const p = vorkath(t);
  bank(p, SUPER_ANTIFIRE, 200);
  const before = BossAway.plan(p, VORKATH);
  bank(p, RANGED_VIAL, 200);
  const plan = BossAway.plan(p, VORKATH);
  assert.ok(plan.fight.killsPerHour > before.fight.killsPerHour * 1.02, `${plan.fight.killsPerHour} against ${before.fight.killsPerHour}`);
  const result = Idle.payOut(p, bossTask(), 10 * HOUR);
  assert.equal(result.stopped, null, `${result.stopped}`);
  const vials = result.used.get(RANGED_VIAL);
  assert.ok(vials >= 8 && vials <= 21, `${vials} vials in 10 hours`);
  const q = vorkath(t);
  bank(q, SUPER_ANTIFIRE, 200);
  bank(q, RANGED_VIAL, 2);
  const short = Idle.payOut(q, bossTask(), 10 * HOUR);
  assert.equal(short.stopped, null, `${short.stopped}`);
  assert.equal(short.used.get(RANGED_VIAL), 2);
  assert.ok(short.kills < result.kills && short.kills >= Math.floor(before.fight.killsPerHour * 10) - 1, `${short.kills} of ${result.kills}`);
  assert.ok((short.notes ?? []).some((line) => /Ranged overload ran out/.test(line)), JSON.stringify(short.notes));
});

test("Prayer overload: away it pays for the prayer before potions do, a vial worth over two prayer potions", (t) => {
  const p = vorkath(t);
  bank(p, SUPER_ANTIFIRE, 200);
  const plain = Idle.payOut(p, bossTask(), 10 * HOUR);
  const q = vorkath(t);
  bank(q, SUPER_ANTIFIRE, 200);
  bank(q, PRAYER_VIAL, 100);
  const helped = Idle.payOut(q, bossTask(), 10 * HOUR);
  assert.equal(helped.kills, plain.kills, "the same fight");
  const vials = helped.used.get(PRAYER_VIAL);
  const saved = (plain.used.get(PRAYER_POTION) ?? 0) - (helped.used.get(PRAYER_POTION) ?? 0);
  t.diagnostic(`${vials} vials saved ${saved} prayer potions in 10 hours of Vorkath`);
  assert.ok(vials >= 8 && vials <= 21, `${vials} vials`);
  assert.ok(saved > vials, `saved ${saved} potions for ${vials} vials`);
  const points = Drinks.prayerOver(q, 3000);
  assert.equal(points, 300, "300 points a vial, a prayer potion(4) gives 124 at 99");
});

test("Frostfire: Vorkath away on one vial instead of antifire, once a trip; live no dragonfire, poison or venom", (t) => {
  const p = vorkath(t);
  assert.equal(BossAway.plan(p, VORKATH).canIdle, false, "no antifire");
  bank(p, FROSTFIRE, 3);
  assert.equal(BossAway.plan(p, VORKATH).canIdle, true);
  const result = Idle.payOut(p, bossTask(), 10 * HOUR);
  assert.ok(result.kills > 50, `${result.kills} ${result.stopped}`);
  assert.equal(result.used.get(FROSTFIRE), 1);
  assert.equal(banked(p, FROSTFIRE), 2);
  bag(p, FROSTFIRE);
  p.setPoisonDamage(6);
  assert.ok(click(p, FROSTFIRE, "Drink"));
  assert.equal(p.getPoisonDamage(), 0);
  for (const kind of ["poison", "venom", "dragonfire"]) {
    const request = { target: p, kind, allow: true };
    PM.emitCustomEvent("combat:status-apply", request);
    assert.equal(request.allow, false, kind);
  }
  ticks(p, 3000);
  const after = { target: p, kind: "poison", allow: true };
  PM.emitCustomEvent("combat:status-apply", after);
  assert.equal(after.allow, true, "worn off");
});

// ---------------------------------------------------------------- gathering and making

const spotTarget = () => Targets.targets(core).find((row) => row.key.startsWith("spot:") && row.target.kind === "spot");
const gatherTask = (row) => ({ activity: "fishing", logoutAt: Date.now() - 10 * HOUR, span: HOUR, xp: { Fishing: 1000 }, kills: 0, killed: {}, taskKills: 0, damageTaken: 0, items: {}, tokens: {}, gather: { target: row.target, toBank: true, skill: "Fishing" } });

test("Deepwater bait away: a quarter faster, one a half hour, and on at the old pace once it's out", (t) => {
  const row = spotTarget();
  const catches = (amount) => {
    const p = player(t, {}, true);
    if (amount) bank(p, BAIT, amount);
    for (const id of [313, 314]) bank(p, id, 100_000);
    const result = Idle.payOut(p, gatherTask(row), 10 * HOUR);
    assert.equal(result.stopped, null, `${result.stopped}`);
    return { xp: result.levels[0][1], used: result.used.get(BAIT) ?? 0 };
  };
  const [none, all, five] = [catches(0), catches(50), catches(5)];
  t.diagnostic(`${row.key}: ${none.xp} XP plain, ${all.xp} with bait all the way`);
  assert.equal(all.used, 20);
  assert.equal(five.used, 5);
  assert.ok(all.xp / none.xp > 1.2 && all.xp / none.xp < 1.3, `${all.xp / none.xp}`);
  assert.ok(five.xp / none.xp > 1.04 && five.xp / none.xp < 1.09, `${five.xp / none.xp}`);
});

test("Treasure net: 60 to 100 Sea glass in ten hours away; live the same by time fished, ten at a time", (t) => {
  const p = player(t, {}, true);
  Owned.give(p, "treasure_net");
  for (const id of [313, 314]) bank(p, id, 100_000);
  const result = Idle.payOut(p, gatherTask(spotTarget()), 10 * HOUR);
  const glass = result.made.get(SEA_GLASS);
  assert.ok(glass >= 60 && glass <= 100, `${glass} Sea glass`);
  const Fishing = require("../plugins/tradegoods/tradegoods/Fishing.TradeGoods");
  const Skill = require("../plugins/skills/Fishing.plugin");
  const active = Skill.isFishingActive;
  Skill.isFishingActive = () => true;
  t.after(() => { Skill.isFishingActive = active; });
  const q = player(t);
  Owned.give(q, "treasure_net");
  // 400 hours of fishing with a catch every 10 ticks: 8 an hour expected.
  for (let i = 0; i < 400 * 600; i++) { for (let n = 0; n < 10; n++) Fishing.process({ player: q }); Fishing.caught({ player: q }); }
  const live = (inBag(q, SEA_GLASS) + banked(q, SEA_GLASS)) / 400;
  assert.equal((inBag(q, SEA_GLASS) + banked(q, SEA_GLASS)) % 10, 0);
  assert.ok(live > 6 && live < 10, `${live} an hour live`);
});

test("Herb burner: the picked herbs of bag and bank, clean, grimy and noted, for 30% of their first potion's XP", (t) => {
  const Burner = require("../plugins/tradegoods/tradegoods/HerbBurner.TradeGoods");
  const p = player(t);
  const [RANARR, GRIMY_RANARR, GUAM] = [257, 207, 249];
  bag(p, RANARR, 2);
  bag(p, core.ItemDefinition.forId(RANARR).getNoteId(), 10);
  bank(p, GRIMY_RANARR, 100);
  bank(p, GUAM, 50);
  assert.equal(Burner.burn(p, [RANARR]).burned, 0, "not owned");
  Owned.give(p, "herb_burner");
  const before = p.getSkillManager().getExperience(core.Skill.HERBLORE);
  const done = Burner.burn(p, [RANARR]);
  assert.equal(done.burned, 112);
  assert.ok(Math.abs(done.xp - 112 * 75 * 0.3) < 1e-6, `${done.xp}`);
  assert.ok(p.getSkillManager().getExperience(core.Skill.HERBLORE) > before);
  assert.equal(banked(p, GUAM), 50, "not picked");
  assert.equal(banked(p, GRIMY_RANARR), 0);
  bag(p, 56131);
  assert.ok(click(p, 56131, "Burn"));
  assert.equal(p.getInterfaceId(), Burner.WINDOW.uid(0) >>> 16, "the window opens");
  const low = player(t);
  Owned.give(low, "herb_burner");
  low.getSkillManager().setExperience(core.Skill.HERBLORE, 4470).setMaxLevel(core.Skill.HERBLORE, 20);
  bank(low, RANARR, 10);
  assert.equal(Burner.burn(low, [RANARR]).burned, 0, "Herblore 25 to clean it");
});

test("Everburning coal: half the coal at a furnace, by the catalyst rules on top, and in the Blast Furnace", (t) => {
  const Smelting = require("../plugins/skills/smithing/Smelting.Smithing");
  const { ItemIdentifiers: I } = core;
  const recipe = Smelting.SMELTING_RECIPES?.find((each) => each.barId === I.RUNITE_BAR) ?? require("../plugins/skills/Smithing.plugin").SMELTING_RECIPES.find((each) => each.barId === I.RUNITE_BAR);
  const p = player(t);
  bag(p, I.RUNITE_ORE, 1);
  bag(p, I.COAL, 4);
  assert.equal(Smelting.hasIngredients(p, recipe), false);
  Owned.give(p, "everburning_coal");
  assert.equal(Smelting.hasIngredients(p, recipe), true);
  Smelting.consumeIngredients(p, recipe);
  assert.equal(inBag(p, I.COAL), 0);
  assert.equal(inBag(p, I.RUNITE_ORE), 0);
  // The Blast Furnace asks the same question of its own (already halved) coal.
  const request = { player: p, amount: 4 };
  PM.emitCustomEvent("smithing:coal", request);
  assert.equal(request.amount, 2);
});

test("Moonstone lens: a Runecraft lap away takes 1/1.2 of its time; live it refills run energy", (t) => {
  const { actionMs } = require("../plugins/idleworld/AwayProduction.IdleWorld");
  const p = player(t);
  const { ItemIdentifiers: I } = core;
  const lap = () => actionMs(core, p, "Runecrafting", [[I.PURE_ESSENCE, 26]], [[I.NATURE_RUNE, 26]], 234).ms;
  const before = lap();
  Owned.give(p, "moonstone_lens");
  assert.ok(Math.abs(before / lap() - 1.2) < 1e-9, `${before / lap()}`);
  p.setRunEnergy(10);
  p.getSkillManager().addExperiences(core.Skill.RUNECRAFTING, 10);
  assert.equal(p.getRunEnergy(), 100);
});

test("Core prism: five cores of a tier into one of the next, never of the last", (t) => {
  const { combine } = require("../plugins/tradegoods/tradegoods/Tools.TradeGoods");
  const p = player(t);
  bag(p, 52000, 12);
  assert.equal(combine(p, 0, 99), 0, "not owned");
  Owned.give(p, "core_prism");
  assert.equal(combine(p, 0, 99), 2);
  assert.equal(inBag(p, 52000), 2);
  assert.equal(inBag(p, 52001), 2);
  bag(p, 52002, 10);
  assert.equal(combine(p, 2, 1), 0);
  bag(p, 56157);
  bag(p, 52000, 5);
  assert.ok(click(p, 56157, "Combine"));
});

// ---------------------------------------------------------------- the hourglass

test("Sun King's hourglass: four hours more on the next real trip, past the 24-hour limit, once", (t) => {
  const p = player(t);
  bank(p, SHARK, 50_000);
  bag(p, HOURGLASS, 2);
  const task = (away) => ({ ...fight(p, ABYSSAL_DEMON), logoutAt: Date.now() - away });
  assert.ok(click(p, HOURGLASS, "Turn"));
  assert.ok(click(p, HOURGLASS, "Turn"));
  assert.equal(inBag(p, HOURGLASS), 1, "one runs at a time");
  const turned = () => p.getAttribute("trade-goods:hourglass");
  Idle.payOut(p, task(10 * 60_000));
  assert.equal(turned(), true, "ten minutes is no trip");
  const result = Idle.payOut(p, task(2 * HOUR));
  assert.ok(Math.abs(result.elapsed - 6 * HOUR) < 60_000, `${result.elapsed / HOUR} hours`);
  assert.equal(turned(), false);
  assert.ok(Math.abs(Idle.payOut(p, task(2 * HOUR)).elapsed - 2 * HOUR) < 60_000, "not twice");
  click(p, HOURGLASS, "Turn");
  const long = Idle.payOut(p, task(60 * HOUR));
  assert.ok(Math.abs(long.elapsed - 28 * HOUR) < 60_000, `${long.elapsed / HOUR} hours of 60 away`);
});

test("the hourglass never outlasts the supplies: a trip that stopped before its hours keeps it", (t) => {
  const p = player(t);
  p.getSkillManager().setExperience(core.Skill.PRAYER, 0).setMaxLevel(core.Skill.PRAYER, 1).setCurrentLevel(core.Skill.PRAYER, 1, true);
  p.getBanks().forEach((tab) => tab && tab.getItems().forEach((item) => { if (item.getId() > 0) item.setAmount(item.getId() === SHARK ? 4 : 1); }));
  p.setAttribute("trade-goods:hourglass", true);
  const result = Idle.payOut(p, { ...fight(p, ABYSSAL_DEMON), logoutAt: Date.now() - 8 * HOUR });
  assert.ok(result.stopped && result.elapsed < 8 * HOUR, `${result.stopped}`);
  assert.equal(p.getAttribute("trade-goods:hourglass"), true);
  assert.equal(result.hourglass, undefined);
});

test("the hourglass and the paid trip are saved together: the same save never gives it twice", (t) => {
  const p = player(t);
  bank(p, SHARK, 50_000);
  p.setAttribute("trade-goods:hourglass", true);
  const task = { ...fight(p, ABYSSAL_DEMON), logoutAt: Date.now() - 2 * HOUR, id: "trip-1" };
  p.setAttribute("idle:task", task);
  Idle.loggedIn({ player: p });
  assert.equal(p.getAttribute("trade-goods:hourglass"), false);
  const kills = p.getSkillManager().getExperience(core.Skill.ATTACK);
  p.setAttribute("idle:task", task); // the old task again, as a device that kept it would hand over
  Idle.loggedIn({ player: p });
  assert.equal(p.getSkillManager().getExperience(core.Skill.ATTACK), kills, "paid once");
});

// ---------------------------------------------------------------- the forge

test("a forge tier's coins grow with the item's worth, slower than the worth, up to ten times", (t) => {
  const p = player(t);
  const item = (name) => Items.ITEMS.find((each) => each.name === name);
  const coins = (name) => Items.TIERS.map((tier) => Upgrade.costOf(tier, p, item(name)).coins / 1e6);
  const today = [3.15, 7.3, 14.6, 29.2, 58.4, 116.8];
  for (const name of ["Abyssal whip", "Fighter torso", "Dragon defender"]) assert.deepEqual(coins(name), today, name);
  assert.deepEqual(coins("Infernal cape"), today.map((each) => Math.round(each * 3 * 20) / 20), "worth 90M: three times");
  assert.deepEqual(coins("Infernal tecpatl"), today.map((each) => Math.round(each * 10 * 20) / 20), "never over ten times");
  assert.deepEqual(coins("Twisted bow"), coins("Infernal tecpatl"));
  const [torva, bandos] = [coins("Torva platebody"), coins("Bandos chestplate")];
  assert.ok(torva[0] > 10 && torva[0] < 15 && bandos[0] > 3.15 && bandos[0] < 6, `${torva[0]} ${bandos[0]}`);
  for (const each of Items.ITEMS) assert.ok(Upgrade.worthShare(each) >= 1 && Upgrade.worthShare(each) <= 10, each.name);
  // It is what the forge takes.
  p.getInventory().add(new core.Item(item("Infernal cape").id, 1));
  bag(p, COINS, 9_449_999);
  assert.match(Upgrade.refusal(p, item("Infernal cape")), /costs 9,450,000 coins/);
  bag(p, COINS, 1);
  Upgrade.forge(p, item("Infernal cape"));
  assert.equal(inBag(p, COINS), 0);
});

test("the forge takes the caravans' materials from tier III by the item's style, and the contract 10% off", (t) => {
  const item = (name) => Items.ITEMS.find((each) => each.name === name);
  const extra = (name, tier) => Upgrade.materialsOf(item(name), tier).filter(({ id }) => id >= 56100).map(({ id, amount }) => [id, amount]);
  assert.deepEqual(extra("Abyssal whip", 2), []);
  assert.deepEqual(extra("Abyssal whip", 3), [[EMBERS, 5]]);
  assert.deepEqual(extra("Twisted bow", 4), [[TIDE_STEEL, 9]]);
  assert.deepEqual(extra("Ancestral hat", 3), [[FROSTGLASS, 5]]);
  assert.deepEqual(extra("Slayer helmet (i)", 3), [[EMBERS, 5]]);
  assert.deepEqual(extra("Abyssal whip", 5).sort(), [[TIDE_STEEL, 4], [EMBERS, 4], [FROSTGLASS, 4], [HEART, 1]].sort());
  const p = player(t);
  const full = Upgrade.costOf(Items.TIERS[2], p, item("Abyssal whip")).coins;
  Owned.give(p, "forgemasters_contract");
  assert.equal(Upgrade.costOf(Items.TIERS[2], p, item("Abyssal whip")).coins, Math.ceil(full * 0.9));
  p.getInventory().add(enchanted("Abyssal whip", 3, "ember"));
  bag(p, COINS, 2_000_000_000);
  bag(p, 52001, 5);
  assert.match(Upgrade.refusal(p, item("Abyssal whip")), /needs 9 x/);
  bag(p, EMBERS, 9);
  const coins = Upgrade.costOf(Items.TIERS[3], p, item("Abyssal whip")).coins;
  Upgrade.forge(p, item("Abyssal whip"));
  const whip = p.getInventory().getItems().find((each) => each.getId() === Items.itemId(item("Abyssal whip"), 4));
  assert.ok(whip);
  assert.deepEqual(Enchantments.listOf(whip), ["ember"], "still on it after forging");
  assert.equal(inBag(p, EMBERS), 0);
  assert.equal(inBag(p, COINS), 2_000_000_000 - coins);
});

// ---------------------------------------------------------------- enchantments

test("putting enchantments on: forged weapons from tier III, one each, two with a gem, replacing only when told", (t) => {
  const p = player(t);
  for (const id of [TIDE, EMBER, FROST]) bag(p, id, 2);
  for (const [name, tier] of [["Abyssal whip", 2], ["Torva platebody", 5], ["Dragon pickaxe", 4]]) assert.equal(Enchantments.canHold(forged(name, tier)), false, `${name} ${tier}`);
  for (const [name, tier] of [["Abyssal whip", 3], ["Dharok's greataxe", 3], ["Twisted bow", 5], ["Kodai wand", 4]]) assert.equal(Enchantments.canHold(forged(name, tier)), true, `${name} ${tier}`);
  const whip = forged("Abyssal whip", 3);
  p.getInventory().add(whip);
  const held = p.getInventory().getItems().find((item) => item.getId() === whip.getId());
  assert.equal(Enchantments.put(p, held, "tide"), null);
  assert.match(Enchantments.put(p, held, "tide"), /already has Tide/);
  assert.match(Enchantments.put(p, held, "frost"), /no room/);
  assert.equal(inBag(p, FROST), 2, "nothing used");
  assert.equal(Enchantments.put(p, held, "frost", "tide"), null, "replaced when told which");
  assert.deepEqual(Enchantments.listOf(held), ["frost"]);
  assert.match(Enchantments.setGem(p, held), /Carry a Twin-soul gem/);
  bag(p, GEM);
  assert.equal(Enchantments.setGem(p, held), null);
  assert.equal(Enchantments.put(p, held, "ember"), null);
  assert.deepEqual(Enchantments.listOf(held), ["frost", "ember"]);
});

test("an enchanted weapon keeps it: banked and back, two never stack, through the autopilot, a save, and shops and alchemy refuse", (t) => {
  const p = player(t);
  const id = forged("Abyssal whip", 3).getId();
  p.getInventory().add(enchanted("Abyssal whip", 3, "tide"));
  p.getInventory().add(forged("Abyssal whip", 3));
  const run = { setup: new Map([[id, 1]]), anchor: p.getLocation(), kind: "combat" };
  const Autopilot = require("../plugins/idleworld/Autopilot.IdleWorld");
  const move = Autopilot._test?.bank;
  assert.ok(move, "the autopilot's bank step");
  move(p, run);
  const carried = p.getInventory().getItems().filter((item) => item.getId() === id);
  assert.equal(carried.length, 1);
  assert.deepEqual(Enchantments.listOf(carried[0]), ["tide"], "the plain one went to the bank");
  run.setup = new Map();
  move(p, run);
  const stacks = p.getBanks().flatMap((tab, index) => (index === core.Bank.BANK_SEARCH_TAB_INDEX ? [] : tab?.getItems() ?? [])).filter((item) => item?.getId?.() === id && item.getAmount() > 0);
  assert.equal(stacks.length, 2, "two stacks, not one of two");
  run.setup = new Map([[id, 1]]);
  move(p, run);
  const back = p.getInventory().getItems().find((item) => item.getId() === id);
  assert.deepEqual(Enchantments.listOf(back), ["tide"], "fetched first");
  // The save writes an item's meta as it is.
  const saved = JSON.parse(JSON.stringify(back));
  assert.deepEqual(new core.Item(saved.id, saved.amount, saved.meta).getMetaValue("trade-goods:enchantments"), ["tide"]);
  const sale = { player: p, itemId: id, item: back, sellable: true };
  PM.emitCustomEvent("shop:can-sell", sale);
  assert.equal(sale.sellable, false);
  const policy = { player: p, itemId: id, item: back, allowed: true };
  PM.emitCustomEvent("magic:alchemy-policy", policy);
  assert.equal(policy.allowed, false);
  PM.emitCustomEvent("item:examined", { player: p, item: back });
  assert.match(p.messages.at(-1), /Tide enchantment: Every tenth hit strikes twice/);
});

/** Whether a real rolled hit of `p` on `npc` was forced to its maximum. */
function roll(p, npc) {
  const event = { attacker: p, target: npc, combatType: core.CombatType.MELEE, forceAccurate: false, forceMaxHit: false, bypassProtectionPrayer: false };
  PM.emitCombatHitRoll(event);
  return event.forceMaxHit && event.forceAccurate;
}
const npcAt = (t, id) => { const npc = new core.NPC(id, new core.Location(3234, 3296, 0)); npc.setRegistered?.(true); t.after(() => npc.setRegistered?.(false)); return npc; };

test("Frost live: the first normal hit on each enemy, a special attack doesn't use it up", (t) => {
  const p = player(t, { ...MAX, WEAPON_SLOT: enchanted("Abyssal whip", 3, "frost") });
  const [one, two] = [npcAt(t, ABYSSAL_DEMON), npcAt(t, ABYSSAL_DEMON)];
  const special = p.isSpecialActivated;
  p.isSpecialActivated = () => true;
  assert.equal(roll(p, one), false, "a special attack");
  p.isSpecialActivated = special;
  assert.equal(roll(p, one), true);
  assert.equal(roll(p, one), false, "once an enemy");
  assert.equal(roll(p, two), true, "the next enemy");
  const plain = player(t);
  assert.equal(roll(plain, one), false);
});

test("Tide and Ember live: the tenth hit twice, a burn that builds to 9%, with the XP for both", (t) => {
  const hits = (kinds, count) => {
    const p = player(t, { ...MAX, WEAPON_SLOT: enchanted("Abyssal whip", 3, ...kinds) });
    const npc = npcAt(t, ABYSSAL_DEMON);
    npc.setHitpoints(1_000_000);
    const extra = [];
    npc.getCombat().getHitQueue().addPendingDamage = (list) => extra.push(...list.map((hit) => hit.getDamage()));
    const { World } = core;
    const cycle = World.getProcessCycle;
    let now = 1000;
    World.getProcessCycle = () => now;
    const before = p.getSkillManager().getExperience(core.Skill.HITPOINTS);
    try {
      for (let i = 0; i < count; i++) {
        PM.emitPlayerDealtDamage({ player: p, target: npc, hit: { getTotalDamage: () => 100, getCombatType: () => core.CombatType.MELEE, getHandleAfterHitEffects: () => true, isAccurate: () => true, getHits: () => [] } });
        now += 4;
        PM.emitPlayerProcess({ player: p });
      }
    } finally { World.getProcessCycle = cycle; }
    return { sum: extra.reduce((a, b) => a + b, 0), extra, xp: p.getSkillManager().getExperience(core.Skill.HITPOINTS) - before };
  };
  const tide = hits(["tide"], 40);
  assert.deepEqual(tide.extra, [100, 100, 100, 100]);
  assert.ok(tide.xp > 0);
  const ember = hits(["ember"], 40);
  // 3%, 6%, then 9% each: 9 + 38 * 9 = 351 of 4,000.
  assert.ok(Math.abs(ember.sum - 351) <= 2, `${ember.sum}`);
});

test("through the real combat engine: Frost's rolled max hit, and the splats of Tide and Ember take Hitpoints", (t) => {
  const { PendingHit } = require("../dist/game/content/combat/hit/PendingHit");
  const { CombatFactory } = require("../dist/game/content/combat/CombatFactory");
  const swing = (p, npc) => new PendingHit(p, npc, CombatFactory.getMethod(p), true, 0);
  const p = player(t, { ...MAX, WEAPON_SLOT: enchanted("Abyssal whip", 5, "tide", "frost") });
  const npc = npcAt(t, 2215);
  const first = withRandom(0.0001, () => swing(p, npc)).getTotalDamage();
  const most = CombatFactory.getMethod(p) && require("../plugins/idleworld/FightMaths.IdleWorld").maxHit(p, npc, core.CombatType.MELEE);
  assert.ok(first >= most * 0.95 && first > 30, `${first} of ${most}`);
  const plain = player(t);
  assert.ok(withRandom(0.0001, () => swing(plain, npc)).getTotalDamage() < 10, "without it that roll is a poor one");
  // Four hundred real swings on a big target: what was hit by the weapon, and what the target lost.
  const lost = (kinds) => {
    const who = player(t, { ...MAX, WEAPON_SLOT: enchanted("Abyssal whip", 5, ...kinds) });
    const target = npcAt(t, 2215);
    target.setHitpoints(1_000_000);
    const queue = target.getCombat().getHitQueue();
    const { World } = core;
    const cycle = World.getProcessCycle;
    let now = 5000;
    World.getProcessCycle = () => now;
    let own = 0;
    try {
      for (let i = 0; i < 400; i++) {
        const hit = swing(who, target);
        own += hit.getTotalDamage();
        CombatFactory.addPendingHit(hit);
        for (let n = 0; n < 4; n++) { now += 1; PM.emitPlayerProcess({ player: who }); queue.process(now); }
      }
    } finally { World.getProcessCycle = cycle; }
    return (1_000_000 - target.getHitpoints()) / own;
  };
  const [tide, ember] = [lost(["tide"]), lost(["ember"])];
  t.diagnostic(`engine: Tide ${tide.toFixed(3)}, Ember ${ember.toFixed(3)}`);
  assert.ok(tide > 1.04 && tide < 1.18, `${tide}`);
  assert.ok(ember > 1.06 && ember < 1.1, `${ember}`);
});

test("the autopilot's simulated boss fight has all three: more damage a hit, and a max hit first", (t) => {
  const { simulate } = Enchantments;
  const damage = (kinds) => {
    const p = player(t, { ...MAX, WEAPON_SLOT: enchanted("Abyssal whip", 3, ...kinds) });
    const state = {};
    let sum = 0;
    for (let i = 0; i < 100; i++) sum += 100 + simulate.more(p, state, 100).reduce((a, b) => a + b, 0);
    return sum;
  };
  assert.equal(damage(["tide"]), 11_000);
  assert.ok(Math.abs(damage(["ember"]) - 10_891) <= 1, `${damage(["ember"])}`);
  const p = player(t, { ...MAX, WEAPON_SLOT: enchanted("Abyssal whip", 3, "frost") });
  const state = {};
  assert.equal(simulate.first(p, state), true);
  assert.equal(simulate.first(p, state), false);
  simulate.respawn(state);
  assert.equal(simulate.first(p, state), true, "the boss is back");
  // The real tick: with every roll at its worst, only Frost's hit lands.
  const npc = npcAt(t, 2215);
  const run = BossFight.start(p, npc);
  npc.isRegistered = () => true;
  npc.showHitsplat = () => {};
  const full = run.bossHp;
  withRandom(0.9999, () => BossFight.tick(p, run, 100));
  const first = full - run.bossHp;
  assert.ok(first > 30, `the max hit: ${first}`);
  run.nextPlayerHit = 0;
  const left = run.bossHp;
  withRandom(0.9999, () => BossFight.tick(p, run, 101));
  assert.equal(left - run.bossHp, 0, "the next one misses");
});

test("the maths match what the hits do: Tide 10%, Ember 6 to 9% at a boss, Frost a hit's worth", (t) => {
  const kph = (...kinds) => {
    const p = player(t, { ...MAX, WEAPON_SLOT: kinds.length ? enchanted("Abyssal whip", 5, ...kinds) : forged("Abyssal whip", 5) });
    return SlayerAway.estimate(p, 2215); // General Graardor
  };
  const plain = kph();
  const gain = (...kinds) => plain.fightTicks / kph(...kinds).fightTicks;
  assert.ok(Math.abs(gain("tide") - 1.1) < 0.011, `Tide ${gain("tide")}`);
  assert.ok(gain("ember") >= 1.05 && gain("ember") <= 1.09, `Ember ${gain("ember")}`);
  assert.ok(gain("frost") > 1.03, `Frost ${gain("frost")}`);
  assert.ok(gain("tide", "ember") > gain("tide"));
  t.diagnostic(`Graardor, whip V: Tide ${gain("tide").toFixed(3)}, Ember ${gain("ember").toFixed(3)}, Frost ${gain("frost").toFixed(3)}, Tide and Ember ${gain("tide", "ember").toFixed(3)}`);
});

test("the companion fights with the enchantments on its weapon, and without your overloads", (t) => {
  const { dressed } = require("../plugins/companion/companion/Gear.Companion");
  const p = player(t);
  bank(p, MELEE_VIAL, 5);
  const item = enchanted("Abyssal whip", 5, "tide", "ember");
  const companion = (meta) => ({ items: { [item.getId()]: { id: item.getId(), amount: 1, meta } }, sets: { melee: { [core.Equipment.WEAPON_SLOT]: item.getId() }, ranged: {}, magic: {} } });
  const estimate = (meta) => dressed(p, companion(meta), "melee", () => SlayerAway.estimate(p, 2215));
  const [plain, both] = [estimate(null), estimate(item.getMeta())];
  assert.equal(plain.overload, undefined);
  assert.ok(both.killsPerHour > plain.killsPerHour * 1.1);
  assert.ok(SlayerAway.estimate(p, 2215).overload, "yours still counts for you");
});

test("outside the Idle World nothing changes", (t) => {
  const p = player(t, { ...MAX, WEAPON_SLOT: enchanted("Abyssal whip", 5, "tide", "frost") });
  Owned.give(p, "forgemasters_contract");
  process.env.IDLE_WORLD = "0";
  try {
    assert.deepEqual(Enchantments.worn(p), []);
    assert.equal(roll(p, npcAt(t, ABYSSAL_DEMON)), false);
    bag(p, MELEE_VIAL);
    click(p, MELEE_VIAL, "Drink");
    assert.equal(inBag(p, MELEE_VIAL), 1);
    assert.deepEqual(Upgrade.materialsOf(Items.ITEMS.find((each) => each.id === WHIP), 3), [{ id: 52000, amount: 5 }]);
    assert.equal(Upgrade.costOf(Items.TIERS[2], p, Items.ITEMS.find((each) => each.name === "Twisted bow")).coins, 10_000_000);
  } finally { process.env.IDLE_WORLD = "1"; }
});
