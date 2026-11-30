/**
 * Rewards (custom, not OSRS): the August-style reward items and currencies.
 * - Talent point orbs and XP lamps (times your XP rate and bonuses, shown as you pick a skill).
 * - Boss, PvM and skilling tokens earned from kills and skilling; all three pay
 *   the hub's token stores (EdgevilleHub's shops).
 * Numbers live in data/rewards.json.
 */
const Items = require("./rewards/Items.Rewards");
const Tokens = require("./rewards/Tokens.Rewards");

module.exports = {
  name: "Rewards",
  description: "Talent point orbs, XP lamps, and the boss, PvM and skilling token currencies.",
  register(api) {
    Items.attach(api);
    Tokens.attach(api);
  },
};
