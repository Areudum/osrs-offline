/**
 * The relics that change time away (plugins/idleworld, plugins/idle), and their live halves. Every
 * number is the relic's own (data effects):
 *
 *   "idle-world:away-modifiers"   Time Dilation (70 minutes an hour), Packrat (bank trips x0.5),
 *                                 Tireless (bank trips free), Contract Killer (+2 tasks a chain),
 *                                 Endless Expedition (chains never stop), Slay 'n' Pay (+50% points),
 *                                 Hearty Meals (food heals 25% more)
 *   "idle-world:gather-modifiers" Endless Harvest (+100% logs, ore, fish), Trickster (+100% pickpocket
 *                                 loot), Infernal Gathering (a tick off each roll; logs burnt, ore
 *                                 smelted and fish cooked as gathered, with that XP), Hotfoot (fish
 *                                 cooked as caught), Friendly Forager (herbs while gathering, with
 *                                 their cleaning XP), Packrat, Tireless, Hearty Meals
 *   "idle-world:production-modifiers"  Production Prodigy (25% extra product, with its XP), Friendly
 *                                 Forager (90% of secondaries kept), as a steady rate
 *   "skills:action-interval", "fishing:interval"  Infernal Gathering live (a tick faster)
 *   "thieving:stall-roll"         Trickster live and away: every theft from a stall lands (its
 *                                 pickpockets, Agility and Hunter go through the Leagues code)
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

const E = (name) => Common.effect(name);
const GATHER_DOUBLED = new Set(["Fishing", "Woodcutting", "Mining"]);
const INFERNAL = new Set(["Fishing", "Woodcutting", "Mining"]);
const INFERNAL_KINDS = new Set(["mine", "chop"]);
const FORAGING = new Set(["Fishing", "Woodcutting", "Mining", "Hunter"]);
/** Each supply relic's cut of a pool, as a share (data effects[relic].supplyCuts). */
const SUPPLY_CUTS = {};
for (const [name, effect] of Object.entries(Common.DATA.effects)) {
  for (const [pool, cut] of Object.entries(effect?.supplyCuts ?? {})) (SUPPLY_CUTS[pool] ??= []).push([name, cut]);
}
/** Every hour away pays as this much. */
const timeDilation = () => (Number(E("Time Dilation").minutesPerHour) || 60) / 60;

let api;

/** The bank trips' share of their time: Tireless none, Packrat half. */
const bankTrips = (player) => (Common.has(player, "Tireless") ? E("Tireless").bankTrips : Common.has(player, "Packrat") ? E("Packrat").bankTrips : 1);

function awayModifiers(request) {
  const player = request.player;
  if (!Common.owned(player).size) return;
  if (Common.has(player, "Time Dilation")) request.timeFactor *= timeDilation();
  request.bankTripFactor *= bankTrips(player);
  if (Common.has(player, "Contract Killer")) request.chainExtra += E("Contract Killer").tasks;
  if (Common.has(player, "Endless Expedition")) request.endlessChain = true;
  if (Common.has(player, "Slay 'n' Pay")) request.slayerPointsFactor += E("Slay 'n' Pay").points;
  if (Common.has(player, "Hearty Meals")) request.healFactor += E("Hearty Meals").heal;
}

/** Herbs a find could be: those cleanable at Herblore + the relic's range, each equally likely. */
function foragerFind(player) {
  const { everyTicks, levelRange } = E("Friendly Forager");
  const request = { herbs: [] };
  api?.emitCustomEvent("herblore:herbs", request);
  const level = player.getSkillManager().getCurrentLevel(api.core.Skill.HERBLORE) + levelRange;
  const herbs = (request.herbs ?? []).filter((herb) => Number.isInteger(herb.grimyId) && herb.level <= level);
  if (!herbs.length) return null;
  const share = 1 / herbs.length;
  const xp = herbs.reduce((sum, herb) => sum + (Number(herb.xp) || 0), 0) * share;
  return { name: "Friendly Forager", everyTicks, items: herbs.map((herb) => [herb.grimyId, share]), xp: xp > 0 ? [["Herblore", xp]] : [] };
}

