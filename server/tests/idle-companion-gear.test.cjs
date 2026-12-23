// Run after `yarn build`: node --test tests/idle-companion-gear.test.cjs
// The companion's gear (plugins/companion/companion/Gear.Companion.js): three sets of real items, never two of
// one and never none, shared between the sets; what it may wear; Best from bank; and that working out a
// fight leaves the player as they were. And saves with the old Squad (Migration.Companion.js): everything
// its members held is still there afterwards, once.
const assert = require("node:assert/strict");
const { before, after, test } = require("node:test");
const at = require("./helpers/idle-companion.cjs");

const { player, beat, medal, companion, bank, banked, everywhere, GRAARDOR, BOSS } = at;
const [WHIP, DEFENDER, NEITIZNOT, FURY, TWO_HANDER, TRIDENT, SCYTHE, RUNE_ARROW, DRAGON_ARROW, DARK_BOW, TORSO, GLOVES, OCCULT] = [4151, 12954, 10828, 6585, 1319, 11907, 22325, 892, 11212, 11235, 10551, 7462, 12002];
const HOUR = 3_600_000;
let core;
let Gear;
let State;
let Migration;
let E;
before(async () => {
  await at.start();
  ({ core, Gear, State, Migration } = at);
  E = core.Equipment;
});
after(at.stop);
const naked = (p, level = 50) => companion(p, level, {});
/** Lets the bank take nothing more, or only what it has a stack of. */
function fill(p) {
  for (const tab of p.getBanks()) if (tab) tab.getAddableAmount = () => 0;
  const real = core.Bank.freeSlots;
  core.Bank.freeSlots = () => 0;
  return () => {
    core.Bank.freeSlots = real;
    for (const tab of p.getBanks()) if (tab) delete tab.getAddableAmount;
  };
}

test("an item is in one place through every change: given, shared, swapped, taken off, stripped", (t) => {
  const p = player(t, { gear: {} });
  beat(p, "Kraken");
  const one = naked(p);
  const ids = [WHIP, DEFENDER, TWO_HANDER, NEITIZNOT, GLOVES, FURY, DARK_BOW, TRIDENT, OCCULT];
  for (const id of ids) bank(p, id);
  const total = () => ids.map((id) => everywhere(p, id));
  const steps = [
    () => Gear.give(p, one, "melee", WHIP), () => Gear.give(p, one, "melee", DEFENDER), () => Gear.give(p, one, "melee", NEITIZNOT), () => Gear.give(p, one, "ranged", DARK_BOW),
    () => Gear.give(p, one, "magic", GLOVES), () => Gear.give(p, one, "ranged", FURY), () => Gear.give(p, one, "magic", OCCULT), () => Gear.give(p, one, "magic", TRIDENT),
    () => Gear.give(p, one, "melee", TWO_HANDER), // two hands: the whip and the defender go home
    () => Gear.give(p, one, "melee", DEFENDER), // and the two-hander goes for the defender
    () => Gear.give(p, one, "melee", WHIP), () => Gear.takeOff(p, one, "melee", E.HANDS_SLOT), () => Gear.takeOff(p, one, "ranged", E.AMULET_SLOT),
    () => Gear.bestFromBank(p, one, "melee"), () => Gear.strip(p, one),
  ];
  steps.forEach((step, index) => {
    assert.equal(step(), null, `step ${index}`);
    assert.deepEqual(total(), ids.map(() => 1), `step ${index}`);
    // What the sets name, the companion has; what it has, a set names.
    const named = new Set(State.STYLES.flatMap((style) => Gear.idsOf(one, style)));
    assert.deepEqual([...named].sort(), Object.keys(one.items).map(Number).sort(), `step ${index}`);
  });
  assert.deepEqual([one.items, one.sets], [{}, { melee: {}, ranged: {}, magic: {} }]);
  assert.equal(Gear.give(p, one, "melee", SCYTHE), "You can't wear that yourself.");
  assert.equal(Gear.give(p, one, "melee", 1725), "There's no Amulet of strength in your bank.");
});

