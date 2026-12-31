// Run after `yarn build`: node --test tests/idle-autopilot.test.cjs
// The Idle World's autopilot banking, eating and deaths (plugins/idleworld/Autopilot.IdleWorld.js,
// plugins/world/gravestones/Death.Gravestones.js, plugins/idle/Idle.plugin.js offlineDeath).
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
const Autopilot = require("../plugins/idleworld/Autopilot.IdleWorld");
const Food = require("../plugins/items/Food.plugin");
const { SkillManager } = require("../dist/game/content/skill/SkillManager");

const [SHRIMPS, BONES, FEATHER, BRONZE_PICKAXE, BRONZE_SWORD, LOGS] = [315, 526, 314, 1265, 1277, 1511];
const HOUR = 3_600_000;
let core;
before(async () => {
  await CachePipeline.initialize(path.resolve(__dirname, ".."));
  PM.loadFromDirectory(path.resolve(__dirname, "../plugins"));
  core = PM.getCoreApi();
  PM.emitServerStartup({});
});
after(() => PM.emitServerShutdown({}));

let next = 9850;
function player(t) {
  const ch = { kind: "test", remoteAddress: "127.0.0.1", isOpen: () => true, send: () => true, close() {}, onData() {}, onError() {}, onClose() {} };
  const p = new Player(new PlayerSession(ch));
  p.setIndex(next++); p.setUsername(`autopilot${next}`); p.setRegistered(true); p.setAttribute("bot-skip-persistence", true);
  p.setLocation(new core.Location(3233, 3295, 0));
  p.sendMessage = () => {};
  t.after(() => p.setRegistered(false));
  return p;
}
const inBank = (p, id) => (p.getBanks?.() ?? []).reduce((sum, tab) => sum + (tab?.getAmount?.(id) ?? 0), 0);
const office = (p) => (p.getAttribute("gravestones:office") ?? []).filter(Boolean);

test("a bank trip banks the loot, keeps tools and refills the food it started with", (t) => {
  const p = player(t);
  const inv = p.getInventory();
  inv.adds(BRONZE_PICKAXE, 1); inv.adds(SHRIMPS, 2); inv.adds(BONES, 5); inv.adds(FEATHER, 40);
  p.getBank(core.Bank.getTabForItem(p, SHRIMPS)).add(new core.Item(SHRIMPS, 10), true);
  const run = { setup: new Map([[SHRIMPS, 5], [BRONZE_PICKAXE, 1]]) };
  Autopilot._test.bank(p, run);
  assert.equal(inv.getAmount(BONES), 0); assert.equal(inBank(p, BONES), 5);
  assert.equal(inv.getAmount(FEATHER), 0); assert.equal(inBank(p, FEATHER), 40);
  assert.equal(inv.getAmount(BRONZE_PICKAXE), 1, "tools stay");
  assert.equal(inv.getAmount(SHRIMPS), 5, "food back up to 5");
  assert.equal(inBank(p, SHRIMPS), 7);
});

test("a setup that fills the whole inventory leaves room for loot, so it isn't one bank trip after another", (t) => {
  const p = player(t);
  const [SHARK, PRAYER_POTION] = [385, 2434];
  const inv = p.getInventory();
  inv.adds(SHARK, 20); inv.adds(PRAYER_POTION, 8);
  const { bank, mustBank } = Autopilot._test;
  const run = { kind: "combat", setup: new Map([[SHARK, 20], [PRAYER_POTION, 8]]) };
  assert.equal(mustBank(p, run), true, "full before the first kill");
  bank(p, run);
  assert.equal(inv.getFreeSlots(), 4);
  assert.deepEqual([inv.getAmount(SHARK), inv.getAmount(PRAYER_POTION)], [16, 8], "food makes the room");
  assert.equal(mustBank(p, run), false);
  // Loot fills it; the next trip leaves the same way.
  inv.adds(BONES, 4);
  assert.equal(mustBank(p, run), true);
  bank(p, run);
  assert.equal(inBank(p, BONES), 4);
  assert.equal(inv.getFreeSlots(), 4);
  // Only potions: they make the room.
  const q = player(t);
  q.getInventory().adds(PRAYER_POTION, 28);
  bank(q, { kind: "boss", setup: new Map([[PRAYER_POTION, 28]]) });
  assert.equal(q.getInventory().getAmount(PRAYER_POTION), 24);
  // Nothing to put away (all carried gear): it banks once, then goes on until a slot frees up.
  const g = player(t);
  g.getInventory().adds(BRONZE_SWORD, 28);
  const gear = { kind: "combat", setup: new Map([[BRONZE_SWORD, 28]]), noRoom: true };
  bank(g, gear);
  assert.equal(mustBank(g, gear), false);
  g.getInventory().delete(BRONZE_SWORD, 1);
  assert.equal(mustBank(g, gear), false);
  g.getInventory().adds(BONES, 1);
  assert.equal(mustBank(g, gear), true);
});

