"use strict";
/**
 * What the kingdoms pay and ask for: prices, requests and news. Nothing here changes anything; it's all
 * worked out from the saved state and the clock, so the same moment always gives the same answer.
 *
 * - A full crate pays its worth in coins (1,000 GP is 1 coin) times the kingdom's `pays`. Every crate
 *   sold lowers that good's price by 15%, down to 40%, and it recovers over the days (Kingdoms settles it).
 * - Every three days a kingdom asks for two goods it buys: they pay half more and count double for favour.
 * - A crate a grand order wants (Orders.Trading.js) pays its full price and doesn't lower it.
 * - A reselling good (sea glass, spices, frost wax) has a price of its own that the news moves. The next
 *   three days' news is known too.
 */
const Common = require("./Common.Trading");
const Orders = require("./Orders.Trading");
const Road = require("./Road.Trading");

const { DATA, HOUR, DAY, KEYS, chance, rankOf, bestRank } = Common;
const PERIOD = DATA.newsDays * DAY;

const periodOf = (now) => Math.floor(now / PERIOD);
/** Milliseconds until the news changes. */
const newsIn = (now) => (periodOf(now) + 1) * PERIOD - now;

/** The goods a kingdom buys from this player, reselling goods last: [{ id, crate, worth, resell? }]. */
function goodsOf(state, key) {
  const own = DATA.kingdoms[key].goods.slice(0, DATA.kinds[rankOf(state, key)]).map(([id, crate, worth]) => ({ id, crate, worth }));
  return [...own, ...DATA.resell.filter((route) => route.to === key).map((route) => ({ id: route.item, crate: route.stack, worth: route.sells, resell: route }))];
}
const goodOf = (state, key, id) => goodsOf(state, key).find((good) => good.id === id) ?? null;

/** The goods a kingdom asks for at `now`: two, or three once its order gave that. */
function requests(state, key, now) {
  const left = goodsOf(state, key).filter((good) => !good.resell).map((good) => good.id);
  const asked = [];
  for (const turn of Orders.has(state, key, "asks") ? ["a", "b", "c"] : ["a", "b"]) {
    if (left.length) asked.push(...left.splice(Math.floor(chance(state.seed, key, periodOf(now), turn) * left.length), 1));
  }
  return asked;
}

/** The news about a reselling good `ahead` periods from now: { times, words }. */
function newsOf(state, route, now, ahead = 0) {
  let roll = chance(state.seed, route.item, periodOf(now) + ahead);
  return DATA.resellNews.find((entry) => (roll -= entry.chance) < 0) ?? DATA.resellNews[2];
}

/** The share of its full price a good pays after `sold` crates. */
const share = (state, sold) => Math.max(DATA.floor, 1 - Road.best(state, "drop", DATA.drop) * sold);

/**
 * What one crate (or `part` of one) of a good pays now: { coins, favour, share, request, order }. `more`
 * crates of it go before, `ordered` of them for the kingdom's grand order.
 */
function crate(state, key, good, now, { more = 0, ordered = 0, part = 1, triple = false } = {}) {
  const order = !good.resell && Orders.wants(state, key, good.id, now) - ordered > 1e-6;
  const left = order ? 1 : share(state, (state.sold[key]?.[good.id] ?? 0) + more - ordered);
  const request = !good.resell && requests(state, key, now).includes(good.id);
  const full = good.resell ? good.worth * newsOf(state, good.resell, now).times : good.worth * DATA.kingdoms[key].pays;
  const coins = Math.max(1, Math.round(full * left * part * (request ? Road.best(state, "request", DATA.request) : 1)));
  return { coins: coins * (triple ? 3 : 1), favour: coins * (request ? 2 : 1), share: left, request, order };
}

/**
 * What a list of crates holds and pays, from what `stock(id)` says is there:
 * [{ id, triple, good, amount, part, coins, favour, share, request, order }], leaving out the ones with nothing to put in.
 */
function quote(state, key, plan, stock, now) {
  const used = new Map();
  const sold = new Map();
  const ordered = new Map();
  const out = [];
  plan.forEach(({ id, triple = false }, index) => {
    const good = goodOf(state, key, id);
    if (!good) return;
    const amount = Math.min(good.crate, stock(id) - (used.get(id) ?? 0));
    if (!(amount > 0)) return;
    const part = amount / good.crate;
    const price = crate(state, key, good, now, { more: sold.get(id) ?? 0, ordered: ordered.get(id) ?? 0, part, triple });
    out.push({ index, id, triple, good, amount, part, ...price });
    used.set(id, (used.get(id) ?? 0) + amount);
    sold.set(id, (sold.get(id) ?? 0) + part);
    if (price.order) ordered.set(id, (ordered.get(id) ?? 0) + part);
  });
  return out;
}

/**
 * Crates to add to `plan`, up to `room` in all: what the grand order still wants first, then the
 * best-paying ones; none that pays under `least` of its price, or less than a good to sell on cost.
 */
function best(state, key, plan, room, stock, now, least = DATA.floor) {
  const chosen = [...plan];
  for (const { id } of Orders.current(state, key, now).goods) {
    while (chosen.length < room) {
      const with_ = quote(state, key, [...chosen, { id }], stock, now);
      if (!with_.at(-1)?.order || with_.at(-1).index !== chosen.length) break;
      chosen.push({ id });
    }
  }
  while (chosen.length < room) {
    let top = null;
    const before = quote(state, key, chosen, stock, now).length;
    for (const good of goodsOf(state, key)) {
      const with_ = quote(state, key, [...chosen, { id: good.id }], stock, now);
      const last = with_.at(-1);
      // Goods to sell on wait for better news rather than go for less than they cost.
      if (good.resell && with_.length > before && last.coins < good.resell.price * last.amount) continue;
      if (with_.length > before && last.id === good.id && last.share >= least - 1e-9 && (!top || last.coins > top.coins)) top = last;
    }
    if (!top) break;
    chosen.push({ id: top.id });
  }
  return chosen;
}

module.exports = { DATA, KEYS, HOUR, DAY, PERIOD, chance, rankOf, bestRank, newsIn, goodsOf, goodOf, requests, newsOf, share, crate, quote, best };