test("one pair of Barrows gloves serves all three sets; it goes home when the last lets go", (t) => {
  const p = player(t, { gear: {} });
  const one = naked(p);
  bank(p, GLOVES);
  assert.deepEqual(Gear.stylesOf(GLOVES), State.STYLES);
  const before_ = State.STYLES.map((style) => Gear.powerOf(one, style));
  assert.equal(Gear.give(p, one, "melee", GLOVES), null);
  assert.deepEqual(Gear.usedBy(one, GLOVES), State.STYLES);
  State.STYLES.forEach((style, index) => assert.ok(Gear.powerOf(one, style) > before_[index], style));
  assert.equal(banked(p, GLOVES), 0);
  assert.equal(Object.keys(one.items).length, 1, "one real pair");
  Gear.takeOff(p, one, "melee", E.HANDS_SLOT);
  Gear.takeOff(p, one, "magic", E.HANDS_SLOT);
  assert.equal(banked(p, GLOVES), 0);
  assert.deepEqual(Gear.usedBy(one, GLOVES), ["ranged"]);
  Gear.takeOff(p, one, "ranged", E.HANDS_SLOT);
  assert.equal(banked(p, GLOVES), 1);
  // Two in the bank: still only one is taken.
  bank(p, GLOVES);
  Gear.give(p, one, "ranged", GLOVES);
  assert.deepEqual([banked(p, GLOVES), everywhere(p, GLOVES)], [1, 2]);
  assert.equal(Gear.give(p, one, "melee", GLOVES), null, "again: nothing more leaves the bank");
  assert.equal(banked(p, GLOVES), 1);
});

test("weapons go in the set of their style, and any better piece adds power", (t) => {
  const p = player(t, { gear: {} });
  const one = naked(p);
  for (const id of [WHIP, DARK_BOW, 4587, 1163, NEITIZNOT]) bank(p, id);
  assert.match(Gear.give(p, one, "melee", DARK_BOW), /ranged set/);
  assert.match(Gear.give(p, one, "ranged", WHIP), /melee set/);
  let power = 0;
  for (const id of [4587, 1163, NEITIZNOT, WHIP]) {
    const gain = Gear.optionsFor(p, one, "melee", Gear.slotOf(id)).find((option) => option.id === id).gain;
    assert.equal(Gear.give(p, one, "melee", id), null);
    const now = Gear.powerOf(one, "melee");
    assert.ok(now > power, Gear.itemName(id));
    assert.ok(Math.abs(now - power - gain) < 1e-9, "the gain the window shows is the gain");
    power = now;
  }
  assert.equal(banked(p, 4587), 1, "the scimitar went back");
});

test("charges stay on the item, there and back", (t) => {
  const p = player(t, { gear: {} });
  const one = naked(p);
  beat(p, "Kraken");
  p.getBank(0).add(new core.Item(TRIDENT, 1, { charges: 1234 }), true);
  assert.equal(Gear.give(p, one, "magic", TRIDENT), null);
  assert.deepEqual(one.items[TRIDENT].meta, { charges: 1234 });
  assert.equal(banked(p, TRIDENT), 0);
  Gear.takeOff(p, one, "magic", E.WEAPON_SLOT);
  const back = p.getBank(0).getItems().find((item) => item?.getId?.() === TRIDENT);
  assert.deepEqual(back.getMeta(), { charges: 1234 });
});

test("a full bank moves nothing", (t) => {
  const p = player(t, { gear: {} });
  const one = naked(p);
  for (const id of [WHIP, 4587]) bank(p, id);
  bank(p, 4587);
  Gear.give(p, one, "melee", WHIP);
  const again = fill(p);
  t.after(again);
  assert.match(Gear.takeOff(p, one, "melee", E.WEAPON_SLOT), /full/);
  assert.match(Gear.strip(p, one), /full/);
  assert.match(Gear.give(p, one, "melee", 4587), /full/);
  assert.equal(everywhere(p, WHIP), 1);
  assert.equal(one.sets.melee[E.WEAPON_SLOT], WHIP);
  assert.equal(banked(p, 4587), 2);
});

