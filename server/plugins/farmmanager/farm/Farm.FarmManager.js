/**
 * The Farm manager's farm: its saved state and how it is settled.
 *
 * It has patches of its own (data/farm-manager.json), apart from the ones in the world. A group of
 * patches (herbs, trees...) grows one crop from a stock of seeds the player handed over: a patch is
 * planted, takes the crop's normal growth time, is harvested in full and planted again the moment it
 * was ready, until the stock runs out. Nothing gets diseased and nothing is kept back. Growth times,
 * XP, yields and the pet roll are the Farming plugin's own (skills/farming Data, Model, Services).
 *
 * Settling (`settle`) works out everything that became ready since the last time from the clock
 * alone, in time order, so it doesn't matter how often it runs or how the game was closed:
 * - each patch keeps when it is ready; a harvest replants at that moment, not at the time it's settled;
 * - `settledAt` only ever moves forward: with the clock behind it nothing grows and nothing is paid;
 * - harvests go into `held` and `owed` (XP) with the state change that produced them, in the same
 *   saved object, and leave there only as the bank and the skill take them. The bank and this state
 *   are written by the same player save, so a crash keeps both or neither;
 * - what the bank has no room for stays in `held` until it has.
 *
 * None of it is the activity the player idles: every move of items and XP runs in the reward scope
 * (idle/RewardScope.Idle.js), so idle mode doesn't measure it, as with quest rewards.
 */
const Data = require("../../skills/farming/Data.Farming");
const Model = require("../../skills/farming/Model.Farming");
const Redwood = require("../../skills/farming/Redwood.Farming");
const RewardScope = require("../../idle/RewardScope.Idle");
const { groups: GROUPS } = require("../data/farm-manager.json");

/** { settledAt, rate, groups: { key: { crop, seeds, saplings, patches: [{ crop, at, ready, compost } | null] } }, bin: [0, compost, super, ultra], held: { itemId: amount }, owed, news, last } */
const FARM_ATTRIBUTE = "farm-manager:farm";
const COMPOSTS = ["", "Compost", "Supercompost", "Ultracompost"];
const DAY = 24 * 60 * Model.MINUTE;

let api;
let core;
const paying = new WeakSet(); // players whose farm XP is landing now

const bind = (pluginApi) => {
  api = pluginApi;
  core = pluginApi.core;
};
const groupOf = (key) => GROUPS.find((group) => group.key === key) ?? null;
const itemName = (id) => core.ItemDefinition.forId(Number(id))?.getName?.() ?? `item ${id}`;
/** The Farming level that opens patches, allows crops and sets yields: the real one, not a boost that wears off. */
const levelOf = (player) => Math.min(99, player.getSkillManager().getMaxLevel(core.Skill.FARMING));

/** Seed or sapling item id -> { crop, sapling } for every crop a group takes. */
let plantables = null;
function plantableOf(itemId) {
  if (!plantables) {
    Data.initializeFarmingData();
    const types = new Set(GROUPS.flatMap((group) => group.types));
    plantables = new Map();
    for (const crop of Data.CROPS.values()) {
      if (!types.has(crop.type)) continue;
      plantables.set(crop.seed, { crop, sapling: false });
      if (crop.sapling) plantables.set(crop.sapling, { crop, sapling: true });
    }
  }
  return plantables.get(itemId) ?? null;
}
const cropOf = (key) => {
  Data.initializeFarmingData();
  return Data.CROPS.get(key) ?? null;
};

function farmOf(player) {
  let farm = player.getAttribute(FARM_ATTRIBUTE);
  if (!farm || typeof farm !== "object") {
    farm = {};
    player.setAttribute(FARM_ATTRIBUTE, farm);
  }
  farm.settledAt ??= 0;
  farm.rate ??= 1;
  farm.groups ??= {};
  farm.bin ??= [0, 0, 0, 0];
  farm.held ??= {};
  farm.owed ??= 0;
  farm.news ??= null;
  for (const { key } of GROUPS) farm.groups[key] ??= { crop: null, seeds: 0, saplings: 0, patches: [] };
  return farm;
}

const unlocked = (group, level) => group.levels.filter((needed) => level >= needed).length;
/** Patches the group's stock still plants. */
const plantings = (state, crop = cropOf(state.crop)) => (crop ? state.saplings + Math.floor(state.seeds / crop.seedCount) : 0);

