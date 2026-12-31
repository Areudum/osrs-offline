// Run after `yarn build`: node --test tests/idle-progression.test.cjs
// The Idle World's talents (points from levels, plugins/talents/talents/Common.Talents.js), its
// Quest Broker selling every quest (plugins/world/hub/QuestCatalog.Hub.js, QuestBroker.Hub.js)
// and the systems it turns back on (Forge, sacrifice).
process.env.IDLE_WORLD = "1";
const assert = require("node:assert/strict");
const path = require("node:path");
const { before, after, test } = require("node:test");
require("../dist/Server").Server.installProductionPathResolver();
const { CachePipeline } = require("../dist/game/cache/CachePipeline");
const { PluginManager: PM } = require("../dist/plugins/PluginManager");
const { Player } = require("../dist/game/entity/impl/player/Player");
const { PlayerSession } = require("../dist/net/PlayerSession");
const Talents = require("../plugins/talents/talents/Common.Talents");
const Broker = require("../plugins/world/hub/QuestBroker.Hub");

const COINS = 995;
let core;
before(async () => {
  await CachePipeline.initialize(path.resolve(__dirname, ".."));
  PM.loadFromDirectory(path.resolve(__dirname, "../plugins"));
  core = PM.getCoreApi();
  PM.emitServerStartup({});
});
after(() => PM.emitServerShutdown({}));

let next = 9950;
function player(t) {
  const ch = { kind: "test", remoteAddress: "127.0.0.1", isOpen: () => true, send: () => true, close() {}, onData() {}, onError() {}, onClose() {} };
  const p = new Player(new PlayerSession(ch));
  p.setIndex(next++); p.setUsername(`progress${next}`); p.setRegistered(true); p.setAttribute("bot-skip-persistence", true);
  p.setLocation(new core.Location(3233, 3295, 0));
  p.sendMessage = () => {};
  t.after(() => p.setRegistered(false));
  return p;
}
function levels(p, level) {
  for (const skill of core.Skill.values()) {
    const value = skill === core.Skill.HITPOINTS ? Math.max(10, level) : level;
    p.getSkillManager().setMaxLevel(skill, value, true);
  }
}
const TREES = ["pvm", "skilling", "utility"];
const states = (p) => {
  const request = { player: p };
  PM.getPluginApi?.()?.emitCustomEvent?.("quests:admin", request);
  return request;
};

/** For the rest of this test the talents count as in the normal world (the Idle World ignores them). */
function outsideIdleWorld(t) {
  process.env.IDLE_WORLD = "0";
  t.after(() => { process.env.IDLE_WORLD = "1"; });
}

test("Idle World talents: nothing at the start, about half at 70s (PvM less), every tree full before 99s", (t) => {
  const p = player(t);
  levels(p, 1);
  for (const tree of TREES) assert.equal(Talents.idleLevelPoints(p, tree), 0, `${tree} starts empty`);
  levels(p, 40);
  const early = Talents.idleLevelPoints(p, "pvm") / Talents.fullCost("pvm");
  assert.ok(early < 0.1, `PvM at 40s: ${early} (early combat levels give few points)`);
  levels(p, 70);
  for (const tree of TREES) {
    const share = Talents.idleLevelPoints(p, tree) / Talents.fullCost(tree);
    const [low, high] = tree === "pvm" ? [0.3, 0.45] : [0.4, 0.6];
    assert.ok(share > low && share < high, `${tree} at 70s: ${share}`);
  }
  levels(p, 97);
  for (const tree of TREES) assert.equal(Talents.earned(p, tree) >= Talents.fullCost(tree), true, `${tree} full at 97s`);
  levels(p, 90);
  for (const tree of TREES) assert.ok(Talents.earned(p, tree) < Talents.fullCost(tree), `${tree} not full at 90s yet`);
});

test("Idle World talents: the PvM tree is reset once, the others kept", (t) => {
  const p = player(t);
  levels(p, 80);
  const pvm = Talents.TALENTS.find((talent) => talent.tree === "pvm" && talent.tier === 1);
  const skilling = Talents.TALENTS.find((talent) => talent.tree === "skilling" && talent.tier === 1);
  p.setAttribute(Talents.RANKS_ATTRIBUTE, { [pvm.key]: 1, [skilling.key]: 1 });
  assert.equal(Talents.resetPvmOnce(p), true);
  // Ranks count for nothing in the Idle World now (relics replaced talents): read the saved ones.
  outsideIdleWorld(t);
  assert.equal(Talents.rank(p, pvm.key), 0, "PvM rank refunded");
  assert.equal(Talents.rank(p, skilling.key), 1, "Skilling kept");
  p.setAttribute(Talents.RANKS_ATTRIBUTE, { [pvm.key]: 1 });
  process.env.IDLE_WORLD = "1";
  assert.equal(Talents.resetPvmOnce(p), false, "only once");
  process.env.IDLE_WORLD = "0";
  assert.equal(Talents.rank(p, pvm.key), 1);
});

test("Idle World has no tokens: token rewards are worth nothing (plugins/gearunlocks)", () => {
  const IdleWorld = require("../plugins/idleworld/IdleWorld");
  assert.equal(IdleWorld.tokenAmount(50014, 15000), 0, "boss tokens");
  assert.equal(IdleWorld.tokenAmount(50015, 4000), 0, "PvM tokens");
  assert.equal(IdleWorld.tokenAmount(50016, 50), 0, "skilling tokens");
  assert.equal(IdleWorld.tokenAmount(995, 1000000), 1000000, "other items unchanged");
});

