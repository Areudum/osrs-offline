/**
 * The perks that change time away (plugins/idleworld, plugins/idle), and their live halves. Every
 * number is the perk's own (data effects):
 *
 *   "idle-world:away-modifiers"   Time Dilation (70 minutes an hour), Packrat (bank trips x0.5),
 *                                 Contract Killer (+2 tasks a chain), Endless Expedition (chains
 *                                 never stop), Slay 'n' Pay (+50% points), food that lasts longer
 *                                 (Hearty Meals, Iron Stomach, Field Kitchen, Packed Lunch)
 *   "idle-world:gather-modifiers" Endless Harvest (+10% logs, ore, fish), Packrat, the food (speed:
 *                                 Pace.Relics.js; Treasure Hunter and Flow State: Gathering.Relics.js)
 *   "thieving:stall-roll", "thieving:pickpocket-target", "agility:roll", "hunter:catch-chance"
 *                                 Trickster, live and away: the success chance x1.10
 *   "idle-boss:supplies"          data `supplyCuts` of every perk owned, ADDED to the mastery stars'
 *                                 cut; Iron Will (no antifire or antivenom needed); Divine
 *                                 Restoration (a prayer point every 20 ticks of the kill). Asked for
 *                                 plain and Slayer fights too (`plain`): there the food goes by its
 *                                 heal instead, and Quartermaster is for bosses only.
 *   "idle-boss:restock"           Auto-Restock: a supply that would run out is bought at the GE price
 *                                 with the coins held, into the bank.
 *   "slayer:task-reward"          Slay 'n' Pay live (+50% points, added to other bonuses)
 *   "food:eaten"                  Hearty Meals and Iron Stomach live
 */
const Common = require("./Common.Relics");
const SUPPLIES = require("../../idleworld/data/boss-supplies.json");

const Eye = require("./Eye.Relics");
const HEALS = ["Hearty Meals", "Iron Stomach"];
const LASTS = ["Field Kitchen", "Packed Lunch"];

const E = (name) => Common.effect(name);
const GATHER_DOUBLED = new Set(["Fishing", "Woodcutting", "Mining"]);
/** The perks that cut each supply pool, with their first cut as a share (data effects[relic].supplyCuts). */
const SUPPLY_CUTS = {};
for (const [name, effect] of Object.entries(Common.DATA.effects)) {
  for (const [pool, cut] of Object.entries(effect?.supplyCuts ?? {})) (SUPPLY_CUTS[pool] ??= []).push([name, cut]);
}
/** Every hour away pays as this much. */
const timeDilation = () => (Number(Common.effect("Time Dilation").minutesPerHour) || 60) / 60;

let api;

/** The bank trips' share of their time: Packrat half. */
const bankTrips = (player) => (Common.has(player, "Packrat") ? E("Packrat").bankTrips : 1);

function awayModifiers(request) {
  const player = request.player;
  if (!Common.owned(player).size) return;
  if (Common.has(player, "Time Dilation")) request.timeFactor *= timeDilation();
  request.bankTripFactor *= bankTrips(player);
  if (Common.has(player, "Contract Killer")) request.chainExtra += E("Contract Killer").tasks;
  if (Common.has(player, "Endless Expedition")) request.endlessChain = true;
  if (Common.has(player, "Slay 'n' Pay")) request.slayerPointsFactor += E("Slay 'n' Pay").points;
  request.healFactor = foodFactor(player, request.healFactor);
}

/** How much longer food lasts outside idle bossing: it heals more, and less of it is eaten. */
const foodFactor = (player, factor) => (factor + Common.sum(player, HEALS, "heal")) / (1 - LASTS.reduce((sum, name) => sum + (Common.has(player, name) ? E(name).supplyCuts.food : 0), 0));

function gatherModifiers(request) {
  const player = request.player;
  if (!Common.owned(player).size) return;
  if (Common.has(player, "Endless Harvest") && GATHER_DOUBLED.has(request.skillName)) request.extra.push({ name: "Endless Harvest", percent: E("Endless Harvest").extraPercent });
  request.bankTripFactor *= bankTrips(player);
  request.healFactor = foodFactor(player, request.healFactor);
}

/** The production relics' shares away (ProductionAway.IdleWorld.js): none since Production Prodigy was retired. */
function productionModifiers() {}

/** Trickster: a success chance times 1.10 (`better`), live and in the away formulas. */
const trick = (player) => (Common.has(player, "Trickster") ? 1 + E("Trickster").better / 100 : 1);

/** "thieving:stall-roll", "agility:roll": `factor` is what the chance is multiplied by (never past certain). */
function betterRoll(request) {
  request.factor = (Number(request.factor) || 1) * trick(request.player);
}

function catchChance(request) {
  request.chance = Math.min(1, request.chance * trick(request.player));
}

function pickpocket(request) {
  if (Common.has(request.player, "Trickster")) request.chanceBonus = (Number(request.chanceBonus) || 0) + E("Trickster").better;
}

/** The relics' cuts of one supply pool (shares, added together). */
function supplyCut(player, pool) {
  return (SUPPLY_CUTS[pool] ?? []).reduce((sum, [name]) => sum + (Common.has(player, name) ? E(name).supplyCuts[pool] : 0), 0);
}

/**
 * The relics' change to idle boss supplies: { factors cut by pool, dropped need kinds }. The cuts
 * add to what is already cut (the mastery stars'): 1 - stars - relics, never below 0.
 */
