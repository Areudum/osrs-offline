"use strict";
/**
 * What the caravans' goods are to the forge (plugins/forge): from tier III a tier also takes the item's
 * style material (Ember for melee, Tide steel for ranged, Frostglass for magic; the item's skill decides,
 * data `styles`), and the last tier takes all three and a Forge heart. The Forgemaster's contract takes a
 * tenth off the coins.
 */
const Common = require("./Common.TradeGoods");

const DATA = Common.DATA.forge;

/** The style an item is forged in. */
const styleOf = (item) => DATA.styles[item.skill] ?? "melee";

/** [{ id, amount }] a tier takes on top of the forge's own. */
function materials(item, tier) {
  if (tier >= DATA.lastTier) return [...Object.values(DATA.materials).map((id) => ({ id, amount: DATA.lastEach })), { id: DATA.heart, amount: 1 }];
  const amount = DATA.perTier[tier] ?? 0;
  return amount > 0 ? [{ id: DATA.materials[styleOf(item)], amount }] : [];
}

/** The part of the coins the player pays. */
const coinShare = (player) => (player && Common.owns(player, DATA.contract.owned) ? DATA.contract.share : 1);

module.exports = { styleOf, materials, coinShare };
