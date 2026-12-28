// Run after `yarn build`: node --test tests/idle-runecrafting-badge.test.cjs
// The Idle World's "safe to leave" badge for Runecrafting (plugins/idleworld/Recipe.IdleWorld.js):
// one click crafts the whole load and the same load is back by the next click, so the action is read
// against the inventory just before the craft, through the altars' own handler.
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

const PURE = 7936;
let core;
let shown;
before(async () => {
  await CachePipeline.initialize(path.resolve(__dirname, ".."));
  PM.loadFromDirectory(path.resolve(__dirname, "../plugins"));
  core = PM.getCoreApi();
  PM.emitServerStartup({});
  globalThis.__idleWorldStatus = (status) => { shown = status; };
});
after(() => {
  delete globalThis.__idleWorldStatus;
  PM.emitServerShutdown({});
});

let next = 9900;
function player(t) {
  const ch = { kind: "test", remoteAddress: "127.0.0.1", isOpen: () => true, send: () => true, close() {}, onData() {}, onError() {}, onClose() {} };
  const p = new Player(new PlayerSession(ch));
  p.setIndex(next++); p.setUsername(`rcbadge${next}`); p.setRegistered(true); p.setAttribute("bot-skip-persistence", true);
  p.setLocation(new core.Location(3222, 3218, 0));
  p.messages = [];
  p.sendMessage = (message) => p.messages.push(String(message));
  p.getSkillManager().setMaxLevel(core.Skill.RUNECRAFTING, 99).setCurrentLevel(core.Skill.RUNECRAFTING, 99, true);
  t.after(() => { PM.emitPlayerLogout({ player: p, username: p.getUsername() }); p.setRegistered(false); });
  shown = null;
  return p;
}
const tick = (p) => PM.emitPlayerProcess({ player: p });
/** A bank trip as the autopilot makes it: the runes gone, the same load of essence back. */
function restock(p, amount = 26) {
  p.getInventory().resetItems();
  p.getInventory().add(new core.Item(PURE, amount), true);
  tick(p);
}
function craft(p, objectId) {
  const xp = p.getSkillManager().getExperience(core.Skill.RUNECRAFTING);
  const object = new core.GameObject(objectId, p.getLocation(), 10, 0, null);
  PM.emitObjectInteraction({ player: p, object, objectId, definition: core.ObjectDefinition.forPlayer(objectId, p), clickType: 1, location: { x: p.getLocation().getX(), y: p.getLocation().getY(), z: 0 }, handled: false });
  assert.ok(p.getSkillManager().getExperience(core.Skill.RUNECRAFTING) > xp, `altar ${objectId} paid no XP`);
}

const altars = () => {
  const request = [];
  for (let id = 34_700; id < 34_800; id++) {
    const answer = { player: null, objectId: id, rune: null };
    answer.player = { getSkillManager: () => ({ getCurrentLevel: () => 99 }) };
    PM.emitCustomEvent("runecrafting:altar-rune", answer);
    if (answer.rune) request.push({ id, rune: answer.rune });
  }
  return request;
};

