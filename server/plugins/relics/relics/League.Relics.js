/**
 * Relics whose effect the Leagues relic code already has (plugins/modes/leaguerelics): an owner
 * of the relic has that effect ("relics:league-effect" { player, key } -> active), with the Idle
 * World's numbers set over the Leagues ones (`OVERRIDES`: the Idle World has no leagues, so the
 * effect objects are ours to tune). Also here: the Forager's pouch handed out with Friendly
 * Forager, and Superior Tracking (superiors 1 in 50, live and in away Slayer runs).
 */
const Common = require("./Common.Relics");
const LeagueCommon = require("../../modes/leaguerelics/Common.LeagueRelics");

/** League effect key -> the Idle World relic that has it. */
const KEYS = {
  "endless-harvest": "Endless Harvest",
  "production-prodigy": "Production Prodigy",
  trickster: "Trickster",
  "friendly-forager": "Friendly Forager",
  hotfoot: "Hotfoot",
  "infernal-gathering": "Infernal Gathering",
  "nature-s-accord": "Nature's Accord",
  "treasure-seeker": "Treasure Seeker",
  "golden-god": "Golden God",
  "weapon-master": "Weapon Master",
  specialist: "Specialist",
};

/** The Leagues effects' numbers the Idle World relics change (data key -> fields). */
const OVERRIDES = {
  // XP for one: the second log, ore or fish is only an item.
  endlessHarvest: { extraXp: false },
  // Whole inventory and the extra product; no invisible levels.
  productionProdigy: { levelBoost: 0 },
  // No boots: never burn, fish cooked as caught, Agility never fails. No smelting, no doubled
  // laps or marks (the relic text promises none of them).
  hotfoot: { tool: null, smelt: false, lapCount: 1, lapXpMultiplier: 1, markCourses: [], markLaps: false, courseItems: {}, minigamePoints: {} },
  // 3x yield, crops never die; no seeds kept.
  naturesAccord: { yieldMultiplier: 3, seedSaveChance: 0 },
  // Free alchemy with 15% more coins and auto-repeat; the item is never kept.
  goldenGod: { keepChance: 0 },
  // Specials always hit and +30% energy a cycle; no minimum hit, no hitpoints for energy.
  weaponMaster: { minimumHitFraction: 0, sacrificeHitpoints: Number.MAX_SAFE_INTEGER },
  // Every special costs 20%; nothing else.
  specialist: { accuracyMultiplier: 1, missRefundPercent: 0, killRestorePercent: 0 },
};

const SUPERIOR_ONE_IN = 50;

let api;
/** The Leagues data objects already tuned (the Leagues plugin reads its data on init). */
const tuned = new WeakSet();

/** Sets the Idle World's numbers on the Leagues effects, once per data load: before any is read. */
function applyOverrides() {
  const data = LeagueCommon.data;
  if (!data?.effects || tuned.has(data)) return;
  tuned.add(data);
  const effects = data.effects;
  for (const [key, fields] of Object.entries(OVERRIDES)) if (effects[key]) Object.assign(effects[key], fields);
}

function leagueEffect(request) {
  applyOverrides();
  const name = KEYS[request.key];
  if (name && Common.has(request.player, name)) request.active = true;
}

/** Friendly Forager's herbs come in the Forager's pouch: handed out with the relic (and kept handed). */
function givePouch(player) {
  const core = api.core;
  const id = core.ItemIdentifiers.FORAGERS_POUCH;
  if (!Number.isInteger(id) || !Common.has(player, "Friendly Forager")) return;
  if (player.getInventory().contains(id) || player.getEquipment().contains(id) || player.getBank?.()?.contains?.(id)) return;
  if (player.getInventory().getFreeSlots() > 0) player.getInventory().add(new core.Item(id, 1));
  else if (!LeagueCommon.bank(player, id, 1)) return;
  player.sendMessage("Friendly Forager: your Forager's pouch finds herbs while you gather.");
}

function superiorChance(request) {
  if (!Common.has(request.player, "Superior Tracking")) return;
  request.unlocked = true;
  request.chance = Math.min(request.chance, SUPERIOR_ONE_IN);
}

/** Away Slayer kills on task bring their superiors 1 time in 50: their kills (and drops) join the run's. */
function awaySuperiors({ player, onTask, killed }) {
  if (!Common.has(player, "Superior Tracking")) return;
  let Superiors;
  try {
    Superiors = require("../../skills/slayer/Superiors.Slayer");
  } catch {
    return;
  }
  const ids = Superiors.resolve();
  for (const [npcId, kills] of Object.entries(onTask)) {
    const name = api.core.CacheDefinitions.getNpc(Number(npcId))?.name?.toLowerCase();
    const superiorId = name ? ids.get(name) : null;
    if (superiorId == null) continue;
    const expected = kills / SUPERIOR_ONE_IN;
    const superiors = Math.floor(expected) + (Math.random() < expected % 1 ? 1 : 0);
    if (superiors > 0) killed[superiorId] = (killed[superiorId] ?? 0) + superiors;
  }
}

function attach(pluginApi) {
  api = pluginApi;
  applyOverrides();
  pluginApi.onCustomEvent("relics:league-effect", leagueEffect);
  pluginApi.onCustomEvent("relics:unlocked", ({ player, relic }) => relic === "Friendly Forager" && givePouch(player));
  pluginApi.onPlayerLogin(({ player }) => givePouch(player));
  pluginApi.onCustomEvent("slayer:superior-spawn", superiorChance);
  pluginApi.onCustomEvent("idle-world:away-task-kills", awaySuperiors);
}

module.exports = { attach, KEYS, OVERRIDES, SUPERIOR_ONE_IN, leagueEffect, superiorChance, awaySuperiors, applyOverrides };
