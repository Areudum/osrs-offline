/**
 * The drop relics. Their "npc-drops:chance" rules are tagged `bonus`, so in the Idle World they ADD
 * to every other drop bonus, uncapped (Caps.Bonuses). Away runs roll the same tables, so they apply
 * there too.
 *   Lucky Find      +10% drop rate
 *   Task Treasure   +15% drop rate on a Slayer task
 *   The Collector   +50% on a collection log item not yet in your log
 *   Pet Chaser      +25% pet chance (drops and skilling)
 *   Sharp Eye       5% chance a kill's loot comes twice (away: 5% more loot)
 */
const Common = require("./Common.Relics");

/** The relics' percents (data effects). */
const NUMBERS = {
  get luckyFind() { return Common.effect("Lucky Find").dropRate; },
  get taskTreasure() { return Common.effect("Task Treasure").dropRate; },
  get collector() { return Common.effect("The Collector").dropRate; },
  get petChaser() { return Common.effect("Pet Chaser").petChance; },
  get sharpEye() { return Common.effect("Sharp Eye").chance; },
};

let api;
let petPattern = null;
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
  if (Common.has(player, "Lucky Find")) request.rules.push({ pattern: /./, multiplier: 1 + NUMBERS.luckyFind / 100, bonus: "Lucky Find" });
  if (Common.has(player, "Task Treasure") && onTask(player, request.npc, npcId)) {
    request.rules.push({ pattern: /./, multiplier: 1 + NUMBERS.taskTreasure / 100, bonus: "Task Treasure" });
  }
  if (Common.has(player, "The Collector")) request.rules.push({ pattern: missingSlots(player), multiplier: 1 + NUMBERS.collector / 100, bonus: "The Collector" });
  if (Common.has(player, "Pet Chaser")) request.rules.push({ pattern: pets(), multiplier: 1 + NUMBERS.petChaser / 100, bonus: "Pet Chaser" });
}

/** The Bonuses window's conditional lines. */
function luckReport(request) {
  const player = request.player;
  if (Common.has(player, "Lucky Find")) request.sources.push({ name: "Lucky Find", percent: NUMBERS.luckyFind, when: "all drops" });
  if (Common.has(player, "Task Treasure")) request.sources.push({ name: "Task Treasure", percent: NUMBERS.taskTreasure, when: "on a Slayer task" });
  if (Common.has(player, "The Collector")) request.sources.push({ name: "The Collector", percent: NUMBERS.collector, when: "on items not in your log" });
  if (Common.has(player, "Pet Chaser")) request.sources.push({ name: "Pet Chaser", percent: NUMBERS.petChaser, when: "on pets" });
}

function skillingPet(request) {
  if (Common.has(request.player, "Pet Chaser") && request.chance > 1) request.chance = Math.max(1, request.chance / (1 + NUMBERS.petChaser / 100));
}

function doubleLoot(event) {
  const { player, drops } = event;
  if (!Array.isArray(drops) || !drops.length || !Common.has(player, "Sharp Eye")) return;
  if (Math.random() * 100 >= NUMBERS.sharpEye) return;
  drops.push(...drops.map((drop) => ({ ...drop })));
  player.sendMessage("<col=ff981f>Sharp Eye: this kill's loot comes twice.</col>");
}

/** Away: 5% of kills come twice, as 5% more of everything rolled. */
function awayLoot({ player, loot }) {
  if (!Common.has(player, "Sharp Eye") || !(loot instanceof Map)) return;
  for (const [id, amount] of loot) loot.set(id, amount * (1 + NUMBERS.sharpEye / 100));
}

function attach(pluginApi) {
  api = pluginApi;
  pluginApi.onCustomEvent("npc-drops:chance", dropChance);
  pluginApi.onCustomEvent("luck:report", luckReport);
  pluginApi.onCustomEvent("pets:chance", skillingPet);
  pluginApi.onCustomEvent("npc-drops:generated", doubleLoot);
  pluginApi.onCustomEvent("idle:away-loot", awayLoot);
  pluginApi.onCustomEvent("bonuses:double-drop", (request) => {
    if (Common.has(request.player, "Sharp Eye")) request.entries.push({ name: "Sharp Eye", percent: NUMBERS.sharpEye });
  });
}

module.exports = { attach, NUMBERS, dropChance, missingSlots, skillingPet, doubleLoot, awayLoot };
