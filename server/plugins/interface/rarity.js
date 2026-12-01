/**
 * One rarity colour scale for every custom system (custom): Common white, Uncommon green, Rare
 * blue, Epic purple, Legendary orange. The mystery boxes and loot keys are coloured by it, the
 * case reel tints cells by worth on it, rare drop lines by their odds, and the client's loot beams
 * and ground item names use the same colours for their value tiers (GroundItemsConfig defaults).
 */
const RARITY = [
  { key: "common", name: "Common", colour: "ffffff", rgb: 0xffffff, dim: 0x9a9a9a },
  { key: "uncommon", name: "Uncommon", colour: "3fd63f", rgb: 0x3fd63f },
  { key: "rare", name: "Rare", colour: "3c8cff", rgb: 0x3c8cff },
  { key: "epic", name: "Epic", colour: "b45cff", rgb: 0xb45cff },
  { key: "legendary", name: "Legendary", colour: "ff981f", rgb: 0xff981f },
];
const BY_KEY = Object.fromEntries(RARITY.map((step) => [step.key, step]));

/** Worth, as the loot beams tier it: 10k, 100k, 1M and 10M coins start each step. */
const VALUE_STEPS = [0, 10_000, 100_000, 1_000_000, 10_000_000];
/** Odds: 1 in 100, 400, 2,000 and 10,000 start each step. */
const ODDS_STEPS = [0, 1 / 100, 1 / 400, 1 / 2000, 1 / 10000];

function byValue(value) {
  let index = 0;
  for (let i = 0; i < VALUE_STEPS.length; i++) if (value >= VALUE_STEPS[i]) index = i;
  return RARITY[index];
}

function byChance(chance) {
  let index = 0;
  for (let i = 1; i < ODDS_STEPS.length; i++) if (chance > 0 && chance <= ODDS_STEPS[i]) index = i;
  return RARITY[index];
}

module.exports = { RARITY, BY_KEY, byValue, byChance, VALUE_STEPS, ODDS_STEPS };
