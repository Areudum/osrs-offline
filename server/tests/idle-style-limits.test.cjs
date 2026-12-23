// Attack styles that can't hurt a boss (idleworld/StyleLimits.IdleWorld.js): the away maths, the idle
// plan's warning and the autopilot's simulated fight all refuse them.
const test = require("node:test");
const assert = require("node:assert/strict");
const at = require("./helpers/idle-companion.cjs");
let SlayerAway;
let Limits;
let BossFight;

test.before(async () => {
  await at.start();
  SlayerAway = require("../plugins/idleworld/SlayerAway.IdleWorld");
  Limits = require("../plugins/idleworld/StyleLimits.IdleWorld");
  BossFight = require("../plugins/idleworld/BossFight.IdleWorld");
});
test.after(() => at.stop());

const WHIP = { WEAPON_SLOT: 4151 };
const HALBERD = { WEAPON_SLOT: 3204 };
const CROSSBOW = { WEAPON_SLOT: 9185, AMMUNITION_SLOT: 9243 };
const TRIDENT = { WEAPON_SLOT: 11907 };
const NPC = { kree: 3162, zulrah: 2042, kraken: 494, dusk: 7851, leviathan: 12214, zuk: 7706, tekton: 7540, olmHead: 7554, graardor: 2215, aviansie: 3170 };

test("every monster named in the data is one the game has", () => {
  const known = new Set();
  for (let id = 0; id < at.core.CacheDefinitions.getCounts().npcs; id++) known.add(at.core.CacheDefinitions.getNpc(id)?.name);
  for (const { names } of Limits.DATA.monsters) for (const name of names) assert.ok(known.has(name), name);
});

test("a whip can't hurt what melee can't reach, a halberd reaches some of it", (t) => {
  const whip = at.player(t, { gear: WHIP });
  for (const key of ["kree", "zulrah", "kraken", "leviathan", "zuk", "olmHead", "aviansie"]) assert.equal(SlayerAway.estimate(whip, NPC[key]).killsPerHour, 0, key);
  for (const key of ["dusk", "tekton", "graardor"]) assert.ok(SlayerAway.estimate(whip, NPC[key]).killsPerHour > 0, key);
  const halberd = at.player(t, { gear: HALBERD });
  for (const key of ["kree", "zulrah", "aviansie"]) assert.ok(SlayerAway.estimate(halberd, NPC[key]).killsPerHour > 0, key);
  for (const key of ["kraken", "leviathan", "zuk", "olmHead"]) assert.equal(SlayerAway.estimate(halberd, NPC[key]).killsPerHour, 0, key);
});

test("ranged bounces off Dusk and Tekton, and does a seventh to the Kraken", (t) => {
  const p = at.player(t, { gear: CROSSBOW });
  assert.equal(SlayerAway.estimate(p, NPC.dusk).killsPerHour, 0);
  assert.equal(SlayerAway.estimate(p, NPC.tekton).killsPerHour, 0);
  const kraken = SlayerAway.estimate(p, NPC.kraken);
  assert.ok(kraken.killsPerHour > 0 && Limits.share(NPC.kraken, "Kraken", "ranged") < 0.15);
  assert.ok(SlayerAway.estimate(p, NPC.kree).killsPerHour > 0);
});

test("the plan says so before you leave, by the boss's name", (t) => {
  const p = at.player(t, { gear: WHIP });
  at.bank(p, 385, 1000);
  const plan = at.BossAway.plan(p, NPC.kree);
  assert.equal(plan.canIdle, false);
  assert.match(plan.reason, /^You can't hurt Kree'arra\. It flies too high for melee\./);
  assert.match(at.BossAway.plan(p, NPC.zulrah).reason, /^You can't hurt Zulrah\. Melee can't reach it\./);
  assert.equal(at.BossAway.plan(p, NPC.graardor).canIdle, true);
});

test("a ranged weapon in the backpack is used where melee can't reach", (t) => {
  const p = at.player(t, { gear: WHIP });
  p.getInventory().addItem(new at.core.Item(9185, 1));
  p.getInventory().addItem(new at.core.Item(9243, 500));
  const fight = SlayerAway.estimate(p, NPC.kree);
  assert.ok(fight.killsPerHour > 0);
  assert.equal(fight.loadout.style, "ranged");
});

test("the autopilot's simulated fight stops with the reason", (t) => {
  const p = at.player(t, { gear: WHIP });
  const npc = new at.core.NPC(NPC.kree, p.getLocation().clone());
  npc.setRegistered(true);
  t.after(() => npc.setRegistered(false));
  assert.match(BossFight.tick(p, BossFight.start(p, npc), 10), /can't hurt Kree'arra/);
  at.dress(p, CROSSBOW);
  assert.equal(BossFight.tick(p, BossFight.start(p, npc), 10), null);
});
