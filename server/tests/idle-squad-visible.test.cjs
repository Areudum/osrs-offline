// Run after `yarn build`: node --test tests/idle-squad-visible.test.cjs
// The companions you see (plugins/squad/squad/Visible.Squad.js): in the hub and in the autopilot's
// boss fights, in their gear, nowhere else, and gone again: never left behind.
const assert = require("node:assert/strict");
const { before, after, test } = require("node:test");
const at = require("./helpers/idle-squad.cjs");
const HUB = require("../plugins/world/data/edgeville-hub.json");

const { player, beat, companion, BOSS } = at;
const guild = HUB.npcs.find((npc) => npc.role === "open:squad");
let core;
let Visible;
before(async () => {
  await at.start();
  ({ core, Visible } = at);
});
after(at.stop);
const inHub = (p) => p.setLocation(new core.Location(guild.x, guild.y - 2, 0));
const seen = (p) => [...(Visible.copies.get(p)?.keys() ?? [])];

test("they stand in the hub in their gear, with the cape at 99, and leave when you do", (t) => {
  const p = player(t);
  t.after(() => Visible.remove(p));
  beat(p, BOSS);
  companion(p, "brannock", 99);
  const away = companion(p, "merewen", 70);
  Visible.refresh(p);
  assert.deepEqual(seen(p), [], "nobody follows you around");
  inHub(p);
  Visible.refresh(p);
  assert.deepEqual(seen(p), ["brannock", "merewen"]);
  const { bot } = Visible.copies.get(p).get("brannock");
  const worn = (slot) => bot.getEquipment().getItems()[core.Equipment[slot]]?.getId();
  assert.equal(worn("WEAPON_SLOT"), 4151);
  assert.equal(worn("CAPE_SLOT"), 9748, "the cape of accomplishment");
  assert.equal(Visible.copies.get(p).get("merewen").bot.getEquipment().getItems()[core.Equipment.CAPE_SLOT]?.getId() > 0, false);
  assert.equal(bot.getAttribute("bot-skip-persistence"), true, "never saved");
  Visible.refresh(p);
  assert.equal(Visible.copies.get(p).get("brannock").bot, bot, "the same one while nothing changes");
  away.trip = { boss: BOSS };
  Visible.refresh(p);
  assert.deepEqual(seen(p), ["brannock"], "one on a trip isn't there");
  p.setLocation(new core.Location(3233, 3295, 0));
  Visible.refresh(p);
  assert.deepEqual(seen(p), []);
});

test("they are beside you in an autopilot boss fight, on their own tiles, and gone after it", (t) => {
  const p = player(t);
  t.after(() => Visible.remove(p));
  beat(p, BOSS);
  for (const key of ["brannock", "merewen", "tazhir"]) companion(p, key, 95);
  const real = at.Fight.simulatedNow;
  t.after(() => { at.Fight.simulatedNow = real; });
  at.Fight.simulatedNow = () => ({ names: ["brannock", "merewen", "tazhir"], npc: null, speed: () => 4 });
  Visible.refresh(p);
  assert.equal(seen(p).length, 3);
  const spots = [...Visible.copies.get(p).values()].map(({ spot }) => `${spot.getX()},${spot.getY()}`);
  assert.equal(new Set(spots).size, 3);
  assert.ok(!spots.includes("3233,3295"), "not on you");
  at.Fight.simulatedNow = () => null;
  Visible.refresh(p);
  assert.deepEqual(seen(p), []);
});
