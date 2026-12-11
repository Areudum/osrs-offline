/**
 * The relics that change time away (plugins/idleworld, plugins/idle), and their live halves:
 *
 *   "idle-world:away-modifiers"   Time Dilation (x7/6 time), Packrat (bank trips x0.5), Tireless
 *                                 (bank trips free), Contract Killer (+2 tasks a chain), Endless
 *                                 Expedition (chains never stop), Slay 'n' Pay (+50% points),
 *                                 Hearty Meals (food heals 25% more)
 *   "idle-world:gather-modifiers" Endless Harvest (+100% logs, ore, fish), Trickster (+100% pickpocket
 *                                 loot), Infernal Gathering (a tick off each roll), Packrat, Tireless,
 *                                 Hearty Meals
 *   "skills:action-interval", "fishing:interval"  Infernal Gathering live (a tick faster)
 *   "idle-boss:supplies"          Quartermaster (-30% potions), Arcane Conduit (-35% ammo and runes),
 *                                 Hearty Meals (-20% food), Devotion (-30% prayer), Iron Will (no
 *                                 antifire or antivenom needed). Cuts ADD to the mastery stars' cut.
 *   "idle-boss:restock"           Auto-Restock: a supply that would run out is bought at the GE
 *                                 price with the coins held, into the bank.
 *   "slayer:task-reward"          Slay 'n' Pay live (+50% points, added to other bonuses)
 *   "food:eaten"                  Hearty Meals live (+25% of the food's heal)
 */
const Common = require("./Common.Relics");
const SUPPLIES = require("../../idleworld/data/boss-supplies.json");

const GATHER_DOUBLED = new Set(["Fishing", "Woodcutting", "Mining"]);
const INFERNAL = new Set(["Fishing", "Woodcutting", "Mining"]);
const INFERNAL_KINDS = new Set(["mine", "chop"]);
/** Each supply relic's cut of a pool, as a share. */
const SUPPLY_CUTS = {
  potions: [["Quartermaster", 0.3]],
  ammo: [["Arcane Conduit", 0.35]],
  runes: [["Arcane Conduit", 0.35]],
  food: [["Hearty Meals", 0.2]],
  prayer: [["Devotion", 0.3]],
};
const IRON_WILL_KINDS = new Set(["antifire", "antivenom"]);
const TIME_DILATION = 7 / 6;

let api;

function awayModifiers(request) {
  const player = request.player;
  if (!Common.owned(player).size) return;
  if (Common.has(player, "Time Dilation")) request.timeFactor *= TIME_DILATION;
  if (Common.has(player, "Tireless")) request.bankTripFactor = 0;
  else if (Common.has(player, "Packrat")) request.bankTripFactor *= 0.5;
  if (Common.has(player, "Contract Killer")) request.chainExtra += 2;
  if (Common.has(player, "Endless Expedition")) request.endlessChain = true;
  if (Common.has(player, "Slay 'n' Pay")) request.slayerPointsFactor += 0.5;
  if (Common.has(player, "Hearty Meals")) request.healFactor += 0.25;
}

function gatherModifiers(request) {
  const player = request.player;
  if (!Common.owned(player).size) return;
  if (Common.has(player, "Endless Harvest") && GATHER_DOUBLED.has(request.skillName)) request.extra.push({ name: "Endless Harvest", percent: 100 });
  // Trickster's doubled pickpocket loot (its sure success is not in the away formula).
  if (Common.has(player, "Trickster") && request.skillName === "Thieving" && request.target?.kind === "spot") request.extra.push({ name: "Trickster", percent: 100 });
  if (Common.has(player, "Infernal Gathering") && INFERNAL.has(request.skillName)) request.tickCut += 1;
  if (Common.has(player, "Tireless")) request.bankTripFactor = 0;
  else if (Common.has(player, "Packrat")) request.bankTripFactor *= 0.5;
  if (Common.has(player, "Hearty Meals")) request.healFactor += 0.25;
}

/** The relics' cuts of one supply pool (shares, added together). */
function supplyCut(player, pool) {
  return (SUPPLY_CUTS[pool] ?? []).reduce((sum, [name, cut]) => sum + (Common.has(player, name) ? cut : 0), 0);
}

/**
 * The relics' change to idle boss supplies: { factors cut by pool, dropped need kinds }. The cuts
 * add to what is already cut (the mastery stars'): 1 - stars - relics, never below 0.
 */
function relicSupplyModifiers(player) {
  const cuts = Object.fromEntries(Object.keys(SUPPLY_CUTS).map((pool) => [pool, supplyCut(player, pool)]));
  const dropped = Common.has(player, "Iron Will") ? [...IRON_WILL_KINDS] : [];
  return { cuts, dropped };
}

function bossSupplies({ player, supplies }) {
  if (!Common.owned(player).size) return;
  const { cuts, dropped } = relicSupplyModifiers(player);
  for (const [pool, cut] of Object.entries(cuts)) {
    if (cut > 0 && pool in supplies.factors) supplies.factors[pool] = Math.max(0, supplies.factors[pool] - cut);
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

/** Infernal Gathering live: chopping, mining and fishing a tick faster. */
function actionInterval(request) {
  if (INFERNAL_KINDS.has(request.kind) && Common.has(request.player, "Infernal Gathering")) request.ticks = Math.max(1, request.ticks - 1);
}

function fishingInterval(request) {
  if (Common.has(request.player, "Infernal Gathering")) request.ticks = Math.max(1, request.ticks - 1);
}

function taskReward(request) {
  if (Common.has(request.player, "Slay 'n' Pay")) request.multiplier = (Number(request.multiplier) || 1) + 0.5;
}

/** Hearty Meals live: 25% more of what the food restores (as the talents' seasoning did). */
function eaten(event) {
  const player = event.player;
  if (!Common.has(player, "Hearty Meals")) return;
  const extra = Math.floor((Number(event.restores) || 0) * 0.25);
  if (extra > 0) player.heal(extra);
}

function attach(pluginApi) {
  api = pluginApi;
  pluginApi.onCustomEvent("idle-world:away-modifiers", awayModifiers);
  pluginApi.onCustomEvent("idle-world:gather-modifiers", gatherModifiers);
  pluginApi.onCustomEvent("idle-boss:supplies", bossSupplies);
  pluginApi.onCustomEvent("idle-boss:restock", restock);
  pluginApi.onCustomEvent("slayer:task-reward", taskReward);
  pluginApi.onCustomEvent("food:eaten", eaten);
  pluginApi.onCustomEvent("skills:action-interval", actionInterval);
  pluginApi.onCustomEvent("fishing:interval", fishingInterval);
  // The Bonuses window's Combat tab: each relic's supply cut.
  pluginApi.onCustomEvent("bonuses:supplies", (request) => {
    for (const [pool, cuts] of Object.entries(SUPPLY_CUTS)) {
      for (const [name, cut] of cuts) if (Common.has(request.player, name)) request.entries.push({ name, percent: cut * 100, pool });
    }
  });
}

module.exports = { attach, awayModifiers, gatherModifiers, relicSupplyModifiers, bossSupplies, restock, TIME_DILATION };
