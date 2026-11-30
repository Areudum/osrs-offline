/**
 * The token currencies: boss tokens (boss kills), PvM tokens (other kills, double on a slayer
 * task) and skilling tokens (non-combat XP), plus AFK points. They're balances, not items: shown
 * in the Character Summary and spent straight from the balance in the hub's token stores.
 * Tokens held as items from before are turned into balance at login.
 *   "rewards:afk-points" { player, points }: adds AFK points.
 *   "rewards:give-token" { player, itemId, amount } -> handled: a reward paying a token item id
 *     (50014-50016) goes to the balance instead (task board, chest, milestones, achievements).
 *   "rewards:token-balance" { player, kind } -> balance;  "rewards:spend-tokens" { player, kind, amount } -> spent
 */
const DATA = require("../data/rewards.json");
const Items = require("./Items.Rewards");
const Caps = require("../../bonuses/Caps.Bonuses");

const AFK_ATTRIBUTE = "rewards:afk-points";
const BALANCE_ATTRIBUTE = (kind) => `rewards:${kind}-tokens`;
const KIND_BY_ITEM = new Map(Object.entries(DATA.tokens).map(([kind, token]) => [token.itemId, kind]));
const CURRENCY_BY_KIND = { boss: "BOSS TOKEN", pvm: "PVM TOKEN", skilling: "SKILLING TOKEN" };

let api;
let core;
const skillingOwed = new WeakMap(); // player -> fraction of a skilling token not yet paid

const balance = (player, kind) => Math.max(0, Math.floor(Number(player.getAttribute(BALANCE_ATTRIBUTE(kind))) || 0));
const setBalance = (player, kind, value) => player.setAttribute(BALANCE_ATTRIBUTE(kind), Math.max(0, Math.floor(value)));
const addTokens = (player, kind, amount) => { if (amount > 0) setBalance(player, kind, balance(player, kind) + amount); };

/** Token items still held (inventory and bank, from before tokens were balances) become balance. */
function convertHeldTokens(player) {
  for (const [itemId, kind] of KIND_BY_ITEM) {
    let total = 0;
    for (const container of [player.getInventory(), ...(player.getBanks?.() ?? [])]) {
      const have = container?.getAmount?.(itemId) ?? 0;
      if (have > 0) {
        container.delete(itemId, have);
        total += have;
      }
    }
    if (total > 0) {
      addTokens(player, kind, total);
      player.sendMessage(`<col=ff981f>${total.toLocaleString("en-US")} ${DATA.tokens[kind].name.toLowerCase()}s moved to your token balance (Character Summary).</col>`);
    }
  }
}

/** Into the inventory, or the bank when it's full; tokens go to the balance. */
function give(player, itemId, amount) {
  if (amount <= 0) return;
  const kind = KIND_BY_ITEM.get(itemId);
  if (kind) {
    addTokens(player, kind, amount);
    return;
  }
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
  Caps.capTokens(request);
  if (request.multiplier > 0) amount *= request.multiplier;
  give(killer, token.itemId, Math.max(1, Math.round(amount)));
}

function skillingXp(event) {
  const player = event.player;
  if (player?.isPlayer?.() !== true || player.isPlayerBot?.() === true || event.allow === false) return;
  if (Items.isCombat(event.skill) || Items.isLampXp(player) || !(event.experience > 0)) return;
  const request = { player, kind: "skilling", skill: event.skill, multiplier: 1 };
  api.emitCustomEvent("rewards:token-multiplier", request);
  Caps.capTokens(request);
  const owed = (skillingOwed.get(player) ?? 0) + event.experience * DATA.tokens.skilling.perBaseXp * Math.max(0, request.multiplier);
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
  for (const [kind, token] of Object.entries(DATA.tokens)) {
    ShopManager.registerCurrency(CURRENCY_BY_KIND[kind], {
      name: `${token.name}s`,
      unit: `${token.name.toLowerCase()}s`,
      amount: (player) => balance(player, kind),
      add: (player, amount) => addTokens(player, kind, amount),
      remove: (player, amount) => setBalance(player, kind, balance(player, kind) - amount),
    });
  }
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
  for (const kind of Object.keys(DATA.tokens)) pluginApi.persistAttribute(BALANCE_ATTRIBUTE(kind), 0);
  pluginApi.onPlayerLogin(({ player }) => {
    if (player?.isPlayerBot?.() !== true) convertHeldTokens(player);
  });
  pluginApi.onCustomEvent("rewards:give-token", (request) => {
    const kind = KIND_BY_ITEM.get(request?.itemId);
    if (!kind || !request.player) return;
    addTokens(request.player, kind, Math.floor(request.amount));
    request.handled = true;
  });
  pluginApi.onCustomEvent("rewards:token-balance", (request) => {
    if (request?.player && DATA.tokens[request.kind]) request.balance = balance(request.player, request.kind);
  });
  pluginApi.onCustomEvent("rewards:spend-tokens", (request) => {
    const { player, kind, amount } = request ?? {};
    if (!player || !DATA.tokens[kind] || !(amount > 0) || balance(player, kind) < amount) return;
    setBalance(player, kind, balance(player, kind) - amount);
    request.spent = true;
  });
  registerCurrencies();
  pluginApi.onNpcDeath(npcKilled);
  pluginApi.onCanGainExperience(skillingXp);
  pluginApi.onCustomEvent("rewards:afk-points", addAfkPoints);
  pluginApi.registerCommand("afkpoints", showPoints, undefined, "Show your AFK points");
}

module.exports = { attach, afkPoints, balance, addTokens, convertHeldTokens, KIND_BY_ITEM };