test("eatSlot eats food and heals", (t) => {
  const p = player(t);
  p.getInventory().adds(SHRIMPS, 1);
  p.getSkillManager().setCurrentLevel(core.Skill.HITPOINTS, 4, true);
  const slot = p.getInventory().getItems().findIndex((item) => item?.getId?.() === SHRIMPS);
  assert.equal(Food.eatSlot(p, slot), true);
  assert.equal(p.getInventory().getAmount(SHRIMPS), 0);
  assert.ok(p.getSkillManager().getCurrentLevel(core.Skill.HITPOINTS) > 4);
});

test("dying in the Idle World sends what was lost straight to Death's Office", (t) => {
  const p = player(t);
  const items = [new core.Item(BRONZE_SWORD, 1), new core.Item(LOGS, 1)];
  PM.emitPlayerDeathDrops({ player: p, killer: null, location: p.getLocation(), items, untradeables: [], layout: { inventory: [], equipment: [] } });
  assert.equal(items.length, 0, "nothing falls to the floor");
  assert.deepEqual(office(p).map((entry) => entry.id).sort(), [BRONZE_SWORD, LOGS].sort());
  assert.equal(p.getAttribute("gravestones:grave") ?? null, null, "no gravestone");
});

test("running out of food in a fight while away is a death: Death keeps the gear", (t) => {
  const p = player(t);
  p.getEquipment().setItem(core.Equipment.WEAPON_SLOT ?? 3, new core.Item(BRONZE_SWORD, 1));
  p.getInventory().adds(LOGS, 1);
  p.getBank(core.Bank.getTabForItem(p, SHRIMPS)).add(new core.Item(SHRIMPS, 30), true);
  const fight = { logoutAt: Date.now() - 4 * HOUR, span: HOUR, xp: { Strength: 3000 }, items: { [SHRIMPS]: -60 }, activity: "fighting", kills: 100, taskKills: 0, damageTaken: 3000 };
  const result = Idle._test.payOut(p, fight);
  assert.match(result.stopped, /and died/);
  assert.ok(Math.abs(result.elapsed - 0.5 * HOUR) < 60_000, "half an hour of sharks... of shrimps");
  // Three items are kept on death: with only two, nothing is lost.
  assert.equal(office(p).length, 0);
  assert.equal(p.getEquipment().getItems()[core.Equipment.WEAPON_SLOT ?? 3]?.getId(), BRONZE_SWORD);
});

test("with more than three items, the rest go to Death", (t) => {
  const p = player(t);
  for (const id of [1277, 1291, 1307, 1321, 1337]) p.getInventory().adds(id, 1); // five bronze weapons
  p.getBank(core.Bank.getTabForItem(p, SHRIMPS)).add(new core.Item(SHRIMPS, 30), true);
  const fight = { logoutAt: Date.now() - 4 * HOUR, span: HOUR, xp: { Strength: 3000 }, items: { [SHRIMPS]: -60 }, activity: "fighting", kills: 100, taskKills: 0, damageTaken: 3000 };
  const result = Idle._test.payOut(p, fight);
  assert.match(result.stopped, /Death has your gear/);
  assert.equal(office(p).length, 2);
  assert.equal(p.getInventory().getItems().filter((item) => item && item.getId() > 0).length, 3);
});

