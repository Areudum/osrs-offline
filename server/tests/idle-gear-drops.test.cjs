// Run after `yarn build`: node --test tests/idle-gear-drops.test.cjs
// The Idle World's gear unlocks (plugins/gearunlocks): the token stores are gone, their minigame
// gear drops from matching monsters (live and away, gated on owning the item before it), skilling
// outfits are found a missing piece at a time while training, tokens are no longer paid and are
// removed at login, and golden tools become dragon tools.
process.env.IDLE_WORLD = "1";
process.env.DISABLE_PLAYER_BOTS = "1";
const assert = require("node:assert/strict");
const path = require("node:path");
const { before, after, test } = require("node:test");
require("../dist/Server").Server.installProductionPathResolver();
const { CachePipeline } = require("../dist/game/cache/CachePipeline");
const { PluginManager: PM } = require("../dist/plugins/PluginManager");
const { Player } = require("../dist/game/entity/impl/player/Player");
const { PlayerSession } = require("../dist/net/PlayerSession");

const GREATER_DEMON_CATACOMBS = [1690, 10070, 0];
let core;
let Common;
let Drops;
let Outfits;
before(async () => {
  await CachePipeline.initialize(path.resolve(__dirname, ".."));
  PM.loadFromDirectory(path.resolve(__dirname, "../plugins"));
  core = PM.getCoreApi();
  PM.emitServerStartup({});
  Common = require("../plugins/gearunlocks/unlocks/Common.GearUnlocks");
  Drops = require("../plugins/gearunlocks/unlocks/Drops.GearUnlocks");
  Outfits = require("../plugins/gearunlocks/unlocks/Outfits.GearUnlocks");
});
after(() => {
  Drops.force(null);
  Outfits.force(null);
  PM.emitServerShutdown({});
});

let next = 9700;
function player(t, [x, y, z] = [3233, 3295, 0]) {
  const ch = { kind: "test", remoteAddress: "127.0.0.1", isOpen: () => true, send: () => true, close() {}, onData() {}, onError() {}, onClose() {} };
  const p = new Player(new PlayerSession(ch));
  p.setIndex(next++); p.setUsername(`gear${next}`); p.setRegistered(true); p.setAttribute("bot-skip-persistence", true);
  p.setLocation(new core.Location(x, y, z));
  p.sendMessage = () => {};
  t.after(() => p.setRegistered(false));
  return p;
}
const id = (name) => Common.itemId(name);
const total = (p, itemId) => [p.getInventory(), p.getEquipment(), ...p.getBanks()].reduce((sum, c) => sum + (c?.getAmount?.(itemId) ?? 0), 0);
const sourceId = (key, name) => [...Common.source(key).ids].find((npcId) => core.CacheDefinitions.getNpc(npcId)?.name === name);
/** One live kill of `npcId` at `at`: the drops the kill added. */
function liveKill(p, npcId, at) {
  const npc = new core.NPC(npcId, new core.Location(...at));
  const drops = [];
  PM.emitCustomEvent("npc-drops:add", { player: p, npc, npcId, drops });
  return drops.map((drop) => drop.itemId);
}
const forceAll = (t) => { Drops.force(() => true); t.after(() => Drops.force(null)); };

test("every item the removed token stores sold has a source: a drop, an outfit, or another system", () => {
  const combat = new Set(Common.combatEntries().map((entry) => entry.item));
  const outfits = new Set(Common.outfitEntries().flatMap((outfit) => outfit.pieces.map((piece) => piece.name)));
  // What the Idle World's Boss, PvM and Skilling Token Stores sold (idle-world.json before they went).
  const sold = [
    "Rune defender", "Dragon defender", "Fighter torso", "Void knight top", "Void knight robe", "Void knight gloves", "Void melee helm",
    "Void ranger helm", "Void mage helm", "Elite void top", "Elite void robe", "Imbued saradomin cape", "Imbued zamorak cape",
    "Imbued guthix cape", "Looting bag", "Bonecrusher", "Ash sanctifier",
    // And what only a minigame gives otherwise.
    "Colossal blade", "Soul cape", "Amulet of the damned",
  ];
  for (const name of sold) assert.ok(combat.has(name), `${name} drops`);
  assert.equal(outfits.size, 47, "every outfit piece the skilling store sold, and the Carpenter's outfit");
  for (const outfit of Common.outfitEntries()) for (const piece of outfit.pieces) assert.ok(Number.isInteger(piece.id), `${piece.name} resolves`);
  for (const entry of Common.combatEntries()) assert.ok(Number.isInteger(entry.id), `${entry.item} resolves`);
  // Loot keys and the shiny pet dye come from elsewhere: boss kills and the loot chest.
  const chest = require("../plugins/lootchest/data/loot-chest.json");
  assert.ok(chest.tiers.some((tier) => tier.rewards.some((reward) => reward.id === 50026)), "the loot chest has the dye");
  assert.ok(chest.keyChance.length === 3, "bosses drop loot keys");
});