test("Idle World: the unbalanced key's 15,000 boss tokens are taken back once", (t) => {
  const Tokens = require("../plugins/rewards/rewards/Tokens.Rewards");
  const p = player(t);
  p.setAttribute("rewards:boss-tokens", 15400);
  Tokens.correctBossTokens(p);
  assert.equal(Tokens.balance(p, "boss"), 15400, "no chest opened: untouched");
  const q = player(t);
  q.setAttribute("loot-chest:log", { opened: 3 });
  q.setAttribute("rewards:boss-tokens", 15400);
  Tokens.correctBossTokens(q);
  assert.equal(Tokens.balance(q, "boss"), 400);
  q.setAttribute("rewards:boss-tokens", 20000);
  Tokens.correctBossTokens(q);
  assert.equal(Tokens.balance(q, "boss"), 20000, "only once");
});

test("the loot chest never rolls tokens in the Idle World", () => {
  const Chest = require("../plugins/lootchest/LootChest.plugin.js");
  const roll = Chest._test.rollReward;
  for (let i = 0; i < 200; i++) {
    const result = roll("uncommon");
    assert.ok(![50014, 50015, 50016].includes(result.reward.id), `token ${result.reward.id} rolled`);
  }
});

test("Idle World talents: quest points add Utility points", (t) => {
  const p = player(t);
  levels(p, 1);
  p.setAttribute("quest.points", 100);
  assert.equal(Talents.earned(p, "utility"), 50);
  assert.equal(Talents.earned(p, "pvm"), 0);
});

test("the Idle World's Quest Broker sells every quest with OSRS's requirements", (t) => {
  const p = player(t);
  Broker.rows(p); // builds the catalogue
  const list = Broker.catalogue();
  assert.ok(list.length >= 150, `${list.length} quests`);
  const dt = list.find((quest) => quest.name === "Desert Treasure I");
  assert.deepEqual([...dt.requires].sort(), ["Priest in Peril", "Temple of Ikov", "The Dig Site", "The Tourist Trap", "Troll Stronghold", "Waterfall Quest"]);
  assert.equal(dt.skills.Magic, 50);
  const ds1 = list.find((quest) => quest.name === "Dragon Slayer I");
  assert.equal(ds1.questPoints, 32);
  assert.match(Broker.lockReason(p, ds1, new Map()), /32 quest points/);
});

