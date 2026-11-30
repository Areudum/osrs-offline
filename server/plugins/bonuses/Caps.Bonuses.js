/**
 * Bonus caps (data/bonuses.json), applied where each bonus lands:
 * - capDropRules(rules): a kill's tagged drop-rate rules ({ bonus: name }) multiply to at most
 *   1 + cap; past it they are scaled down together, each keeping its share.
 * - capTokens(request): "rewards:token-multiplier" requests carry `bonuses` [{ name, multiplier }]
 *   for the bonus part; the product of those is held to 1 + cap and the rest of the multiplier
 *   (a boss tier, a variant) is kept.
 * - capChance(base, chance, cap): a "1 in chance" made at most (1 + cap) times likelier.
 */
const DATA = require("./data/bonuses.json");

const CAPS = DATA.caps;
const product = (values) => values.reduce((total, value) => total * value, 1);

function capDropRules(rules) {
  const tagged = rules.filter((rule) => rule.bonus && Number.isFinite(rule.multiplier) && rule.multiplier > 0);
  const combined = product(tagged.map((rule) => rule.multiplier));
  const limit = 1 + CAPS.dropRate / 100;
  if (combined <= limit) return rules;
  // Every tagged rule shrinks by the same power, so the product lands on the cap.
  const power = Math.log(limit) / Math.log(combined);
  for (const rule of tagged) rule.multiplier = Math.pow(rule.multiplier, power);
  return rules;
}

function capTokens(request) {
  const bonuses = Array.isArray(request.bonuses) ? request.bonuses : [];
  const bonus = product(bonuses.map((entry) => entry.multiplier).filter((value) => value > 0));
  const limit = 1 + CAPS.tokens / 100;
  if (bonus <= limit || !(request.multiplier > 0)) return request.multiplier;
  request.multiplier = (request.multiplier / bonus) * limit;
  return request.multiplier;
}

function capChance(base, chance, cap) {
  if (!(base > 0) || !(chance > 0)) return chance;
  return Math.max(chance, base / (1 + cap / 100));
}

module.exports = { CAPS, capDropRules, capTokens, capChance, product };