/** The world's growth rate changed: crops keep the growth they have, as in the Farming plugin (Model.applyGrowthRate). */
function applyGrowthRate(farm, now) {
  const rate = Model.growthMultiplier();
  if (farm.rate === rate) return;
  for (const state of Object.values(farm.groups)) {
    for (const patch of state.patches) if (patch) patch.ready = now + ((patch.ready - now) * farm.rate) / rate;
  }
  farm.rate = rate;
}

/** Plants patch `index` at `at` from the stock, with the best compost in the bin where it adds to the yield. */
function plant(farm, state, index, at, grow = 1) {
  const crop = cropOf(state.crop);
  state.patches[index] = null;
  if (plantings(state, crop) < 1) return false;
  if (state.saplings > 0) state.saplings -= 1;
  else state.seeds -= crop.seedCount;
  let compost = 0;
  if (Data.COMPOSTABLE_YIELD.has(crop.type)) {
    compost = [3, 2, 1].find((tier) => farm.bin[tier] > 0) ?? 0;
    if (compost) farm.bin[compost] -= 1;
  }
  state.patches[index] = { crop: crop.key, at, ready: at + Math.round(Model.growTime(crop) * grow), compost };
  return true;
}

/** Plants every open, empty patch that has stock. `grow`: the share of the growing time it takes (growShare). */
function fill(farm, level, at, grow = 1) {
  for (const group of GROUPS) {
    const state = farm.groups[group.key];
    for (let index = 0; index < unlocked(group, level); index++) if (!state.patches[index] && !plant(farm, state, index, at, grow)) break;
  }
}

/** Green Thumb (plugins/relics): the share of its time a crop takes. */
const growShare = (player) => require("../../relics/relics/World.Relics").growTime(player);

/** The tools and cape that help a harvest: magic secateurs you own (anywhere), and a worn Farming cape. */
function helpers(player) {
  const secateurs = Data.itemId("Magic secateurs");
  const cape = { player, skill: "FARMING", result: false };
  core.PluginManager.emitCustomEvent("skillcape:has-perk", cape);
  return {
    level: levelOf(player), cape: cape.result === true,
    secateurs: amountIn(player, secateurs) > 0 || player.getEquipment?.()?.contains?.(secateurs) === true
      || Number(player.getAttribute("farming:state")?.tools?.["Magic secateurs"]) > 0,
  };
}

/** A farmed tree gives logs until it falls: 1 in 8 a log, and a redwood's four spots 1 in 11 each (OSRS Wiki: Farming patches). */
const FELLING = { TREE: { spots: 1, odds: 8 }, HARDWOOD_TREE: { spots: 1, odds: 8 }, REDWOOD: { spots: Redwood.BRANCH_COUNT, odds: Redwood.DEPLETION_ROLL } };
function logsOf(crop, random) {
  const { spots, odds } = FELLING[crop.type];
  let logs = 0;
  // One roll a spot: how many logs came before the one that felled it.
  for (let spot = 0; spot < spots; spot++) logs += 1 + Math.floor(Math.log(1 - random()) / Math.log(1 - 1 / odds));
  return logs;
}

/** One grown patch, harvested in full: { items: [[id, amount]], xp } (planting, compost, health check and every pick). */
function harvestOf(player, crop, compost, help, random = Math.random) {
  const items = new Map();
  let xp = crop.plant + Model.COMPOST_XP[compost] + crop.check;
  if (crop.type === "TREE") items.set(Data.itemId(`${crop.name} roots`), Model.treeRoots(crop, help.level));
  if (Data.WOOD_TREES.has(crop.type)) items.set(crop.produce, logsOf(crop, random));
  let lives = crop.produce > 0 && !Data.WOOD_TREES.has(crop.type) ? Model.startingLives(crop, compost) : 0;
  const chance = Model.saveLifeChance(crop, help.level, help.secateurs, help.cape);
  while (lives > 0) {
    const amount = Model.pickAmount(crop, help.level, { secateurs: help.secateurs, compost }, random);
    // Content that changes a pick changes the manager's too ("farming:pick", Nature's Accord's yield); no patch.
    const pick = { player, crop: crop.key, patch: null, itemId: crop.produce, amount, experience: Model.pickExperience(crop, amount), stored: 0 };
    core.PluginManager.emitCustomEvent("farming:pick", pick);
    const definition = core.ItemDefinition.forId(pick.itemId);
    const id = definition?.isNoted?.() ? definition.unNote() : pick.itemId;
    items.set(id, (items.get(id) ?? 0) + pick.amount);
    xp += pick.experience;
    if (!Model.savesLives(crop) || random() >= chance) lives -= 1;
    if (Model.SINGLE_PICK.has(crop.type)) lives = 0;
  }
  return { items: [...items], xp };
}

