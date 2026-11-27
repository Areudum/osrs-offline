/**
 * The Skilling and Utility trees, and XP boosts from every tree: XP, gathering and production
 * extras, resources that don't run out, regeneration, coins and doubled drops.
 */
const T = require("./Common.Talents");

const REGEN_INTERVAL_TICKS = 10; // 6 seconds
const GATHERING = ["MINING", "WOODCUTTING", "FISHING", "HUNTER", "FARMING"];
const PRODUCTION = ["COOKING", "CRAFTING", "FLETCHING", "SMITHING", "HERBLORE", "CONSTRUCTION", "FIREMAKING", "RUNECRAFTING"];
const SUPPORT = ["AGILITY", "THIEVING", "SLAYER", "SAILING"];
const COMBAT = ["ATTACK", "STRENGTH", "DEFENCE", "RANGED", "MAGIC", "HITPOINTS", "PRAYER"];

let api;
let groups;
const regen = new WeakMap(); // player -> { hp: tick counter, prayer: tick counter }

function skillGroups() {
  if (groups) return groups;
  const set = (names) => new Set(names.map((name) => T.core.Skill[name]).filter(Boolean));
  groups = { gathering: set(GATHERING), production: set(PRODUCTION), support: set(SUPPORT), combat: set(COMBAT), slayer: set(["SLAYER"]) };
  return groups;
}

function xpBonus(event) {
  const player = event.player;
  if (player?.isPlayer?.() !== true || player.isPlayerBot?.() === true) return;
  const g = skillGroups();
  let bonus = 0;
  if (g.combat.has(event.skill)) bonus += T.value(player, "combat_xp");
  else bonus += T.value(player, "skilling_xp");
  if (g.gathering.has(event.skill)) bonus += T.value(player, "gathering_xp");
  if (g.production.has(event.skill)) bonus += T.value(player, "production_xp");
  if (g.support.has(event.skill)) bonus += T.value(player, "support_xp");
  if (g.slayer.has(event.skill)) bonus += T.value(player, "slayer_focus");
  if (bonus > 0) event.multiplier *= 1 + bonus / 100;
}

/** A second roll for a failed mining or woodcutting attempt. */
function secondChance(request) {
  if (!request.success && T.chance(T.value(request.player, "gatherers_edge"))) request.success = true;
}

/** Bountiful Harvest: the same again, into the inventory when it fits, with its XP. */
function bountiful(request) {
  const { player, itemId, amount, skill, xp } = request;
  if (!(amount > 0) || !T.chance(T.value(player, "bountiful"))) return;
  const inventory = player.getInventory();
  const fits = inventory.getAddableAmount?.(new T.core.Item(itemId, amount)) ?? 0;
  const extra = Math.min(amount, Math.max(0, fits - Math.max(0, amount - (request.stored ?? 0))));
  if (extra <= 0) return;
  inventory.adds(itemId, extra);
  if (xp > 0 && skill) player.getSkillManager().addExperiences(skill, (xp * extra) / amount);
}

/** Master Artisan: one more of what was just made, with its XP. */
function masterArtisan({ player, skill, itemId, amount, xp }) {
  if (!(amount > 0) || !T.chance(T.value(player, "master_artisan"))) return;
  const inventory = player.getInventory();
  const extra = Math.min(amount, inventory.getAddableAmount?.(new T.core.Item(itemId, amount)) ?? 0);
  if (extra <= 0) return;
  inventory.adds(itemId, extra);
  if (xp > 0 && skill) player.getSkillManager().addExperiences(skill, (xp * extra) / amount);
}

function everlasting(request) {
  if (!request.handled && T.chance(T.value(request.player, "everlasting"))) request.handled = true;
}

/** Coin Purse: coins under the monster, for the player who killed it. */
function coinPurse(event) {
  const player = event.killer;
  const multiplier = T.value(player, "coin_purse");
  if (multiplier <= 0) return;
  const level = event.npc?.getDefinition?.()?.getCombatLevel?.() ?? 0;
  if (!(level > 0)) return;
  const { x, y, z } = event.location;
  T.core.ItemOnGroundManager.registerLocation(player, new T.core.Item(T.core.ItemIdentifiers.COINS, level * multiplier), new T.core.Location(x, y, z));
}

function luckyLooter(request) {
  const drops = request.drops;
  if (!Array.isArray(drops) || drops.length === 0 || !T.chance(T.value(request.player, "lucky_looter"))) return;
  drops.push(...drops.map((drop) => ({ ...drop })));
  request.player.sendMessage?.("<col=ff981f>Lucky Looter: the drop is doubled!</col>");
}

/** Every 6 seconds: Heart Rate hitpoints, Renewal prayer points, Marathon run energy. */
function regenerate() {
  for (const player of T.core.World.getPlayers()) {
    if (!player || player.isPlayerBot?.() === true) continue;
    const heartRate = T.value(player, "heart_rate");
    const renewal = T.value(player, "renewal");
    const marathon = T.value(player, "marathon");
    if (heartRate === 0 && renewal === 0 && marathon === 0) continue;
    const state = regen.get(player) ?? { hp: 0, prayer: 0 };
    const skills = player.getSkillManager();
    if (heartRate > 0) {
      // heartRate hitpoints a minute, paid out every 6 seconds as tenths.
      state.hp += heartRate;
      const heal = Math.floor(state.hp / 10);
      state.hp -= heal * 10;
      if (heal > 0) player.heal(heal);
    }
    if (renewal > 0) {
      state.prayer += REGEN_INTERVAL_TICKS;
      const prayer = T.core.Skill.PRAYER;
      while (state.prayer >= renewal) {
        state.prayer -= renewal;
        const current = skills.getCurrentLevel(prayer);
        if (current < skills.getMaxLevel(prayer)) skills.setCurrentLevels(prayer, current + 1);
      }
    }
    if (marathon > 0 && player.getRunEnergy() < 100) {
      player.setRunEnergy(Math.min(100, player.getRunEnergy() + marathon));
      player.getPacketSender().sendRunEnergy();
    }
    regen.set(player, state);
  }
}

function startRegeneration() {
  const task = new T.core.Task(REGEN_INTERVAL_TICKS);
  task.execute = regenerate;
  api.getTaskManager().submit(task);
}

module.exports = function attachSkilling(pluginApi) {
  api = pluginApi;
  pluginApi.onCanGainExperience(xpBonus);
  pluginApi.onCustomEvent("mining:attempt", secondChance);
  pluginApi.onCustomEvent("woodcutting:attempt", secondChance);
  pluginApi.onCustomEvent("storage:gather", bountiful);
  pluginApi.onCustomEvent("skills:produced", masterArtisan);
  pluginApi.onCustomEvent("mining:deplete-rock", everlasting);
  pluginApi.onCustomEvent("woodcutting:deplete-tree", everlasting);
  pluginApi.onCustomEvent("fishing:continue", everlasting);
  pluginApi.onNpcDeath(coinPurse);
  pluginApi.onCustomEvent("npc-drops:roll", luckyLooter);
  pluginApi.onServerStartup(startRegeneration);
};
