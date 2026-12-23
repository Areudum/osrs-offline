// Run after `yarn build`: node --test tests/idle-squad-gear.test.cjs
// The Squad's gear (plugins/squad/squad/Gear.Squad.js): real items between the bank and a companion,
// never two and never none; what a companion may wear; Best from bank and Copy my gear; and that
// working out a companion's fight leaves the player as they were.
const assert = require("node:assert/strict");
const { before, after, test } = require("node:test");
const at = require("./helpers/idle-squad.cjs");

const { player, beat, medal, companion, bank, banked, everywhere, GRAARDOR, BOSS } = at;
const [WHIP, DEFENDER, NEITIZNOT, FURY, TWO_HANDER, TRIDENT, SCYTHE, RUNE_ARROW, DRAGON_ARROW, DARK_BOW] = [4151, 12954, 10828, 6585, 1319, 11907, 22325, 892, 11212, 11235];
let core;
let Gear;
let Roster;
let E;
before(async () => {
  await at.start();
  ({ core, Gear, Roster } = at);
  E = core.Equipment;
});
after(at.stop);
const naked = (p, key = "brannock", level = 50) => companion(p, key, level, {});

test("an item is in one place: on, off, swapped, packed and stripped", (t) => {
  const p = player(t, { gear: {} });
  const member = naked(p);
  for (const id of [WHIP, DEFENDER, TWO_HANDER, NEITIZNOT]) bank(p, id);
  const total = () => [WHIP, DEFENDER, TWO_HANDER, NEITIZNOT].map((id) => everywhere(p, id));
  const steps = [
    () => Gear.wear(p, member, WHIP), () => Gear.wear(p, member, DEFENDER), () => Gear.wear(p, member, NEITIZNOT),
    () => Gear.wear(p, member, TWO_HANDER), // two hands: the whip and the defender go home
    () => Gear.pack(p, member, WHIP), () => Gear.wear(p, member, DEFENDER), // and the two-hander goes for the defender
    () => Gear.unpack(p, member, 0), () => Gear.wear(p, member, WHIP), () => Gear.takeOff(p, member, E.HEAD_SLOT), () => Gear.strip(p, member),
  ];
  for (const step of steps) {
    assert.equal(step(), null);
    assert.deepEqual(total(), [1, 1, 1, 1]);
  }
  assert.deepEqual([member.worn, member.pack], [{}, []]);
  assert.equal(Gear.wear(p, member, FURY), "There's no Amulet of fury in your bank.");
  assert.equal(member.worn[E.AMULET_SLOT], undefined);
});

test("a two-hander takes both hands", (t) => {
  const p = player(t, { gear: {} });
  const member = naked(p);
  for (const id of [WHIP, DEFENDER, TWO_HANDER]) bank(p, id);
  Gear.wear(p, member, WHIP);
  Gear.wear(p, member, DEFENDER);
  Gear.wear(p, member, TWO_HANDER);
  assert.deepEqual(Object.values(member.worn).map(({ id }) => id), [TWO_HANDER]);
  assert.deepEqual([banked(p, WHIP), banked(p, DEFENDER)], [1, 1]);
});

test("charges stay on the item, there and back", (t) => {
  const p = player(t, { gear: {} });
  const member = naked(p);
  beat(p, "Kraken");
  const trident = new core.Item(TRIDENT, 1, { charges: 1234 });
  p.getBank(0).add(trident, true);
  assert.equal(Gear.wear(p, member, TRIDENT), null);
  assert.deepEqual(member.worn[E.WEAPON_SLOT].meta, { charges: 1234 });
  assert.equal(banked(p, TRIDENT), 0);
  Gear.takeOff(p, member, E.WEAPON_SLOT);
  const back = p.getBank(0).getItems().find((item) => item?.getId?.() === TRIDENT);
  assert.deepEqual(back.getMeta(), { charges: 1234 });
});

