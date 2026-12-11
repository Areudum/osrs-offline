/**
 * Gilded items (custom, not OSRS): a gold version of a piece of OSRS gear, with the same stats and
 * behaviour (an id alias of its base item), drawn in gold: the row's `gilded` flag makes the client
 * recolour every face of the base item's models to gold, keeping each face's light and shade
 * (client/custom/items/CustomObjTypeLoader.ts, rs/config/objtype/ObjModelLoader.ts), so the gold
 * shows in the inventory, on the ground and when worn without hand-made models.
 *
 * Gilded items come from the Sacrifice boon Gilded Drops (plugins/sacrifice). `data/gilded.json`
 * lists the base items that have a gilded version; each one's id is `baseId` plus its place in
 * the list, so the list only ever grows at the end (scripts/generate-gilded-items.cjs adds to it).
 * Loads before the item loader (plugins/items), which reads the rows it registers.
 *
 * "gilded:of" { itemId } -> gildedId; "gilded:base-of" { itemId } -> baseId: for other plugins.
 */
const DATA = require("./data/gilded.json");

const GOLD_OUTLINE = 0xffc020;
const gildedIds = new Map(DATA.items.map((baseId, index) => [baseId, DATA.baseId + index]));
const baseIds = new Map([...gildedIds].map(([base, gilded]) => [gilded, base]));

let core;

function customRows() {
  const rows = [];
  for (const [baseId, id] of gildedIds) {
    const base = core.CacheDefinitions.getItem(baseId);
    if (!base?.name || base.name === "null") continue;
    rows.push({
      id,
      baseItemId: baseId,
      objType: { name: `Gilded ${base.name.charAt(0).toLowerCase()}${base.name.slice(1)}`, gilded: true, iconOutline: GOLD_OUTLINE },
      itemDef: { tradeable: false },
    });
  }
  return rows;
}

/** The gilded version of an item, or null when it has none. */
const gildedOf = (itemId) => gildedIds.get(Number(itemId)) ?? null;
/** A gilded item's base item, or null for any other item. */
const baseOf = (itemId) => baseIds.get(Number(itemId)) ?? null;

module.exports = {
  name: "Gilded",
  description: "Gold versions of OSRS gear, with the same stats (from the Sacrifice boon Gilded Drops).",
  DATA, gildedOf, baseOf,
  register(api) {
    core = api.core;
    api.registerDefinitionSource("custom-items", { name: "gilded", load: customRows });
    for (const [baseId, id] of gildedIds) core.ItemAliases?.register?.(id, baseId);
    api.onCustomEvent("gilded:of", (request) => { request.gildedId = gildedOf(request?.itemId); });
    api.onCustomEvent("gilded:base-of", (request) => { request.baseId = baseOf(request?.itemId); });
  },
};
