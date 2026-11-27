/**
 * Item sacrifice (custom, not OSRS, after the August private server): give up tradeable items
 * at the hub's Elder Chaos druid for points (1 per 1,000 coins of GE value), then spend them on
 * permanent perks in eight categories (data/sacrifice.json). ::sacrifice opens the perk window.
 */
const Perks = require("./sacrifice/Perks.Sacrifice");
const Interface = require("./sacrifice/Interface.Sacrifice");

module.exports = {
  name: "Sacrifice",
  description: "Sacrifice tradeable items for points and spend them on permanent perks (::sacrifice).",
  register(api) {
    Perks.attach(api);
    Interface.attach(api);
  },
};
