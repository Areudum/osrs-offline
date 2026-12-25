/**
 * What the collection log holds, read from the cache (loaded on first use):
 *   tab structs 471-475: param 682 name, 683 enum (category key -> category struct), 684 tab index
 *   category struct:     param 689 name, 690 enum (position -> item)
 * A category's "global" number (the search list's third argument, as captured) is its key plus
 * the key ranges of the tabs before it: bosses 0-56, raids 57-59, clues 60-70, minigames 71-92,
 * other 93-123.
 */
const TAB_STRUCTS = [471, 472, 473, 474, 475];
/**
 * Pages the cache doesn't have (`addPage`), after a tab's own: the client gets their struct and enum, and
 * the tab's longer list, with `contentRows` at login. Ids far above the cache's, kept for good (counts are
 * saved by struct).
 */
const PAGES = [];
const PAGE_STRUCT = 990100;
const PAGE_ENUM = 990200;

let CacheDefinitions;
let ItemDefinition;
let data = null;

function load() {
  if (data) return data;
  const tabs = [];
  const categoriesByStruct = new Map();
  const categoriesByItem = new Map();
  let offset = 0;
  for (const struct of TAB_STRUCTS) {
    const params = CacheDefinitions.getStructParams(struct);
    const tab = { struct, index: Number(params.get(684)), name: String(params.get(682)), categories: [], offset };
    for (const [key, categoryStruct] of CacheDefinitions.getEnumValues(Number(params.get(683)))) {
      const categoryParams = CacheDefinitions.getStructParams(Number(categoryStruct));
      const items = [...CacheDefinitions.getEnumValues(Number(categoryParams.get(690))).values()].map(Number);
      const category = { key: Number(key), struct: Number(categoryStruct), name: String(categoryParams.get(689)), items, tab };
      tab.categories.push(category);
      categoriesByStruct.set(category.struct, category);
      for (const item of new Set(items)) {
        if (!categoriesByItem.has(item)) categoriesByItem.set(item, []);
        categoriesByItem.get(item).push(category);
      }
    }
    PAGES.filter((page) => page.tab === tab.name).forEach((page) => {
      const category = { key: Math.max(...tab.categories.map(({ key }) => key)) + 1, struct: page.struct, name: page.name, items: page.items, tab, page };
      tab.categories.push(category);
      categoriesByStruct.set(category.struct, category);
      for (const item of page.items) categoriesByItem.set(item, [...(categoriesByItem.get(item) ?? []), category]);
    });
    tab.categories.sort((a, b) => a.key - b.key);
    tab.maxKey = Math.max(...tab.categories.map((category) => category.key));
    offset += tab.maxKey + 1;
    tabs.push(tab);
  }
  tabs.sort((a, b) => a.index - b.index);
  // The log counts an item once however many categories list it, and a tab's count takes only the
  // items no earlier tab has: an Abyssal dagger (Abyssal Sire and Slayer) moves Bosses, not Other.
  // As captured, the five tab maximums always add up to collection_count_max.
  const counted = new Set();
  for (const tab of tabs) {
    tab.items = new Set(tab.categories.flatMap((category) => category.items).filter((item) => !counted.has(item)));
    tab.items.forEach((item) => counted.add(item));
  }
  const maxCategorySize = Math.max(...tabs.flatMap((tab) => tab.categories.map((category) => category.items.length)));
  data = { tabs, categoriesByStruct, categoriesByItem, categoryTotal: offset, itemTotal: categoriesByItem.size, maxCategorySize };
  return data;
}

/** Adds a page to a tab: { tab: "Other", number (its own, for good), name, items }. Call it while registering. */
function addPage({ tab, number, name, items }) {
  if (PAGES.some((page) => page.struct === PAGE_STRUCT + number)) return;
  PAGES.push({ tab, name, items, struct: PAGE_STRUCT + number, enum: PAGE_ENUM + number });
  data = null;
}
/** What the client needs for the added pages, or null without any. */
function contentRows() {
  if (!PAGES.length) return null;
  const changed = tabs().filter((tab) => tab.categories.some(({ page }) => page));
  return [
    { key: "structOverrides", rows: PAGES.map((page) => ({ structId: page.struct, params: { 689: page.name, 690: page.enum } })) },
    { key: "enumOverrides", rows: [
      ...changed.map((tab) => ({ enumId: Number(CacheDefinitions.getStructParams(tab.struct).get(683)), entries: tab.categories.map(({ key, struct }) => [key, struct]) })),
      ...PAGES.map((page) => ({ enumId: page.enum, entries: page.items.map((id, index) => [index, id]) })),
    ] },
  ];
}

const tabs = () => load().tabs;
const isLogged = (itemId) => load().categoriesByItem.has(itemId);
const categoriesOf = (itemId) => load().categoriesByItem.get(itemId) ?? [];
const categoryByKey = (tab, key) => tab.categories.find((category) => category.key === key) ?? null;
const globalIndex = (category) => category.tab.offset + category.key;
/** The category a search result's global number points to, or null. */
function categoryByGlobal(global) {
  const tab = tabs().find((candidate) => global >= candidate.offset && global <= candidate.offset + candidate.maxKey);
  return tab ? categoryByKey(tab, global - tab.offset) : null;
}

module.exports = function attachData(api) {
  CacheDefinitions = api.core.CacheDefinitions;
  ItemDefinition = api.core.ItemDefinition;
  api.onPlayerLogin(({ player }) => {
    const rows = contentRows();
    if (rows) player.getPacketSender().sendContentData?.("collection-log", rows);
  });
};

/** An item's name, or undefined. */
function itemName(itemId) {
  return CacheDefinitions.getItem(itemId)?.name ?? ItemDefinition?.forId(itemId)?.getName?.();
}

Object.assign(module.exports, { addPage, contentRows, TAB_STRUCTS, itemName, load, tabs, isLogged, categoriesOf, categoryByKey, globalIndex, categoryByGlobal });
