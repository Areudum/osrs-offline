/**
 * Items made from nothing (custom, not OSRS): their own models for the bag, both bodies and the icon.
 * They're written in tools/workshop/items and built into data/artisan-items.json and data/models/artisan
 * by tools/workshop (docs/item-workshop.md); don't edit those by hand. Loads before the item loader
 * (plugins/items), which reads the rows it registers.
 */
const ITEMS = require("./data/artisan-items.json");

module.exports = {
  name: "Artisan",
  description: "Original items built by the item workshop.",
  ITEMS,
  register(api) {
    api.registerDefinitionSource("custom-items", { name: "artisan", load: () => ITEMS });
  },
};
