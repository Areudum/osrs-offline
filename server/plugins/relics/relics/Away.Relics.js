/**
 * The relics that change time away (plugins/idleworld, plugins/idle), and their live halves. Every
 * number is the relic's own (data effects), at the level it has grown to (Growth.Relics.js):
 *
 *   "idle-world:away-modifiers"   Time Dilation (70 minutes an hour), Packrat (bank trips x0.5),
 *                                 Contract Killer (+2 tasks a chain), Endless Expedition (chains
 *                                 never stop), Slay 'n' Pay (+50% points), Hearty Meals (food heals
 *                                 25% more)
 *   "idle-world:gather-modifiers" Endless Harvest (+10% logs, ore, fish), Specialist's Eye (10%
 *                                 faster: Eye.Relics.js), Packrat, Hearty Meals (Treasure Hunter
 *                                 and Flow State: Gathering.Relics.js)
 *   "thieving:stall-roll", "thieving:pickpocket-target", "agility:roll", "hunter:catch-chance"
 *                                 Trickster, live and away: the success chance x1.10
 *   "idle-boss:supplies"          Quartermaster (-30% potions), Arcane Conduit (-35% ammo and runes),
 *                                 Hearty Meals (-20% food), Devotion (-30% prayer), Iron Will (no
 *                                 antifire or antivenom needed); Divine Restoration (a prayer point
 *                                 back every 15 ticks of the kill). Cuts ADD to the mastery stars' cut.
 *   "idle-boss:restock"           Auto-Restock: a supply that would run out (idle bosses: food,
 *                                 potions, ammo, runes, prayer; away Slayer: food) is bought at the
 *                                 GE price with the coins held, into the bank.
 *   "slayer:task-reward"          Slay 'n' Pay live (+50% points, added to other bonuses)
 *   "food:eaten"                  Hearty Meals live (+25% of the food's heal)
 */
const Common = require("./Common.Relics");
const SUPPLIES = require("../../idleworld/data/boss-supplies.json");

const Eye = require("./Eye.Relics");

const E = (name, player) => Common.effect(name, player);
const GATHER_DOUBLED = new Set(["Fishing", "Woodcutting", "Mining"]);
/** The relics that cut each supply pool, with their first cut as a share (data effects[relic].supplyCuts). */
const SUPPLY_CUTS = {};
for (const [name, effect] of Object.entries(Common.DATA.effects)) {
  for (const [pool, cut] of Object.entries(effect?.supplyCuts ?? {})) (SUPPLY_CUTS[pool] ??= []).push([name, cut]);
}
/** Every hour away pays as this much. */
const timeDilation = () => (Number(Common.effect("Time Dilation").minutesPerHour) || 60) / 60;

let api;

/** The bank trips' share of their time: Packrat half, less as it grows. */
const bankTrips = (player) => (Common.has(player, "Packrat") ? E("Packrat", player).bankTrips : 1);

function awayModifiers(request) {
  const player = request.player;
  if (!Common.owned(player).size) return;
  if (Common.has(player, "Time Dilation")) request.timeFactor *= timeDilation();
  request.bankTripFactor *= bankTrips(player);
  if (Common.has(player, "Contract Killer")) request.chainExtra += E("Contract Killer", player).tasks;
  if (Common.has(player, "Endless Expedition")) request.endlessChain = true;
  if (Common.has(player, "Slay 'n' Pay")) request.slayerPointsFactor += E("Slay 'n' Pay", player).points;
  if (Common.has(player, "Hearty Meals")) request.healFactor += E("Hearty Meals", player).heal;
}

function gatherModifiers(request) {
  const player = request.player;
  if (!Common.owned(player).size) return;
  if (Common.has(player, "Endless Harvest") && GATHER_DOUBLED.has(request.skillName)) request.extra.push({ name: "Endless Harvest", percent: E("Endless Harvest", player).extraPercent });
  request.pace *= Eye.paceOf(player, request.skillName, request.at);
  request.bankTripFactor *= bankTrips(player);
  if (Common.has(player, "Hearty Meals")) request.healFactor += E("Hearty Meals", player).heal;
}

/** The production relics' shares away (ProductionAway.IdleWorld.js): none since Production Prodigy was retired. */
function productionModifiers() {}

/** Trickster: a success chance times 1.10 (`better`), live and in the away formulas. */
const trick = (player) => (Common.has(player, "Trickster") ? 1 + E("Trickster", player).better / 100 : 1);

/** "thieving:stall-roll", "agility:roll": `factor` is what the chance is multiplied by (never past certain). */
function betterRoll(request) {
  request.factor = (Number(request.factor) || 1) * trick(request.player);
}

function catchChance(request) {
  request.chance = Math.min(1, request.chance * trick(request.player));
}

function pickpocket(request) {
  if (Common.has(request.player, "Trickster")) request.chanceBonus = (Number(request.chanceBonus) || 0) + E("Trickster", request.player).better;
}

/** The relics' cuts of one supply pool (shares, added together). */
function supplyCut(player, pool) {
  return (SUPPLY_CUTS[pool] ?? []).reduce((sum, [name]) => sum + (Common.has(player, name) ? E(name, player).supplyCuts[pool] : 0), 0);
}

/**
 * The relics' change to idle boss supplies: { factors cut by pool, dropped need kinds }. The cuts
 * add to what is already cut (the mastery stars'): 1 - stars - relics, never below 0.
 */
function relicSupplyModifiers(player) {
  const cuts = Object.fromEntries(Object.keys(SUPPLY_CUTS).map((pool) => [pool, supplyCut(player, pool)]));
  const dropped = Common.has(player, "Iron Will") ? [...E("Iron Will", player).immune] : [];
  return { cuts, dropped };
}

function bossSupplies({ player, fight, supplies }) {
  if (!Common.owned(player).size) return;
  const { cuts, dropped } = relicSupplyModifiers(player);
  for (const [pool, cut] of Object.entries(cuts)) {
    if (cut > 0 && pool in supplies.factors) supplies.factors[pool] = Math.max(0, supplies.factors[pool] - cut);
  }
  // Divine Restoration: a prayer point back every 15 ticks, all through the kill (fight and respawn).
  if (Common.has(player, "Divine Restoration") && fight?.ticksPerKill > 0) {
    supplies.prayerRestore = (Number(supplies.prayerRestore) || 0) + fight.ticksPerKill / E("Divine Restoration", player).ticks;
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
  if (Common.has(request.player, "Slay 'n' Pay")) request.multiplier = (Number(request.multiplier) || 1) + E("Slay 'n' Pay", request.player).points;
}

/** Hearty Meals live: 25% more of what the food restores (as the talents' seasoning did). */
function eaten(event) {
  const player = event.player;
  if (!Common.has(player, "Hearty Meals")) return;
  const extra = Math.floor((Number(event.restores) || 0) * E("Hearty Meals", player).heal);
  if (extra > 0) player.heal(extra);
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
      for (const [name] of cuts) if (Common.has(request.player, name)) request.entries.push({ name, percent: Math.round(E(name, request.player).supplyCuts[pool] * 100), pool });
    }
  });
}

module.exports = {
  attach, awayModifiers, gatherModifiers, productionModifiers, betterRoll, catchChance, pickpocket, relicSupplyModifiers, bossSupplies, restock, SUPPLY_CUTS,
  get TIME_DILATION() { return timeDilation(); },
};