function relicSupplyModifiers(player) {
  const cuts = Object.fromEntries(Object.keys(SUPPLY_CUTS).map((pool) => [pool, supplyCut(player, pool)]));
  const dropped = Common.has(player, "Iron Will") ? [...E("Iron Will").immune] : [];
  return { cuts, dropped };
}

function bossSupplies({ player, fight, supplies, plain }) {
  if (!Common.owned(player).size) return;
  const { cuts, dropped } = relicSupplyModifiers(player);
  if (plain) {
    delete cuts.food;
    if (Common.has(player, "Quartermaster")) cuts.potions -= E("Quartermaster").supplyCuts.potions;
  }
  for (const [pool, cut] of Object.entries(cuts)) {
    if (cut > 0 && pool in supplies.factors) supplies.factors[pool] = Math.max(0, supplies.factors[pool] - cut);
  }
  if (Common.has(player, "Divine Restoration")) supplies.restorePerTick = 1 / E("Divine Restoration").ticks;
  // A prayer point back every so many ticks, all through the kill (fight and respawn).
  if (Common.has(player, "Divine Restoration") && fight?.ticksPerKill > 0) {
    supplies.prayerRestore = (Number(supplies.prayerRestore) || 0) + fight.ticksPerKill / E("Divine Restoration").ticks;
  }
  if (!dropped.length) return;
  supplies.missing = supplies.missing.filter((kind) => !dropped.includes(kind));
  for (const family of Object.keys(supplies.doses)) {
    if (dropped.includes(SUPPLIES.families[family]?.kind)) delete supplies.doses[family];
  }
}

const price = (itemId) => Math.max(1, Number(api.core.ItemDefinition.forId(itemId)?.getGuidePrice?.()) || 1);

/** The coins held, inventory then bank: { total, take(amount) }. */
function coinsOf(player) {
  const coins = api.core.ItemIdentifiers.COINS;
  const containers = [player.getInventory(), ...(player.getBanks?.() ?? [])].filter(Boolean);
  const total = containers.reduce((sum, container) => sum + (container.getAmount?.(coins) ?? 0), 0);
  const take = (amount) => {
    let left = amount;
    for (const container of containers) {
      const taken = Math.min(left, container.getAmount?.(coins) ?? 0);
      if (taken > 0) container.delete(coins, taken);
      left -= taken;
      if (left <= 0) break;
    }
  };
  return { total, take };
}

/** Auto-Restock: buys what the run is short of, as far as the coins go, into the bank. */
function restock(request) {
  const { player, pool, missing } = request;
  if (!Common.has(player, "Auto-Restock") || !(missing > 0) || !Number.isInteger(pool?.itemId)) return;
  const each = price(pool.itemId);
  const wanted = Math.ceil(missing / Math.max(1e-9, pool.perUnit || 1));
  const wallet = coinsOf(player);
  const amount = Math.min(wanted, Math.floor(wallet.total / each));
  if (amount <= 0) return;
  const core = api.core;
  const bank = player.getBank?.(core.Bank.getTabForItem(player, pool.itemId));
  if (!bank) return;
  wallet.take(amount * each);
  bank.add(new core.Item(pool.itemId, amount), true);
  request.bought += amount;
  const name = core.ItemDefinition.forId(pool.itemId)?.getName?.() ?? "supplies";
  player.sendMessage(`Auto-Restock bought ${Common.fmt(amount)} x ${name} for ${Common.fmt(amount * each)} coins.`);
}

function taskReward(request) {
  if (Common.has(request.player, "Slay 'n' Pay")) request.multiplier = (Number(request.multiplier) || 1) + E("Slay 'n' Pay").points;
}

/** Food live: more of what it restores. */
function eaten(event) {
  const extra = Math.floor((Number(event.restores) || 0) * Common.sum(event.player, HEALS, "heal"));
  if (extra > 0) event.player.heal(extra);
}

function attach(pluginApi) {
  api = pluginApi;
  pluginApi.onCustomEvent("idle-world:away-modifiers", awayModifiers);
  pluginApi.onCustomEvent("idle-world:gather-modifiers", gatherModifiers);
  pluginApi.onCustomEvent("idle-world:production-modifiers", productionModifiers);
  Eye.attach(pluginApi);
  pluginApi.onCustomEvent("thieving:stall-roll", betterRoll);
  pluginApi.onCustomEvent("agility:roll", betterRoll);
  pluginApi.onCustomEvent("hunter:catch-chance", catchChance);
  pluginApi.onCustomEvent("thieving:pickpocket-target", pickpocket);
  pluginApi.onCustomEvent("idle-boss:supplies", bossSupplies);
  pluginApi.onCustomEvent("idle-boss:restock", restock);
  pluginApi.onCustomEvent("slayer:task-reward", taskReward);
  pluginApi.onCustomEvent("food:eaten", eaten);
  // The Bonuses window's Combat tab: each relic's supply cut.
  pluginApi.onCustomEvent("bonuses:supplies", (request) => {
    for (const [pool, cuts] of Object.entries(SUPPLY_CUTS)) {
      for (const [name] of cuts) if (Common.has(request.player, name)) request.entries.push({ name, percent: Math.round(E(name).supplyCuts[pool] * 100), pool });
    }
  });
}

module.exports = {
  attach, awayModifiers, gatherModifiers, productionModifiers, betterRoll, catchChance, pickpocket, relicSupplyModifiers, bossSupplies, restock, SUPPLY_CUTS,
  get TIME_DILATION() { return timeDilation(); },
};
