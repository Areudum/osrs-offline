/**
 * The forge (custom, not OSRS): an endgame layer on top of OSRS progression. Key OSRS gear (whip,
 * dragon and Barrows armour, godswords, bows, robes, jewellery; data/forge.json) is forged through
 * tiers I-V once its skill is prestiged, each tier raising its bonuses, adding a coloured icon
 * outline and a numeral. The hub's forge smith ("forge:open") and ::forge open the window.
 */
const Items = require("./forge/Items.Forge");
const Upgrade = require("./forge/Upgrade.Forge");
const Interface = require("./forge/Interface.Forge");

module.exports = {
  name: "Forge",
  description: "Forge key OSRS gear through tiers I-V after prestige (::forge).",
  register(api) {
    Items.attach(api);
    Upgrade.attach(api);
    Interface.attach(api);
  },
};
