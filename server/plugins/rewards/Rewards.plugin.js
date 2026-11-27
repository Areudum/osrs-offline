/**
 * Rewards (custom, not OSRS): the August-style reward items and currencies.
 * - Talent point orbs, XP lamps (times your XP rate) and XP tokens (a 30-minute boost).
 * - Boss, PvM and skilling tokens earned from kills and skilling, and AFK points; all four pay
 *   the hub's token stores (EdgevilleHub's shops).
 * Numbers live in data/rewards.json.
 */
const Items = require("./rewards/Items.Rewards");
const Tokens = require("./rewards/Tokens.Rewards");

module.exports = {
  name: "Rewards",
  description: "Talent point orbs, XP lamps and tokens, and the boss, PvM, skilling token and AFK point currencies.",
  register(api) {
    Items.attach(api);
    Tokens.attach(api);
  },
};
