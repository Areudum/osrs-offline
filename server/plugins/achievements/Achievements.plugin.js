/**
 * Achievements (custom, not OSRS): August-style tiers (Starter to Heroic) of goals across levels,
 * talents, slaying, slayer, clues, chests, prestige, idle mode and bosses (data/achievements.json).
 * Progress counts from game events; a finished achievement pays its tier's rewards and talent
 * point orbs at once. ::achievements opens the window (the talent window's look).
 */
const Tracker = require("./achievements/Tracker.Achievements");
const Interface = require("./achievements/Interface.Achievements");

module.exports = {
  name: "Achievements",
  description: "August-style achievements in seven tiers, paying talent point orbs, XP lamps, coins and tokens.",
  register(api) {
    Tracker.attach(api);
    Interface.attach(api);
  },
};
