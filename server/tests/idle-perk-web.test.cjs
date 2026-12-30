// Run after `yarn build`: node --test tests/idle-perk-web.test.cjs
// The Idle World's perk web (plugins/relics): levels from task points, unlocking one perk at a time
// beside an owned one, giving back, an old character's empty start, the page's messages, and the
// perks' effects live and by formula.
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
const Combat = require("../plugins/relics/relics/Combat.Relics");
const Pace = require("../plugins/relics/relics/Pace.Relics");
const World = require("../plugins/relics/relics/World.Relics");
const League = require("../plugins/relics/relics/League.Relics");
const Drops = require("../plugins/relics/relics/Drops.Relics");
const Interface = require("../plugins/relics/relics/Interface.Relics");
const SlayerAway = require("../plugins/idleworld/SlayerAway.IdleWorld");
const AwaySpeeds = require("../plugins/idleworld/AwaySpeeds.IdleWorld");

let core;
const sent = [];
before(async () => {
  globalThis.__idleWorldPerks = (state) => sent.push(state);
  await CachePipeline.initialize(path.resolve(__dirname, ".."));
  PM.loadFromDirectory(path.resolve(__dirname, "../plugins"));
  core = PM.getCoreApi();
  PM.emitServerStartup({});
});
after(() => PM.emitServerShutdown({}));

const near = (a, b, by = 1e-9) => Math.abs(a - b) <= by;
let next = 9400;
function player(t, points = 0) {
  const ch = { kind: "test", remoteAddress: "127.0.0.1", isOpen: () => true, send: () => true, close() {}, onData() {}, onError() {}, onClose() {} };
  const p = new Player(new PlayerSession(ch));
  p.setIndex(next++); p.setUsername(`perks${next}`); p.setRegistered(true); p.setAttribute("bot-skip-persistence", true);
  p.setLocation(new core.Location(3093, 3493, 0));
  p.messages = [];
  p.sendMessage = (text) => p.messages.push(String(text));
  p.setAttribute("tasks:points-earned", points);
  t.after(() => p.setRegistered(false));
  return p;
}
const own = (p, ...names) => { p.setAttribute(Common.WEB_ATTRIBUTE, true); p.setAttribute(Common.LAYOUT_ATTRIBUTE, Common.LAYOUT); p.setAttribute(Common.OWNED_ATTRIBUTE, names); };
function level(p, skill, to) {
  p.getSkillManager().setCurrentLevel(skill, to, false).setMaxLevels(skill, to, false).setExperience(skill, SkillManager.getExperienceForLevel(to));
}
const wield = (p, id) => { p.getEquipment().set(core.Equipment.WEAPON_SLOT, new core.Item(id, 1)); };
/** Math.random answering `value` while `fn` runs. */
function rolling(value, fn) {
  const { random } = Math;
  Math.random = () => value;
  try { return fn(); } finally { Math.random = random; }
}

test("the web: 105 perks, 205 points, every link and need is there, and every perk can be reached", () => {
  assert.equal(Common.PERKS.length, 105);
  assert.equal(Common.MAX_LEVEL, 205);
  assert.deepEqual([1, 2, 4].map((size) => Common.PERKS.filter((perk) => perk.size === size).length), [21, 76, 8]);
  const names = new Set(Common.PERKS.map(({ name }) => name));
  assert.equal(names.size, 105);
  for (const perk of Common.PERKS) {
    assert.ok(Common.DATA.effects[perk.name], perk.name);
    for (const id of [...perk.links, ...perk.needs]) assert.ok(id === 0 || Common.BY_ID.has(id), `${perk.name}: ${id}`);
    assert.ok(perk.links.length || perk.needs.length === 2, `${perk.name} hangs on something`);
  }
});

test("levels: 75 points for the first, dearer each time, all of them at 65,000", () => {
  assert.equal(Common.pointsFor(1), 75);
  assert.equal(Common.pointsFor(205), 65000);
  assert.deepEqual([0, 74, 75, 6656, 6657, 64999, 65000, 9e9].map(Common.levelFor), [0, 0, 1, 49, 50, 204, 205, 205]);
  for (let at = 1; at < 205; at++) assert.ok(Common.pointsFor(at + 1) - Common.pointsFor(at) >= Common.pointsFor(at) - Common.pointsFor(at - 1) - 1);
});

