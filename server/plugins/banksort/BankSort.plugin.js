/**
 * Bank sorting (custom, not OSRS): the bank's "?" button (bankmain:bank_tut, relabelled "Sort
 * bank" by the client) and ::sortbank put every item in its category's tab, in a fixed order,
 * the same way every time. With autoSortOnOpen the bank is sorted each time it opens, and a
 * deposit of an item the bank doesn't hold yet goes straight to the tab its category has.
 * Tabs, rules and orders: data/bank-sort.json.
 */
const DATA = require("./data/bank-sort.json");

const AUTO_ATTRIBUTE = "bank-sort:auto"; // true/false: sorting on open on or off (::autosort)
const BUTTON_ATTRIBUTE = "bank-sort:tutorial-button"; // true: the "?" plays the tutorial again (::banktutorial)
const CUSTOM_FIRST_ID = 50000; // this server's own items (data/definitions/custom-items.json)

let api;
let core;
const regexes = new Map();
const regex = (source) => {
  if (!regexes.has(source)) regexes.set(source, new RegExp(source, "i"));
  return regexes.get(source);
};
const CATEGORY_INDEX = new Map(DATA.categories.map((category, index) => [category.key, index]));
const cache = new Map(); // item id -> category key

function unnoted(id) {
  const definition = core.ItemDefinition.forId(id);
  return definition?.isNoted?.() ? definition.unNote() : id;
}

function wearSlot(definition) {
  try {
    return definition.getEquipmentType().getSlot();
  } catch {
    return -1;
  }
}

function actions(id) {
  try {
    return (core.CacheDefinitions.getItem(id)?.inventoryActions ?? []).filter(Boolean).map((action) => String(action).toLowerCase());
  } catch {
    return [];
  }
}

/** The category key an item sorts into (first matching rule). */
function categoryOf(itemId) {
  const id = unnoted(itemId);
  if (cache.has(id)) return cache.get(id);
  const definition = core.ItemDefinition.forId(id);
  const name = (definition?.getName?.() ?? "").toLowerCase();
  const slot = wearSlot(definition);
  const wearable = slot >= 0;
  let found = "misc";
  for (const rule of DATA.rules) {
    if (rule.ids && !rule.ids.includes(id)) continue;
    if (rule.custom === true && id < CUSTOM_FIRST_ID) continue;
    if (rule.wearable !== undefined && rule.wearable !== wearable) continue;
    if (rule.wearSlots && !rule.wearSlots.includes(slot)) continue;
    if (rule.action && !actions(id).includes(rule.action.toLowerCase())) continue;
    if (rule.tradeable !== undefined && (definition?.isTradeable?.() !== false) !== rule.tradeable) continue;
    if (rule.match && !regex(rule.match).test(name)) continue;
    found = rule.category;
    break;
  }
  cache.set(id, found);
  return found;
}

function value(item) {
  try {
    return (item.getDefinition().getValue?.() ?? 0) * Math.max(1, item.getAmount());
  } catch {
    return 0;
  }
}

/** Comparator for a tab's sort order. */
function comparator(kind) {
  const nameOf = (item) => (core.ItemDefinition.forId(item.getId())?.getName?.() ?? "").toLowerCase();
  const byName = (a, b) => nameOf(a).localeCompare(nameOf(b)) || a.getId() - b.getId();
  if (kind === "slot") {
    const rank = (item) => {
      const index = DATA.slotOrder.indexOf(wearSlot(item.getDefinition()));
      return index === -1 ? DATA.slotOrder.length : index;
    };
    return (a, b) => rank(a) - rank(b) || value(b) - value(a) || byName(a, b);
  }
  if (kind === "value") return (a, b) => value(b) - value(a) || byName(a, b);
  if (kind === "dose") {
    const base = (item) => nameOf(item).replace(/\(\d\)$/, "").trim();
    const dose = (item) => Number((nameOf(item).match(/\((\d)\)$/) ?? [])[1] ?? 0);
    return (a, b) => base(a).localeCompare(base(b)) || dose(b) - dose(a) || a.getId() - b.getId();
  }
  return byName;
}

const tabs = () => Array.from({ length: core.Bank.TOTAL_BANK_TABS }, (_, tab) => tab).filter((tab) => tab !== core.Bank.BANK_SEARCH_TAB_INDEX);

/**
 * Sorts the whole bank: every item (placeholders too) into its category, categories in order,
 * the main category in the main tab and each other non-empty one in the next tab. Returns the
 * tab names used, in order.
 */
