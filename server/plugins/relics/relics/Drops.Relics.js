/**
 * The Fortune side's perks. Their "npc-drops:chance" rules are tagged `bonus`, so in the Idle World
 * they ADD to every other drop bonus, uncapped (Caps.Bonuses). Away runs roll the same tables, so
 * they apply there too.
 *   Lucky Coin, Lucky Find, Fat Purse   +3%, +10%, +3% drop rate
 *   Task Treasure                       +15% drop rate on a Slayer task
 *   The Collector                       +50% on a collection log item not yet in your log
 *   Lucky Voyage                        up to +5% more on those while a long trip pays
 *   Pet Chaser, Animal Friend           +20%, +9% pet chance (drops and skilling)
 *   Trophy Hunter                       +0.5% for each boss with a gold kill-time medal, up to +10%
 *   Sharp Eye                           5% chance a kill's loot comes twice (away: 5% more loot)
 *   Second Look                         25%: a boss unique you own becomes one of its page you miss
 */
const Common = require("./Common.Relics");

const GOLD_MS = 5000;
/** player -> { at, count }: read at most every few seconds (drop rolls ask it one by one). */
const gold = new WeakMap();
/** The bosses with a gold kill-time medal (Trophy Hunter). */
function goldMedals(player) {
  const last = gold.get(player);
  if (last && Date.now() - last.at < GOLD_MS) return last.count;
  const Medals = require("../../idleworld/Medals.IdleWorld");
  const count = Object.keys(Medals.DATA.times).filter((boss) => Medals.medalOf(player, boss) === "gold").length;
  gold.set(player, { at: Date.now(), count });
  return count;
}

/** The relics' percents for a player (data effects). */
const NUMBERS = {
  taskTreasure: () => Common.effect("Task Treasure").dropRate,
  collector: () => Common.effect("The Collector").dropRate,
  petChaser: (player) => Common.sum(player, PETS, "petChance"),
  /** Lucky Voyage: grows with the hours away, full at 12. */
  voyage(player) {
    const { most, fullHours } = Common.effect("Lucky Voyage");
    return Common.has(player, "Lucky Voyage") ? most * Math.min(1, (voyages.get(player) ?? 0) / fullHours) : 0;
  },
  sharpEye: () => Common.effect("Sharp Eye").chance,
  /** Trophy Hunter: half a percent for each boss with a gold kill-time medal, up to its most. */
  trophies(player) {
    const { perGold, max } = Common.effect("Trophy Hunter");
    return Math.min(max, perGold * goldMedals(player));
  },
};

let api;
let petPattern = null;
/** Perks that raise every drop, and those that raise every pet's. */
const LUCK = ["Lucky Coin", "Lucky Find", "Fat Purse"];
const PETS = ["Pet Chaser", "Animal Friend"];
/** player -> the hours away being paid now (Lucky Voyage). */
const voyages = new WeakMap();
/** Logged item names (lower case) -> their ids, built once from the collection log. */
let loggedByName = null;