test("the hub menu's Reclaim items opens Death's retrieval window anywhere", (t) => {
  const p = player(t);
  const said = [];
  p.sendMessage = (text) => said.push(text);
  PM.emitCustomEvent("idleworld:reclaim", { player: p });
  assert.ok(said.some((line) => /nothing of yours/.test(line)), "nothing held: says so");
  PM.emitPlayerDeathDrops({ player: p, killer: null, location: p.getLocation(), items: [new core.Item(LOGS, 1)], untradeables: [], layout: { inventory: [], equipment: [] } });
  const opened = [];
  const sender = p.getPacketSender();
  const original = sender.sendSubInterface.bind(sender);
  sender.sendSubInterface = (...args) => { opened.push(args); return original(...args); };
  PM.emitCustomEvent("idleworld:reclaim", { player: p });
  assert.ok(opened.some((args) => args.includes(669)), `opened ${JSON.stringify(opened)}`);
});

const GRAARDOR = 2215;
const ATTACK_POTION_4 = 2428;
function boss() {
  const npc = core.NPC.create(GRAARDOR, new core.Location(2864, 5354, 2));
  npc.isRegistered = () => true;
  return npc;
}

test("drinkSlot drinks a dose and boosts", (t) => {
  const p = player(t);
  p.getInventory().adds(ATTACK_POTION_4, 1);
  const slot = p.getInventory().getItems().findIndex((item) => item?.getId?.() === ATTACK_POTION_4);
  assert.equal(require("../plugins/items/Potions.plugin").drinkSlot(p, slot), true);
  assert.equal(p.getInventory().getAmount(ATTACK_POTION_4), 0, "a dose went");
  assert.ok(p.getSkillManager().getCurrentLevel(core.Skill.ATTACK) > p.getSkillManager().getMaxLevel(core.Skill.ATTACK));
});

test("Graardor is a boss for the simulated fight; a chicken is not", () => {
  const BossFight = require("../plugins/idleworld/BossFight.IdleWorld");
  assert.equal(BossFight.isBoss(boss()), true);
  assert.equal(BossFight.isBoss(core.NPC.create(1173, new core.Location(3233, 3295, 0))), false);
});

test("a simulated boss fight: your hits pay XP, the boss's hits are real damage, prayer blocks them", (t) => {
  const BossFight = require("../plugins/idleworld/BossFight.IdleWorld");
  const p = player(t);
  for (const skill of [core.Skill.ATTACK, core.Skill.STRENGTH, core.Skill.DEFENCE]) {
    p.getSkillManager().setMaxLevel(skill, 99, true);
    p.getSkillManager().setCurrentLevel(skill, 99, true);
  }
  p.getEquipment().setItem(core.Equipment.WEAPON_SLOT ?? 3, new core.Item(4587, 1)); // dragon scimitar
  const fight = BossFight.start(p, boss());
  const queued = [];
  p.getCombat().getHitQueue().addPendingDamage = (hits) => queued.push(...hits);
  const xpBefore = p.getSkillManager().getTotalExp?.() ?? 0;
  for (let now = 0; now < 1000; now++) BossFight.tick(p, fight, now);
  assert.ok(fight.bossHp < fight.bossMax || fight.kills > 0, "the boss took damage");
  assert.ok((p.getSkillManager().getTotalExp?.() ?? 1) > xpBefore, "combat XP paid");
  assert.ok(queued.some((hit) => hit.getDamage() > 0), "the boss hits back for real (1 Prayer: no protection)");

  // With 99 Prayer the fight puts Protect from Melee up by itself.
  p.getSkillManager().setMaxLevel(core.Skill.PRAYER, 99, true);
  p.getSkillManager().setCurrentLevel(core.Skill.PRAYER, 99, true);
  queued.length = 0;
  const prayed = BossFight.start(p, boss());
  for (let now = 0; now < 60; now++) BossFight.tick(p, prayed, now);
  assert.equal(core.PrayerHandler.isActivated(p, core.PrayerHandler.PROTECT_FROM_MELEE), true, "auto protect from melee");
  assert.ok(queued.length > 0 && queued.every((hit) => hit.getDamage() === 0), "protect from melee blocks Graardor's melee");
});