/** Infernal Gathering's and Hotfoot's processing as gathered (the Leagues code's own lookups). */
function processor(player, skill) {
  if (!skill || !(Common.has(player, "Infernal Gathering") || Common.has(player, "Hotfoot"))) return null;
  let Hotfoot;
  try {
    Hotfoot = require("../../modes/leaguerelics/Hotfoot.LeagueRelics");
  } catch {
    return null;
  }
  if (typeof Hotfoot.processing !== "function") return null;
  return (itemId) => {
    const done = Hotfoot.processing(player, skill, itemId);
    return done ? { itemId: done.itemId, skillName: done.skill?.getName?.() ?? null, xp: done.xp, keepsExtra: done.keepsExtra } : null;
  };
}

function gatherModifiers(request) {
  const player = request.player;
  if (!Common.owned(player).size) return;
  if (Common.has(player, "Endless Harvest") && GATHER_DOUBLED.has(request.skillName)) request.extra.push({ name: "Endless Harvest", percent: E("Endless Harvest").extraPercent });
  // Trickster's doubled pickpocket loot (its sure success is in the skills' own away formulas).
  if (Common.has(player, "Trickster") && request.skillName === "Thieving" && request.target?.kind === "spot") request.extra.push({ name: "Trickster", percent: E("Trickster").lootPercent });
  if (Common.has(player, "Infernal Gathering") && INFERNAL.has(request.skillName)) request.tickCut += E("Infernal Gathering").tickCut;
  request.bankTripFactor *= bankTrips(player);
  if (Common.has(player, "Hearty Meals")) request.healFactor += E("Hearty Meals").heal;
  if (Common.has(player, "Friendly Forager") && FORAGING.has(request.skillName) && Array.isArray(request.finds)) {
    const find = foragerFind(player);
    if (find) request.finds.push(find);
  }
  const process = processor(player, request.skill);
  if (process) request.process = process;
}

/** The production relics' shares away (ProductionAway.IdleWorld.js). */
function productionModifiers(request) {
  const player = request.player;
  if (!Common.owned(player).size) return;
  const League = require("../../modes/leaguerelics/Common.LeagueRelics");
  if (Common.has(player, "Production Prodigy")) {
    const skills = new Set((League.data?.effects?.productionProdigy?.skills ?? []).map((name) => name.charAt(0) + name.slice(1).toLowerCase()));
    for (const name of Object.keys(request.task?.production?.produced ?? {})) {
      if (skills.has(name)) request.extra[name] = (request.extra[name] ?? 0) + E("Production Prodigy").extraChance;
    }
  }
  if (Common.has(player, "Friendly Forager")) request.saved += Number(League.data?.effects?.friendlyForager?.secondarySaveChance) || 0;
}

/** Trickster: a theft from a stall always lands, live and in the away formula. */
function stallRoll(request) {
  if (Common.has(request.player, "Trickster")) request.success = true;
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
  const dropped = Common.has(player, "Iron Will") ? [...E("Iron Will").immune] : [];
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

/** Infernal Gathering live: chopping, mining and fishing a tick faster. */
function actionInterval(request) {
  if (INFERNAL_KINDS.has(request.kind) && Common.has(request.player, "Infernal Gathering")) request.ticks = Math.max(1, request.ticks - E("Infernal Gathering").tickCut);
}

function fishingInterval(request) {
  if (Common.has(request.player, "Infernal Gathering")) request.ticks = Math.max(1, request.ticks - E("Infernal Gathering").tickCut);
}

function taskReward(request) {
  if (Common.has(request.player, "Slay 'n' Pay")) request.multiplier = (Number(request.multiplier) || 1) + E("Slay 'n' Pay").points;
}

/** Hearty Meals live: 25% more of what the food restores (as the talents' seasoning did). */
function eaten(event) {
  const player = event.player;
  if (!Common.has(player, "Hearty Meals")) return;
  const extra = Math.floor((Number(event.restores) || 0) * E("Hearty Meals").heal);
  if (extra > 0) player.heal(extra);
}

function attach(pluginApi) {
  api = pluginApi;
  pluginApi.onCustomEvent("idle-world:away-modifiers", awayModifiers);
  pluginApi.onCustomEvent("idle-world:gather-modifiers", gatherModifiers);
  pluginApi.onCustomEvent("idle-world:production-modifiers", productionModifiers);
  pluginApi.onCustomEvent("thieving:stall-roll", stallRoll);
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

module.exports = {
  attach, awayModifiers, gatherModifiers, productionModifiers, stallRoll, relicSupplyModifiers, bossSupplies, restock, SUPPLY_CUTS,
  get TIME_DILATION() { return timeDilation(); },
};
