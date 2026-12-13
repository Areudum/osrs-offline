/**
 * Collection log rewards (custom, not OSRS; data/clog-rewards.json):
 * - Milestones: filling 25, 50, 100 ... 1,500 unique slots unlocks a reward each, claimed in the
 *   ::clogrewards window (the shared progress window, Milestones tab).
 * - Categories: completing a page of the log pays tokens at once, 1,000 a slot on the page, of
 *   the tab's kind (boss tokens for bosses and raids, PvM for clues, skilling for the rest).
 *   The Categories tab shows every page's progress.
 * Talks to the collection log through its events (collection-log:slot-filled, :slots, ...).
 */
const DATA = require("./data/clog-rewards.json");
const { celebrate } = require("../interface/celebrate");
const { createProgressWindow } = require("../interface/progressWindow");

const GROUP_ID = 30050;
const CLAIMED_ATTRIBUTE = "clog-rewards:claimed"; // [milestone slots]
const PAID_ATTRIBUTE = "clog-rewards:categories"; // [category name]

let api;
let core;
let categories = null; // [{ name, tab, size }]

const isReal = (player) => player?.isPlayer?.() === true && player.isPlayerBot?.() !== true;
const list = (player, key) => (Array.isArray(player.getAttribute(key)) ? player.getAttribute(key) : []);
const fmt = (value) => value.toLocaleString("en-US");

function allCategories() {
  if (!categories) {
    const request = { categories: [] };
    api.emitCustomEvent("collection-log:all-categories", request);
    // A page shared by tabs is one reward: keep the first of each name.
    const seen = new Set();
    categories = request.categories.filter((category) => category.size > 0 && !seen.has(category.name) && seen.add(category.name));
  }
  return categories;
}

function filled(player, category = null) {
  const request = { player, category, count: 0 };
  api.emitCustomEvent("collection-log:slots", request);
  return request.count ?? 0;
}

function give(player, itemId, amount) {
  const token = { player, itemId, amount, handled: false };
  api.emitCustomEvent("rewards:give-token", token);
  if (token.handled) return;
  const inventory = player.getInventory();
  const item = new core.Item(itemId, amount);
  if ((inventory.getAddableAmount?.(item) ?? 0) >= amount) inventory.adds(itemId, amount);
  else player.getBank(core.Bank.getTabForItem(player, itemId)).add(item, true);
}

const categoryToken = (category) => DATA.categories.tokenByTab[category.tab] ?? DATA.categories.defaultToken;
// The Idle World has no tokens (IdleWorld.tokenAmount): token rewards are left out there, shown and paid alike.
const IdleWorld = require("../idleworld/IdleWorld");
const scaled = (rewards) => rewards.map(([itemId, amount]) => [itemId, IdleWorld.tokenAmount(itemId, amount)]).filter(([, amount]) => amount > 0);
/** A completed page's token reward, or null where there are no tokens. */
const categoryReward = (category) => scaled([[categoryToken(category), category.size * DATA.categories.perSlot]])[0] ?? null;

/** "collection-log:slot-filled": pays any page this item completed, and points out new milestones. */
function slotFilled({ player, itemId }) {
  if (!isReal(player)) return;
  const request = { itemId, categories: [] };
  api.emitCustomEvent("collection-log:categories-of", request);
  const paid = list(player, PAID_ATTRIBUTE);
  for (const entry of request.categories) {
    if (paid.includes(entry.name) || filled(player, entry.name) < entry.size) continue;
    const category = allCategories().find((candidate) => candidate.name === entry.name) ?? entry;
    const reward = categoryReward(category);
    paid.push(entry.name);
    if (!reward) continue;
    const [token, amount] = reward;
    give(player, token, amount);
    player.sendMessage(`<col=ef1020>Collection log: ${entry.name} complete! ${fmt(amount)} ${core.ItemDefinition.forId(token).getName()} paid.</col>`);
    celebrate(api, player, { title: "Collection log page complete!", text: `${entry.name}: ${fmt(amount)} ${core.ItemDefinition.forId(token).getName()}s`, big: true });
  }
  player.setAttribute(PAID_ATTRIBUTE, paid);
  const total = filled(player);
  const milestone = DATA.milestones.find((entry) => entry.slots === total);
  if (milestone) {
    player.sendMessage(`<col=ef1020>Collection log milestone: ${fmt(milestone.slots)} slots! Claim it with ::clogrewards.</col>`);
    celebrate(api, player, { title: `${fmt(milestone.slots)} collection log slots!`, text: "Claim the reward with ::clogrewards", big: true });
  }
}