test("killing a simulated boss counts the kill and brings it back a few ticks later", (t) => {
  const BossFight = require("../plugins/idleworld/BossFight.IdleWorld");
  const p = player(t);
  const fight = BossFight.start(p, boss());
  const Tokens = require("../plugins/rewards/rewards/Tokens.Rewards");
  BossFight.kill(p, fight, 10);
  assert.equal(fight.kills, 1);
  // A real kill: the boss's kill count (onNpcDeath, as any kill); the Idle World pays no tokens.
  assert.equal(Tokens.balance(p, "boss"), 0, "no boss tokens in the Idle World");
  assert.ok(Object.values(p.getAttribute("combat-achievements:kills") ?? {}).some((n) => Number(n) > 0), "kill count");
  assert.equal(fight.respawnAt, 18);
  assert.equal(BossFight.tick(p, fight, 12), null, "waits while it respawns");
  BossFight.tick(p, fight, 18);
  assert.equal(fight.respawnAt, null);
  assert.equal(fight.bossHp, fight.bossMax);
});

test("the sim boss never targets the autopilot player itself", (t) => {
  const p = player(t);
  const npc = boss();
  // Idling a boss needs it unlocked (its Boss trial won, or killed before trials).
  const which = { player: p, npcName: npc.getDefinition().getName(), boss: null };
  PM.emitCustomEvent("boss-mastery:against-npc", which);
  p.setAttribute("boss-trial:unlocked", [which.boss]);
  const event = { attacker: npc, target: p, allow: true };
  Autopilot._test.attackClicked?.({ player: p, npc, handled: false });
  Autopilot._test.canAttack(event);
  assert.equal(event.allow, false);
});

test("rocks never deplete in the Idle World", (t) => {
  const p = player(t);
  const event = { player: p, object: null, rock: "iron", handled: false };
  PM.emitCustomEvent("mining:deplete-rock", event);
  assert.equal(event.handled, true);
});

test("between kills the protection prayer goes off, and comes back when the boss does", (t) => {
  const BossFight = require("../plugins/idleworld/BossFight.IdleWorld");
  const p = player(t);
  p.getSkillManager().setMaxLevel(core.Skill.PRAYER, 99, true);
  p.getSkillManager().setCurrentLevel(core.Skill.PRAYER, 99, true);
  const fight = BossFight.start(p, boss());
  fight.nextPlayerHit = 99; // only the boss acts
  BossFight.tick(p, fight, 0);
  assert.equal(core.PrayerHandler.isActivated(p, core.PrayerHandler.PROTECT_FROM_MELEE), true);
  BossFight.kill(p, fight, 1);
  BossFight.tick(p, fight, 2);
  assert.equal(core.PrayerHandler.isActivated(p, core.PrayerHandler.PROTECT_FROM_MELEE), false, "off while it respawns");
  BossFight.tick(p, fight, 9);
  assert.equal(core.PrayerHandler.isActivated(p, core.PrayerHandler.PROTECT_FROM_MELEE), true, "back on");
});

test("offline kills roll their own drop table into the bank (not what was carried at logout)", (t) => {
  const p = player(t);
  const CHICKEN = 1173;
  p.setAttribute("autopilot:skip", [FEATHER]);
  p.getBank(0).add(new core.Item(379, 1000), true); // lobsters: a level 1 takes the odd peck
  // 120 an hour: under what the combat maths gives a level 1 against chickens (no faster pace is paid).
  const fight = { logoutAt: Date.now() - HOUR, span: 10 * 60_000, xp: { Strength: 500 }, items: {}, activity: "fighting", kills: 20, taskKills: 0, damageTaken: 0, killed: { [CHICKEN]: 20 } };
  const result = Idle._test.payOut(p, fight);
  assert.ok(result.kills >= 100, `kills ${result.kills}`);
  assert.equal(inBank(p, BONES), result.kills, "every chicken drops bones");
  assert.equal(inBank(p, FEATHER), 0, "skipped on the ::loot list");
  assert.equal(result.made.get(BONES), result.kills);
});