test("it wears only what the player could: levels, boss gear locks and quests", (t) => {
  const low = player(t, { level: 40, gear: {} });
  const weak = naked(low);
  bank(low, WHIP);
  assert.match(Gear.give(low, weak, "melee", WHIP), /can't wear/);
  assert.equal(banked(low, WHIP), 1);
  assert.deepEqual(Gear.optionsFor(low, weak, "melee", E.WEAPON_SLOT), []);
  const p = player(t, { level: 99, gear: {} });
  const one = naked(p);
  bank(p, SCYTHE);
  assert.match(Gear.give(p, one, "melee", SCYTHE), /can't wear/, "the Theatre's, never beaten");
  beat(p, "Theatre of Blood", "HM: Theatre of Blood", "EM: Theatre of Blood");
  assert.equal(Gear.give(p, one, "melee", SCYTHE), null);
  bank(p, NEITIZNOT);
  at.questsDone = false;
  t.after(() => { at.questsDone = true; });
  assert.match(Gear.give(p, one, "melee", NEITIZNOT), /can't wear/, "The Fremennik Isles isn't done");
  at.questsDone = true;
  assert.equal(Gear.give(p, one, "melee", NEITIZNOT), null);
});

test("while it is away its gear stays on", (t) => {
  const p = player(t, { gear: {} });
  const one = naked(p);
  bank(p, WHIP);
  Gear.give(p, one, "melee", WHIP);
  one.trip = { boss: BOSS };
  for (const why of [Gear.takeOff(p, one, "melee", E.WEAPON_SLOT), Gear.give(p, one, "melee", WHIP), Gear.strip(p, one), Gear.bestFromBank(p, one, "melee")]) assert.match(why, /is away/);
  assert.equal(everywhere(p, WHIP), 1);
});

test("Best from bank fills a set with the best there is, and leaves the total as it was", (t) => {
  const p = player(t, { gear: {} });
  const one = naked(p);
  const ids = [WHIP, DEFENDER, NEITIZNOT, FURY, 1277, 1171, 4587, 1127, 1079, TORSO, 4087, DARK_BOW, 9185, 2503, 2497, GLOVES, 4675, 4091, OCCULT];
  for (const id of ids) bank(p, id);
  bank(p, DRAGON_ARROW, 500);
  for (const style of State.STYLES) assert.equal(Gear.bestFromBank(p, one, style), null, style);
  assert.deepEqual([E.WEAPON_SLOT, E.SHIELD_SLOT, E.BODY_SLOT, E.HANDS_SLOT].map((slot) => one.sets.melee[slot]), [WHIP, DEFENDER, TORSO, GLOVES]);
  assert.deepEqual([E.WEAPON_SLOT, E.AMMUNITION_SLOT, E.HANDS_SLOT].map((slot) => one.sets.ranged[slot]), [DARK_BOW, DRAGON_ARROW, GLOVES], "a crossbow has no bolts to fire");
  assert.deepEqual([E.WEAPON_SLOT, E.AMULET_SLOT].map((slot) => one.sets.magic[slot]), [4675, OCCULT]);
  for (const id of ids) assert.equal(everywhere(p, id), 1, `item ${id}`);
  assert.equal(everywhere(p, DRAGON_ARROW), 500);
  assert.match(Gear.bestFromBank(p, one, "melee"), /best your bank has/, "twice changes nothing");
  const none = player(t, { gear: {} });
  assert.match(Gear.bestFromBank(none, naked(none), "melee"), /nothing/);
});

test("a slot offers what the bank and the other sets have, by the power each adds", (t) => {
  const p = player(t, { gear: {} });
  const one = naked(p);
  beat(p, "Alchemical Hydra");
  for (const id of [GLOVES, 22981, WHIP, DARK_BOW, OCCULT]) bank(p, id);
  bank(p, RUNE_ARROW, 100);
  const options = Gear.optionsFor(p, one, "ranged", E.HANDS_SLOT);
  assert.equal(options[0].id, GLOVES);
  assert.ok(options[0].gain > 0 && options[0].styles.length === 3);
  const ferocious = options.find(({ id }) => id === 22981);
  assert.deepEqual([ferocious.gain < 0.005, ferocious.styles], [true, ["melee"]], "melee only");
  assert.deepEqual(Gear.optionsFor(p, one, "ranged", E.WEAPON_SLOT).map(({ id }) => id), [DARK_BOW]);
  Gear.give(p, one, "ranged", DARK_BOW);
  assert.deepEqual(Gear.optionsFor(p, one, "ranged", E.AMMUNITION_SLOT).map(({ id }) => id), [RUNE_ARROW]);
  Gear.give(p, one, "magic", OCCULT);
  delete one.sets.melee[E.AMULET_SLOT];
  assert.ok(Gear.optionsFor(p, one, "melee", E.AMULET_SLOT).every(({ id, own }) => id !== OCCULT || own));
});

test("working out its fights changes nothing about the player", (t) => {
  const p = player(t, { gear: { WEAPON_SLOT: DARK_BOW, AMMUNITION_SLOT: DRAGON_ARROW } });
  p.getInventory().add(new core.Item(385, 5), false);
  p.getInventory().add(new core.Item(RUNE_ARROW, 50), false);
  beat(p, BOSS);
  medal(p, BOSS, "gold");
  bank(p, 2434, 100);
  bank(p, 385, 1000);
  for (const rune of ["AIR", "BLOOD", "SOUL", "WATER", "DEATH"]) bank(p, core.ItemIdentifiers[`${rune}_RUNE`], 1e5);
  const one = companion(p, 99, { melee: at.MELEE, ranged: { WEAPON_SLOT: DARK_BOW, AMMUNITION_SLOT: DRAGON_ARROW }, magic: { WEAPON_SLOT: 21006 } });
  const state = () => JSON.stringify([
    p.getInventory().getItems().map((item) => [item.getId(), item.getAmount()]), p.getEquipment().getItems().map((item) => [item.getId(), item.getAmount()]),
    p.getWeapon?.()?.name ?? null, String(p.getFightType()), p.getSkillManager().getSkills().level, p.getPrayerActive().map(Boolean), p.getBonusManager().getAttackBonus(),
    p.getSpellbook()?.getInterfaceId?.() ?? null, p.getCombat().getAutocastSpell()?.constructor?.name ?? null,
  ]);
  p.getPrayerActive()[core.PrayerHandler.PIETY] = true;
  const before_ = state();
  for (const style of State.STYLES) Gear.fightOf(p, one, style, GRAARDOR);
  at.BossAway.estimate(p, GRAARDOR);
  const plan = () => at.Solo.plan(p, one, GRAARDOR, { boss: BOSS });
  assert.equal(plan().reason, null);
  assert.equal(state(), before_);
  const { fight } = plan();
  p.getSkillManager().setCurrentLevel(core.Skill.STRENGTH, 118, true);
  assert.equal(plan().fight.killsPerHour, fight.killsPerHour, "a trip doesn't go by a potion you just drank");
});

test("beside the player it uses its own ammo from the bank, after what the player needs", (t) => {
  const p = player(t, { gear: { WEAPON_SLOT: DARK_BOW, AMMUNITION_SLOT: DRAGON_ARROW } });
  beat(p, BOSS);
  medal(p, BOSS, "gold");
  const one = companion(p, 99, { WEAPON_SLOT: DARK_BOW, AMMUNITION_SLOT: DRAGON_ARROW });
  const fight = at.BossAway.estimate(p, GRAARDOR);
  const [entry] = [...fight.companion.parts[0].use.values()];
  assert.equal(Number(entry.id), DRAGON_ARROW);
  const request = { player: p, boss: BOSS, fight, kills: 100, reserved: new Map([[DRAGON_ARROW, 40]]), covers: 100, key: null };
  at.Fight.covers(request);
  assert.deepEqual([request.covers, request.key], [0, "companion"], "nothing in the bank");
  bank(p, DRAGON_ARROW, 40 + Math.ceil(entry.perKill * 10) + 1);
  Object.assign(request, { covers: 100, key: null });
  at.Fight.covers(request);
  assert.ok(request.covers >= 10 && request.covers < 12, `${request.covers}`);
  // Paid kill by kill or at once, it's the same number of arrows.
  const had = banked(p, DRAGON_ARROW);
  for (let kill = 0; kill < 10; kill++) at.Fight.paid({ player: p, boss: BOSS, fight, kills: 1, used: new Map() });
  assert.equal(had - banked(p, DRAGON_ARROW), Math.ceil(entry.perKill * 10 - 1e-9));
  assert.ok(one.debt[entry.key] <= 0);
});

// ---------------------------------------------------------------- saves from before the companion

const worn = (slots) => Object.fromEntries(Object.entries(slots).map(([slot, id]) => [E[slot], { id, amount: slot === "AMMUNITION_SLOT" ? 1 : 1, meta: null }]));
const squad = (members, more = {}) => ({ members, picks: 3, alone: true, target: null, raid: { day: "2026-12-01", count: 1 }, seenAt: Date.now() - HOUR, ...more });
const member = (key, name, level, wear, pack = [], more = {}) => ({ key, name, xp: State.xpFor(level), worn: worn(wear), pack: pack.map((id) => ({ id, amount: 1, meta: null })), beside: true, trip: null, debt: {}, news: null, ...more });
/** Logs a save in: what each check of the companion's plugin does. */
function login(p, old) {
  p.setAttribute(State.OLD_ATTRIBUTE, JSON.parse(JSON.stringify(old)));
  at.Plugin._test.away({ player: p });
}
const heldBy = (old, id) => old.members.flatMap((one) => [...Object.values(one.worn), ...one.pack]).filter((stored) => stored.id === id).length;

test("an old squad: the member with the most XP stays, the rest say goodbye and give everything back", (t) => {
  const p = player(t, { gear: {} });
  beat(p, BOSS, "Theatre of Blood");
  const old = squad([
    member("brannock", "Bob", 60, at.MELEE, [GLOVES, 4587]),
    member("merewen", "Merewen", 72, { WEAPON_SLOT: DARK_BOW, AMMUNITION_SLOT: DRAGON_ARROW, BODY_SLOT: 2503, HANDS_SLOT: GLOVES }, [WHIP, OCCULT, 1277, DARK_BOW]),
    member("tazhir", "Tazhir", 41, { WEAPON_SLOT: 4675, BODY_SLOT: 4091 }, [FURY]),
  ], { target: BOSS, alone: false });
  const ids = [...new Set(old.members.flatMap((one) => [...Object.values(one.worn), ...one.pack]).map(({ id }) => id))];
  bank(p, WHIP);
  login(p, old);
  const state = State.stateOf(p);
  const one = state.companion;
  assert.deepEqual([one.key, one.name, State.levelOf(one)], ["merewen", "Merewen", 72]);
  assert.deepEqual([state.alone, state.target, state.leaving, state.owed, state.moved], [false, BOSS, [], [], false]);
  assert.equal(p.getAttribute(State.OLD_ATTRIBUTE), null);
  // Its worn gear in its weapon's set, the backpack where it helps.
  assert.deepEqual([E.WEAPON_SLOT, E.AMMUNITION_SLOT, E.BODY_SLOT, E.HANDS_SLOT].map((slot) => one.sets.ranged[slot]), [DARK_BOW, DRAGON_ARROW, 2503, GLOVES]);
  assert.equal(one.sets.melee[E.WEAPON_SLOT], WHIP);
  assert.equal(one.sets.magic[E.AMULET_SLOT], OCCULT);
  assert.ok(Gear.usedBy(one, GLOVES).length === 3);
  for (const id of ids) assert.equal(everywhere(p, id), heldBy(old, id) + (id === WHIP ? 1 : 0), Gear.itemName(id));
  assert.equal(banked(p, DARK_BOW), 1, "the second one of the same is in the bank");
  assert.equal(banked(p, 1277), 1, "and what helps no set");
  assert.ok(p.said.some((line) => /Bob and Tazhir said goodbye.*in your bank/.test(line)));
  assert.equal(at.Raid.left(p, Date.UTC(2026, 11, 1)), 0);
  const again = JSON.stringify(state);
  at.Plugin._test.away({ player: p });
  assert.equal(JSON.stringify({ ...state, seenAt: 0 }), JSON.stringify({ ...JSON.parse(again), seenAt: 0 }), "done once");
});

test("a full bank: what has no room is kept and offered again, over any number of saves", (t) => {
  const p = player(t, { gear: {} });
  beat(p, BOSS);
  const old = squad([member("brannock", "Brannock", 90, at.MELEE), member("merewen", "Merewen", 80, { WEAPON_SLOT: SCYTHE, HEAD_SLOT: NEITIZNOT }, [FURY, GLOVES])]);
  const again = fill(p);
  let undone = false;
  const undo = () => { if (!undone) { undone = true; again(); } };
  t.after(undo);
  login(p, old);
  let state = State.stateOf(p);
  assert.deepEqual(state.owed.map(({ id }) => id).sort(), [SCYTHE, NEITIZNOT, FURY, GLOVES].sort());
  assert.ok(p.said.some((line) => /bank is full: 4 items wait/.test(line)));
  const request = { player: p, name: "", text: "" };
  at.Plugin._test.hubStatus(request);
  assert.match(request.text, /4 items wait/);
  // Saved and read back.
  p.setAttribute(State.STATE_ATTRIBUTE, JSON.parse(JSON.stringify(state)));
  state = State.stateOf(p);
  assert.equal(Gear.returnOwed(p), 4);
  for (const id of [SCYTHE, FURY, GLOVES]) assert.equal(everywhere(p, id), heldBy(old, id), Gear.itemName(id));
  undo();
  assert.equal(Gear.returnOwed(p), 0);
  for (const id of [SCYTHE, FURY, GLOVES, NEITIZNOT]) assert.equal(everywhere(p, id), heldBy(old, id), Gear.itemName(id));
  assert.equal(banked(p, SCYTHE), 1);
});

test("saved halfway: converted but not yet finished, nothing is lost or given twice", (t) => {
  const p = player(t, { gear: {} });
  beat(p, BOSS);
  const old = squad([member("brannock", "Brannock", 50, at.MELEE, [WHIP]), member("merewen", "Merewen", 40, { WEAPON_SLOT: DARK_BOW })]);
  p.setAttribute(State.OLD_ATTRIBUTE, JSON.parse(JSON.stringify(old)));
  assert.ok(State.hasOne(p));
  State.stateOf(p); // the window was opened first
  assert.equal(p.getAttribute(State.OLD_ATTRIBUTE), null);
  const check = () => { for (const id of [WHIP, DARK_BOW, FURY, DEFENDER]) assert.equal(everywhere(p, id), heldBy(old, id), Gear.itemName(id)); };
  check();
  p.setAttribute(State.STATE_ATTRIBUTE, JSON.parse(JSON.stringify(p.getAttribute(State.STATE_ATTRIBUTE))));
  check();
  Migration.finish(p);
  check();
  Migration.finish(p);
  check();
  assert.equal(banked(p, DARK_BOW), 1);
});

test("trips that were running are paid up to now, once, and end", (t) => {
  const p = player(t, { gear: {} });
  beat(p, BOSS);
  medal(p, BOSS, "silver");
  bank(p, 2434, 2000);
  bank(p, 385, 5000);
  const now = Date.now();
  const trip = { boss: BOSS, npcId: GRAARDOR, msPerKill: HOUR / 7, level: 80, startedAt: now - 10 * HOUR, settledAt: now - 5 * HOUR, progress: 0, kills: 30 };
  const old = squad([member("brannock", "Brannock", 90, at.MELEE, [], { trip: { ...trip } }), member("merewen", "Merewen", 80, at.MELEE, [], { trip: { ...trip } })]);
  const count = () => { const request = { player: p, monster: BOSS, total: null }; at.PM.emitCustomEvent("combat-achievements:count", request); return request.total ?? 0; };
  const had = count();
  p.setAttribute(State.OLD_ATTRIBUTE, JSON.parse(JSON.stringify(old)));
  const request = { player: p, companion: null };
  at.Plugin._test.away(request);
  const made = count() - had;
  assert.ok(made > 2 * 5 * 7 * 0.85 && made <= 70, `${made} kills`);
  assert.equal(request.companion.trips.length, 2, "both told in the recap");
  assert.equal(State.companionOf(p).trip, null);
  at.Plugin._test.away({ player: p });
  assert.equal(count() - had, made);
  for (const id of [WHIP, FURY]) assert.equal(everywhere(p, id), 2, Gear.itemName(id));
});

test("odd saves: no weapon, empty slots, an empty squad", (t) => {
  const p = player(t, { gear: {} });
  beat(p, BOSS);
  const odd = member("tazhir", "Tazhir", 30, { HEAD_SLOT: NEITIZNOT }, [FURY]);
  odd.worn[E.RING_SLOT] = null;
  odd.pack.push({ id: -1, amount: 0 });
  login(p, squad([odd]));
  const one = State.companionOf(p);
  assert.equal(one.sets.melee[E.HEAD_SLOT], NEITIZNOT);
  assert.deepEqual([everywhere(p, NEITIZNOT), everywhere(p, FURY)], [1, 1]);
  const none = player(t, { gear: {} });
  none.setAttribute(State.OLD_ATTRIBUTE, { members: [], picks: 1 });
  assert.equal(State.hasOne(none), false);
  assert.equal(State.stateOf(none).companion, null);
  beat(none, BOSS);
  assert.ok(State.join(none), "a pick not used yet: the companion joins");
});

test("a squad in a save that already knows the companion (an older version ran in between) is not lost", (t) => {
  const old = squad([member("brannock", "Bob", 60, at.MELEE), member("tazhir", "Tazhir", 41, { WEAPON_SLOT: 4675 }, [FURY])]);
  const empty = player(t, { gear: {} });
  beat(empty, BOSS);
  assert.equal(State.companionOf(empty), null);
  login(empty, old);
  assert.equal(State.companionOf(empty).name, "Bob");
  const has = player(t, { gear: {} });
  beat(has, BOSS);
  at.companion(has, 80, { WEAPON_SLOT: 4587 });
  login(has, old);
  assert.equal(State.levelOf(State.companionOf(has)), 80);
  assert.ok(Gear.usedBy(State.companionOf(has), 4587).length);
  for (const p of [empty, has]) for (const id of [WHIP, 4675, FURY]) assert.equal(everywhere(p, id), heldBy(old, id), Gear.itemName(id));
});