test("a day and night at a boss brings a few loot keys, not dozens", (t) => {
  const { bossKill } = require("../plugins/lootchest/LootChest.plugin")._test;
  const { idleKeyChance, keys } = require("../plugins/lootchest/data/loot-chest.json");
  const kills = 120_000;
  for (const [tier, monster] of [[0, "King Black Dragon"], [1, "DK: Rex"], [2, "Nex"]]) {
    const p = player(t);
    bossKill({ player: p, monster, previous: 0, total: kills });
    const got = total(p, keys[tier].id);
    const due = kills / idleKeyChance[tier];
    assert.ok(Math.abs(got - due) < 5 * Math.sqrt(due), `${monster}: ${got} keys, about ${due} expected`);
  }
});

test("every source is real attackable monsters where the window sends you", () => {
  const expect = {
    cyclopes: ["Cyclops"], "cyclopes-basement": ["Cyclops"], trolls: ["Mountain troll", "Thrower troll", "Thrower Troll"],
    "catacomb-demons": ["Abyssal demon", "Black demon", "Greater demon", "Lesser demon"],
    "catacomb-giants": ["Fire giant"], "catacomb-ankous": ["Ankou"], "catacomb-shades": ["Shade"],
    "saradomin-mages": ["Battle mage"],
  };
  for (const [key, names] of Object.entries(expect)) {
    const from = Common.source(key);
    assert.ok(from.ids.size > 0, `${key} has monsters`);
    assert.ok(from.spot, `${key} has a spawn to idle at`);
    if (key === "catacomb-demons") assert.match(core.CacheDefinitions.getNpc(from.spot.npcId).name, /^(Lesser|Greater) demon$/, "Idle picks an easier demon");
    for (const npcId of from.ids) {
      const npc = core.CacheDefinitions.getNpc(npcId);
      assert.ok(names.includes(npc.name), `${key}: ${npc.name}`);
      assert.ok(npc.actions.some((action) => action === "Attack"), `${key}: ${npc.name} (${npcId}) can be attacked`);
    }
  }
  // Each faction's battle mages are their own.
  const factions = ["saradomin-mages", "zamorak-mages", "guthix-mages"].map((key) => [...Common.source(key).ids].join());
  assert.equal(new Set(factions).size, 3);
  assert.ok(Common.source("slayer-tower").ids.size >= 8, "the Slayer Tower's monsters");
  // The teleport keys exist.
  const keys = new Set(require("../plugins/interface/data/teleports.json").destinations.map((entry) => entry.key));
  for (const entry of Common.combatEntries()) assert.ok(keys.has(entry.teleport), `${entry.item}: ${entry.teleport}`);
});

test("a kill of a matching monster can drop the item, only where it lives", (t) => {
  const p = player(t);
  forceAll(t);
  const demon = sourceId("catacomb-demons", "Greater demon");
  const drops = liveKill(p, demon, GREATER_DEMON_CATACOMBS);
  for (const name of ["Void knight top", "Void mage helm", "Ash sanctifier"]) assert.ok(drops.includes(id(name)), `${name} rolled`);
  assert.ok(!drops.includes(id("Elite void top")), "the elite top waits for the base top");
  assert.ok(!drops.includes(id("Dragon defender")), "no cyclops gear from a demon");
  assert.deepEqual(liveKill(p, demon, [3000, 3000, 0]), [], "the same NPC outside its area drops nothing extra");
  assert.equal(Common.kills(p)["catacomb-demons"], 1, "the window's kill tally (inside the area only)");
  Drops.force(() => false);
  assert.deepEqual(liveKill(p, demon, GREATER_DEMON_CATACOMBS), [], "a missed roll drops nothing");
  // A real roll is 1 in its chance.
  Drops.force(null);
  let hits = 0;
  for (let i = 0; i < 4000; i++) hits += liveKill(p, demon, GREATER_DEMON_CATACOMBS).filter((item) => item === id("Void knight gloves")).length;
  assert.ok(hits > 5 && hits < 45, `Void knight gloves 1/200: ${hits} in 4,000`);
});