test("a simulated boss fight counts the relics (talents are gone here): more damage, faster attacks, less damage taken", (t) => {
  const BossFight = require("../plugins/idleworld/BossFight.IdleWorld");
  const run = (talents) => {
    const p = player(t);
    for (const skill of [core.Skill.ATTACK, core.Skill.STRENGTH, core.Skill.DEFENCE]) {
      p.getSkillManager().setMaxLevel(skill, 99, true);
      p.getSkillManager().setCurrentLevel(skill, 99, true);
    }
    p.getEquipment().setItem(core.Equipment.WEAPON_SLOT ?? 3, new core.Item(4587, 1));
    if (talents) p.setAttribute("relics:owned", talents);
    const fight = BossFight.start(p, boss());
    let taken = 0;
    p.getCombat().getHitQueue().addPendingDamage = (hits) => { for (const hit of hits) taken += hit.getDamage(); };
    p.getHitpoints = () => 99;
    let dealt = 0;
    for (let now = 0; now < 3000; now++) {
      const hp = fight.bossHp;
      BossFight.tick(p, fight, now);
      if (fight.bossHp < hp) dealt += hp - fight.bossHp;
      else if (fight.respawnAt === now + 8) dealt += hp; // the killing hit
    }
    return { dealt, taken, kills: fight.kills };
  };
  const plain = run(null);
  const strong = run(["Brawler's Resolve I", "Konar's Blessing", "Giant Slayer", "Soul Stealer", "Xeric's Resilience"]);
  assert.ok(strong.dealt > plain.dealt * 1.5, `damage ${strong.dealt} vs ${plain.dealt}`);
  assert.ok(strong.kills >= plain.kills, `kills ${strong.kills} vs ${plain.kills}`);
});

test("the Welcome back recap keeps monsters off you while it's open, and 10 seconds after", (t) => {
  const Recap = require("../plugins/idle/Recap.Idle");
  const p = player(t);
  const npc = core.NPC.create(1173, new core.Location(3233, 3296, 0));
  const attack = (target) => { const event = { attacker: npc, target, allow: null }; Recap.holdAttacks(event); return event.allow; };
  assert.equal(attack(p), null, "no recap: attacks go ahead");
  Recap.show(p, Recap.toData({ away: 3_600_000, elapsed: 3_600_000, effective: 3_600_000, activity: "fighting", levels: [] }));
  assert.equal(attack(p), false, "recap open: refused");
  const realNow = Date.now;
  t.after(() => { Date.now = realNow; });
  p.getPacketSender().sendInterfaceRemoval();
  assert.equal(attack(p), false, "just closed: still refused");
  const closedAt = realNow();
  Date.now = () => closedAt + 11_000;
  assert.equal(attack(p), null, "10 seconds later: attacks go ahead");
  // A window the game wrongly thinks is still open: never more than a minute.
  Date.now = realNow;
  Recap.show(p, Recap.toData({ away: 3_600_000, elapsed: 3_600_000, effective: 3_600_000, activity: "fighting", levels: [] }));
  const openedAt = realNow();
  Date.now = () => openedAt + 61_000;
  assert.equal(attack(p), null, "a minute after opening: attacks go ahead even if it looks open");
  // Attacking something yourself ends it at once.
  Date.now = realNow;
  Recap.show(p, Recap.toData({ away: 3_600_000, elapsed: 3_600_000, effective: 3_600_000, activity: "fighting", levels: [] }));
  assert.equal(attack(p), false);
  const realCombat = p.getCombat.bind(p);
  p.getCombat = () => ({ ...realCombat(), getTarget: () => npc });
  assert.equal(attack(p), null, "fighting: no shield");
  p.getCombat = realCombat;
  p.getPacketSender().sendInterfaceRemoval();
  // The inbox reopened later is not a shield.
  Recap.show(p, Recap.toData({ away: 1, elapsed: 1, effective: 1, activity: "fighting", levels: [] }), { inbox: true });
  assert.equal(attack(p), null, "inbox: no shield");
});

test("a run keeps its Slayer XP although it drops once a kill, not every hit", () => {
  const { trainedXp } = Idle._test;
  const session = { xp: new Map([["Attack", 4000], ["Hitpoints", 1300], ["Slayer", 300]]), drops: new Map([["Attack", 100], ["Hitpoints", 100], ["Slayer", 10]]) };
  assert.deepEqual(trainedXp(session).map(([name]) => name).sort(), ["Attack", "Hitpoints", "Slayer"]);
});

