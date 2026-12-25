"use strict";
/**
 * Grand orders: a big job for each kingdom, without a deadline (data/trading.json `orders`). Every crate of
 * a wanted good you send there counts, at full price, and it's done when the last one has arrived. It pays
 * part of its worth again, forge material, and a perk for good. After the four of a kingdom, a standing
 * order comes back every week.
 *
 * Saved per kingdom: state.orders[key] = { done, sent: { id: crates }, got: { id: crates }, restAt }.
 */
const { DATA, DAY, KEYS, chance, rankOf } = require("./Common.Trading");

const RULES = DATA.orders;
const NEAR = 1e-6;
const savedOf = (state, key) => ((state.orders ??= {})[key] ??= { done: 0, sent: {}, got: {}, restAt: 0 });

/** Whether a kingdom's finished orders gave a perk. */
const has = (state, key, perk) => RULES[key].slice(0, state.orders?.[key]?.done ?? 0).some((order) => order.perk === perk);
/** The perks won: [{ key, name, does }]. */
const perks = (state) => KEYS.flatMap((key) => RULES[key].slice(0, state.orders?.[key]?.done ?? 0).map(({ name, does }) => ({ key, name, does })));

const crateOf = (key, id) => DATA.kingdoms[key].goods.find(([good]) => good === id);
const worthOf = (key, goods) => Math.round(goods.reduce((sum, [id, crates]) => sum + crateOf(key, id)[2] * crates, 0) * DATA.kingdoms[key].pays);

/**
 * A kingdom's order now: { number, name, goods: [{ id, need, sent, got }], bonus, materials, does?, locked?, restAt? }.
 * `locked` is the rank it waits for; `restAt` when the next standing order comes.
 */
function current(state, key, now) {
  const saved = savedOf(state, key);
  const list = RULES[key];
  const named = list[saved.done];
  const { standing } = RULES;
  let goods = named?.goods;
  if (!named) {
    const from = DATA.kingdoms[key].goods.slice(2);
    goods = [];
    for (let turn = 0; turn < standing.goods; turn++) goods.push([from.splice(Math.floor(chance(state.seed, key, "standing", saved.done, turn) * from.length), 1)[0][0], standing.crates]);
  }
  return {
    number: saved.done,
    name: named?.name ?? standing.names[KEYS.indexOf(key)],
    goods: goods.map(([id, need]) => ({ id, need, sent: Math.min(need, saved.sent[id] ?? 0), got: Math.min(need, saved.got[id] ?? 0) })),
    bonus: Math.round(worthOf(key, goods) * RULES.bonus),
    materials: [RULES.materialOf[key], named ? RULES.materials[saved.done] : standing.materials],
    does: named?.does ?? null,
    locked: named && rankOf(state, key) < saved.done ? saved.done : null,
    restAt: !named && saved.restAt > now ? saved.restAt : null,
  };
}

/** Crates of a good the order still wants, the ones on the road left out. */
function wants(state, key, id, now) {
  const order = current(state, key, now);
  if (order.locked || order.restAt) return 0;
  const good = order.goods.find((entry) => entry.id === id);
  return good ? good.need - good.sent : 0;
}

/** Crates of the order leave: remembers which order they were for. */
function leave(state, key, id, part) {
  const saved = savedOf(state, key);
  saved.sent[id] = (saved.sent[id] ?? 0) + part;
  return saved.done;
}

/** A crate for order `number` arrives; one that came after it was done is only sold. */
function arrive(state, key, number, id, part) {
  const saved = savedOf(state, key);
  if (saved.done === number) saved.got[id] = (saved.got[id] ?? 0) + part;
}

/** Finishes the order when everything is there: returns it, or null. */
function finish(state, key, now) {
  const order = current(state, key, now);
  if (order.locked || order.restAt || order.goods.some(({ need, got }) => got < need - NEAR)) return null;
  Object.assign(savedOf(state, key), { done: order.number + 1, sent: {}, got: {}, restAt: order.number + 1 >= RULES[key].length ? now + RULES.standing.days * DAY : 0 });
  return order;
}

const doneCount = (state) => KEYS.reduce((sum, key) => sum + (state.orders?.[key]?.done ?? 0), 0);

module.exports = { has, perks, current, wants, leave, arrive, finish, doneCount };
