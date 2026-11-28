/**
 * The token currencies: boss tokens (boss kills), PvM tokens (other kills, double on a slayer
 * task) and skilling tokens (non-combat XP), plus AFK points. Each is a shop currency for the hub's
 * token stores. Content adds AFK points with "rewards:afk-points" { player, points }.
 */
const DATA = require("../data/rewards.json");
const Items = require("./Items.Rewards");

const AFK_ATTRIBUTE = "rewards:afk-points";

let api;
let core;
const skillingOwed = new WeakMap(); // player -> fraction of a skilling token not yet paid

/** Into the inventory, or the bank when it's full. */
function give(player, itemId, amount) {
  if (amount <= 0) return;
  const inventory = player.getInventory();
  const item = new core.Item(itemId, amount);
  if ((inventory.getAddableAmount?.(item) ?? 0) >= amount) {
    inventory.adds(itemId, amount);
    return;
  }
  const bank = player.getBank(core.Bank.getTabForItem(player, itemId));
  bank.add(item, true);
}

function onTask(player, npc) {
  const request = { player, npc, npcId: npc.getId?.(), onTask: false };
  api.emitCustomEvent("slayer:on-task", request);
  return request.onTask === true;
}

/** A boss: a tiered boss of boss mastery ("boss-mastery:npc-tier"), or any NPC with `bossHitpoints` or more. */
function isBoss(npc) {
  const request = { npc, tier: 0 };
  api.emitCustomEvent("boss-mastery:npc-tier", request);
  return request.tier > 0 || (npc.getMaxHitpoints?.() ?? 0) >= DATA.bossHitpoints;
}

function npcKilled({ killer, npc }) {
  if (killer?.isPlayer?.() !== true || killer.isPlayerBot?.() === true || !npc) return;
  const level = Math.max(1, npc.getDefinition?.()?.getCombatLevel?.() ?? 1);
  const boss = isBoss(npc);
  const token = boss ? DATA.tokens.boss : DATA.tokens.pvm;
  let amount = level * token.perCombatLevel;
  if (!boss && token.slayerTaskMultiplier && onTask(killer, npc)) amount *= token.slayerTaskMultiplier;
  // "rewards:token-multiplier" { player, npc, kind, multiplier }: content raises a kill's tokens (the slayer streak).
  const request = { player: killer, npc, kind: boss ? "boss" : "pvm", multiplier: 1 };
  api.emitCustomEvent("rewards:token-multiplier", request);
  if (request.multiplier > 0) amount *= request.multiplier;
  give(killer, token.itemId, Math.max(1, Math.round(amount)));
}

function skillingXp(event) {
  const player = event.player;
  if (player?.isPlayer?.() !== true || player.isPlayerBot?.() === true || event.allow === false) return;
  if (Items.isCombat(event.skill) || Items.isLampXp(player) || !(event.experience > 0)) return;
  const owed = (skillingOwed.get(player) ?? 0) + event.experience * DATA.tokens.skilling.perBaseXp;
  const whole = Math.floor(owed);
  skillingOwed.set(player, owed - whole);
  give(player, DATA.tokens.skilling.itemId, whole);
}

function afkPoints(player) {
  return Math.max(0, Math.floor(Number(player.getAttribute(AFK_ATTRIBUTE)) || 0));
}

function setAfkPoints(player, points) {
  player.setAttribute(AFK_ATTRIBUTE, Math.max(0, Math.floor(points)));
}

/** "rewards:afk-points" { player, points }: adds AFK points (the AFK zone, idle mode). */
function addAfkPoints({ player, points }) {
  if (player && points > 0) setAfkPoints(player, afkPoints(player) + points);
}

function registerCurrencies() {
  const { ShopManager } = core;
  for (const token of Object.values(DATA.tokens)) ShopManager.registerItemCurrency(token.itemId, { name: token.name });
  ShopManager.registerCurrency(DATA.afkPoints.currency, {
    name: "AFK points",
    unit: "AFK points",
    amount: (player) => afkPoints(player),
    add: (player, amount) => setAfkPoints(player, afkPoints(player) + amount),
    remove: (player, amount) => setAfkPoints(player, afkPoints(player) - amount),
  });
}

function showPoints({ player }) {
  player.sendMessage(`You have ${afkPoints(player).toLocaleString()} AFK points.`);
  return true;
}

function attach(pluginApi) {
  api = pluginApi;
  core = pluginApi.core;
  pluginApi.persistAttribute(AFK_ATTRIBUTE, 0);
  registerCurrencies();
  pluginApi.onNpcDeath(npcKilled);
  pluginApi.onCanGainExperience(skillingXp);
  pluginApi.onCustomEvent("rewards:afk-points", addAfkPoints);
  pluginApi.registerCommand("afkpoints", showPoints, undefined, "Show your AFK points");
}

module.exports = { attach, afkPoints };