const emptyReport = () => ({ items: new Map(), crops: new Map(), xp: 0, dry: new Set() });
const nextReady = (farm) => {
  let next = null;
  for (const { key } of GROUPS) {
    farm.groups[key].patches.forEach((patch, index) => {
      if (patch && (!next || patch.ready < next.patch.ready)) next = { key, index, patch };
    });
  }
  return next;
};

/**
 * Brings the farm up to `now`: harvests and replants every patch that became ready, in time order,
 * pays the produce and XP, then plants what stands empty. Returns what was harvested:
 * { items: Map(id -> amount), crops: Map(crop key -> patches), xp, dry: Set(group keys out of stock) }.
 */
function settle(player, now = Date.now(), random = Math.random) {
  const farm = farmOf(player);
  const report = emptyReport();
  applyGrowthRate(farm, now);
  if (now >= farm.settledAt) {
    const help = nextReady(farm)?.patch.ready <= now ? helpers(player) : null;
    for (let due = nextReady(farm); due && due.patch.ready <= now; due = nextReady(farm)) {
      const state = farm.groups[due.key];
      const crop = cropOf(due.patch.crop);
      const { items, xp } = harvestOf(player, crop, due.patch.compost, help, random);
      for (const [id, amount] of items) add(farm, report, id, amount);
      farm.owed += xp;
      report.xp += xp;
      report.crops.set(crop.key, (report.crops.get(crop.key) ?? 0) + 1);
      if (!plant(farm, state, due.index, due.patch.ready, growShare(player)) && state.crop) report.dry.add(due.key);
    }
    farm.settledAt = now;
    fill(farm, levelOf(player), now, growShare(player));
  }
  pay(player, farm, report);
  if (report.crops.size) {
    farm.last = { at: now, text: describe(report, 2) };
    farm.news = packed(merge(farm.news ? unpacked(farm.news) : emptyReport(), report));
  }
  return report;
}

/** A report as saved data and back: what the player hasn't been told yet (`news`) outlives a closed game. */
const packed = (report) => ({ items: [...report.items], crops: [...report.crops], xp: report.xp, dry: [...report.dry] });
const unpacked = (data) => ({ items: new Map(data.items), crops: new Map(data.crops), xp: data.xp, dry: new Set(data.dry) });
/** The harvests the player hasn't been told about (the recap or a chat line tells them), or null. */
function takeNews(player) {
  const farm = player.getAttribute(FARM_ATTRIBUTE);
  if (!farm?.news) return null;
  const news = unpacked(farm.news);
  farm.news = null;
  return news;
}

function add(farm, report, id, amount) {
  farm.held[id] = (farm.held[id] ?? 0) + amount;
  report.items.set(id, (report.items.get(id) ?? 0) + amount);
}

/** Hands over what the farm owes: the pet and Hespori seed rolls, the XP, and what the bank has room for. */
function pay(player, farm, report) {
  if (!report.crops.size && !(farm.owed >= 0.1) && !Object.keys(farm.held).length) return;
  RewardScope.run(player, () => {
    const { cropRewards } = require("../../skills/farming/Services.Farming");
    for (const [key, count] of report.crops) {
      for (let patch = 0; patch < count; patch++) {
        // Banked with the harvest (no message each), so `giveSeed` answers false.
        cropRewards(player, cropOf(key), (id) => { add(farm, report, id, 1); return false; });
      }
    }
    // The skill counts tenths: what is left of one waits for the next harvest.
    const xp = Math.floor(farm.owed * 10 + 1e-6) / 10;
    if (xp > 0) {
      farm.owed = Math.max(0, farm.owed - xp);
      paying.add(player);
      try {
        require("../../skills/farming/Patches.Farming").award(player, xp);
      } finally {
        paying.delete(player);
      }
    }
    deposit(player, farm);
  });
}