test("gathering while away pays the resource's own rate for the level and tool, and levels as it goes", (t) => {
  const GatherAway = require("../plugins/idleworld/GatherAway.IdleWorld");
  const p = player(t);
  p.getInventory().adds(303, 1); // small fishing net
  const shrimpSpot = { kind: "spot", npcId: 1530, clickType: 1 };
  const setLevel = (skill, level) => {
    const xp = SkillManager.getExperienceForLevel(level);
    p.getSkillManager().setCurrentLevel(skill, level, false).setMaxLevels(skill, level, false).setExperience(skill, xp);
  };
  setLevel(core.Skill.FISHING, 1);
  const low = GatherAway.perHour(p, shrimpSpot, true);
  assert.equal(low.skill, "Fishing");
  const shrimps = (rate) => rate.items.find(([id]) => id === 317)?.[1] ?? 0;
  // OSRS: 49/256 per 6-tick roll at level 1 is 191 an hour (Wiki success chart, low 48).
  assert.ok(Math.abs(shrimps(low) - 191) < 12, `level 1 shrimp ${shrimps(low)}`);
  assert.ok(Math.abs(low.xp - shrimps(low) * 10) < 1, "10 XP a shrimp");
  setLevel(core.Skill.FISHING, 90);
  const high = GatherAway.perHour(p, shrimpSpot, true);
  // At 90 the same spot also lands anchovies (level 15), still shrimp-tier XP: never a lobster's.
  const caught = high.items.reduce((sum, [, amount]) => sum + amount, 0);
  assert.ok(caught > 800 && caught < 1000, `level 90 small net ${caught}`);
  assert.ok(high.xp / caught < 40, "small-net fish XP, whatever the level");
  // Outside the AFK zone the bank trips come off it.
  assert.ok(GatherAway.perHour(p, shrimpSpot, false).xp < high.xp);
  // No net: nothing to pay by.
  p.getInventory().delete(303, 1);
  assert.equal(GatherAway.perHour(p, shrimpSpot, true), null);

  // The payout: three hours from level 1, levelling up as it goes, the fish in the bank.
  p.getInventory().adds(303, 1);
  setLevel(core.Skill.FISHING, 1);
  const task = { id: "g", logoutAt: Date.now() - 3 * HOUR, span: HOUR, xp: { Fishing: low.xp }, items: {}, activity: "fishing",
    kills: 0, taskKills: 0, gather: { target: shrimpSpot, toBank: true, skill: "Fishing" } };
  const result = Idle._test.payOut(p, task, 3 * HOUR);
  const [, gained, before, after] = result.levels[0];
  assert.equal(before, 1);
  assert.ok(after > 20, `levels gained while away: ${after}`);
  assert.ok(gained > 3 * low.xp, "faster as the level went up");
  assert.ok(inBank(p, 317) > 3 * 150, "the shrimp went to the bank");
});