test("a full bank moves nothing", (t) => {
  const p = player(t, { gear: {} });
  const member = naked(p);
  bank(p, WHIP);
  Gear.wear(p, member, WHIP);
  const tab = p.getBank(0);
  const real = tab.getAddableAmount;
  for (const each of p.getBanks()) if (each) each.getAddableAmount = () => 0;
  assert.match(Gear.takeOff(p, member, E.WEAPON_SLOT), /full/);
  assert.equal(everywhere(p, WHIP), 1);
  assert.equal(member.worn[E.WEAPON_SLOT].id, WHIP);
  assert.equal(typeof real, "function");
});

test("companions wear only what the player could: levels, and boss gear locks", (t) => {
  const low = player(t, { level: 40, gear: {} });
  const member = naked(low);
  bank(low, WHIP);
  assert.match(Gear.wear(low, member, WHIP), /can't wear/);
  assert.equal(banked(low, WHIP), 1);
  assert.deepEqual(Gear.optionsFor(low, member, E.WEAPON_SLOT), []);
  const p = player(t, { level: 99, gear: {} });
  const other = naked(p);
  bank(p, SCYTHE);
  assert.match(Gear.wear(p, other, SCYTHE), /can't wear/, "the Theatre's, never beaten");
  beat(p, "Theatre of Blood", "HM: Theatre of Blood", "EM: Theatre of Blood");
  assert.equal(Gear.wear(p, other, SCYTHE), null);
});

test("quests count as they do for the player", (t) => {
  const p = player(t, { level: 99, gear: {} });
  const member = naked(p);
  bank(p, NEITIZNOT);
  at.questsDone = false;
  t.after(() => { at.questsDone = true; });
  assert.match(Gear.wear(p, member, NEITIZNOT), /can't wear/, "The Fremennik Isles isn't done");
  at.questsDone = true;
  assert.equal(Gear.wear(p, member, NEITIZNOT), null);
});

test("on a trip its gear stays on", (t) => {
  const p = player(t, { gear: {} });
  const member = naked(p);
  bank(p, WHIP);
  Gear.wear(p, member, WHIP);
  member.trip = { boss: BOSS };
  for (const why of [Gear.takeOff(p, member, E.WEAPON_SLOT), Gear.wear(p, member, WHIP), Gear.pack(p, member, WHIP), Gear.bestFromBank(p, member, GRAARDOR)]) assert.match(why, /on a trip/);
  assert.equal(everywhere(p, WHIP), 1);
});

test("Copy my gear puts on what the bank has and names the rest", (t) => {
  const p = player(t);
  const member = naked(p);
  for (const id of [WHIP, NEITIZNOT]) bank(p, id);
  const { missing, why } = Gear.copyMine(p, member);
  assert.equal(why, null);
  assert.deepEqual(Object.values(member.worn).map(({ id }) => id).sort(), [WHIP, NEITIZNOT].sort());
  assert.equal(missing.length, 4);
  assert.ok(missing.includes("Amulet of fury"));
  assert.equal(p.getEquipment().getAmount(WHIP), 1, "yours stays on you");
});

test("Best from bank finds the best set for the boss, and leaves the total as it was", (t) => {
  const p = player(t);
  beat(p, BOSS);
  const member = naked(p);
  const ids = [WHIP, DEFENDER, NEITIZNOT, FURY, 1277, 1171, 4587, 1127, 1079, 10551, 4087, DARK_BOW];
  for (const id of ids) bank(p, id);
  bank(p, DRAGON_ARROW, 500);
  assert.equal(Gear.bestFromBank(p, member, GRAARDOR), null);
  assert.equal(member.worn[E.WEAPON_SLOT].id, WHIP);
  assert.equal(member.worn[E.SHIELD_SLOT].id, DEFENDER);
  assert.equal(member.worn[E.BODY_SLOT].id, 10551);
  for (const id of ids) assert.equal(banked(p, id) + Gear.allOf(member).filter((stored) => stored.id === id).length, 1, `item ${id}`);
  const first = Gear.fightOf(p, member, GRAARDOR).killsPerHour;
  assert.equal(Gear.bestFromBank(p, member, GRAARDOR), null);
  assert.equal(Gear.fightOf(p, member, GRAARDOR).killsPerHour, first, "twice changes nothing");
  assert.match(Gear.bestFromBank(player(t), naked(player(t)), GRAARDOR), /Nothing/);
});

test("a switch in the backpack is used where it's better", (t) => {
  const p = player(t);
  const member = companion(p, "brannock", 50, { WEAPON_SLOT: 1277, HEAD_SLOT: NEITIZNOT }); // bronze sword
  const slow = Gear.fightOf(p, member, GRAARDOR);
  member.pack.push({ id: WHIP, amount: 1, meta: null });
  const fast = Gear.fightOf(p, member, GRAARDOR);
  assert.ok(fast.killsPerHour > slow.killsPerHour * 1.5);
  assert.ok(fast.loadout.items.some((item) => (item.itemId ?? item.id ?? item.getId?.() ?? item) === WHIP) || fast.loadout.switched);
});

test("working out their fights changes nothing about the player", (t) => {
  const p = player(t, { gear: { WEAPON_SLOT: DARK_BOW, AMMUNITION_SLOT: DRAGON_ARROW } });
  p.getInventory().add(new core.Item(385, 5), false);
  p.getInventory().add(new core.Item(RUNE_ARROW, 50), false);
  beat(p, BOSS);
  medal(p, BOSS, "gold");
  bank(p, 2434, 100);
  bank(p, 385, 1000);
  const member = companion(p, "brannock", 99, at.MELEE, { pack: [TWO_HANDER] });
  const state = () => JSON.stringify([
    p.getInventory().getItems().map((item) => [item.getId(), item.getAmount()]), p.getEquipment().getItems().map((item) => [item.getId(), item.getAmount()]),
    p.getWeapon?.()?.name ?? null, String(p.getFightType()), p.getSkillManager().getSkills().level, p.getPrayerActive().map(Boolean), p.getBonusManager().getAttackBonus(),
  ]);
  p.getPrayerActive()[core.PrayerHandler.PIETY] = true;
  const before_ = state();
  Gear.fightOf(p, member, GRAARDOR);
  at.BossAway.estimate(p, GRAARDOR);
  assert.equal(at.Trips.plan(p, member, BOSS).reason, null);
  Gear.bonuses(member);
  Gear.styleOf(p, member);
  assert.equal(state(), before_);
  const { fight } = at.Trips.plan(p, member, BOSS);
  p.getSkillManager().setCurrentLevel(core.Skill.STRENGTH, 118, true);
  assert.equal(at.Trips.plan(p, member, BOSS).fight.killsPerHour, fight.killsPerHour, "a trip doesn't go by a potion you just drank");
});

test("beside the player they use their own ammo from the bank, after what the player needs", (t) => {
  const p = player(t, { gear: { WEAPON_SLOT: DARK_BOW, AMMUNITION_SLOT: DRAGON_ARROW } });
  beat(p, BOSS);
  medal(p, BOSS, "gold");
  companion(p, "brannock", 99, { WEAPON_SLOT: DARK_BOW, AMMUNITION_SLOT: DRAGON_ARROW });
  const fight = at.BossAway.estimate(p, GRAARDOR);
  const [part] = fight.squad.parts;
  const [entry] = [...part.use.values()];
  assert.equal(Number(entry.id), DRAGON_ARROW);
  assert.ok(entry.perKill > 0);
  const request = { player: p, boss: BOSS, fight, kills: 100, reserved: new Map([[DRAGON_ARROW, 40]]), covers: 100, key: null };
  at.Fight.covers(request);
  assert.deepEqual([request.covers, request.key], [0, "brannock"], "nothing in the bank");
  const need = Math.ceil(entry.perKill * 10) + 1;
  bank(p, DRAGON_ARROW, 40 + need);
  Object.assign(request, { covers: 100, key: null });
  at.Fight.covers(request);
  assert.ok(request.covers >= 10 && request.covers < 12, `${request.covers}`);
  // Paid kill by kill or at once, it's the same number of arrows.
  const member = Roster.membersOf(p)[0];
  const had = banked(p, DRAGON_ARROW);
  for (let kill = 0; kill < 10; kill++) at.Fight.killed(p, BOSS, GRAARDOR, fight.squad.parts);
  assert.equal(had - banked(p, DRAGON_ARROW), Math.ceil(entry.perKill * 10 - 1e-9));
  assert.ok(member.debt[entry.key] <= 0);
});
