"use strict";

/**
 * How hard a set hits, by the Idle World's own fight maths (SlayerAway.IdleWorld.js): damage a tick
 * with the best attack style or spell it has, on average over monsters of different kinds. Weapons
 * that need charges, darts or ammunition are taken as filled.
 */
const Guide = require("./Guide.GearGuide");
const GearSwitch = require("../idleworld/GearSwitch.IdleWorld");
const SlayerAway = require("../idleworld/SlayerAway.IdleWorld");

/** General Graardor, Commander Zilyana, a Bloodveld and a Dust devil. */
const TARGETS = [2215, 2205, 484, 423];
const TOXIC_BLOWPIPE = 12926;
const DRAGON_DART = 11230;
/** The metadata key of each charged weapon's charges. */
const CHARGES = [
  "trident-charges", "tumekens-shadow-charges", "sanguinesti-staff-charges", "scythe-of-vitur-charges", "eye-of-ayak-charges",
  "bow-of-faerdhinen:charges", "blade-of-saeldor:charges", "dizanas-quiver:charges", "zoryas-tome-charges", "lithic-sceptre-charges", "obligator-charges",
  "warped-sceptre", "accursed-sceptre-charges", "ibans-staff:charges", "revenant-weapon:charges", "webweaver-bow:charges",
];
/** Wilderness weapons also need their ether deposit paid. */
const ACTIVATED = ["accursed-sceptre-deposit", "revenant-weapon:deposit", "webweaver-bow:deposit"];

let core = null;
function bind(api) { core = api.core; }

function filled(itemId, slot) {
  const pile = slot === core.Equipment.AMMUNITION_SLOT || slot === core.Equipment.WEAPON_SLOT;
  const item = new core.Item(itemId, pile && core.ItemDefinition.forId(itemId)?.isStackable?.() ? 5000 : 1);
  for (const key of CHARGES) item.setMetaValue(key, 10000);
  for (const key of ACTIVATED) item.setMetaValue(key, true);
  if (itemId === TOXIC_BLOWPIPE) item.setMetaValue("toxic-blowpipe", { scales: 9000, dartId: DRAGON_DART, dartAmount: 5000 });
  return item;
}

/** Damage a tick of what `fn` fights with; 0 when it isn't this style or can't fire. */
function average(player, style, method, targets) {
  if (GearSwitch.styleOfType(method?.type?.()) !== style) return 0;
  if (style === "ranged" && !core.CombatFactory.checkAmmo(player, 1, true)) return 0;
  let sum = 0;
  for (const npcId of targets) {
    const fight = SlayerAway._test.fightWith(player, npcId);
    if (!(fight.fightTicks > 0)) return 0;
    sum += Math.log(fight.hitpoints / fight.fightTicks);
  }
  return Math.exp(sum / targets.length);
}

/** `slots`: [[worn slot, Item or null]], in place of what the player wears there. */
function measureSlots(player, style, slots, targets = TARGETS) {
  let options = [{}];
  GearSwitch.wearing(player, { slots }, () => { options = GearSwitch.attacks(player, { books: true }) ?? [{}]; });
  return Math.max(0, ...options.map((option) => GearSwitch.wearing(player, { slots, ...option }, (method) => average(player, style, method, targets))));
}

/** A set of the guide's ({ head: id, ... }) on this player's levels. */
function measure(player, style, gear, targets = TARGETS) {
  return measureSlots(player, style, Guide.SLOTS.map(({ key, slot }) => [slot, gear[key] ? filled(gear[key], slot) : null]), targets);
}

module.exports = { bind, filled, measure, measureSlots, TARGETS };