test("thieving, cooking, agility and hunter while away pay by the level you have", (t) => {
  const GatherAway = require("../plugins/idleworld/GatherAway.IdleWorld");
  const p = player(t);
  const setLevel = (skill, level) => {
    p.getSkillManager().setCurrentLevel(skill, level, false).setMaxLevels(skill, level, false)
      .setExperience(skill, SkillManager.getExperienceForLevel(level));
  };
  const at = (rate, id) => rate.items.find(([item]) => item === id)?.[1] ?? 0;

  // Pickpocketing a man: more successes (and fewer stuns) at a higher level; coins, not pouches.
  const man = { kind: "spot", npcId: 3106, clickType: 3 };
  p.getInventory().adds(SHRIMPS, 20);
  setLevel(core.Skill.THIEVING, 1);
  const low = GatherAway.perHour(p, man, true);
  setLevel(core.Skill.THIEVING, 60);
  const high = GatherAway.perHour(p, man, true);
  assert.equal(low.skill, "Thieving");
  assert.ok(high.xp > low.xp * 1.2, `thieving ${low.xp} -> ${high.xp}`);
  assert.ok(at(high, 995) > 0, "coins");
  assert.equal(at(high, 22521), 0, "no coin pouches");
  assert.equal(low.bait[0], SHRIMPS, "stuns cost food");
  assert.ok(low.baitUsed > high.baitUsed);

  // Cooking shrimps on a range: fewer burnt as the level goes up, one raw used a cook.
  const RAW_SHRIMPS = 317;
  const range = { kind: "cook", raw: RAW_SHRIMPS, objectId: 114, cooker: "range", location: { x: 3211, y: 3215, z: 0 } };
  setLevel(core.Skill.COOKING, 1);
  const raw1 = GatherAway.perHour(p, range, false);
  setLevel(core.Skill.COOKING, 40);
  const raw40 = GatherAway.perHour(p, range, false);
  assert.equal(raw1.skill, "Cooking");
  assert.ok(at(raw1, 7954) > at(raw40, 7954), "burnt shrimp fall with level");
  assert.ok(Math.abs(raw1.baitUsed - (at(raw1, 315) + at(raw1, 7954))) < 1, "a raw shrimp per cook");
  assert.ok(raw40.baitUsed > 1000 && raw40.baitUsed < 1500, `cooks an hour ${raw40.baitUsed}`);

  // The AFK zone track: its own lap time, XP by the level you have.
  const track = { kind: "course", objectId: 23145, location: { x: 4441, y: 5026, z: 0 } };
  setLevel(core.Skill.AGILITY, 1);
  const lap1 = GatherAway.perHour(p, track, true);
  setLevel(core.Skill.AGILITY, 50);
  const lap50 = GatherAway.perHour(p, track, true);
  assert.equal(lap1.skill, "Agility");
  assert.ok(lap50.xp > lap1.xp * 3, `agility ${lap1.xp} -> ${lap50.xp}`);

  // Bird snares: a fixed attempt pace per trap, the catch chance and the trap count by level.
  const birds = { kind: "hunt", trapKind: "bird", creatureNpc: 5549 };
  p.getInventory().adds(10006, 5);
  setLevel(core.Skill.HUNTER, 1);
  const hunt1 = GatherAway.perHour(p, birds, true);
  setLevel(core.Skill.HUNTER, 60);
  const hunt60 = GatherAway.perHour(p, birds, true);
  assert.equal(hunt1.skill, "Hunter");
  assert.ok(hunt60.xp > hunt1.xp * 1.5, `hunter ${hunt1.xp} -> ${hunt60.xp} (more traps, more catches)`);

  // Chinchompas at the standard speed: red ones pay in the same range as grey ones, whatever the spot.
  const Traps = require("../plugins/skills/hunter/Traps.Hunter");
  const grey = core.NpcIdentifiers.CHINCHOMPA;
  const red = core.NpcIdentifiers.CARNIVOROUS_CHINCHOMPA;
  p.getInventory().adds(10008, 5);
  setLevel(core.Skill.HUNTER, 80);
  const box = (npc, measured) => GatherAway.perHour(p, { kind: "hunt", trapKind: "box", creatureNpc: npc, ...(measured ? { ticksPerResult: measured } : {}) }, true);
  const greyRate = box(grey), redRate = box(red);
  assert.ok(greyRate && redRate, "both chinchompas pay");
  assert.ok(redRate.xp > greyRate.xp, `red ${redRate.xp} vs grey ${greyRate.xp} XP an hour`);
  assert.ok(redRate.xp > 100_000 && redRate.xp < 300_000, `red chinchompas at 80: ${Math.round(redRate.xp)} XP an hour, OSRS-like`);
  assert.ok(Traps.huntStats, "huntStats exported");
  // A near-zero pace measured while playing (a target saved with it) pays the same as any other.
  const zero = box(red, 0.001), slow = box(red, 500);
  assert.equal(zero.xp, redRate.xp, "a near-zero measured pace changes nothing");
  assert.equal(slow.xp, redRate.xp, "nor does a slow one");
  assert.deepEqual(zero.items, redRate.items);
  assert.deepEqual(zero.capped, []);
});