test("\"once you own\" items roll only after the item before them is owned", (t) => {
  const p = player(t);
  forceAll(t);
  const basement = sourceId("cyclopes-basement", "Cyclops");
  const at = [Common.source("cyclopes-basement").spot.x, Common.source("cyclopes-basement").spot.y, 0];
  assert.ok(!liveKill(p, basement, at).includes(id("Dragon defender")), "no rune defender: no dragon defender");
  p.getBank(0).add(new core.Item(id("Rune defender"), 1), true);
  Common.refreshOwned(p);
  assert.ok(liveKill(p, basement, at).includes(id("Dragon defender")), "a banked rune defender unlocks it");
  // The rows show in the monster's described table (the drop viewer, Pity's uniques).
  const described = { npcId: basement, player: null, npc: null };
  PM.emitCustomEvent("npc-drops:describe", described);
  const row = described.source.table.tertiary.find((entry) => entry.item_id === id("Dragon defender"));
  assert.ok(row?.out_of > 0, "the dragon defender row");
});

test("away kills roll them too, into the bank", (t) => {
  const Idle = require("../plugins/idle/Idle.plugin")._test;
  const p = player(t, GREATER_DEMON_CATACOMBS);
  for (const skill of core.Skill.values()) p.getSkillManager().setMaxLevel(skill, 90, true).setCurrentLevel(skill, 90, true);
  forceAll(t);
  p.getBank(0).add(new core.Item(385, 5000), true); // sharks for the demons' hits
  const demon = sourceId("catacomb-demons", "Greater demon");
  const task = { activity: "fighting", logoutAt: Date.now(), span: 600_000, xp: { Strength: 3000 }, kills: 10, taskKills: 0,
    killed: { [demon]: 10 }, damageTaken: 0, items: {}, tokens: {} };
  const result = Idle.payOut(p, task, 3_600_000);
  assert.ok(result.kills > 0);
  for (const name of ["Void knight top", "Void knight robe", "Bonecrusher"].slice(0, 2)) {
    assert.ok(total(p, id(name)) > 0, `${name} banked`);
    assert.ok(result.made.get(id(name)) > 0, `${name} on the recap`);
  }
  assert.equal(total(p, id("Bonecrusher")), 0, "no Slayer Tower drop from a catacomb demon");
  assert.ok(total(p, id("Elite void top")) > 0, "a top banked earlier in the run unlocks the elite top later in it");
  assert.ok(Common.kills(p)["catacomb-demons"] > 0);
});

test("skilling outfit pieces come in order of the missing ones, live and away", (t) => {
  const p = player(t);
  Outfits.force(() => true);
  t.after(() => Outfits.force(null));
  const outfit = Outfits.outfitOf("Mining");
  p.getBank(0).add(new core.Item(id("Prospector helmet"), 1), true);
  Common.refreshOwned(p);
  assert.equal(Outfits.nextPiece(p, outfit).name, "Prospector jacket", "the helmet is owned: the jacket is next");
  // Live: XP drops count the time between them; the first only starts the clock.
  Outfits.experienceGained({ player: p, skill: core.Skill.MINING, experience: 35 });
  assert.equal(total(p, id("Prospector jacket")), 0);
  const started = Date.now();
  while (Date.now() - started < 5); // some time between the two drops
  Outfits.experienceGained({ player: p, skill: core.Skill.MINING, experience: 35 });
  assert.equal(total(p, id("Prospector jacket")), 1, "the next drop counts the time since the first");
  for (const bank of p.getBanks()) bank?.delete(id("Prospector jacket"), 1);
  Common.refreshOwned(p);
  // Away: each minute of a run of the skill rolls; pieces come in order until the set is done.
  const result = { levels: [["Mining", 50_000, 60, 65], ["Attack", 0, 1, 1]], extras: [], made: new Map() };
  PM.emitCustomEvent("idle:paid-out", { player: p, minutes: 30, result });
  for (const name of ["Prospector jacket", "Prospector legs", "Prospector boots"]) assert.equal(total(p, id(name)), 1, name);
  assert.equal(total(p, id("Prospector helmet")), 1, "never a piece twice");
  assert.equal(result.extras.length, 3);
  assert.equal(Outfits.nextPiece(p, outfit), null, "set complete");
  PM.emitCustomEvent("idle:paid-out", { player: p, minutes: 30, result: { levels: [["Mining", 1, 65, 65]], extras: [] } });
  assert.equal(total(p, id("Prospector jacket")), 1, "nothing more once complete");
  // About one piece every 2-3 hours at the real rate: 150 minutes on average.
  Outfits.force(null);
  const q = player(t);
  let found = 0;
  for (let run = 0; run < 40; run++) {
    for (const piece of Outfits.outfitOf("Agility").pieces) for (const bank of q.getBanks()) bank?.delete(piece.id, bank.getAmount(piece.id));
    Common.refreshOwned(q);
    found += Outfits.awayPieces(q, "Agility", 600).length;
  }
  assert.ok(found > 100 && found < 220, `${found} pieces in 400 hours (about 160 expected)`);
});