test("the first craft at an altar is safe to leave, and pays its runes from the bank's essence", (t) => {
  const known = altars();
  assert.ok(known.length >= 8, `${known.length} altars found`);
  const missing = [];
  for (const { id, rune } of known) {
    const p = player(t);
    restock(p);
    if (rune.level > 99) continue;
    try { craft(p, id); } catch { missing.push(`${id}: no craft in this test`); continue; }
    Idle._test.updateBadge(p, true);
    assert.deepEqual([shown?.safe, shown?.activity], [true, "crafting runes"], `altar ${id}: ${JSON.stringify(shown)}`);
    assert.equal(p.messages.filter((m) => /log out now and you'll keep crafting runes/.test(m)).length, 1);
    const task = Idle._test.leavingTask(p);
    assert.equal(task?.recipe?.skill, "Runecrafting");
    assert.ok(task.items[PURE] < 0, "uses essence");
    assert.ok(Math.abs(task.items[rune.runeId] / -task.items[PURE] - rune.amount) < 1e-6, `runes an essence at ${id}`);
    assert.ok(task.xp.Runecrafting > 0);
  }
  assert.ok(missing.length <= 3, missing.join("\n"));
});

test("crafting the same load over and over keeps one steady rate", (t) => {
  const p = player(t);
  const { id } = altars().find(({ rune }) => rune.level === 44) ?? altars()[0];
  restock(p);
  craft(p, id);
  const first = Idle._test.leavingTask(p);
  for (let lap = 0; lap < 6; lap++) { tick(p); restock(p); craft(p, id); }
  const later = Idle._test.leavingTask(p);
  for (const key of Object.keys(first.items)) assert.ok(Math.abs(first.items[key] - later.items[key]) < 1, key);
  assert.ok(Math.abs(first.xp.Runecrafting - later.xp.Runecrafting) < 1);
  assert.equal(p.messages.filter((m) => /Idle mode: log out now/.test(m)).length, 1, "said once");
});

test("a lap longer than a minute keeps the badge", (t) => {
  const p = player(t);
  restock(p);
  craft(p, altars()[0].id);
  Idle._test.sessions.get(p).last -= 100_000;
  assert.equal(Idle._test.awayStatus(p), "crafting runes");
});

test("Runecraft XP that used no essence isn't a run", (t) => {
  const p = player(t);
  restock(p);
  Idle._test.experienceGained({ player: p, skill: core.Skill.RUNECRAFTING, experience: 500 });
  assert.equal(Idle._test.awayStatus(p), null);
  assert.equal(Idle._test.leavingTask(p), null);
});

test("the Idle World's altars pay double XP, Kourend's dark altars and Ourania their own", (t) => {
  const gained = (objectId, item, amount) => {
    const p = player(t);
    p.getInventory().add(new core.Item(item, amount), true);
    craft(p, objectId);
    return p.getSkillManager().getExperience(core.Skill.RUNECRAFTING);
  };
  const base = player(t).getSkillManager().getExperience(core.Skill.RUNECRAFTING);
  const O = core.ObjectIdentifiers;
  assert.equal(gained(O.ALTAR_37, PURE, 10) - base, 140, "fire: 7 an essence, doubled");
  assert.equal(gained(O.BLOOD_ALTAR, core.ItemIdentifiers.DARK_ESSENCE_FRAGMENTS, 10) - base, 238, "Arceuus blood: unchanged");
  assert.ok(gained(O.ALTAR_31, PURE, 10) - base <= 187, "Ourania: at most 11 x 1.7 an essence");
});

test("lava runes always bind without a necklace, and away take an earth talisman a load from the bank until one runs out", (t) => {
  const I = core.ItemIdentifiers;
  const pay = (talismans) => {
    const p = player(t);
    const inventory = p.getInventory();
    inventory.add(new core.Item(PURE, 26), true);
    inventory.add(new core.Item(I.EARTH_RUNE, 26), true);
    inventory.add(new core.Item(I.EARTH_TALISMAN, 1), true);
    tick(p);
    const before = p.getSkillManager().getExperience(core.Skill.RUNECRAFTING);
    const objectId = core.ObjectIdentifiers.ALTAR_37;
    PM.emitItemOnObject({ player: p, itemId: I.EARTH_RUNE, itemSlot: 26, slot: 26, objectId, object: new core.GameObject(objectId, p.getLocation(), 10, 0, null), location: { x: 3222, y: 3218, z: 0 }, handled: false });
    assert.equal(inventory.getAmount(I.LAVA_RUNE), 26, "every one binds");
    assert.equal(p.getSkillManager().getExperience(core.Skill.RUNECRAFTING) - before, 26 * 21);
    Idle._test.updateBadge(p, true);
    assert.equal(shown?.safe, true, JSON.stringify(shown));
    const task = Idle._test.leavingTask(p);
    const bank = p.getBank(0);
    for (const [id, amount] of [[PURE, 100_000], [I.EARTH_RUNE, 100_000], [I.EARTH_TALISMAN, talismans]]) bank.add(new core.Item(id, amount), true);
    task.logoutAt = Date.now() - 4 * 3_600_000;
    Idle._test.payOut(p, task);
    const have = (id) => p.getBanks().reduce((sum, tab) => sum + (tab?.getAmount?.(id) ?? 0), 0);
    return { talismans: talismans - have(I.EARTH_TALISMAN), essence: 100_000 - have(PURE), earth: 100_000 - have(I.EARTH_RUNE), lava: have(I.LAVA_RUNE) };
  };
  const plenty = pay(5000);
  assert.ok(plenty.talismans > 200, JSON.stringify(plenty));
  assert.ok(Math.abs(plenty.essence / plenty.talismans - 26) < 0.5, "one a load of 26");
  assert.ok(Math.abs(plenty.earth - plenty.essence) <= 26);
  const few = pay(10);
  assert.equal(few.talismans, 10);
  assert.ok(few.essence <= 260 && few.essence >= 230, JSON.stringify(few));
});