function sortBank(player) {
  const all = [];
  for (const tab of tabs()) for (const item of player.getBank(tab).getValidItems()) all.push(item.clone());
  const groups = DATA.categories.map(() => []);
  for (const item of all) groups[CATEGORY_INDEX.get(categoryOf(item.getId())) ?? CATEGORY_INDEX.get("misc")].push(item);
  groups.forEach((group, index) => group.sort(comparator(DATA.categories[index].sort)));
  // The main tab holds the main category; the rest fill tabs 1-9 in order. With more than nine
  // non-empty categories (there are nine), the last ones share the last tab.
  const order = [groups[0], ...groups.slice(1).filter((group) => group.length)];
  const names = [DATA.categories[0].name, ...DATA.categories.slice(1).filter((_, index) => groups[index + 1].length).map((category) => category.name)];
  const usable = tabs();
  const contents = usable.map(() => []);
  order.forEach((group, index) => contents[Math.min(index, usable.length - 1)].push(...group));
  usable.forEach((tab, index) => {
    const bank = player.getBank(tab);
    const capacity = bank.getItems().length;
    const items = Array.from({ length: capacity }, (_, slot) => contents[index][slot] ?? new core.Item(-1, 0));
    bank.setItems(items);
  });
  if (core.Bank.isOpen(player)) player.getBank(0).refreshItems();
  return names.slice(0, usable.length);
}

/** "bank:new-item-tab": an item the bank doesn't hold goes to the tab that has its category. */
function newItemTab(request) {
  const { player, itemId } = request;
  if (request.tab !== null && request.tab !== undefined) return;
  const category = categoryOf(itemId);
  if (category === "main") {
    request.tab = 0;
    return;
  }
  for (const tab of tabs().slice(1)) {
    const items = player.getBank(tab).getValidItems();
    if (items.length && categoryOf(items[0].getId()) === category) {
      if (player.getBank(tab).getFreeSlots() > 0) request.tab = tab;
      return;
    }
  }
}

function sortCommand({ player }) {
  const names = sortBank(player);
  player.sendMessage(`<col=ff981f>Bank sorted: ${names.join(", ")}.</col>`);
  return true;
}

function autoCommand({ player }) {
  const on = player.getAttribute(AUTO_ATTRIBUTE) !== true;
  player.setAttribute(AUTO_ATTRIBUTE, on);
  player.sendMessage(on ? "Your bank now sorts itself whenever you open it." : "Your bank no longer sorts itself when you open it; the Sort bank button still does.");
  return true;
}

function bankOpened({ player }) {
  const choice = player.getAttribute(AUTO_ATTRIBUTE);
  if (choice === false || (choice !== true && !DATA.autoSortOnOpen)) return;
  if (player?.isPlayerBot?.() === true) return;
  sortBank(player);
}

module.exports = {
  name: "BankSort",
  description: "One-click bank sorting into fixed category tabs (the bank's Sort button, ::sortbank).",
  DATA,
  _test: { categoryOf, sortBank, newItemTab },
  register(pluginApi) {
    api = pluginApi;
    core = pluginApi.core;
    pluginApi.persistAttribute(AUTO_ATTRIBUTE, null);
    pluginApi.registerCommand("sortbank", sortCommand, undefined, "Sort your bank into its category tabs");
    pluginApi.registerCommand("autosort", autoCommand, undefined, "Turn sorting the bank on open on or off");
    pluginApi.persistAttribute(BUTTON_ATTRIBUTE, false);
    pluginApi.registerCommand("banktutorial", ({ player }) => {
      const tutorial = player.getAttribute(BUTTON_ATTRIBUTE) !== true;
      player.setAttribute(BUTTON_ATTRIBUTE, tutorial);
      player.sendMessage(tutorial ? "The bank's button now plays the bank tutorial; ::banktutorial again to make it sort." : "The bank's button sorts your bank again.");
      return true;
    }, undefined, "Switch the bank's Sort button to the bank tutorial and back");
    pluginApi.onCustomEvent("bank:sort-button", (request) => {
      if (!request.player || request.player.getAttribute(BUTTON_ATTRIBUTE) === true) return;
      sortCommand({ player: request.player });
      request.handled = true;
    });
    pluginApi.onCustomEvent("bank:new-item-tab", newItemTab);
    pluginApi.onCustomEvent("bank:opened", bankOpened);
  },
};
