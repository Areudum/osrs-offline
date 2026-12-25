"use strict";
/** Shared by the trading units: the numbers (data/trading.json), the clock, saved chances and ranks. */
const DATA = require("../data/trading.json");

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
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

module.exports = { DATA, HOUR, DAY, KEYS, chance, rankOf, bestRank };