/** Every bank tab but the search results' and, with `inventory`, the backpack. */
function containers(player, inventory = true) {
  const tabs = (player.getBanks?.() ?? []).filter((tab, index) => tab && index !== core.Bank.BANK_SEARCH_TAB_INDEX);
  return inventory ? [...tabs, player.getInventory()] : tabs;
}
/** The item, and its note (saplings and compost carried noted). */
function forms(itemId) {
  const noted = core.ItemDefinition.forId(itemId)?.getNoteId?.() ?? -1;
  return noted > 0 && noted !== itemId && core.ItemDefinition.forId(noted)?.isNoted?.() ? [itemId, noted] : [itemId];
}
const amountIn = (player, itemId) => containers(player).reduce((sum, container) => sum + forms(itemId).reduce((all, id) => all + container.getAmount(id), 0), 0);

/** Takes up to `amount` of an item from the bank, then the backpack; returns how many. */
function take(player, itemId, amount) {
  let left = amount;
  for (const container of containers(player)) {
    for (const id of forms(itemId)) {
      const before = container.getAmount(id);
      const wanted = Math.min(left, before);
      if (!(wanted > 0)) continue;
      container.delete(id, wanted);
      left -= before - container.getAmount(id);
    }
  }
  return amount - left;
}

/** Banks what the farm holds, as far as there is room. */
function deposit(player, farm) {
  for (const [key, amount] of Object.entries(farm.held)) {
    const id = Number(key);
    const bank = player.getBank(core.Bank.getTabForItem(player, id));
    const room = bank.getAddableAmount(new core.Item(id, amount));
    if (room > 0) {
      const before = bank.getAmount(id);
      bank.add(new core.Item(id, room), true);
      farm.held[key] = amount - (bank.getAmount(id) - before);
    }
    if (!(farm.held[key] > 0)) delete farm.held[key];
  }
}
/** Items waiting for bank space. */
const heldCount = (farm) => Object.values(farm.held).reduce((sum, amount) => sum + amount, 0);

/** Puts a group's unused seeds and saplings back in the bank (or holds them while it's full). */
function returnStock(farm, state) {
  const crop = cropOf(state.crop);
  if (!crop) return;
  if (state.seeds > 0) farm.held[crop.seed] = (farm.held[crop.seed] ?? 0) + state.seeds;
  if (state.saplings > 0) farm.held[crop.sapling] = (farm.held[crop.sapling] ?? 0) + state.saplings;
  state.seeds = 0;
  state.saplings = 0;
}

/**
 * Hands the group `amount` of a seed or sapling (from the bank, then the backpack) and plants what
 * stands empty. A crop other than the one it had returns the old stock; what's growing finishes.
 * Returns { taken } or { reason }.
 */
function addSeeds(player, key, itemId, amount, now = Date.now()) {
  const group = groupOf(key);
  const plantable = plantableOf(itemId);
  if (!group || !plantable || !group.types.includes(plantable.crop.type)) return { reason: "That doesn't grow there." };
  const { crop, sapling } = plantable;
  const level = levelOf(player);
  if (level < crop.level) return { reason: `You need level ${crop.level} Farming to grow that.` };
  if (!unlocked(group, level)) return { reason: `Your first ${group.noun} opens at level ${group.levels[0]} Farming.` };
  settle(player, now);
  const farm = farmOf(player);
  const state = farm.groups[key];
  const wanted = Math.min(Number(amount) || 0, 2_000_000_000 - (sapling ? state.saplings : state.seeds), amountIn(player, itemId));
  if (!(wanted > 0)) return { reason: `You have no ${itemName(itemId).toLowerCase()} left.` };
  let taken = 0;
  RewardScope.run(player, () => {
    taken = take(player, itemId, Math.floor(wanted));
    if (!taken) return;
    if (state.crop !== crop.key) {
      returnStock(farm, state);
      state.crop = crop.key;
    }
    state[sapling ? "saplings" : "seeds"] += taken;
    fill(farm, level, Math.max(now, farm.settledAt), growShare(player));
    deposit(player, farm);
  });
  return { taken };
}

