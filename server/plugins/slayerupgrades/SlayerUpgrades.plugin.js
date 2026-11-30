/**
 * Slayer upgrades (custom, not OSRS): superiors common enough to plan around (no unlock needed),
 * a slayer core from every superior, a task streak that raises PvM tokens, and the forged Slayer
 * helmet (i): it works as the imbued helmet and adds damage on task per forge tier. Rates:
 * data/slayer-upgrades.json. Loads after the Slayer skill (plugins/skills), so a cancel's result
 * is known when this hears it.
 */
const DATA = require("./data/slayer-upgrades.json");

const STREAK_ATTRIBUTE = "slayer-upgrades:streak";

let api;
let core;

const isRealPlayer = (player) => player?.isPlayer?.() === true && player.isPlayerBot?.() !== true;
const streakOf = (player) => Math.max(0, Math.floor(Number(player.getAttribute(STREAK_ATTRIBUTE)) || 0));
const streakBonus = (player) => Math.min(DATA.streakMaxPercent, streakOf(player) * DATA.streakBonusPercent);

/** "slayer:superior-spawn": no unlock needed, and at least 1 in `superiorChance`. */
function superiorSpawn(rule) {
  if (!isRealPlayer(rule.player)) return;
  rule.unlocked = true;
  rule.chance = Math.min(rule.chance ?? DATA.superiorChance, DATA.superiorChance);
}

/** Into the inventory, or the bank when it's full. */
function give(player, itemId, amount) {
  const inventory = player.getInventory();
  const item = new core.Item(itemId, amount);
  if ((inventory.getAddableAmount?.(item) ?? 0) >= amount) inventory.adds(itemId, amount);
  else player.getBank(core.Bank.getTabForItem(player, itemId)).add(item, true);
}

/** "slayer:superior-killed": a slayer core. */
function superiorKilled({ player }) {
  if (!isRealPlayer(player)) return;
  give(player, DATA.slayerCoreId, DATA.coresPerSuperior);
  player.sendMessage("<col=ef1020>You tear a slayer core from the superior!</col>");
}

function taskCompleted({ player }) {
  if (!isRealPlayer(player)) return;
  const streak = streakOf(player) + 1;
  player.setAttribute(STREAK_ATTRIBUTE, streak);
  player.sendMessage(`<col=ff981f>Slayer streak: ${streak}. Your kills now give +${streakBonus(player)}% PvM tokens.</col>`);
}

function taskCancelled(request) {
  if (!isRealPlayer(request?.player) || request.cancelled !== true) return;
  if (streakOf(request.player) > 0) request.player.sendMessage("Your slayer streak is reset.");
  request.player.setAttribute(STREAK_ATTRIBUTE, 0);
}

/** A bonus to a token request: its multiplier, recorded by name for the cap (plugins/bonuses). */
function addBonus(request, name, multiplier) {
  request.multiplier = (request.multiplier ?? 1) * multiplier;
  (request.bonuses ??= []).push({ name, multiplier });
}

/** "rewards:token-multiplier": the streak raises PvM tokens. */
function tokenMultiplier(request) {
  if (request.kind !== "pvm" || !isRealPlayer(request.player)) return;
  const bonus = streakBonus(request.player);
  if (bonus > 0) addBonus(request, "Slayer streak", 1 + bonus / 100);
}

/** The forge tier of the worn helmet when it is a forged Slayer helmet (i), else 0. */
function helmetTier(player) {
  const id = player.getEquipment?.()?.getItems?.()[core.Equipment.HEAD_SLOT]?.getId?.();
  if (!(id > 0)) return 0;
  const request = { itemId: id, baseId: null, tier: 0 };
  api.emitCustomEvent("forge:tier-of", request);
  return request.baseId === DATA.slayerHelmetId ? request.tier : 0;
}

/** "slayer:helmet": a forged Slayer helmet (i) has the imbued helmet's effects. */
function slayerHelmet(request) {
  if (request.worn == null && helmetTier(request.player) > 0) request.worn = "imbued";
}

function onTask(player, npc) {
  const request = { player, npc, npcId: npc.getId?.(), onTask: false };
  api.emitCustomEvent("slayer:on-task", request);
  return request.onTask === true;
}

/** The forged helmet's extra damage on task. */
function damageDealt(event) {
  const player = event.attacker;
  if (!isRealPlayer(player) || !event.damage || event.target?.isNpc?.() !== true) return;
  const damage = event.damage.getDamage();
  const tier = damage > 0 ? helmetTier(player) : 0;
  if (tier > 0 && onTask(player, event.target)) event.damage.setDamage(Math.floor(damage * (1 + (tier * DATA.forgedHelmetDamagePerTier) / 100)));
}

function streakCommand({ player }) {
  player.sendMessage(`Slayer streak: ${streakOf(player)} (+${streakBonus(player)}% PvM tokens).`);
  return true;
}

module.exports = {
  name: "SlayerUpgrades",
  description: "Common superiors with slayer cores, a task streak for PvM tokens, and the forged Slayer helmet (i).",
  register(pluginApi) {
    api = pluginApi;
    core = pluginApi.core;
    pluginApi.persistAttribute(STREAK_ATTRIBUTE, 0);
    pluginApi.onCustomEvent("slayer:superior-spawn", superiorSpawn);
    pluginApi.onCustomEvent("slayer:superior-killed", superiorKilled);
    pluginApi.onCustomEvent("slayer:task-completed", taskCompleted);
    pluginApi.onCustomEvent("slayer:cancel-task", taskCancelled);
    pluginApi.onCustomEvent("rewards:token-multiplier", tokenMultiplier);
    pluginApi.onCustomEvent("slayer:helmet", slayerHelmet);
    pluginApi.onCombatHitDamage(damageDealt);
    pluginApi.registerCommand("streak", streakCommand, undefined, "Show your slayer streak");
  },
};