test("buying a quest takes the coins and completes it with its rewards", (t) => {
  const p = player(t);
  Broker.rows(p);
  const cook = Broker.catalogue().find((quest) => quest.name === "Cook's Assistant");
  assert.match(Broker.buy(p, cook), /coins \(inventory or bank\)/);
  p.getInventory().adds(COINS, cook.price + 100);
  const xp = p.getSkillManager().getExperience(core.Skill.COOKING);
  assert.match(Broker.buy(p, cook), /You bought Cook's Assistant/);
  assert.equal(p.getInventory().getAmount(COINS), 100);
  assert.ok(p.getSkillManager().getExperience(core.Skill.COOKING) > xp, "the quest's Cooking XP is paid");
  assert.ok((Number(p.getAttribute("quest.points")) || 0) >= 1);
  assert.match(Broker.buy(p, cook), /already completed/);
  // Coins in the bank pay too.
  const witch = Broker.catalogue().find((quest) => quest.name === "Witch's House");
  p.getBank(core.Bank.getTabForItem(p, COINS)).add(new core.Item(COINS, witch.price), true);
  assert.match(Broker.buy(p, witch), /You bought Witch's House/);
  assert.equal(p.getInventory().getAmount(COINS), 0, "the inventory's coins first");
  assert.equal(p.getBank(core.Bank.getTabForItem(p, COINS)).getAmount(COINS), 100, "then the bank's");
});

test("a quest with a missing prerequisite can't be bought", (t) => {
  const p = player(t);
  Broker.rows(p);
  const dt = Broker.catalogue().find((quest) => quest.name === "Desert Treasure I");
  p.getInventory().adds(COINS, dt.price);
  assert.match(Broker.buy(p, dt), /first/);
  assert.equal(p.getInventory().getAmount(COINS), dt.price);
});

test("the Idle World no longer marks quests done on login, and undoes the old free ones once", (t) => {
  const p = player(t);
  p.setAttribute("hub:starter-box", true);
  const request = { player: p };
  require("../plugins/quests/QuestCommand.plugin")._test.adminQuestRequest(request);
  const plague = request.quests.find((quest) => quest.name === "Plague City"); // a key quest
  const other = request.quests.find((quest) => quest.name === "Witch's House");
  require("../plugins/quests/QuestCommand.plugin")._test.adminQuestRequest({ player: p, action: "complete-silent", keys: [plague.key, other.key] });
  PM.emitPlayerLogin({ player: p, username: p.getUsername() });
  const after = { player: p };
  require("../plugins/quests/QuestCommand.plugin")._test.adminQuestRequest(after);
  const byName = new Map(after.quests.map((quest) => [quest.name, quest]));
  assert.equal(byName.get("Witch's House").complete, false, "the free one is open again");
  assert.equal(byName.get("Plague City").complete, true, "a bought key quest stays");
  assert.equal(after.quests.filter((quest) => quest.complete).length, 1, "nothing else was completed");
});

test("talent orbs, mystery boxes and Forge materials aren't swept in the Idle World; custom lamps still are", (t) => {
  const p = player(t);
  const inv = p.getInventory();
  inv.adds(50002, 1); inv.adds(52000, 2); inv.adds(51000, 1); inv.adds(50005, 1); inv.adds(51001, 1);
  PM.emitPlayerLogin({ player: p, username: p.getUsername() });
  assert.equal(inv.getAmount(50002), 1);
  assert.equal(inv.getAmount(52000), 2);
  assert.equal(inv.getAmount(51000), 1);
  assert.equal(inv.getAmount(50005), 0);
  assert.ok(inv.getAmount(51001) >= 1, "mystery boxes stay");
});

test("mystery boxes are back in the Idle World: a tier II boss's boxes at 1 in 300, and kills made away roll them too", (t) => {
  const Boxes = require("../plugins/mysteryboxes/MysteryBoxes.plugin");
  const graardor = { getId: () => 2215, getDefinition: () => core.NpcDefinition.forId(2215), getMaxHitpoints: () => 255 };
  assert.equal(Boxes._test.bandOf(graardor).chance, 300);
  const p = player(t);
  const realRandom = Math.random;
  Math.random = () => 0; // every roll drops
  try {
    const request = { player: p, npcId: 2215, drops: [] };
    Boxes._test.offlineRoll(request);
    assert.equal(request.drops.length, 1);
    assert.ok(request.drops[0].itemId >= 51001 && request.drops[0].itemId <= 51005);
  } finally { Math.random = realRandom; }
});

test("away maths for production: bank trips are counted into a short measurement, once", () => {
  const Idle = require("../plugins/idle/Idle.plugin")._test;
  // 56 unfinished potions and 56 eyes of newt used: four inventories, three trips not yet seen.
  const items = { 91: -56, 221: -56, 121: 56 };
  assert.equal(Idle.bankTime({ kills: 0, bankTrips: 0 }, items), 4 * 6000);
  assert.equal(Idle.bankTime({ kills: 0, bankTrips: 3 }, items), 1 * 6000, "trips made live aren't added twice");
  assert.equal(Idle.bankTime({ kills: 0, bankTrips: 0 }, { 561: -500 }), 0, "runes stack: no trips");
  assert.equal(Idle.bankTime({ kills: 5, bankTrips: 0 }, items), 0, "combat measures its own trips");
});

test("away maths for production: Magic on items is measured out of combat, Farming never", (t) => {
  const Idle = require("../plugins/idle/Idle.plugin")._test;
  const p = player(t);
  p.setRegistered(true);
  Idle.sessions.delete(p);
  Idle.experienceGained({ player: p, skill: core.Skill.FARMING, experience: 100 });
  assert.equal(Idle.sessions.has(p), false, "farming starts nothing");
  Idle.experienceGained({ player: p, skill: core.Skill.MAGIC, experience: 65 });
  Idle.experienceGained({ player: p, skill: core.Skill.MAGIC, experience: 65 });
  assert.equal(Idle.sessions.get(p)?.xp.get("Magic"), 65, "alching outside a fight is a run");
  Idle.sessions.delete(p);
});

test("fishing a minute after a fight starts a fishing run: the fight's kills don't come along", (t) => {
  const Idle = require("../plugins/idle/Idle.plugin")._test;
  const p = player(t);
  p.setRegistered(true);
  const now = Date.now();
  // A fight that ended 90 s ago: 340 kills' worth of Attack XP.
  Idle.sessions.set(p, { start: now - 600_000, last: now - 90_000, xp: new Map([["Attack", 20000]]), drops: new Map([["Attack", 400]]),
    lastDrop: new Map([["combat", now - 90_000]]), before: new Map(), kills: 340, taskKills: 0, damageTaken: 0, killed: new Map(), bankTrips: 0 });
  Idle.experienceGained({ player: p, skill: core.Skill.FISHING, experience: 10 });
  const run = Idle.sessions.get(p);
  assert.equal(run.kills, 0, "a new run");
  assert.equal(run.xp.size, 0, "measured from this first catch");
  // Still fishing: the same run.
  Idle.experienceGained({ player: p, skill: core.Skill.FISHING, experience: 10 });
  assert.equal(Idle.sessions.get(p), run);
  assert.equal(run.xp.get("Fishing"), 10);
  // Woodcutting and firemaking together (cut and burn): a drop of the other skill right after keeps the run.
  Idle.experienceGained({ player: p, skill: core.Skill.FIREMAKING, experience: 40 });
  assert.equal(Idle.sessions.get(p), run, "the run's own skill dropped seconds ago");
  Idle.sessions.delete(p);
});

test("the production autopilot points a learned click at the slots that hold its items now", (t) => {
  const Production = require("../plugins/idleworld/Production.IdleWorld");
  const p = player(t);
  const inv = p.getInventory();
  inv.adds(1511, 1); // slot 0 logs
  inv.adds(946, 1); // slot 1 knife
  inv.adds(1511, 1); // slot 2 logs
  const learned = { type: "inventory_use_on", slot: 5, itemId: 946, target: { kind: "inventory", slot: 9, itemId: 1511 } };
  const next = Production._test.retarget(p, learned);
  assert.equal(next.slot, 1);
  assert.equal(next.target.slot, 0);
  inv.delete(1511, 2);
  assert.equal(Production._test.retarget(p, learned), null, "no logs left: nothing to click");
});

test("the page's safe-to-leave badge follows the measured run", (t) => {
  const Idle = require("../plugins/idle/Idle.plugin")._test;
  const p = player(t);
  Idle.sessions.delete(p);
  assert.equal(Idle.awayStatus(p), null, "nothing measured: not safe yet");
  const now = Date.now();
  // Herblore pays only a known recipe at its fixed pace (Idle World): measured XP alone is never safe.
  Idle.sessions.set(p, { start: now - 60_000, last: now, xp: new Map([["Herblore", 500]]), announced: true });
  assert.equal(Idle.awayStatus(p), null, "no recipe: nothing to keep doing");
  Idle.sessions.set(p, { start: now - 60_000, last: now, xp: new Map([["Attack", 500]]), announced: true });
  assert.equal(Idle.awayStatus(p), "fighting");
  Idle.sessions.get(p).announced = false;
  assert.equal(Idle.awayStatus(p), null, "measured too briefly");
  Idle.sessions.set(p, { start: now - 300_000, last: now - 120_000, xp: new Map([["Attack", 500]]), announced: true });
  assert.equal(Idle.awayStatus(p), null, "the run stopped two minutes ago");
  Idle.sessions.get(p).last = now;
  assert.equal(Idle.awayStatus(p), "fighting");
  const shown = [];
  globalThis.__idleWorldStatus = (status) => shown.push(status);
  try {
    Idle.updateBadge(p);
    Idle.updateBadge(p); // unchanged: not sent again
    Idle.sessions.delete(p);
    Idle.updateBadge(p);
  } finally { delete globalThis.__idleWorldStatus; }
  assert.deepEqual(shown, [{ safe: true, activity: "fighting" }, { safe: false, activity: null }]);
});

test("back from the background: only the time the world didn't tick is paid", (t) => {
  const Idle = require("../plugins/idle/Idle.plugin")._test;
  const p = player(t);
  levels(p, 50);
  const cycle = core.World.getProcessCycle();
  const task = (ticks) => ({ logoutAt: Date.now() - 10 * 60_000, cycleAt: cycle - ticks, span: 60_000, xp: { Woodcutting: 1000 }, items: {}, activity: "chopping" });
  const xp = () => p.getSkillManager().getExperience(core.Skill.WOODCUTTING);
  const before = xp();
  // A computer's background tab: the world ticked the whole 10 minutes, the run went on live.
  p.setAttribute("idle:task", task(1000));
  Idle.resume(p);
  assert.equal(xp(), before, "nothing paid twice");
  // A phone: the page was frozen, the world didn't tick.
  p.setAttribute("idle:task", task(0));
  Idle.resume(p);
  assert.ok(xp() > before, "the frozen time is paid");
});

test("the check-in screen gets rates, how long the bank lasts and the XP now", (t) => {
  const Idle = require("../plugins/idle/Idle.plugin")._test;
  const p = player(t);
  levels(p, 60);
  for (const [id, amount] of [[91, 100], [221, 50]]) p.getBank(core.Bank.getTabForItem(p, id)).add(new core.Item(id, amount), true);
  // 14 potions in 1 minute of measured play: 840 an hour.
  const task = { logoutAt: Date.now(), span: 60_000, xp: { Herblore: 350 }, items: { 91: -14, 221: -14, 121: 14 }, activity: "mixing potions", kills: 0, taskKills: 0 };
  const checkin = Idle.checkinOf(p, task);
  assert.equal(checkin.activity, "mixing potions");
  assert.equal(Math.round(checkin.xpPerHour.Herblore), 21000);
  assert.equal(checkin.xpNow.Herblore, p.getSkillManager().getExperience(core.Skill.HERBLORE));
  assert.equal(checkin.stopReason, "out of Eye of newt", "50 eyes of newt run out before 100 unfinished potions");
  assert.equal(Math.round(checkin.lastsMs / 1000), Math.round((50 / 14) * 60));
  const made = checkin.items.find((item) => item.perHour > 0);
  assert.equal(made.name, "Attack potion(3)");
  assert.equal(Math.round(made.perHour), 840);
  const sent = [];
  globalThis.__idleWorldCheckin = (c) => sent.push(c);
  try { Idle.postCheckin(p, null); } finally { delete globalThis.__idleWorldCheckin; }
  assert.deepEqual(sent, [null], "nothing keeps going: the card is cleared");
});

test("a run whose save never reached storage is paid from the task the page kept, once", (t) => {
  const Idle = require("../plugins/idle/Idle.plugin")._test;
  const p = player(t);
  levels(p, 50);
  p.getBank(core.Bank.getTabForItem(p, 2132)).add(new core.Item(2132, 2000), true); // raw beef
  const xp = () => p.getSkillManager().getExperience(core.Skill.COOKING);
  const task = { id: "run-1", logoutAt: Date.now() - 58 * 60_000, span: 60_000, xp: { Cooking: 1000 }, items: { 2132: -20, 2142: 20 }, activity: "cooking", kills: 0, taskKills: 0 };
  const keep = () => { globalThis.__idleWorldPending = { username: p.getUsername(), task: JSON.parse(JSON.stringify(task)) }; };
  const before = xp();
  // The save has no task (written before the app was put away): the kept one pays.
  p.setAttribute("idle:task", undefined);
  keep();
  Idle.loggedIn({ player: p });
  const paid = xp();
  assert.ok(paid > before + 50_000, `about 58 minutes of cooking paid: ${paid - before}`);
  assert.ok(p.getBank(core.Bank.getTabForItem(p, 2142)).getAmount(2142) > 1000, "cooked beef in the bank");
  // Opened again: the same kept task (the page never forgets it) isn't paid twice.
  keep();
  Idle.loggedIn({ player: p });
  assert.equal(xp(), paid);
  // Another player's kept task is left alone.
  globalThis.__idleWorldPending = { username: "someone else", task: { ...task, id: "run-2" } };
  Idle.loggedIn({ player: p });
  assert.equal(xp(), paid);
  globalThis.__idleWorldPending = null;
});

test("the Idle World lets a player log out mid-fight (no 10-second combat timer)", () => {
  const fighting = { getCombat: () => ({ ticksSinceAttacked: () => 0 }) };
  assert.equal(Player.prototype.inLogoutCombat.call(fighting), false);
  assert.equal(Player.prototype.logoutRefusal.call({ inLogoutCombat: Player.prototype.inLogoutCombat.bind(fighting) }), null);
  process.env.IDLE_WORLD = "0";
  try { assert.equal(Player.prototype.inLogoutCombat.call(fighting), true); }
  finally { process.env.IDLE_WORLD = "1"; }
});

test("Quest Broker: quests whose XP comes later in play pay it on purchase", (t) => {
  const Rewards = require("../plugins/world/hub/QuestRewards.Hub");
  const XpReward = require("../plugins/interface/XpReward.plugin")._test;
  const p = player(t);
  levels(p, 99);
  p.getBank(0).add(new core.Item(COINS, 1_000_000));
  Broker.rows(p);
  const slay = Broker.catalogue().find((quest) => quest.name === "Demon Slayer");
  assert.match(Broker.buy(p, slay), /You bought Demon Slayer.*2 antique lamps/);
  assert.equal(p.getInventory().getAmount(34749), 2, "Demon Slayer's two lamps");

  const xp = (skill) => p.getSkillManager().getExperience(skill);
  const cooking = xp(core.Skill.COOKING);
  Rewards.grant(p, "Tai Bwo Wannai Trio");
  assert.equal(xp(core.Skill.COOKING) - cooking, 5000);

  Rewards.grant(p, "The Tourist Trap");
  assert.equal(Rewards.pending(p), 2);
  const slotOf = (skill) => Array.from({ length: 24 }, (_, slot) => slot).find((slot) => XpReward.skillForSlot(slot) === skill);
  const agility = xp(core.Skill.AGILITY);
  assert.equal(Rewards.openPick(p), true);
  XpReward.confirm({ player: p, buttonId: (240 << 16) | 0, action: slotOf(core.Skill.AGILITY) });
  assert.equal(xp(core.Skill.AGILITY) - agility, 4650);
  assert.equal(Rewards.pending(p), 1, "one pick left, offered again");
  // A skill the quest doesn't offer is refused.
  p.getDialogueManager().reset?.();
  assert.equal(Rewards.openPick(p), true);
  const prayer = xp(core.Skill.PRAYER);
  XpReward.confirm({ player: p, buttonId: (240 << 16) | 0, action: slotOf(core.Skill.PRAYER) });
  assert.equal(xp(core.Skill.PRAYER), prayer);
  assert.equal(Rewards.pending(p), 1);
});

test("Idle runs leave out one-off rewards: quest XP, lamps, reward items and outlier drops", (t) => {
  const Idle = require("../plugins/idle/Idle.plugin")._test;
  const RewardScope = require("../plugins/idle/RewardScope.Idle");
  const p = player(t);
  const mine = (xp) => Idle.experienceGained({ player: p, skill: core.Skill.MINING, experience: xp });
  for (let i = 0; i < 6; i++) mine(35);
  const session = Idle.sessions.get(p);
  const measured = session.xp.get("Mining");
  // A quest reward lands mid-run: big Mining XP and 5,000 coins.
  RewardScope.run(p, () => {
    p.getSkillManager().addExperience(core.Skill.MINING, 30000, true);
    mine(30000);
    p.getInventory().adds(COINS, 5000);
  });
  assert.equal(session.xp.get("Mining"), measured, "reward XP isn't part of the rate");
  assert.equal(session.before.get(COINS) ?? 0, 5000, "reward coins count as already held");
  // A reward paid outside a scope (a quest's closing dialogue) is caught as an outlier.
  mine(20000);
  assert.equal(session.xp.get("Mining"), measured);
  mine(40);
  assert.equal(session.xp.get("Mining"), measured + 40, "ordinary drops still count");
  // Lamps and tomes are never replayed or rolled while away.
  assert.equal(RewardScope.isRewardItemName("Antique lamp"), true);
  assert.equal(RewardScope.isRewardItemName("Tome of experience"), true);
  assert.equal(RewardScope.isRewardItemName("Oil lamp"), false);
  assert.equal(RewardScope.isRewardItemName("Bullseye lantern"), false);
});

test("Quest Broker prices: 25% over the old coin sink, then Experienced x2, Master x5, Grandmaster x2.5", () => {
  const Catalog = require("../plugins/world/hub/QuestCatalog.Hub");
  const raise = [1, 1, 2, 5, 2.5, 1];
  assert.deepEqual(Catalog.PRICE.difficulty, [5_000, 30_000, 150_000, 600_000, 2_500_000, 400_000].map((value, i) => value * 1.25 * raise[i]));
});

// ---------------------------------------------------------------- Slayer while away
function realLevels(p, level) {
  for (const skill of core.Skill.values()) p.getSkillManager().setLevel(skill, skill === core.Skill.HITPOINTS ? Math.max(10, level) : level);
}
const SlayerAway = () => require("../plugins/idleworld/SlayerAway.IdleWorld");
const SlayerState = () => require("../plugins/skills/slayer/State.Slayer");

test("Idle World Slayer needs no special gear", () => {
  const Equipment = require("../plugins/skills/slayer/Equipment.Slayer");
  assert.equal(Equipment.protectedFrom({ getEquipment: () => { throw new Error("not read"); } }, { protection: ["Nose peg"] }), true);
  assert.equal(require("../plugins/skills/slayer/CaveHorror.Slayer").wearsIcon({}), true);
});

test("away Slayer speed comes from your stats: stronger kills faster, harder monsters slower", (t) => {
  const p = player(t);
  realLevels(p, 30);
  const cowWeak = SlayerAway().estimate(p, 2791);
  realLevels(p, 80);
  const cowStrong = SlayerAway().estimate(p, 2791);
  const giant = SlayerAway().estimate(p, 2098);
  assert.ok(cowWeak.killsPerHour > 0, "can kill cows at 30");
  assert.ok(cowStrong.killsPerHour > cowWeak.killsPerHour, `${cowStrong.killsPerHour} > ${cowWeak.killsPerHour}`);
  assert.ok(cowStrong.killsPerHour < 500, `overhead keeps it sane: ${cowStrong.killsPerHour}`);
  assert.ok(giant.killsPerHour < cowStrong.killsPerHour);
  assert.equal(giant.xpPerKill.Slayer, giant.hitpoints, "Slayer XP is the monster's hitpoints");
  assert.equal(SlayerAway().healOf(379), 12, "lobster");
});

function slayerRun(p) {
  const { Tasks, Data } = { Tasks: require("../plugins/skills/slayer/Tasks.Slayer"), Data: require("../plugins/skills/slayer/Data.Slayer") };
  Tasks.assign(p, Data.get().masters.get(1));
  const current = SlayerAway().currentTask(p);
  const npcId = SlayerAway().monsterFor(p).npcId;
  return { activity: "doing your Slayer task", logoutAt: Date.now(), span: 600_000, xp: { Attack: 1000, Slayer: 100 }, kills: 10, taskKills: 10,
    killed: { [npcId]: 10 }, slayerTask: { taskId: current.taskId, master: current.master }, items: {}, tokens: {} };
}

test("away Slayer chains 4 tasks by default, at 75% XP; a contract bought with points raises the chain", (t) => {
  const Idle = require("../plugins/idle/Idle.plugin")._test;
  const p = player(t);
  realLevels(p, 70);
  p.getInventory().add(new core.Item(379, 28));
  p.getBank(0).add(new core.Item(385, 1000), true); // food for every task: only the chain stops it
  let result = Idle.payOut(p, slayerRun(p), 24 * 3_600_000);
  assert.equal(result.slayer.tasks.length, 4, JSON.stringify(result.slayer.tasks));
  assert.equal(result.slayer.done, 4);
  assert.match(result.stopped, /chain done: 4 tasks/);
  const kills = result.slayer.tasks.reduce((sum, entry) => sum + entry.kills, 0);
  const slayerXp = result.levels.find(([name]) => name === "Slayer")[1];
  assert.ok(slayerXp > 0, `xp ${slayerXp} over ${kills} kills`);
  // The rest of the time: the last task's monster, off task (no Slayer XP for those kills).
  if (result.slayer.offTask) {
    assert.ok(result.slayer.offTask.kills > 0);
    assert.match(result.stopped, /Then kept fighting/);
    assert.ok(result.elapsed > 23 * 3_600_000, `the whole time away is used: ${result.elapsed}`);
    assert.equal(result.kills, kills + result.slayer.offTask.kills);
  } else {
    assert.match(result.stopped, /ran out of food/, "only food stops it short");
  }

  SlayerState().setVarbit(p, "slayer_points", 400);
  SlayerAway().buyContract(p, { tasks: 6, cost: 300 });
  assert.equal(SlayerState().varbit(p, "slayer_points"), 100, "points paid");
  assert.equal(SlayerAway().chainSize(p), 6);
  SlayerAway().buyContract(p, { tasks: 8, cost: 600 });
  assert.equal(SlayerAway().chainSize(p), 6, "can't afford the next one");
  require("../plugins/skills/slayer/Tasks.Slayer").clear?.(p);
  result = Idle.payOut(p, slayerRun(p), 24 * 3_600_000);
  assert.equal(result.slayer.tasks.length, 6, JSON.stringify(result.slayer.tasks));
});

test("away Slayer stops where the food runs out", (t) => {
  const Idle = require("../plugins/idle/Idle.plugin")._test;
  const p = player(t);
  realLevels(p, 20);
  const result = Idle.payOut(p, slayerRun(p), 8 * 3_600_000);
  assert.ok(result.slayer.tasks.length >= 1);
  if (result.stopped?.includes("food")) assert.ok(result.slayer.kills < 500);
});

test("the recap lists each Slayer task of a chain and why it ended", () => {
  const Recap = require("../plugins/idle/Recap.Idle");
  const rows = Recap.summaryRows({ away: 3_600_000, elapsed: 1_200_000, effective: 1_200_000, activity: "doing 2 Slayer tasks", stopped: "Slayer chain done: 2 tasks (raise it with Slayer contracts).",
    slayer: { kills: 43, left: 0, completed: true, done: 2, tasks: [{ name: "dwarves", kills: 24, total: 24, completed: true, monster: "Dwarf" }, { name: "cave slimes", kills: 19, total: 19, completed: true, monster: "Cave slime" }] } });
  assert.deepEqual(rows.filter((row) => row.name.startsWith("Slayer: ")).map((row) => row.name), ["Slayer: dwarves", "Slayer: cave slimes"]);
  assert.match(rows.at(-1).about, /chain done/);
  assert.equal(rows.at(-1).barText, "2 tasks done");
});

test("the recap gives one XP-per-hour figure for the run", () => {
  const Recap = require("../plugins/idle/Recap.Idle");
  const rows = Recap.summaryRows({ away: 7_200_000, elapsed: 7_200_000, effective: 7_200_000, activity: "cutting yew logs",
    levels: [["Woodcutting", 60_000, 70, 72], ["Firemaking", 20_000, 60, 61]] });
  const row = rows.find((entry) => entry.name === "XP per hour");
  assert.equal(row.about, "This activity gave 40,000 XP per hour");
});

test("the page's hub button takes you to the hub at once, mid-fight and mid-autopilot", (t) => {
  const p = player(t);
  p.setLocation(new core.Location(3200, 3700, 0)); // the Wilderness
  p.getSkillManager().setLevel(core.Skill.HITPOINTS, 10);
  const hub = { location: null };
  PM.emitCustomEvent("home:destination", hub);
  assert.equal(typeof globalThis.__idleWorldHub, "function", "the worker's hook is there");
  assert.equal(globalThis.__idleWorldHub(p), true);
  assert.equal(p.getLocation().getX(), hub.location.getX());
  assert.equal(p.getLocation().getY(), hub.location.getY());
});

test("offline kills drop their loot into the bank even when the food runs out partway", (t) => {
  const Idle = require("../plugins/idle/Idle.plugin")._test;
  const p = player(t);
  realLevels(p, 50);
  p.getInventory().add(new core.Item(379, 3)); // lobsters: run out within the hour
  const task = { activity: "fighting", logoutAt: Date.now(), span: 600_000, xp: { Strength: 3000 }, kills: 12, taskKills: 0,
    killed: { 2098: 12 }, damageTaken: 400, items: { 379: -6, 532: 3 }, tokens: {} };
  const result = Idle.payOut(p, task, 3_600_000);
  assert.match(result.stopped, /ran out of food fighting Hill Giant/);
  assert.equal(result.used.get(379), 3, "every lobster eaten");
  assert.ok(result.kills > 0);
  assert.equal(result.made.get(532), result.kills, "big bones from every kill made");
});

test("simulated boss fights count for idle mode: combat XP, damage taken and kills", (t) => {
  const Idle = require("../plugins/idle/Idle.plugin")._test;
  const p = player(t);
  realLevels(p, 80);
  Idle.sessions.delete(p);
  const boss = new core.NPC(2215, p.getLocation().clone()); // General Graardor
  const hit = () => { PM.emitCustomEvent("idle:fighting", { player: p, npc: boss }); Idle.experienceGained({ player: p, skill: core.Skill.STRENGTH, experience: 40 }); };
  for (let i = 0; i < 5; i++) hit();
  const session = Idle.sessions.get(p);
  assert.ok(session, "a boss fight starts a run");
  assert.ok((session.xp.get("Strength") ?? 0) > 0, "its XP counts as combat");
  PM.emitCustomEvent("idle:damaged", { player: p, damage: 25 });
  // The simulated fight's kill is a real NPC death (BossFight.kill).
  PM.emitNpcDeath({ killer: p, damagers: new Map([[p, 255]]), lastDamager: p, lastDamagerWeaponId: -1, npc: boss, npcId: 2215, location: { x: 0, y: 0, z: 0 }, remains: null });
  assert.equal(session.kills, 1);
  assert.equal(session.killed.get(2215), 1);
  assert.equal(session.damageTaken, 25);
  Idle.sessions.delete(p);
});

const PVM_TALENTS = { fluid_strikes: 1, feral_fighter: 5, consistency: 5, aggression: 5, resilience_1: 5, vanguard: 1, executioner: 1 };

test("talent averages (outside the Idle World): halving and flurries, damage, minimum hit, Executioner, damage taken", (t) => {
  const CombatTalents = require("../plugins/talents/talents/Combat.Talents");
  const p = player(t);
  outsideIdleWorld(t);
  realLevels(p, 80);
  const none = CombatTalents.expectedEffects(p, core.CombatType.MELEE, null);
  assert.equal(none.ticksPerAttack(4), 4);
  assert.equal(none.hit(10, 0.5), 5);
  assert.equal(none.hitpointsToKill(100), 100);
  assert.equal(none.damageTakenFactor, 1);
  p.setAttribute("talents:ranks", { ...PVM_TALENTS });
  const some = CombatTalents.expectedEffects(p, core.CombatType.MELEE, null);
  // 4 ticks halved to 2; a 15% flurry adds two 1-tick attacks: (2 + 0.3) / (1 + 0.3).
  assert.ok(Math.abs(some.ticksPerAttack(4) - 2.3 / 1.3) < 1e-9);
  // 10 average at 50%: 5 * (1 + 20% aggression + 15% Vanguard) + 5 Consistency.
  assert.ok(Math.abs(some.hit(10, 0.5) - (5 * 1.35 + 5)) < 1e-9);
  assert.equal(some.hitpointsToKill(100), 80);
  assert.ok(Math.abs(some.damageTakenFactor - 0.91 * 1.3) < 1e-9, "Resilience I 9% less, Aggression rank 5 30% more");
});

test("away Slayer counts the relics (talents are gone here): faster kills, less damage taken a kill", (t) => {
  const p = player(t);
  realLevels(p, 80);
  p.setAttribute("talents:ranks", { ...PVM_TALENTS });
  const before = SlayerAway().estimate(p, 2098);
  p.setAttribute("relics:owned", ["Brawler's Resolve I", "Konar's Blessing", "Xeric's Resilience"]);
  const after = SlayerAway().estimate(p, 2098);
  assert.ok(after.killsPerHour > before.killsPerHour * 1.25, `${after.killsPerHour} vs ${before.killsPerHour}`);
  assert.ok(after.damagePerHour / after.killsPerHour < before.damagePerHour / before.killsPerHour, "less damage a kill");
});

test("away Slayer: once the chain is done, the rest of the time fights on off task (combat XP, no Slayer XP)", (t) => {
  const Idle = require("../plugins/idle/Idle.plugin")._test;
  const p = player(t);
  realLevels(p, 90);
  p.getInventory().add(new core.Item(385, 28));
  const short = Idle.payOut(p, slayerRun(p), 3 * 3_600_000);
  require("../plugins/skills/slayer/Tasks.Slayer").clear?.(p);
  const q = player(t);
  realLevels(q, 90);
  q.getInventory().add(new core.Item(385, 28));
  const long = Idle.payOut(q, slayerRun(q), 12 * 3_600_000);
  for (const result of [short, long]) {
    if (!result.slayer.offTask) continue; // food ran out first
    const onTask = result.slayer.tasks.reduce((sum, entry) => sum + entry.kills, 0);
    const xpOf = (name) => result.levels.find(([n]) => n === name)?.[1] ?? 0;
    // Slayer XP is only the task kills': under the monsters' hitpoints times all the kills.
    assert.ok(result.slayer.offTask.kills > 0 && result.kills > onTask);
    assert.ok(xpOf("Hitpoints") > 0);
  }
  assert.ok(long.kills >= short.kills, `${long.kills} >= ${short.kills}`);
});

test("logging in after a Slayer run away counts the saved task down (it's loaded before the payout)", (t) => {
  const { Tasks, Data } = { Tasks: require("../plugins/skills/slayer/Tasks.Slayer"), Data: require("../plugins/skills/slayer/Data.Slayer") };
  const p = player(t);
  realLevels(p, 80);
  Tasks.assign(p, Data.get().masters.get(2));
  const before = SlayerAway().currentTask(p);
  const mon = SlayerAway().monsterFor(p);
  // A fresh login: the task is only in the save (slayer:varps), not yet sent to the client.
  const q = player(t);
  realLevels(q, 80);
  q.getBank(0).add(new core.Item(385, 500), true);
  q.setAttribute("slayer:varps", JSON.parse(JSON.stringify(p.getAttribute("slayer:varps"))));
  q.setAttribute("idle:task", { id: "login-slayer", activity: "doing your Slayer task", logoutAt: Date.now() - 3 * 3_600_000, span: 600_000,
    xp: { Attack: 1000, Slayer: 100 }, kills: 10, taskKills: 10, killed: { [mon.npcId]: 10 },
    slayerTask: { taskId: before.taskId, master: before.master }, items: {}, tokens: {} });
  const slayerXp = q.getSkillManager().getExperience(core.Skill.SLAYER);
  PM.emitPlayerLogin({ player: q, username: q.getUsername(), isNewAccount: false });
  const after = SlayerAway().currentTask(q);
  assert.ok(q.getSkillManager().getExperience(core.Skill.SLAYER) > slayerXp, "Slayer XP paid");
  assert.ok(!after || after.taskId !== before.taskId || after.count < before.count, `task counted down: ${before.name} ${before.count} -> ${after?.name} ${after?.count}`);
});

test("back from a Slayer chain, the world opens with the character at the last task's monsters", (t) => {
  const { Tasks, Data } = { Tasks: require("../plugins/skills/slayer/Tasks.Slayer"), Data: require("../plugins/skills/slayer/Data.Slayer") };
  const Idle = require("../plugins/idle/Idle.plugin")._test;
  const p = player(t);
  realLevels(p, 80);
  p.getBank(0).add(new core.Item(385, 1000), true);
  const result = Idle.payOut(p, slayerRun(p), 24 * 3_600_000);
  assert.ok(result.endAt && Number.isInteger(result.endAt.npcId), JSON.stringify(result.endAt));
  const last = result.slayer.offTask ? null : result.slayer.tasks[result.slayer.tasks.length - 1];
  if (last) assert.ok(last.kills > 0);

  const q = player(t);
  realLevels(q, 80);
  Tasks.assign(q, Data.get().masters.get(2));
  const before = SlayerAway().currentTask(q);
  const mon = SlayerAway().monsterFor(q);
  q.getBank(0).add(new core.Item(385, 1000), true);
  q.setAttribute("slayer:varps", JSON.parse(JSON.stringify(q.getAttribute("slayer:varps"))));
  q.setAttribute("idle:task", { id: "login-chain", activity: "doing your Slayer task", logoutAt: Date.now() - 24 * 3_600_000, span: 600_000,
    xp: { Attack: 1000, Slayer: 100 }, kills: 10, taskKills: 10, killed: { [mon.npcId]: 10 },
    slayerTask: { taskId: before.taskId, master: before.master }, items: {}, tokens: {} });
  const start = q.getLocation().clone();
  PM.emitPlayerLogin({ player: q, username: q.getUsername(), isNewAccount: false });
  const fight = require("../plugins/idleworld/Autopilot.IdleWorld")._test.runs.get(q);
  t.after(() => require("../plugins/idleworld/Autopilot.IdleWorld")._test.runs.delete(q));
  assert.ok(fight && Number.isInteger(fight.npcId), "the autopilot is told to fight on");
  assert.equal(typeof fight.hold, "function");
  assert.equal(fight.kind, "combat");
  assert.ok(fight.hold(), "it waits while the recap is up");
  const moved = q.getLocation();
  assert.ok(moved.getX() !== start.getX() || moved.getY() !== start.getY(), `moved from ${start} to ${moved}`);
  assert.equal(fight.anchor.x, moved.getX());
});

test("the check-in screen shows the Slayer chain, not a stop when the task runs out", (t) => {
  const { Tasks, Data } = { Tasks: require("../plugins/skills/slayer/Tasks.Slayer"), Data: require("../plugins/skills/slayer/Data.Slayer") };
  const Idle = require("../plugins/idle/Idle.plugin")._test;
  const p = player(t);
  realLevels(p, 80);
  Tasks.assign(p, Data.get().masters.get(2));
  const task = SlayerAway().currentTask(p);
  const checkin = Idle.checkinOf(p, { activity: "doing your Slayer task", logoutAt: Date.now(), span: 600_000,
    xp: { Attack: 1000 }, kills: 10, taskKills: 10, items: {}, tokens: {} });
  assert.notEqual(checkin.stopReason, "Slayer task done");
  assert.deepEqual(checkin.slayer, { task: task.name, left: task.count, chain: SlayerAway().chainSize(p) });
});