function pets() {
  if (petPattern) return petPattern;
  const request = { pets: [] };
  api.emitCustomEvent("pets:definitions", request);
  const names = (request.pets ?? []).map((pet) => api.core.ItemDefinition.forId(pet.itemId)?.getName?.()).filter(Boolean)
    .map((name) => name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
  petPattern = names.length ? new RegExp(`^(${names.join("|")})$`, "i") : /^$/;
  return petPattern;
}

function logged() {
  if (loggedByName) return loggedByName;
  loggedByName = new Map();
  try {
    const Data = require("../../achievements/collectionlog/Data.CollectionLog");
    for (const tab of Data.tabs()) {
      for (const category of tab.categories) {
        for (const itemId of category.items) {
          const name = Data.itemName(itemId)?.toLowerCase();
          if (!name) continue;
          if (!loggedByName.has(name)) loggedByName.set(name, new Set());
          loggedByName.get(name).add(itemId);
        }
      }
    }
  } catch {
    // no collection log loaded: The Collector finds nothing to boost
  }
  return loggedByName;
}

function obtained(player, itemId) {
  const query = { player, itemId, count: 0 };
  api.emitCustomEvent("collection-log:obtained", query);
  return Number(query.count) || 0;
}

/** Matches an entry whose item is a logged slot the player hasn't filled (a rule's `pattern`). */
function missingSlots(player) {
  return {
    test(label) {
      const ids = logged().get(String(label ?? "").toLowerCase());
      return !!ids && [...ids].some((id) => obtained(player, id) === 0);
    },
  };
}

function onTask(player, npc, npcId) {
  const request = { player, onTask: false };
  if (Number.isInteger(npcId)) request.npcId = npcId;
  if (npc) request.npc = npc;
  if (!request.npc && request.npcId === undefined) return false;
  try {
    api.emitCustomEvent("slayer:on-task", request);
  } catch {
    return false;
  }
  return request.onTask === true;
}

function dropChance(request) {
  const player = request.player;
  if (!Array.isArray(request.rules) || !Common.owned(player)?.size || !Common.isRealPlayer(player)) return;
  const npcId = Number.isInteger(request.npcId) ? request.npcId : request.npc?.getId?.();
  for (const name of LUCK) if (Common.has(player, name)) request.rules.push({ pattern: /./, multiplier: 1 + Common.effect(name).dropRate / 100, bonus: name });
  const trophies = Common.has(player, "Trophy Hunter") ? NUMBERS.trophies(player) : 0;
  if (trophies > 0) request.rules.push({ pattern: /./, multiplier: 1 + trophies / 100, bonus: "Trophy Hunter" });
  if (Common.has(player, "Task Treasure") && onTask(player, request.npc, npcId)) {
    request.rules.push({ pattern: /./, multiplier: 1 + NUMBERS.taskTreasure(player) / 100, bonus: "Task Treasure" });
  }
  if (Common.has(player, "The Collector")) request.rules.push({ pattern: missingSlots(player), multiplier: 1 + NUMBERS.collector(player) / 100, bonus: "The Collector" });
  const voyage = NUMBERS.voyage(player);
  if (voyage > 0) request.rules.push({ pattern: missingSlots(player), multiplier: 1 + voyage / 100, bonus: "Lucky Voyage" });
  for (const name of PETS) if (Common.has(player, name)) request.rules.push({ pattern: pets(), multiplier: 1 + Common.effect(name).petChance / 100, bonus: name });
}

/** The Bonuses window's conditional lines. */
function luckReport(request) {
  const player = request.player;
  for (const name of LUCK) if (Common.has(player, name)) request.sources.push({ name, percent: Common.effect(name).dropRate, when: "all drops" });
  if (Common.has(player, "Trophy Hunter")) request.sources.push({ name: "Trophy Hunter", percent: NUMBERS.trophies(player), when: "all drops" });
  if (Common.has(player, "Task Treasure")) request.sources.push({ name: "Task Treasure", percent: NUMBERS.taskTreasure(player), when: "on a Slayer task" });
  if (Common.has(player, "The Collector")) request.sources.push({ name: "The Collector", percent: NUMBERS.collector(player), when: "on items not in your log" });
  for (const name of PETS) if (Common.has(player, name)) request.sources.push({ name, percent: Common.effect(name).petChance, when: "on pets" });
}

function skillingPet(request) {
  if (NUMBERS.petChaser(request.player) > 0 && request.chance > 1) request.chance = Math.max(1, request.chance / (1 + NUMBERS.petChaser(request.player) / 100));
}

/** A log slot's rarity, 1 in N of its best source (plugins/tasks' generated rates); 0 for pets and unrated. */
const rarity = (itemId) => Number(require("../../tasks/data/collection-rates.json").items[itemId]?.[1]) || 0;
/** At least this rare, a boss's log slot counts as a unique. */
const UNIQUE_ONE_IN = 60;

/** Second Look: what an owned boss unique turns into: one of the same page you miss, by how common each is; or null. */
function secondLook(player, itemId, granted = new Set()) {
  if (rarity(itemId) < UNIQUE_ONE_IN || obtained(player, itemId) === 0) return null;
  const Data = require("../../achievements/collectionlog/Data.CollectionLog");
  const page = (Data.categoriesOf(itemId) ?? []).find((category) => ["Bosses", "Raids"].includes(category.tab?.name));
  if (!page) return null;
  const missing = [...new Set(page.items)].filter((id) => id !== itemId && !granted.has(id) && rarity(id) >= UNIQUE_ONE_IN && obtained(player, id) === 0);
  if (!missing.length || Math.random() >= Common.effect("Second Look").chance) return null;
  let roll = Math.random() * missing.reduce((sum, id) => sum + 1 / rarity(id), 0);
  const found = missing.find((id) => (roll -= 1 / rarity(id)) < 0) ?? missing[0];
  granted.add(found);
  return found;
}

const lookAgain = (player, from, to) => {
  const name = (id) => api.core.ItemDefinition.forId(Number(id))?.getName?.() ?? "an item";
  player.sendMessage(`<col=a35400>Second Look: ${name(from)} became ${name(to)}.</col>`);
};

/** Live: "npc-drops:generated". */
function changeDrops({ player, drops }) {
  if (!Array.isArray(drops) || !Common.has(player, "Second Look")) return;
  const granted = new Set();
  for (const drop of drops) {
    const found = secondLook(player, drop.itemId, granted);
    if (found === null) continue;
    lookAgain(player, drop.itemId, found);
    drop.itemId = found;
    drop.amount = 1;
    drop.noted = false;
  }
}

/** Away: each copy the run rolled looks again. */
function changeLoot(player, loot) {
  if (!Common.has(player, "Second Look")) return;
  const granted = new Set();
  for (const [id, amount] of [...loot]) {
    for (let copy = 0; copy < Math.min(50, Math.floor(amount)); copy++) {
      const found = secondLook(player, Number(id), granted);
      if (found === null) continue;
      if (loot.get(id) > 1) loot.set(id, loot.get(id) - 1);
      else loot.delete(id);
      loot.set(found, (loot.get(found) ?? 0) + 1);
      lookAgain(player, id, found);
    }
  }
}

function doubleLoot(event) {
  const { player, drops } = event;
  if (!Array.isArray(drops) || !drops.length || !Common.has(player, "Sharp Eye")) return;
  if (Math.random() * 100 >= NUMBERS.sharpEye(player)) return;
  drops.push(...drops.map((drop) => ({ ...drop })));
  player.sendMessage("<col=a35400>Sharp Eye: this kill's loot comes twice.</col>");
}

/** Away: 5% of kills come twice, as 5% more of everything rolled. */
function awayLoot({ player, loot }) {
  if (loot instanceof Map) changeLoot(player, loot);
  if (!Common.has(player, "Sharp Eye") || !(loot instanceof Map)) return;
  for (const [id, amount] of loot) loot.set(id, amount * (1 + NUMBERS.sharpEye(player) / 100));
}

function attach(pluginApi) {
  api = pluginApi;
  pluginApi.onCustomEvent("npc-drops:chance", dropChance);
  pluginApi.onCustomEvent("luck:report", luckReport);
  pluginApi.onCustomEvent("pets:chance", skillingPet);
  pluginApi.onCustomEvent("npc-drops:generated", changeDrops);
  pluginApi.onCustomEvent("npc-drops:generated", doubleLoot);
  pluginApi.onCustomEvent("idle-world:paying", ({ player, hours }) => voyages.set(player, hours));
  pluginApi.onCustomEvent("idle:away-loot", awayLoot);
  pluginApi.onCustomEvent("bonuses:double-drop", (request) => {
    if (Common.has(request.player, "Sharp Eye")) request.entries.push({ name: "Sharp Eye", percent: NUMBERS.sharpEye(request.player) });
  });
}

module.exports = { attach, secondLook, changeDrops, NUMBERS, goldMedals, dropChance, missingSlots, skillingPet, doubleLoot, awayLoot };
