"use strict";
/**
 * The road: the places a caravan passes, and what it finds there (data/trading.json `road`). What a trip
 * finds, and where, is settled when it leaves, so looking often or not at all gives the same. The fuller
 * the caravan, the better its chance. Curios are found nowhere else: each once, and it helps for good.
 */
const { DATA, chance, bestRank } = require("./Common.Trading");
const Orders = require("./Orders.Trading");

const RULES = DATA.road;
const between = ([low, high], roll) => low + Math.floor(roll * (high - low + 1));
const one = (list, roll) => list[Math.min(list.length - 1, Math.floor(roll * list.length))];

const curios = (state) => DATA.curios.filter(({ key }) => state.curios?.includes(key));
/** What a found curio makes a number, else `plain`. */
const best = (state, what, plain) => curios(state).find((entry) => entry[what] !== undefined)?.[what] ?? plain;
/** Hours the curios take off a trip there. */
const sooner = (state, to) => curios(state).filter((entry) => entry.from === to && entry.hours).reduce((sum, entry) => sum + entry.hours, 0);

/** The chance that a trip finds something, `full` of its crates filled; `luck`: the owner's (Road Finder). */
const odds = (state, to, full = 1, luck = 1) => Math.min(1, luck * RULES.odds[to] * full * best(state, "finds", 1) * (Orders.has(state, to, "finds") ? 2 : 1));

/**
 * What trip number `trip` finds: { id, amount, stop, curio? } or null. `sure`: a Lucky star. `coming` are
 * the curios other caravans are bringing home already.
 */
function find(state, to, trip, full, { sure = false, coming = [], luck = 1 } = {}) {
  const roll = (what) => chance(state.seed, "road", trip, what);
  if (!sure && roll("any") >= odds(state, to, full, luck)) return null;
  const stop = one([0, 1, 3, 4], roll("stop"));
  const { finds } = RULES;
  let kind = roll("kind");
  const took = (share) => (kind -= share) < 0;
  if (took(finds.curio)) {
    const left = DATA.curios.filter((entry) => entry.from === to && !state.curios?.includes(entry.key) && !coming.includes(entry.key));
    if (left.length) { const curio = one(left, roll("which")); return { id: curio.id, amount: 1, stop, curio: curio.key }; }
    return { id: DATA.orders.materialOf[to], amount: 1, stop };
  }
  if (took(finds.treasure)) return { id: one(DATA.smuggler.treasures.filter((entry) => entry.rank <= Math.max(1, Math.min(2, bestRank(state)))), roll("which")).id, amount: 1, stop };
  if (took(finds.material)) return { id: DATA.orders.materialOf[to], amount: 1, stop };
  if (took(finds.vials)) return { id: one(RULES.vialsOf[to], roll("which")), amount: between(RULES.vials, roll("amount")), stop };
  return { id: DATA.resell.find((route) => route.from === to).item, amount: between(RULES.goods, roll("amount")), stop };
}

/** Where a caravan is: { stop, place, progress, back, seen } - `seen`: it has reached what it finds. */
function where(caravan, now) {
  const progress = Math.max(0, Math.min(1, (now - caravan.leftAt) / Math.max(1, caravan.backAt - caravan.leftAt)));
  const stops = RULES.stops[caravan.to];
  const stop = Math.min(stops.length - 1, Math.floor(progress * stops.length));
  return { stop, place: stops[stop], progress, back: stop > 2, seen: !!caravan.find && stop >= caravan.find.stop };
}

module.exports = { curios, best, sooner, odds, find, where, stops: RULES.stops };
