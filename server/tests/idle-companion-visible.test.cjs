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
  const real = at.Fight.sceneNow;
  t.after(() => { at.Fight.sceneNow = real; });
  at.Fight.sceneNow = () => ({ landed: true, names: ["brannock"], npc: null, speed: () => 4, style: () => "ranged" });
  Visible.refresh(p);
  assert.equal(seen(p).length, 1);
  const [{ spot, bot }] = [...Visible.copies.get(p).values()];
  assert.notEqual(`${spot.getX()},${spot.getY()}`, "3233,3295", "not on you");
  assert.equal(bot.getEquipment().getItems()[core.Equipment.WEAPON_SLOT].getId(), 11235);
  at.Fight.sceneNow = () => null;
  Visible.refresh(p);
  assert.deepEqual(seen(p), []);
});

test("the Idle button: it teleports out of the hub with you and is beside you as you land, in your own instance too; not when it stays home", (t) => {
  const p = player(t);
  t.after(() => Visible.remove(p));
  beat(p, BOSS);
  companion(p, 50);
  inHub(p);
  Visible.refresh(p);
  const copy = () => [...(Visible.copies.get(p)?.values() ?? [])][0];
  const asked = { player: p, npcId: at.GRAARDOR, started: false };
  at.PM.emitCustomEvent("autopilot:fight-boss", asked);
  assert.equal(asked.started, true);
  const hub = copy();
  hub.bot.isRegistered = () => true;
  hub.bot.setLocation(hub.spot);
  Visible.process(p);
  assert.equal(copy(), hub, "still in the hub until you're gone");
  assert.equal(hub.leaves, true, "casting its own teleport");
  // Landed in an instance, the boss not found yet.
  const area = { isInstance: true };
  p.getPrivateArea = () => area;
  p.setLocation(new core.Location(2864, 5354, 2));
  Visible.process(p);
  const there = copy();
  assert.equal(there.place, "fight");
  assert.equal(there.arrives, true);
  assert.ok(Math.max(Math.abs(there.spot.getX() - 2864), Math.abs(there.spot.getY() - 5354)) <= 2, "beside you");
  there.bot.isRegistered = () => true;
  Visible.process(p);
  assert.equal(there.bot.getArea(), area, "seen in your instance");
  at.State.stateOf(p).idles = false;
  Visible.process(p);
  assert.equal(copy(), undefined, "switched off: it stays home");
});
