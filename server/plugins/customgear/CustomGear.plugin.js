/**
 * Custom gear (custom, not OSRS): all-style equipment that sits above its OSRS counterpart in its
 * slot (data/custom-gear.json), each a recoloured OSRS item with its own bonuses. Sold in the PvM
 * Token Store. Loads before the item loader (plugins/items), which reads the rows it registers.
 */
const { gear: GEAR } = require("./data/custom-gear.json");

function customRows() {
  return GEAR.map((item) => ({
    id: item.id,
    baseItemId: item.base,
    objType: {
      name: item.name,
      examine: item.examine,
      recolorFrom: item.recolor.map(([from]) => from),
      recolorTo: item.recolor.map(([, to]) => to),
    },
    itemDef: { bonuses: item.bonuses, tradeable: false },
  }));
}

module.exports = {
  name: "CustomGear",
  description: "All-style custom equipment above its OSRS counterpart, sold for PvM tokens.",
  GEAR,
  register(api) {
    api.registerDefinitionSource("custom-items", { name: "custom-gear", load: customRows });
  },
};