test("live training: time between XP drops counts, up to two minutes each", (t) => {
  const p = player(t);
  let asked = 0;
  Outfits.force(() => { asked += 1; return false; });
  t.after(() => Outfits.force(null));
  const realNow = Date.now;
  let now = realNow();
  Date.now = () => now;
  t.after(() => { Date.now = realNow; });
  Outfits.experienceGained({ player: p, skill: core.Skill.WOODCUTTING, experience: 25 });
  now += 5_000;
  Outfits.experienceGained({ player: p, skill: core.Skill.WOODCUTTING, experience: 25 });
  Outfits.experienceGained({ player: p, skill: core.Skill.COOKING, experience: 25 });
  assert.equal(asked, 1, "the second Woodcutting drop rolls; Cooking has no outfit");
});

test("tokens: none paid in the Idle World, and balances and token items are removed at login once", (t) => {
  const Tokens = require("../plugins/rewards/rewards/Tokens.Rewards");
  const IdleWorld = require("../plugins/idleworld/IdleWorld");
  const p = player(t);
  p.setAttribute("rewards:boss-tokens", 5000);
  p.setAttribute("rewards:pvm-tokens", 1200);
  p.getInventory().add(new core.Item(50016, 300));
  // What the login hook does.
  Tokens.removeIdleTokens(p);
  Tokens.convertHeldTokens(p);
  assert.equal(Tokens.balance(p, "boss"), 0);
  assert.equal(Tokens.balance(p, "pvm"), 0);
  assert.equal(Tokens.balance(p, "skilling"), 0);
  assert.equal(p.getInventory().getAmount(50016), 0, "held token items go");
  assert.equal(p.getAttribute("rewards:idle-tokens-removed"), true);
  // Nothing pays them: a reward, a kill, skilling XP.
  PM.emitCustomEvent("rewards:give-token", { player: p, itemId: 50014, amount: 1000 });
  const npc = new core.NPC(sourceId("catacomb-demons", "Greater demon"), new core.Location(...GREATER_DEMON_CATACOMBS));
  PM.emitNpcDeath?.({ killer: p, damagers: new Map([[p, 87]]), lastDamager: p, lastDamagerWeaponId: -1, npc, npcId: npc.getId(), location: { x: 0, y: 0, z: 0 }, remains: null });
  p.getSkillManager().addExperience(core.Skill.WOODCUTTING, 50_000);
  for (const kind of ["boss", "pvm", "skilling"]) assert.equal(Tokens.balance(p, kind), 0, kind);
  assert.equal(IdleWorld.tokenAmount(50014, 15000), 0, "flat token rewards are worth nothing here");
  assert.equal(IdleWorld.tokenAmount(995, 1000), 1000);
  // The stores are gone, and their NPCs with them.
  const shops = require("../plugins/world/EdgevilleHub.plugin")._test.hubShops().map((shop) => shop.id);
  for (const shopId of [61003, 61004, 61005]) assert.ok(!shops.includes(shopId), `store ${shopId} gone`);
  assert.ok(shops.length > 0, "the hub's other shops stay");
});

test("golden tools become dragon tools at the first login", (t) => {
  const Golden = require("../plugins/goldentools/GoldenTools.plugin")._test;
  const p = player(t);
  p.getInventory().add(new core.Item(50018, 1)); // golden axe
  p.getBank(0).add(new core.Item(50019, 1), true); // golden pickaxe
  p.getEquipment().setItem(core.Equipment.WEAPON_SLOT, new core.Item(50020, 1)); // golden harpoon
  Golden.swapForDragon({ player: p });
  assert.equal(total(p, 50018) + total(p, 50019) + total(p, 50020), 0);
  assert.equal(total(p, id("Dragon axe")), 1);
  assert.equal(total(p, id("Dragon pickaxe")), 1);
  assert.equal(total(p, id("Dragon harpoon")), 1);
  p.getInventory().add(new core.Item(50018, 1));
  Golden.swapForDragon({ player: p });
  assert.equal(total(p, 50018), 1, "once");
});

