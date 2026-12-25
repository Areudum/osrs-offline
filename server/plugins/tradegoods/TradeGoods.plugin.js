/**
 * What the goods the trade caravans bring do (Idle World only, custom; docs/trading.md): overloads,
 * flasks and potions, fishing bait and the treasure net, the herb burner and the other tools, the Sun
 * King's hourglass, and the enchantments put on forged weapons at the forge. Each works live and in the
 * away calculation (plugins/idle, plugins/idleworld). The caravans and shops are plugins/trading.
 */
const Common = require("./tradegoods/Common.TradeGoods");
const units = [
  require("./tradegoods/Drinks.TradeGoods"),
  require("./tradegoods/Fishing.TradeGoods"),
  require("./tradegoods/Tools.TradeGoods"),
  require("./tradegoods/HerbBurner.TradeGoods"),
  require("./tradegoods/Hourglass.TradeGoods"),
  require("./tradegoods/Enchantments.TradeGoods"),
];

module.exports = {
  name: "TradeGoods",
  description: "What the trade caravans' goods do: overloads, tools, the hourglass and weapon enchantments.",
  register(api) {
    Common.bind(api);
    for (const unit of units) unit.attach(api);
  },
};
