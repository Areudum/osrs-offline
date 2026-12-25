"use strict";
/**
 * What the kingdoms pay and ask for: prices, requests and news. Nothing here changes anything; it's all
 * worked out from the saved state and the clock, so the same moment always gives the same answer.
 *
 * - A full crate pays its worth in coins (1,000 GP is 1 coin) times the kingdom's `pays`. Every crate
 *   sold lowers that good's price by 15%, down to 40%, and it recovers over the days (Kingdoms settles it).
 * - Every three days a kingdom asks for two goods it buys: they pay half more and count double for favour.
 * - A reselling good (sea glass, spices, frost wax) has a price of its own that the news moves. The next
 *   three days' news is known too.
 */
const DATA = require("../data/trading.json");

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const PERIOD = DATA.newsDays * DAY;
const KEYS = Object.keys(DATA.kingdoms);

/** A number from 0 to 1 that is always the same for the same words. */
function chance(...words) {
  let hash = 2166136261;
  for (const letter of words.join("|")) hash = Math.imul(hash ^ letter.charCodeAt(0), 16777619);
  hash = Math.imul(hash ^ (hash >>> 15), 2246822507);
  hash = Math.imul(hash ^ (hash >>> 13), 3266489909);
  return ((hash ^ (hash >>> 16)) >>> 0) / 4294967296;
}

const rankOf = (state, key) => DATA.ranks.filter((need) => (state.favour[key] ?? 0) >= need).length - 1;
const bestRank = (state) => Math.max(...KEYS.map((key) => rankOf(state, key)));
const periodOf = (now) => Math.floor(now / PERIOD);
/** Milliseconds until the news changes. */
const newsIn = (now) => (periodOf(now) + 1) * PERIOD - now;

/** The goods a kingdom buys from this player, reselling goods last: [{ id, crate, worth, resell? }]. */
function goodsOf(state, key) {
  const own = DATA.kingdoms[key].goods.slice(0, DATA.kinds[rankOf(state, key)]).map(([id, crate, worth]) => ({ id, crate, worth }));
  return [...own, ...DATA.resell.filter((route) => route.to === key).map((route) => ({ id: route.item, crate: route.stack, worth: route.sells, resell: route }))];
}
const goodOf = (state, key, id) => goodsOf(state, key).find((good) => good.id === id) ?? null;

/** The two goods a kingdom asks for at `now`. */
function requests(state, key, now) {
  const own = goodsOf(state, key).filter((good) => !good.resell);
  const at = periodOf(now);
  const first = Math.floor(chance(state.seed, key, at, "a") * own.length);
  const second = (first + 1 + Math.floor(chance(state.seed, key, at, "b") * (own.length - 1))) % own.length;
  return [own[first].id, own[second].id];
}

/** The news about a reselling good `ahead` periods from now: { times, words }. */
function newsOf(state, route, now, ahead = 0) {
  let roll = chance(state.seed, route.item, periodOf(now) + ahead);
  return DATA.resellNews.find((entry) => (roll -= entry.chance) < 0) ?? DATA.resellNews[2];
}

/** The share of its full price a good pays after `sold` crates. */
const share = (sold) => Math.max(DATA.floor, 1 - DATA.drop * sold);

/** What one crate (or `part` of one) of a good pays now: { coins, favour, share, request }. `more` crates of it go before. */
function crate(state, key, good, now, { more = 0, part = 1, triple = false } = {}) {
  const left = share((state.sold[key]?.[good.id] ?? 0) + more);
  const request = !good.resell && requests(state, key, now).includes(good.id);
  const full = good.resell ? good.worth * newsOf(state, good.resell, now).times : good.worth * DATA.kingdoms[key].pays;
  const coins = Math.max(1, Math.round(full * left * part * (request ? DATA.request : 1)));
  return { coins: coins * (triple ? 3 : 1), favour: coins * (request ? 2 : 1), share: left, request };
}

/**
 * What a list of crates holds and pays, from what `stock(id)` says is there:
 * [{ id, triple, good, amount, part, coins, favour, share, request }], leaving out the ones with nothing to put in.
 */
function quote(state, key, plan, stock, now) {
  const used = new Map();
  const sold = new Map();
  const out = [];
  plan.forEach(({ id, triple = false }, index) => {
    const good = goodOf(state, key, id);
    if (!good) return;
    const amount = Math.min(good.crate, stock(id) - (used.get(id) ?? 0));
    if (!(amount > 0)) return;
    const part = amount / good.crate;
    out.push({ index, id, triple, good, amount, part, ...crate(state, key, good, now, { more: sold.get(id) ?? 0, part, triple }) });
    used.set(id, (used.get(id) ?? 0) + amount);
    sold.set(id, (sold.get(id) ?? 0) + part);
  });
  return out;
}

/** The best-paying crates to add to `plan`, up to `room` in all; none that pays under `least` of its price. */
function best(state, key, plan, room, stock, now, least = DATA.floor) {
  const chosen = [...plan];
  while (chosen.length < room) {
    let top = null;
    const before = quote(state, key, chosen, stock, now).length;
    for (const good of goodsOf(state, key)) {
      const with_ = quote(state, key, [...chosen, { id: good.id }], stock, now);
      const last = with_.at(-1);
      if (with_.length > before && last.id === good.id && last.share >= least - 1e-9 && (!top || last.coins > top.coins)) top = last;
    }
    if (!top) break;
    chosen.push({ id: top.id });
  }
  return chosen;
}

module.exports = { DATA, KEYS, HOUR, DAY, PERIOD, chance, rankOf, bestRank, newsIn, goodsOf, goodOf, requests, newsOf, share, crate, quote, best };
