/**
 * The forge (custom, not OSRS): an endgame layer on top of OSRS progression. Key OSRS gear (whip,
 * dragon, Barrows and raid armour, godswords, bows, staves, jewellery, gathering tools;
 * data/forge.json) is forged through tiers I-V for coins, boss tokens and cores, each tier raising
 * its bonuses (a tool: extra resources), adding a coloured icon outline and a numeral. The hub's forge smith ("forge:open") and ::forge open the window.
 */
const Items = require("./forge/Items.Forge");
const Upgrade = require("./forge/Upgrade.Forge");
const Interface = require("./forge/Interface.Forge");
const Tools = require("./forge/Tools.Forge");

module.exports = {
  name: "Forge",
  description: "Forge key OSRS gear and tools through tiers I-V (::forge).",
  register(api) {
    Items.attach(api);
    Upgrade.attach(api);
    Interface.attach(api);
    Tools.attach(api);
  },
};
