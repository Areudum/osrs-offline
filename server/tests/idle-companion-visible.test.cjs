// Run after `yarn build`: node --test tests/idle-companion-visible.test.cjs
// The companion you see (plugins/companion/companion/Visible.Companion.js): in the hub and in the autopilot's
// boss fights, in its gear, nowhere else, and gone again: never left behind.
const assert = require("node:assert/strict");
const { before, after, test } = require("node:test");
const at = require("./helpers/idle-companion.cjs");
const HUB = require("../plugins/world/data/edgeville-hub.json");

const { player, beat, companion, BOSS } = at;
const guild = HUB.npcs.find((npc) => npc.role === "open:companion");
let core;
let Visible;
before(async () => {
  await at.start();
  ({ core, Visible } = at);
});
after(at.stop);
const inHub = (p) => p.setLocation(new core.Location(guild.x, guild.y - 2, 0));
const seen = (p) => [...(Visible.copies.get(p)?.keys() ?? [])];

test("it stands in the hub in its gear, with the cape at 99, and leaves when you do", (t) => {
  const p = player(t);
  t.after(() => Visible.remove(p));
  beat(p, BOSS);
  const one = companion(p, 99);
  Visible.refresh(p);
  assert.deepEqual(seen(p), [], "nobody follows you around");
  inHub(p);
  Visible.refresh(p);
  assert.equal(seen(p).length, 1);
  const { bot } = [...Visible.copies.get(p).values()][0];
  const worn = (slot) => bot.getEquipment().getItems()[core.Equipment[slot]]?.getId();
  assert.equal(worn("WEAPON_SLOT"), 4151);
  assert.equal(worn("CAPE_SLOT"), 9748, "the cape of accomplishment");
  assert.equal(bot.getAttribute("bot-skip-persistence"), true, "never saved");
  Visible.refresh(p);
  assert.equal([...Visible.copies.get(p).values()][0].bot, bot, "the same one while nothing changes");
  one.trip = { boss: BOSS };
  Visible.refresh(p);
  assert.deepEqual(seen(p), [], "away on a trip it isn't there");
  one.trip = null;
  Visible.refresh(p);
  p.setLocation(new core.Location(3233, 3295, 0));
  Visible.refresh(p);
  assert.deepEqual(seen(p), []);
});

test("it is beside you in an autopilot boss fight, on its own tile, in the set it fights in, and gone after it", (t) => {
  const p = player(t);
  t.after(() => Visible.remove(p));
  beat(p, BOSS);
  companion(p, 95, { melee: at.MELEE, ranged: { WEAPON_SLOT: 11235 } });
  const real = at.Fight.simulatedNow;
  t.after(() => { at.Fight.simulatedNow = real; });
  at.Fight.simulatedNow = () => ({ names: ["brannock"], npc: null, speed: () => 4, style: () => "ranged" });
  Visible.refresh(p);
  assert.equal(seen(p).length, 1);
  const [{ spot, bot }] = [...Visible.copies.get(p).values()];
  assert.notEqual(`${spot.getX()},${spot.getY()}`, "3233,3295", "not on you");
  assert.equal(bot.getEquipment().getItems()[core.Equipment.WEAPON_SLOT].getId(), 11235);
  at.Fight.simulatedNow = () => null;
  Visible.refresh(p);
  assert.deepEqual(seen(p), []);
});
