/**
 * The token currencies: boss tokens (boss kills), PvM tokens (other kills, double on a slayer
 * task) and skilling tokens (non-combat XP; the AFK zone and idle mode add a bonus). They're balances, not items: shown
 * in the Character Summary and spent straight from the balance in the hub's token stores.
 * Tokens held as items from before are turned into balance at login, and so are the old AFK points
 * (AFK_POINTS_PER_TOKEN to a skilling token).
 *   "rewards:give-token" { player, itemId, amount } -> handled: a reward paying a token item id
 *     (50014-50016) goes to the balance instead (task board, chest, milestones, achievements).
 *   "rewards:token-balance" { player, kind } -> balance;  "rewards:spend-tokens" { player, kind, amount } -> spent
 * The Idle World has no tokens (IdleWorld.tokenAmount): none are earned or paid there, and a
 * character's balances and token items from before are removed at its first login there, once.
 */
const DATA = require("../data/rewards.json");
const Items = require("./Items.Rewards");
const Caps = require("../../bonuses/Caps.Bonuses");
const IdleWorld = require("../../idleworld/IdleWorld");
/** Per combat level (boss, pvm) or per base XP (skilling): the Idle World pays a fifth. */
const rate = (kind) => IdleWorld.setting("tokenRates", {})[kind] ?? (kind === "skilling" ? DATA.tokens.skilling.perBaseXp : DATA.tokens[kind].perCombatLevel);

const AFK_ATTRIBUTE = "rewards:afk-points"; // the old AFK point balance, migrated at login
const AFK_POINTS_PER_TOKEN = 10;
const BALANCE_ATTRIBUTE = (kind) => `rewards:${kind}-tokens`;
const KIND_BY_ITEM = new Map(Object.entries(DATA.tokens).map(([kind, token]) => [token.itemId, kind]));
const CURRENCY_BY_KIND = { boss: "BOSS TOKEN", pvm: "PVM TOKEN", skilling: "SKILLING TOKEN" };

let api;
let core;
const skillingOwed = new WeakMap(); // player -> fraction of a skilling token not yet paid

const balance = (player, kind) => Math.max(0, Math.floor(Number(player.getAttribute(BALANCE_ATTRIBUTE(kind))) || 0));
const setBalance = (player, kind, value) => player.setAttribute(BALANCE_ATTRIBUTE(kind), Math.max(0, Math.floor(value)));
const addTokens = (player, kind, amount) => { if (amount > 0 && !IdleWorld.active()) setBalance(player, kind, balance(player, kind) + amount); };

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
    if (total > 0 && !IdleWorld.active()) {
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
  if (IdleWorld.active()) return;
  if (killer?.isPlayer?.() !== true || killer.isPlayerBot?.() === true || !npc) return;
  const level = Math.max(1, npc.getDefinition?.()?.getCombatLevel?.() ?? 1);
  const boss = isBoss(npc);
  const token = boss ? DATA.tokens.boss : DATA.tokens.pvm;
  let amount = level * rate(boss ? "boss" : "pvm");
  if (!boss && token.slayerTaskMultiplier && onTask(killer, npc)) amount *= token.slayerTaskMultiplier;
  // "rewards:token-multiplier" { player, npc, kind, multiplier }: content raises a kill's tokens (the slayer streak).
  const request = { player: killer, npc, kind: boss ? "boss" : "pvm", multiplier: 1 };
  api.emitCustomEvent("rewards:token-multiplier", request);
  Caps.capTokens(request);
  if (request.multiplier > 0) amount *= request.multiplier;
  const whole = IdleWorld.active() ? carry(killer, boss ? "boss" : "pvm", amount) : Math.max(1, Math.round(amount));
  give(killer, token.itemId, whole);
}

function skillingXp(event) {
  if (IdleWorld.active()) return;
  const player = event.player;
  if (player?.isPlayer?.() !== true || player.isPlayerBot?.() === true || event.allow === false) return;
  if (Items.isCombat(event.skill) || Items.isLampXp(player) || !(event.experience > 0)) return;
  const request = { player, kind: "skilling", skill: event.skill, multiplier: 1 };
  api.emitCustomEvent("rewards:token-multiplier", request);
  Caps.capTokens(request);
  const owed = (skillingOwed.get(player) ?? 0) + event.experience * rate("skilling") * Math.max(0, request.multiplier);
  const whole = Math.floor(owed);
  skillingOwed.set(player, owed - whole);
  give(player, DATA.tokens.skilling.itemId, whole);
}