/** Claims a reached milestone; returns the message to show. */
function claim(player, index) {
  const milestone = DATA.milestones[index];
  if (!milestone) return null;
  const claimed = list(player, CLAIMED_ATTRIBUTE);
  if (claimed.includes(milestone.slots)) return "You've claimed that already.";
  if (filled(player) < milestone.slots) return `That needs ${fmt(milestone.slots)} collection log slots.`;
  for (const [itemId, amount] of scaled(milestone.rewards)) give(player, itemId, amount);
  player.setAttribute(CLAIMED_ATTRIBUTE, [...claimed, milestone.slots]);
  return `<col=ff981f>Collection log milestone (${fmt(milestone.slots)} slots) claimed!</col>`;
}

function milestoneRows(player) {
  const total = filled(player);
  const claimed = list(player, CLAIMED_ATTRIBUTE);
  return DATA.milestones.map((milestone) => {
    const done = claimed.includes(milestone.slots);
    const reached = total >= milestone.slots;
    return {
      name: `${fmt(milestone.slots)} slots`,
      about: done ? "Claimed" : reached ? "Reached - claim your rewards" : `Fill ${fmt(milestone.slots)} unique collection log slots`,
      have: total, need: milestone.slots, done, rewards: scaled(milestone.rewards), button: reached && !done ? "Claim" : null,
    };
  });
}

function categoryRows(player) {
  const paid = list(player, PAID_ATTRIBUTE);
  return allCategories().map((category) => {
    const have = filled(player, category.name);
    return {
      name: category.name, about: `${category.tab} - ${paid.includes(category.name) ? "complete, paid" : "paid when complete"}`,
      have, need: category.size, done: paid.includes(category.name), rewards: categoryReward(category) ? [categoryReward(category)] : [], button: null,
    };
  }).sort((a, b) => Number(a.done) - Number(b.done) || b.have / b.need - a.have / a.need);
}

const WINDOW = createProgressWindow(GROUP_ID, {
  title: "Collection log rewards",
  tabs: ["Milestones", "Categories"],
  footer: "Open log",
  rows: (player, tab) => (tab === 0 ? milestoneRows(player) : categoryRows(player)),
  summary(player) {
    const request = { total: 0 };
    api.emitCustomEvent("collection-log:total-slots", request);
    return `Slots: ${fmt(filled(player))} / ${fmt(request.total)}`;
  },
  onButton(player, tab, index) {
    if (tab !== 0) return;
    const message = claim(player, index);
    if (message) player.sendMessage(message);
  },
  onFooter(player) {
    api.emitCustomEvent("collection-log:open", { player });
  },
});

function openCommand({ player }) {
  WINDOW.open(player, 0);
  return true;
}

module.exports = {
  name: "ClogRewards",
  description: "Collection log rewards: milestones for total slots (claimed in ::clogrewards) and tokens for every completed page.",
  _test: { claim, slotFilled, milestoneRows, categoryRows, categoryReward, allCategories },
  register(pluginApi) {
    api = pluginApi;
    core = pluginApi.core;
    pluginApi.persistAttribute(CLAIMED_ATTRIBUTE, []);
    pluginApi.persistAttribute(PAID_ATTRIBUTE, []);
    WINDOW.attach(pluginApi);
    pluginApi.onCustomEvent("collection-log:slot-filled", slotFilled);
    pluginApi.registerCommand("clogrewards", openCommand, undefined, "Open collection log rewards");
    pluginApi.onCustomEvent("clog-rewards:open", openCommand);
  },
};