test("the window lists every item with its source and buttons", (t) => {
  const Window = require("../plugins/gearunlocks/unlocks/Window.GearUnlocks");
  const p = player(t);
  p.getBank(0).add(new core.Item(id("Rune defender"), 1), true);
  Common.refreshOwned(p);
  const combat = Window.combatRows(p);
  assert.equal(combat.length, 21);
  assert.ok(!combat.some((row) => /Fire cape|Infernal cape/.test(row.name)), "the capes come from Jad and Zuk now");
  const dragon = combat.find((row) => row.name === "Dragon defender");
  assert.equal(dragon.needs, null, "unlocked by the owned rune defender");
  assert.ok(dragon.teleport && dragon.source.spot, "Teleport and Idle");
  assert.equal(combat.find((row) => row.name === "Elite void top").needs, "Void knight top");
  const outfits = Window.outfitRows(p);
  assert.equal(outfits.reduce((sum, row) => sum + row.pieces.length, 0), 47);
  assert.equal(outfits[0].skill, "Mining");
  // The hub menu lists it next to the Boss log.
  const panels = require("../plugins/hubmenu/data/hub-menu.json").panels.map((panel) => panel.event);
  assert.equal(panels.indexOf("gear-unlocks:open"), panels.indexOf("boss-log:open") + 1);
});

test("the Catacombs drop what only Giants' Foundry, Soul Wars and the shade chests give", (t) => {
  forceAll(t);
  for (const [key, monster, item, once] of [
    ["catacomb-giants", "Fire giant", "Colossal blade", true], ["catacomb-ankous", "Ankou", "Soul cape", true], ["catacomb-shades", "Shade", "Amulet of the damned", false],
  ]) {
    const { spot } = Common.source(key);
    const at = [spot.x, spot.y, spot.z];
    const p = player(t, at);
    const npcId = sourceId(key, monster);
    assert.deepEqual(liveKill(p, npcId, at), [id(item)], `${monster} drops the ${item}, and no demon's gear`);
    p.getBank(0).add(new core.Item(id(item), 1), true);
    Common.refreshOwned(p);
    assert.deepEqual(liveKill(p, npcId, at), once ? [] : [id(item)], `a second ${item}`);
  }
  // The Carpenter's outfit, a missing piece at a time while building.
  const builder = player(t);
  Outfits.force(() => true);
  t.after(() => Outfits.force(null));
  assert.deepEqual(Outfits.awayPieces(builder, "Construction", 10).map((piece) => piece.name), ["Carpenter's helmet", "Carpenter's shirt", "Carpenter's trousers", "Carpenter's boots"]);
});

test("the colossal pouch drops in the Abyss until you own one, and the smaller pouches only while missing", (t) => {
  const at = [3016, 4826, 0];
  const p = player(t, at);
  const leech = sourceId("abyss", "Abyssal leech");
  assert.ok(leech, "leeches live there");
  assert.equal(core.CacheDefinitions.getNpc(Common.source("abyss").spot.npcId).name, "Abyssal leech", "Idle goes to the leeches");
  const [small, medium, colossal] = [id("Small pouch"), id("Medium pouch"), id("Colossal pouch")];
  assert.equal(colossal, core.CacheDefinitions.getObjId("rcu_pouch_colossal"), "the undamaged one");
  const trimmed = (itemIds) => {
    const drops = itemIds.map((itemId) => ({ itemId, amount: 1 }));
    PM.emitCustomEvent("npc-drops:offline-add", { player: p, npcId: leech, drops });
    return drops.map((drop) => drop.itemId);
  };
  Drops.force(() => false);
  t.after(() => Drops.force(null));
  assert.deepEqual(trimmed([medium, 526]), [526], "no medium pouch before the small one");
  assert.deepEqual(trimmed([small]), [small]);
  assert.deepEqual(trimmed([small, medium]), [medium], "one small pouch is enough");
  Drops.force(() => true);
  assert.deepEqual(liveKill(p, leech, at), [colossal]);
  assert.deepEqual(liveKill(p, leech, at), [], "one is enough");
  assert.deepEqual(trimmed([id("Large pouch")]), [], "nor any smaller pouch now");
  // Another player who already keeps one in the bank, worn out.
  const q = player(t, at);
  q.getBank(0).add(new core.Item(core.CacheDefinitions.getObjId("rcu_pouch_colossal_degrade"), 1), true);
  assert.deepEqual(liveKill(q, leech, at), []);
});