test("pickpocketing while away with no food stops at once; with food it eats it", (t) => {
  const p = player(t);
  p.getSkillManager().setCurrentLevel(core.Skill.THIEVING, 1, false).setMaxLevels(core.Skill.THIEVING, 1, false);
  const target = { kind: "spot", npcId: 3106, clickType: 3 };
  const task = () => ({ id: "t", logoutAt: Date.now() - 3 * HOUR, span: HOUR, xp: { Thieving: 1 }, items: {}, activity: "thieving",
    kills: 0, taskKills: 0, gather: { target, toBank: true, skill: "Thieving" } });
  const hungry = Idle._test.payOut(p, task(), 3 * HOUR);
  assert.match(String(hungry.stopped), /no food/);
  p.getBank(core.Bank.getTabForItem(p, SHRIMPS)).add(new core.Item(SHRIMPS, 1000), true);
  const fed = Idle._test.payOut(p, task(), 3 * HOUR);
  assert.equal(fed.stopped, null);
  assert.ok(inBank(p, SHRIMPS) < 1000 && inBank(p, SHRIMPS) > 500, `ate shrimps: ${inBank(p, SHRIMPS)} left`);
  assert.ok(inBank(p, 995) > 1000, "coins in the bank");
  assert.ok(fed.levels[0][3] > 10, "levelled");
});

test("Idle at a boss behind a door: the run starts once the teleport's own door click is done, and isn't stopped by it", (t) => {
  const Teleports = require("../plugins/interface/TeleportInterface.plugin");
  const { TaskManager } = require("../dist/game/task/TaskManager");
  const entry = Teleports._test.Destinations.DESTINATIONS.find((destination) => destination.kc === "General Graardor");
  const p = player(t);
  const npc = boss();
  const landing = Teleports._test.Destinations.location(entry.tile);
  p.setLocation(landing);
  p.setAttribute("boss-trial:unlocked", ["General Graardor"]);
  // Graardor is seen from outside his door; the walk to it takes three ticks.
  const near = core.World.getNpcsNear;
  t.mock.method(core.World, "getNpcsNear", (at, ...rest) => (at.getDistance(landing) < 64 ? [npc] : near.call(core.World, at, ...rest)));
  const door = { getId: () => entry.enter.id, getLocation: () => Teleports._test.Destinations.location([entry.enter.x, entry.enter.y, entry.enter.z]), getDefinition: () => core.ObjectDefinition.forId(entry.enter.id) };
  const mapObject = core.MapObjects.get;
  t.mock.method(core.MapObjects, "get", (id, ...rest) => (id === entry.enter.id ? door : mapObject.call(core.MapObjects, id, ...rest)));
  let arrive = null;
  t.mock.method(p.getMovementQueue(), "walkToObject", (_object, { execute }) => { arrive = { in: 3, execute }; });
  const clicks = [];
  const { runs, seeking, fightBoss, process: autopilotTick } = Autopilot._test;
  const request = { player: p, npcId: GRAARDOR, started: false };
  fightBoss(request);
  assert.equal(request.started, true);
  Teleports._test.enterOnArrival(p, entry.enter, landing);
  let startedAt = null;
  for (let i = 0; i < 40; i++) {
    TaskManager.process();
    if (arrive && --arrive.in === 0) { clicks.push(i); arrive.execute(); }
    autopilotTick({ player: p });
    if (startedAt === null && runs.has(p)) startedAt = i;
    if (!clicks.length) assert.ok(!runs.has(p), "waits outside the door");
  }
  assert.equal(clicks.length, 1, "the door was used once");
  assert.ok(startedAt > clicks[0], `started at ${startedAt}, after the door at ${clicks[0]}`);
  assert.equal(seeking.has(p), false);
  assert.equal(runs.get(p)?.kind, "boss", "still fighting him");
});

test("a boss entrance is used by the option a player sees before private rooms and quick options are unlocked", () => {
  const { optionIndex } = require("../plugins/interface/TeleportInterface.plugin")._test;
  assert.equal(optionIndex(["Open", null, "Peek"], "Open (normal)"), 0, "the God Wars doors");
  assert.equal(optionIndex(["Open (private)", "Open (normal)", "Peek"], "Open (normal)"), 1, "unlocked: still the normal room");
  assert.equal(optionIndex(["Pass", null, "Peek"], "Pass (normal)"), 0, "Nex");
  assert.equal(optionIndex(["Board"], "Quick-Board"), 0, "Zulrah's boat");
  assert.equal(optionIndex([null, "Unlock"], "Go-through"), -1, "a locked gate stays locked");
});
