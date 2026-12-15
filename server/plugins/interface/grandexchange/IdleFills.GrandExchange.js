/**
 * Idle World fill times (custom, not OSRS): the market is always there at the guide price, but an
 * offer that meets it fills after a short, item-dependent wait instead of at once, in a few parts
 * when it is large. Tuned in data/ge-idle-fills.json.
 */
const RULES = require("../data/ge-idle-fills.json");

/** "basic", "mid" or "rare", from the item's market quote ({ volume, limit }) and guide price. */
function bucketOf(quote, guide) {
  const volume = Number(quote?.volume);
  const limit = Number(quote?.limit);
  const hasVolume = Number.isFinite(volume) && volume > 0;
  const hasLimit = Number.isFinite(limit) && limit > 0;
  if ((hasLimit && limit <= RULES.rare.maxLimit) || !hasVolume || volume < RULES.rare.maxVolume ||
      guide >= RULES.rare.minPrice) return "rare";
  if (guide <= RULES.basic.maxPrice && ((hasLimit && limit >= RULES.basic.minLimit) || volume >= RULES.basic.minVolume))
    return "basic";
  return "mid";
}

/**
 * The wait before an offer of `quantity` completes, and its partial fills before that:
 * { bucket, delay, steps: [{ after, filled }] }, `filled` counted from the start, `after` in ms.
 */
function plan(quote, guide, quantity, random = Math.random) {
  const bucket = bucketOf(quote, guide);
  const { minMs, maxMs } = RULES.buckets[bucket];
  const amount = Math.max(1, Math.floor(Number(quantity) || 1));
  const limit = Number(quote?.limit);
  // A share of the buy limit; unlimited items count as a full share once they are large.
  const share = Number.isFinite(limit) && limit > 0 ? Math.min(1, amount / limit)
    : Math.min(1, amount / RULES.partialMinQuantity);
  const fraction = RULES.spread * random() + (1 - RULES.spread) * share;
  const delay = Math.round(minMs + (maxMs - minMs) * Math.min(1, Math.max(0, fraction)));

  const parts = amount >= RULES.partialMinQuantity
    ? Math.min(amount, 2 + Math.floor(random() * (RULES.maxSteps - 1))) : 1;
  const steps = [];
  let filled = 0;
  for (let part = 1; part < parts; part++) {
    const after = Math.round(delay * (part + 0.6 * (random() - 0.5)) / parts);
    const target = Math.round(amount * (part + 0.6 * (random() - 0.5)) / parts);
    filled = Math.max(filled + 1, Math.min(amount - (parts - part), target));
    steps.push({ after: Math.max(1, Math.min(delay - 1, after)), filled });
  }
  return { bucket, delay, steps };
}

module.exports = { bucketOf, plan, RULES };
