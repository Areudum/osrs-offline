"use strict";

/**
 * What to buy next, by the same measure as the sets (Measure.GearGuide.js): every step is a piece, or
 * pieces that only work together, with the damage it adds to the gear it goes on.
 * A candidate is { gear: { slot: id }, cost } (`cost`: its price, or what earning it is worth), as
 * tools/gear-guide/build-upgrades.cjs lists them.
 */
const Guide = require("./Guide.GearGuide");
const Measure = require("./Measure.GearGuide");

/** Smaller gains aren't a step (for each piece of it: an outfit has to be worth changing several). */
const LEAST = 0.015;
/** What a step costs at least, so that a cheap piece that adds next to nothing doesn't come first. */
const FLOOR = 250e3;

/** `gear` with the candidate's pieces on. */
function wearing(gear, { gear: pieces }) {
  const next = { ...gear, ...pieces };
  if (pieces.weapon && Guide.twoHanded(pieces.weapon)) delete next.shield;
  return next;
}

/** [{ candidate, gain, dealt }], the most damage for its cost first. */
function gains(player, style, gear, candidates, measure = (set) => Measure.measure(player, style, set)) {
  const now = measure(gear);
  if (!(now > 0)) return [];
  const twoHanded = gear.weapon > 0 && Guide.twoHanded(gear.weapon);
  return candidates.filter(({ gear: pieces }) => !(twoHanded && pieces.shield && !pieces.weapon) && Object.entries(pieces).some(([slot, id]) => gear[slot] !== id))
    .map((candidate) => { const dealt = measure(wearing(gear, candidate)); return { candidate, dealt, gain: dealt / now - 1 }; })
    .filter(({ candidate, gain }) => gain >= LEAST * Object.keys(candidate.gear).filter((slot) => slot !== "ammo").length)
    .sort((a, b) => worth(b) - worth(a));
}
const worth = ({ gain, candidate }) => Math.log(1 + gain) / Math.max(FLOOR, candidate.cost);

/** The worn gear of the guide's slots, { slot: id }. */
function wornOf(player) {
  return Object.fromEntries(Guide.SLOTS.map(({ key, slot }) => [key, player.getEquipment().getItems()[slot]?.getId?.() ?? -1]).filter(([, id]) => id > 0));
}

/** This player's next steps from what they wear, the best one of each slot; null when they don't wear a weapon of this style. */
function nextFor(player, style, candidates) {
  const gear = wornOf(player);
  const allowed = candidates.filter(({ gear: pieces }) => Object.values(pieces).every((id) => Guide.requirements(player, id).every(({ met }) => met)));
  const owned = (candidate) => Object.values(candidate.gear).every((id) => Guide.owns(player, id));
  const priced = allowed.map((candidate) => (owned(candidate) ? { ...candidate, cost: 0 } : candidate));
  // What is worn as it is: its own charges and enchantments; only the candidate's pieces are taken as filled.
  const now = Measure.measureSlots(player, style, []);
  if (!(now > 0)) return null;
  const steps = gains(player, style, gear, priced, (set) => Measure.measureSlots(player, style, Guide.SLOTS.filter(({ key }) => set[key] !== gear[key]).map(({ key, slot }) => [slot, set[key] ? Measure.filled(set[key], slot) : null])));
  const seen = new Set();
  return steps.filter(({ candidate }) => {
    const slot = candidate.gear.weapon ? "weapon" : Object.keys(candidate.gear)[0];
    if (seen.has(slot)) return false;
    seen.add(slot);
    return true;
  }).map(({ candidate, gain }) => ({ gear: candidate.gear, gain, cost: candidate.cost, from: gear }));
}

module.exports = { gains, wearing, wornOf, nextFor, LEAST };