/** Takes the group's unused stock back; what's growing finishes and is harvested, then the patches stay empty. */
function takeBack(player, key, now = Date.now()) {
  settle(player, now);
  const farm = farmOf(player);
  const state = farm.groups[key];
  if (!state) return;
  RewardScope.run(player, () => {
    returnStock(farm, state);
    state.crop = null;
    deposit(player, farm);
  });
}

/** Moves compost of a tier (1-3) into the bin (or, with a negative amount, back to the bank); returns how many. */
function moveCompost(player, tier, amount, now = Date.now()) {
  settle(player, now);
  const farm = farmOf(player);
  const itemId = Data.itemId(COMPOSTS[tier]);
  let moved = 0;
  RewardScope.run(player, () => {
    if (amount > 0) {
      moved = take(player, itemId, Math.min(amount, amountIn(player, itemId)));
      farm.bin[tier] += moved;
    } else {
      moved = Math.min(-amount, farm.bin[tier]);
      farm.bin[tier] -= moved;
      if (moved > 0) farm.held[itemId] = (farm.held[itemId] ?? 0) + moved;
      deposit(player, farm);
    }
  });
  return moved;
}

/** "farming:advance-time" (a talent) and "agent:advance-time" (testing): the farm's crops are `ms` further along. */
function advance(player, ms) {
  if (!(ms > 0) || !player.getAttribute(FARM_ATTRIBUTE)) return false;
  for (const state of Object.values(farmOf(player).groups)) for (const patch of state.patches) if (patch) patch.ready -= ms;
  return true;
}

// ---------------------------------------------------------------- what it says about itself

const fmt = (value) => Math.floor(value).toLocaleString("en-US");
/** "3d 4h", "2h 15m", "8m": to the two largest units. */
function duration(ms) {
  const minutes = Math.max(1, Math.ceil(ms / Model.MINUTE));
  const [big, small, rest, unit] = minutes >= 1440 ? ["d", "h", Math.floor((minutes % 1440) / 60), 1440] : ["h", "m", minutes % 60, 60];
  return minutes < 60 ? `${minutes}m` : `${Math.floor(minutes / unit)}${big}${rest ? ` ${rest}${small}` : ""}`;
}

/**
 * What a report's harvests were, the best first: { text: "84 grimy ranarr weed, 48 yew logs and 2 more",
 * icons: [[itemId, amount]] } (a tree's roots go without saying).
 */
function summary(report, limit = 3) {
  const entries = [];
  const roots = new Set();
  for (const key of report.crops.keys()) {
    const crop = cropOf(key);
    if (crop.type === "TREE") roots.add(Data.itemId(`${crop.name} roots`));
  }
  const crops = [...report.crops.keys()].map(cropOf);
  for (const [itemId, amount] of report.items) {
    if (roots.has(itemId)) continue;
    // A find (a Hespori seed) comes first.
    entries.push({ amount, name: itemName(itemId).toLowerCase(), itemId, level: crops.find((crop) => crop.produce === itemId)?.level ?? 100 });
  }
  entries.sort((a, b) => b.level - a.level);
  const shown = entries.slice(0, limit);
  const more = entries.length - shown.length;
  return {
    text: shown.map(({ amount, name }) => `${fmt(amount)} ${name}`).join(", ") + (more > 0 ? ` and ${more} more` : ""),
    icons: shown.map(({ itemId, amount }) => [itemId, amount]),
  };
}
/** "84 grimy ranarr weed, 48 yew logs, +41,200 Farming XP" */
const describe = (report, limit) => `${summary(report, limit).text}, +${fmt(report.xp)} Farming XP`;
/** The item that stands for a grown crop: what it gives, or its sapling or seed. */
const iconOf = (crop) => (crop.produce > 0 ? crop.produce : crop.sapling ?? crop.seed);

/** Adds report `b` to `a`. */
function merge(a, b) {
  for (const [id, amount] of b.items) a.items.set(id, (a.items.get(id) ?? 0) + amount);
  for (const [key, count] of b.crops) a.crops.set(key, (a.crops.get(key) ?? 0) + count);
  for (const key of b.dry) a.dry.add(key);
  a.xp += b.xp;
  return a;
}