/** Fractions carry over between kills (the Idle World's rates pay under 1 token for weak monsters). */
const killOwed = new WeakMap(); // player -> { boss, pvm }
function carry(player, kind, amount) {
  const owed = killOwed.get(player) ?? { boss: 0, pvm: 0 };
  killOwed.set(player, owed);
  owed[kind] += amount;
  const whole = Math.floor(owed[kind]);
  owed[kind] -= whole;
  return whole;
}

/** AFK points (gone: the AFK zone pays skilling tokens now) become skilling tokens, 10 to 1. */
function convertAfkPoints(player) {
  const points = Math.max(0, Math.floor(Number(player.getAttribute(AFK_ATTRIBUTE)) || 0));
  if (points <= 0) return;
  player.setAttribute(AFK_ATTRIBUTE, 0);
  const tokens = Math.ceil(points / AFK_POINTS_PER_TOKEN);
  addTokens(player, "skilling", tokens);
  player.sendMessage(`<col=ff981f>Your ${points.toLocaleString("en-US")} AFK points became ${tokens.toLocaleString("en-US")} skilling tokens (AFK points are gone; the AFK zone pays skilling tokens now).</col>`);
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
}

/**
 * Idle World, once: the 15,000 boss tokens a bronze key paid before chest rewards were scaled to
 * the Idle World's token rates (IdleWorld.tokenAmount) are taken back, as the player asked. Only
 * characters that have opened the loot chest; never below 0.
 */
const BOSS_TOKEN_CORRECTION = { attribute: "rewards:idle-boss-correction", amount: 15000 };
function correctBossTokens(player) {
  if (!IdleWorld.active() || player.getAttribute(BOSS_TOKEN_CORRECTION.attribute)) return;
  player.setAttribute(BOSS_TOKEN_CORRECTION.attribute, true);
  if (!((Number(player.getAttribute("loot-chest:log")?.opened) || 0) > 0)) return;
  const have = balance(player, "boss");
  const taken = Math.min(have, BOSS_TOKEN_CORRECTION.amount);
  if (taken <= 0) return;
  setBalance(player, "boss", have - taken);
  player.sendMessage(`<col=ff981f>${taken.toLocaleString("en-US")} boss tokens from an unbalanced loot key have been taken back (loot keys now pay at the Idle World's token rates).</col>`);
}

/**
 * Idle World, once: tokens are gone there (their stores too: plugins/gearunlocks), so the balances
 * a character had are removed, with no refund. Token items still held go at every login
 * (convertHeldTokens adds nothing there).
 */
const IDLE_REMOVED_ATTRIBUTE = "rewards:idle-tokens-removed";
function removeIdleTokens(player) {
  if (!IdleWorld.active() || player.getAttribute(IDLE_REMOVED_ATTRIBUTE) === true) return;
  player.setAttribute(IDLE_REMOVED_ATTRIBUTE, true);
  const had = Object.keys(DATA.tokens).reduce((sum, kind) => sum + balance(player, kind), 0);
  for (const kind of Object.keys(DATA.tokens)) setBalance(player, kind, 0);
  player.setAttribute(AFK_ATTRIBUTE, 0);
  if (had > 0) player.sendMessage("<col=ff981f>The Idle World has no tokens any more: your token balances are gone. The gear the token stores sold now drops from monsters and training (hub menu: Gear unlocks).</col>");
}

function attach(pluginApi) {
  api = pluginApi;
  core = pluginApi.core;
  pluginApi.persistAttribute(AFK_ATTRIBUTE, 0);
  for (const kind of Object.keys(DATA.tokens)) pluginApi.persistAttribute(BALANCE_ATTRIBUTE(kind), 0);
  pluginApi.persistAttribute(BOSS_TOKEN_CORRECTION.attribute, false);
  pluginApi.persistAttribute(IDLE_REMOVED_ATTRIBUTE, false);
  pluginApi.onPlayerLogin(({ player }) => {
    if (player?.isPlayerBot?.() === true) return;
    removeIdleTokens(player);
    convertHeldTokens(player);
    convertAfkPoints(player);
    correctBossTokens(player);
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
}

module.exports = { attach, balance, addTokens, correctBossTokens, convertHeldTokens, convertAfkPoints, removeIdleTokens, KIND_BY_ITEM };
