/**
 * Bank sorting (custom, not OSRS): the bank's "?" button (bankmain:bank_tut, relabelled "Sort
 * bank" by the client) and ::sortbank put every item in its category's tab, laid out on the
 * bank's grid (Layout.BankSort.js: armour sets as columns, potions beside food), the same way every time. With autoSortOnOpen (always in the Idle World) the bank is sorted each time it opens, and a
 * deposit of an item the bank doesn't hold yet goes straight to the tab its category has.
 * Tabs, rules, orders and layouts: data/bank-sort.json.
 */
const DATA = require("./data/bank-sort.json");
const Layout = require("./Layout.BankSort");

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
    if (rule.not && regex(rule.not).test(name)) continue;
    found = rule.category;
    break;
  }
  cache.set(id, found);
  return found;
}

/** Where a tab's groups put an item, or UNRANKED when none names it. */
function rankOf(category, name) {
  let rank = 0;
  for (const group of category.groups ?? []) {
    for (const pattern of group) {
      if (regex(pattern).test(name)) return rank;
      rank++;
    }
  }
  return Layout.UNRANKED;
}

/** What the layout needs to know about a bank item (Layout.BankSort.js). */
function entryOf(item, category) {
  const id = unnoted(item.getId());
  const definition = core.ItemDefinition.forId(id);
  const name = definition?.getName?.() ?? "";
  const needs = definition?.getRequirements?.() ?? [];
  const melee = Math.max(needs[0] ?? 0, needs[2] ?? 0);
  const ranged = needs[4] ?? 0;
  const magic = needs[6] ?? 0;
  return {
    item, id, name, slot: wearSlot(definition),
    value: definition?.getValue?.() ?? 0, // each, so a stack growing never moves it
    level: Math.max(0, ...Array.from(needs, Number).filter(Number.isFinite)),
    style: magic > 0 && magic >= ranged && magic >= melee ? 2 : ranged > 0 && ranged >= melee ? 1 : 0, // melee, ranged, magic
    rank: rankOf(category, name),
    food: actions(id).includes("eat"),
  };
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
  groups.forEach((group, index) => {
    const category = DATA.categories[index];
    const entries = group.map((item) => entryOf(item, category));
    groups[index] = Layout.arrange(category.layout, entries, { herbs: DATA.herbs }).map((entry) => entry.item);
  });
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

/** Whether this player's bank sorts itself on open: their own choice, else the world's default. */
function sortsOnOpen(player) {
  const choice = player.getAttribute(AUTO_ATTRIBUTE);
  if (choice === true || choice === false) return choice;
  return process.env.IDLE_WORLD === "1" ? DATA.autoSortOnOpenIdleWorld : DATA.autoSortOnOpen;
}

function autoCommand({ player }) {
  const on = !sortsOnOpen(player);
  player.setAttribute(AUTO_ATTRIBUTE, on);
  player.sendMessage(on ? "Your bank now sorts itself whenever you open it." : "Your bank no longer sorts itself when you open it; the Sort bank button still does.");
  return true;
}

function bankOpened({ player }) {
  if (!sortsOnOpen(player)) return;
  if (player?.isPlayerBot?.() === true) return;
  sortBank(player);
}

module.exports = {
  name: "BankSort",
  description: "One-click bank sorting into fixed category tabs (the bank's Sort button, ::sortbank).",
  DATA,
  _test: { categoryOf, sortBank, newItemTab, bankOpened, autoCommand },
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