/** What one patch of a crop gives on average: { ms, xp, items } a cycle. */
function average(player, crop, compost = 0, help = helpers(player)) {
  const chance = Model.savesLives(crop) ? Model.saveLifeChance(crop, help.level, help.secateurs, help.cape) : 0;
  const each = Model.pickAmount(crop, help.level, { secateurs: help.secateurs, compost }, () => 0.5);
  const lives = crop.produce > 0 && !Data.WOOD_TREES.has(crop.type) ? Model.startingLives(crop, compost) : 0;
  const picks = Model.SINGLE_PICK.has(crop.type) ? 1 : lives / (1 - chance);
  const felling = FELLING[crop.type];
  return { ms: Model.growTime(crop) * growShare(player), items: felling ? felling.spots * felling.odds : picks * each, xp: crop.plant + Model.COMPOST_XP[compost] + crop.check + picks * Model.pickExperience(crop, each) };
}

/**
 * A group as the window shows it: patches open, what grows in each, the stock and how long it
 * lasts (until its last crop is in), the next harvest and the XP a day it brings.
 */
function view(player, key, now = Date.now(), help = helpers(player)) {
  const group = groupOf(key);
  const farm = farmOf(player);
  const state = farm.groups[key];
  const open = unlocked(group, help.level);
  const growing = state.patches.filter(Boolean);
  const crop = cropOf(state.crop);
  const shown = crop ?? cropOf(growing[0]?.crop);
  const left = plantings(state, crop);
  const ready = Array.from({ length: open }, (_, index) => state.patches[index]?.ready ?? now).sort((a, b) => a - b);
  let until = growing.length ? Math.max(...growing.map((patch) => patch.ready)) : now;
  if (crop && open && left) {
    const cycle = Model.growTime(crop) * growShare(player);
    const rounds = Math.floor(left / open);
    const extra = left % open;
    until = Math.max(until, ready[open - 1] + rounds * cycle, extra ? ready[extra - 1] + (rounds + 1) * cycle : 0);
  }
  const compost = shown && Data.COMPOSTABLE_YIELD.has(shown.type) ? [3, 2, 1].find((tier) => farm.bin[tier] > 0) ?? 0 : 0;
  const mean = shown ? average(player, shown, compost, help) : null;
  return {
    group, crop, shown, open, growing: growing.length, plantings: left, seeds: state.seeds, saplings: state.saplings,
    patches: Array.from({ length: group.levels.length }, (_, index) => ({ level: group.levels[index], open: index < open, planted: state.patches[index] ?? null })),
    nextAt: growing.length ? Math.min(...growing.map((patch) => patch.ready)) : null,
    nextLevel: group.levels[open] ?? null,
    lastsMs: Math.max(0, until - now), dry: !!crop && left < 1, mean, compost,
    xpPerDay: mean ? (mean.xp * growing.length * DAY) / mean.ms : 0,
  };
}

/** Seeds and saplings the player owns, can plant and this group takes: [{ itemId, crop, sapling, amount }], best first. */
function choices(player, key) {
  const group = groupOf(key);
  const level = levelOf(player);
  const owned = new Map();
  plantableOf(0);
  for (const container of containers(player)) {
    for (const item of container.getItems?.() ?? []) {
      const amount = item?.getAmount?.() ?? 0;
      if (!(amount > 0)) continue;
      const definition = core.ItemDefinition.forId(item.getId());
      const id = definition?.isNoted?.() ? definition.unNote() : item.getId();
      const plantable = plantables.get(id);
      if (plantable && plantable.crop.level <= level && group.types.includes(plantable.crop.type)) owned.set(id, (owned.get(id) ?? 0) + amount);
    }
  }
  return [...owned].map(([itemId, amount]) => ({ itemId, amount, ...plantables.get(itemId) })).sort((a, b) => b.crop.level - a.crop.level || a.itemId - b.itemId);
}

const cycle = () => core.World.getProcessCycle();
/** The next harvest of the whole farm, or Infinity. */
const nextDue = (player) => (player.getAttribute(FARM_ATTRIBUTE) ? nextReady(farmOf(player))?.patch.ready ?? Infinity : Infinity);

module.exports = {
  bind, GROUPS, FARM_ATTRIBUTE, COMPOSTS, DAY, paying, takeNews, farmOf, groupOf, plantableOf, cropOf, levelOf, unlocked, plantings,
  settle, addSeeds, takeBack, moveCompost, advance, heldCount, amountIn, take, deposit, containers, summary, describe, iconOf, merge, emptyReport, duration, average, view, choices, helpers, nextDue, cycle, itemName,
};
