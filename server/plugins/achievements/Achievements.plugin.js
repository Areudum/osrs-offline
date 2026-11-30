/**
 * Achievements (custom, not OSRS): August-style tiers (Starter to Heroic) of goals across levels,
 * talents, slaying, slayer, clues, chests, prestige, idle mode and bosses (data/achievements.json).
 * Progress counts from game events; a finished achievement pays its tier's rewards and talent
 * point orbs at once. ::achievements opens the window (the talent window's look); ::achshop the
 * achievement shop (achievements/Shop.Achievements.js), where its points buy perks and boxes.
 */
const Tracker = require("./achievements/Tracker.Achievements");
const Interface = require("./achievements/Interface.Achievements");
const Shop = require("./achievements/Shop.Achievements");
const Points = require("./achievements/Points.Achievements");
const Progress = require("./achievements/Progress.Achievements");

module.exports = {
  name: "Achievements",
  description: "August-style achievements in seven tiers, paying talent point orbs, XP lamps, mystery boxes, tokens and points for the achievement shop (::achshop).",
  register(api) {
    Tracker.attach(api);
    Interface.attach(api);
    Shop.attach(api);
    Points.attach(api);
    Progress.attach(api);
  },
};