test("one perk at a time: beside an owned one, after what it needs, at its level, for its points", (t) => {
  const p = player(t, Common.pointsFor(5));
  Common.begin(p);
  assert.equal(Common.unspent(p), 5);
  assert.match(Common.unlock(p, "Echo"), /next to it/);
  assert.match(Common.unlock(p, "Nothing"), /no such perk/);
  assert.equal(Common.unlock(p, "Sharp Eyes"), null);
  assert.match(Common.unlock(p, "Sharp Eyes"), /already own/);
  assert.equal(Common.unlock(p, "Second Aim"), null);
  assert.match(Common.unlock(p, "Archer's Embrace I"), /opens at perk web level 35/);
  assert.equal(Common.unlock(p, "Regenerate I"), null);
  assert.match(Common.unlock(p, "Echo"), /costs 2 perk points; you have 0/);
  assert.match(Common.unlock(p, "Echo Shot"), /needs Echo first/);
  p.setAttribute("tasks:points-earned", Common.pointsFor(80));
  assert.match(Common.unlock(p, "Archer's Embrace II"), /needs Archer's Embrace I first/);
  assert.equal(Common.unlock(p, "Archer's Embrace I"), null);
  assert.equal(Common.unlock(p, "Archer's Embrace II"), null);
  assert.match(Common.unlock(p, "Archer's Embrace III"), /level 150/);
});

test("the strongest perks come last: attack speed at 35, 80 and 150, a large perk or more from 160 to 195", () => {
  const at = (name) => Common.BY_NAME.get(name).level ?? 0;
  for (const style of ["Archer's Embrace", "Brawler's Resolve", "Superior Sorcerer"]) assert.deepEqual(["I", "II", "III"].map((step) => at(`${style} ${step}`)), [35, 80, 150]);
  assert.deepEqual(Common.LARGE.map(({ name }) => at(name)).sort((a, b) => a - b), [160, 165, 170, 175, 175, 175, 185, 195]);
  // A point always has somewhere to go.
  for (let level = 1; level < 205; level++) {
    const open = Common.PERKS.filter((perk) => (perk.level ?? 0) <= level && perk.needs.every((id) => (Common.BY_ID.get(id).level ?? 0) <= level)).reduce((sum, perk) => sum + perk.size, 0);
    assert.ok(open >= level, `level ${level}: ${open} points' worth open`);
  }
});

test("an older web starts over once: empty, with every point back", (t) => {
  const p = player(t, Common.pointsFor(65));
  p.setAttribute(Common.WEB_ATTRIBUTE, true);
  p.setAttribute(Common.OWNED_ATTRIBUTE, ["Sharp Eyes", "Archer's Embrace I", "Echo", "Hunter's Mark"]);
  assert.equal(Common.settled(p), false);
  Common.begin(p);
  assert.equal(Common.owned(p).size, 0);
  assert.equal(Common.level(p), 65);
  assert.equal(Common.unspent(p), 65);
  assert.match(p.messages.join(), /all 65 of your perk points are back/);
  assert.equal(Common.unlock(p, "Sharp Eyes"), null);
  assert.equal(Common.begin(p), false, "once");
  assert.equal(Common.owned(p).size, 1, "new perks stay");
});

test("Auto-Restock opens at 150; who had it at the start has Green Thumb there instead, everything else stays", (t) => {
  const p = player(t, Common.pointsFor(65));
  const old = ["Light Feet", "Auto-Restock", "Careful Sips", "Quartermaster", "Sharp Eyes"];
  own(p, ...old);
  p.setAttribute(Common.LAYOUT_ATTRIBUTE, 2);
  const left = Common.unspent(p);
  assert.equal(Common.settled(p), false);
  assert.ok(Common.has(p, "Auto-Restock"), "the last trip still has it");
  Common.begin(p);
  assert.deepEqual([...Common.owned(p)].sort(), old.map((name) => (name === "Auto-Restock" ? "Green Thumb" : name)).sort());
  assert.equal(Common.unspent(p), left);
  assert.match(p.messages.join(), /Auto-Restock now opens at perk web level 150/);
  assert.match(Common.unlock(p, "Auto-Restock"), /./);
  assert.equal(Common.begin(p), false, "once");
  assert.ok(Common.BY_NAME.get("Auto-Restock").links.every((id) => Common.BY_ID.get(id).row >= 4));
});

test("the whole web can be unlocked with 205 levels, and no fewer", (t) => {
  const p = player(t, 65000);
  Common.begin(p);
  for (let more = true; more;) {
    more = false;
    for (const perk of Common.PERKS) if (Common.unlockRefusal(p, perk.name) === null) { assert.equal(Common.unlock(p, perk.name), null); more = true; }
  }
  assert.equal(Common.owned(p).size, 105);
  assert.equal(Common.unspent(p), 0);
  assert.equal(Common.legend(p), true);
});

test("a perk goes back only when nothing hangs on it", (t) => {
  const p = player(t, Common.pointsFor(20));
  own(p, "Sharp Eyes", "Second Aim", "Echo", "Regenerate I", "Echo Shot");
  assert.equal(Common.giveBack(p, "Sharp Eyes"), 0, "the rest would hang loose");
  assert.equal(Common.giveBack(p, "Echo"), 0, "Echo Shot needs it");
  assert.equal(Common.giveBack(p, "Echo Shot"), 2);
  assert.equal(Common.giveBack(p, "Echo"), 2);
  assert.deepEqual([...Common.owned(p)], ["Sharp Eyes", "Second Aim", "Regenerate I"]);
});

test("a character with relics starts with an empty web and every level its tasks are worth; its last trip still has the relics", (t) => {
  const p = player(t, 7000);
  p.setAttribute(Common.OWNED_ATTRIBUTE, ["Brawler's Resolve", "Arcane Conduit", "Lucky Find", "Infernal Gathering"]);
  assert.deepEqual([...Common.owned(p)], ["Brawler's Resolve I", "Regenerate I", "Lucky Find"]);
  assert.equal(Common.unspent(p), 0, "nothing to spend while the old relics count");
  Common.begin(p);
  assert.equal(Common.owned(p).size, 0);
  assert.equal(Common.level(p), 51);
  assert.equal(Common.unspent(p), 51);
  assert.match(p.messages.join(), /level 51: 51 perk points/);
  assert.equal(Common.begin(p), false, "once");
});

test("a level earned is told, with what there is to spend", (t) => {
  const p = player(t, 0);
  Common.begin(p);
  p.setAttribute("tasks:points-earned", 80);
  PM.emitCustomEvent("tasks:points-changed", { player: p, points: 80 });
  assert.match(p.messages.at(-1), /Perk web level 1. You have 1 perk point to spend/);
  const count = p.messages.length;
  PM.emitCustomEvent("tasks:points-changed", { player: p, points: 80 });
  assert.equal(p.messages.length, count);
});

test("the page: it gets the state, and unlocks, refusals and what's given back come over it", (t) => {
  const p = player(t, Common.pointsFor(3));
  sent.length = 0;
  Interface.fromPage(p, { action: "unlock", id: 1 });
  assert.equal(sent.length, 0, "nothing while it's shut");
  Interface.open({ player: p });
  assert.deepEqual([sent[0].open, sent[0].level, sent[0].left, sent[0].owned.length], [true, 3, 3, 0]);
  Interface.fromPage(p, { action: "unlock", id: 1 });
  assert.equal(sent.at(-1).unlocked, 1);
  assert.deepEqual(sent.at(-1).owned, [1]);
  Interface.fromPage(p, { action: "unlock", id: 14 });
  assert.equal(sent.at(-1).refused.id, 14);
  assert.deepEqual(sent.at(-1).owned, [1]);
  for (const id of [undefined, "x", -1, 0, 999, null]) Interface.fromPage(p, { action: "unlock", id });
  assert.deepEqual([...Common.ownedIds(p)], [1]);
  Interface.fromPage(p, { action: "give-back", id: 1 });
  assert.deepEqual([sent.at(-1).owned, sent.at(-1).left], [[], 3]);
  Interface.fromPage(p, { action: "closed" });
  const count = sent.length;
  Interface.fromPage(p, { action: "unlock", id: 1 });
  assert.equal(sent.length, count);
});

test("attack speed: one tick, two ticks, double speed", (t) => {
  const p = player(t);
  const speeds = () => [7, 6, 5, 4, 3, 2].map((base) => Combat.speed(p, "MELEE", base));
  own(p, "Brawler's Resolve I");
  assert.deepEqual(speeds(), [6, 5, 4, 3, 2, 2]);
  own(p, "Brawler's Resolve I", "Brawler's Resolve II");
  assert.deepEqual(speeds(), [5, 4, 3, 2, 2, 2]);
  own(p, "Brawler's Resolve I", "Brawler's Resolve II", "Brawler's Resolve III");
  assert.deepEqual(speeds(), [3, 3, 2, 2, 2, 1]);
  assert.equal(Combat.speed(p, "RANGED", 5), 5, "its own style only");
});

test("the third speed step: a weapon already at its fastest hits 20% harder instead", (t) => {
  const p = player(t);
  const { ABYSSAL_WHIP, ARMADYL_GODSWORD } = core.ItemIdentifiers;
  const bonus = () => Combat.relicDamageBonuses(p, null, "MELEE").reduce((sum, { percent }) => sum + percent, 0);
  own(p, "Brawler's Resolve II");
  wield(p, ABYSSAL_WHIP);
  assert.equal(bonus(), 0);
  own(p, "Brawler's Resolve III");
  assert.equal(bonus(), 20);
  wield(p, ARMADYL_GODSWORD);
  assert.equal(bonus(), 0);
});

test("extra hits: echoes, light hands, a heavy weapon in the bag", (t) => {
  const p = player(t);
  own(p, "Echo");
  assert.deepEqual(rolling(0, () => Combat.extras(p, "RANGED", 40)), [20]);
  assert.deepEqual(rolling(0.5, () => Combat.extras(p, "RANGED", 40)), []);
  assert.deepEqual(rolling(0, () => Combat.extras(p, "MELEE", 40)), []);
  own(p, "Echo", "Endless Echo");
  assert.deepEqual(rolling(0, () => Combat.extras(p, "RANGED", 40)), [40, 40, 40, 40, 40], "each may echo again");
  const { ABYSSAL_WHIP, GRANITE_MAUL } = core.ItemIdentifiers;
  own(p, "Light Hands", "Blindbag");
  wield(p, ABYSSAL_WHIP);
  assert.equal(Combat.lightWeapon(p), true, "a whip is light");
  assert.deepEqual(rolling(0, () => Combat.extras(p, "MELEE", 40)), [8]);
  p.getInventory().add(new core.Item(GRANITE_MAUL, 1), false);
  assert.equal(Combat.heavyInBag(p), true);
  assert.deepEqual(rolling(0, () => Combat.extras(p, "MELEE", 40)), [8, 20]);
  wield(p, GRANITE_MAUL);
  assert.equal(Combat.lightWeapon(p), false);
  assert.equal(Combat.heavyInBag(p), false, "the one in hand isn't another");
});

test("Second Aim: the formula's chance is what the live second roll gives", (t) => {
  const p = player(t);
  own(p, "Second Aim");
  const { CombatType } = core;
  assert.ok(near(Combat.landing(p, CombatType.RANGED, 0.4), 0.4 + 0.6 * 0.25 * 0.4));
  assert.equal(Combat.landing(p, CombatType.MELEE, 0.4), 0.4);
  let hits = 0;
  const rolls = 60000;
  for (let i = 0; i < rolls; i++) {
    const roll = { attacker: p, target: null, combatType: CombatType.RANGED, attack: 9999, defence: 9999, accurate: false };
    PM.emitCustomEvent("combat:accuracy-rolled", roll);
    if (roll.accurate) hits++;
  }
  assert.ok(near(hits / rolls, 0.25 * 0.5, 0.01), `${hits / rolls}`);
});

test("saving: the shares add, live and for charges", (t) => {
  const p = player(t);
  own(p, "Regenerate I", "Regenerate II", "Regenerate III", "Full Quiver", "Rune Thrift");
  assert.ok(near(Combat.saves.ammo(p), 0.7) && near(Combat.saves.runes(p), 0.7) && near(Combat.saves.charges(p), 0.6));
  const count = (event, make, field) => { let n = 0; for (let i = 0; i < 20000; i++) { const r = make(); PM.emitCustomEvent(event, r); if (r[field]) n++; } return n / 20000; };
  assert.ok(near(count("combat:consume-charge", () => ({ player: p, itemId: 1, skip: false, extra: 0 }), "skip"), 0.6, 0.02));
  assert.ok(near(count("magic:rune-saving", () => ({ player: p, offensive: true, saved: false }), "saved"), 0.7, 0.02));
});

test("away fights get stronger with the perks, for every style, and food and prayer last longer", (t) => {
  const p = player(t);
  const { Skill, ItemIdentifiers } = core;
  for (const skill of Skill.values()) level(p, skill, 90);
  wield(p, ItemIdentifiers.ABYSSAL_WHIP);
  const npcId = ItemIdentifiers && require("../dist/util/NpcIdentifiers").NpcIdentifiers?.GREATER_DEMON;
  const id = Number.isInteger(npcId) ? npcId : 2025;
  own(p);
  const plain = SlayerAway.estimate(p, id);
  own(p, ...Common.PERKS.filter(({ side }) => side === "mel").map(({ name }) => name));
  const strong = SlayerAway.estimate(p, id);
  assert.ok(plain.killsPerHour > 0 && strong.killsPerHour > plain.killsPerHour * 1.5, `${plain.killsPerHour} -> ${strong.killsPerHour}`);
  own(p, "Light Feet");
  assert.ok(SlayerAway.estimate(p, id).killsPerHour > plain.killsPerHour);
  own(p, "Hearty Meals", "Iron Stomach", "Field Kitchen", "Packed Lunch");
  assert.ok(near(SlayerAway.awayModifiers(p).healFactor, 1.31 / 0.91));
});

test("skilling pace: the shares add, the lowest skill is Fresh Start's, and the away ceiling rises with it", (t) => {
  const p = player(t);
  for (const skill of core.Skill.values()) level(p, skill, 50);
  level(p, core.Skill.MINING, 99); level(p, core.Skill.FISHING, 99); level(p, core.Skill.HUNTER, 20);
  own(p, "Steady Hands", "Nimble Fingers", "Master's Touch", "Fresh Start");
  assert.equal(Pace.freshSkill(p), "Hunter");
  assert.ok(near(Pace.paceOf(p, "Woodcutting"), 1.06), "4% and two skills at 99");
  assert.ok(near(Pace.paceOf(p, "Mining"), 1.05), "its own 99 doesn't count");
  assert.ok(near(Pace.paceOf(p, "Hunter"), 1.16));
  assert.equal(Pace.paceOf(p, "Slayer"), 1);
  const max = AwaySpeeds.ceiling("Hunter");
  assert.ok(near(AwaySpeeds.limit({ Hunter: max * 2 }, p).factor, 0.58));
  assert.equal(AwaySpeeds.limit({ Hunter: max * 2 }).factor, 0.5);
  let ticks = 0;
  for (let i = 0; i < 20000; i++) { const r = { player: p, skill: core.Skill.WOODCUTTING, kind: "chop", ticks: 4 }; PM.emitCustomEvent("skills:action-interval", r); ticks += r.ticks; }
  assert.ok(near(ticks / 20000, 4 / 1.06, 0.02), `${ticks / 20000}`);
});

test("Long Haul: every four hours make the rest 1% longer, five at most", (t) => {
  const hour = 3_600_000;
  assert.equal(World.longHaul(4 * hour), 0);
  assert.ok(near(World.longHaul(8 * hour) / hour, 0.04));
  assert.ok(near(World.longHaul(24 * hour) / hour, 0.04 + 0.08 + 0.12 + 0.16 + 0.2));
  const p = player(t);
  own(p, "Long Haul");
  const request = { player: p, away: 8 * hour, extra: 0, notes: [] };
  PM.emitCustomEvent("idle-world:extra-time", request);
  assert.ok(request.extra > 0 && request.notes.length === 1);
});

test("Well Rested: after eight hours, 10% more XP for an hour, given once and not twice over", (t) => {
  const p = player(t);
  own(p, "Well Rested");
  World.paidOut({ player: p, result: { away: 7 * 3_600_000 } });
  const gain = () => { const s = p.getSkillManager(); const from = s.getExperience(core.Skill.COOKING); s.addExperience(core.Skill.COOKING, 1000, false); return s.getExperience(core.Skill.COOKING) - from; };
  const plain = gain();
  World.paidOut({ player: p, result: { away: 8 * 3_600_000 } });
  assert.ok(near(gain() / plain, 1.1, 0.002));
  p.setAttribute(World.RESTED_ATTRIBUTE, Date.now() - 1);
  assert.equal(gain(), plain);
});

test("On the Hunt: one kill fewer for each task in a row, down to 40", (t) => {
  const p = player(t);
  own(p, "Superior Tracking");
  assert.equal(League.superiorOneIn(p), 50);
  own(p, "Superior Tracking", "On the Hunt");
  const State = require("../plugins/skills/slayer/State.Slayer");
  const { varbit } = State;
  t.after(() => { State.varbit = varbit; });
  for (const [streak, oneIn] of [[0, 50], [4, 46], [10, 40], [300, 40]]) {
    State.varbit = () => streak;
    assert.equal(League.superiorOneIn(p), oneIn);
  }
});

test("Second Look: an owned boss unique may turn into a missing one of the same page", (t) => {
  const p = player(t);
  own(p, "Second Look");
  const Data = require("../plugins/achievements/collectionlog/Data.CollectionLog");
  const page = Data.tabs().flatMap(({ categories }) => categories).find(({ name }) => name === "Kree'arra");
  const item = core.ItemIdentifiers.ARMADYL_HELMET;
  assert.ok(page.items.includes(item));
  assert.equal(rolling(0, () => Drops.secondLook(p, item)), null, "not yours yet: it stays");
  const count = (request) => { if (request.player === p && request.itemId === item) request.count = 1; };
  const { emitCustomEvent } = PM;
  PM.emitCustomEvent = (event, request) => { const out = emitCustomEvent.call(PM, event, request); if (event === "collection-log:obtained") count(request); return out; };
  t.after(() => { PM.emitCustomEvent = emitCustomEvent; });
  const found = rolling(0.1, () => Drops.secondLook(p, item));
  assert.ok(found !== null && found !== item && page.items.includes(found), `${found}`);
  assert.equal(rolling(0.3, () => Drops.secondLook(p, item)), null, "a quarter of the time");
});

test("Hard Bargain, caravans, farm and companion", (t) => {
  const p = player(t);
  own(p);
  const fee = () => { const request = { player: p, feeless: false }; PM.emitCustomEvent("ge:sale-fee", request); return request.feeless; };
  assert.deepEqual([fee(), World.caravanTime(p), World.roadFinds(p), World.growTime(p), World.companionPower(p)], [false, 1, 1, 1, 1]);
  own(p, "Hard Bargain", "Caravan Captain", "Road Finder", "Green Thumb", "Brothers in Arms");
  assert.deepEqual([fee(), World.caravanTime(p), World.roadFinds(p), World.growTime(p), World.companionPower(p)], [true, 0.85, 1.25, 0.85, 1.15]);
});
