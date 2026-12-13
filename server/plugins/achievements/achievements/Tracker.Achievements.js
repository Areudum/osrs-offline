/**
 * Achievement progress: counters kept from game events (kills, tasks, caskets, chests, idle
 * payouts), live values asked for when needed (levels, talents, prestige), and completion with
 * its rewards. Completed keys are saved; finishing one sends a chat line.
 */
const DATA = require("../data/achievements.json");
const IdleWorld = require("../../idleworld/IdleWorld");
const { celebrate } = require("../../interface/celebrate");

const COUNTERS_ATTRIBUTE = "achievements:counters";
const DONE_ATTRIBUTE = "achievements:done";

let api;
let core;
const BY_KEY = new Map(DATA.achievements.map((entry, index) => [entry.key, { ...entry, id: index + 1 }]));
const ALL = [...BY_KEY.values()];
const BY_ID = new Map(ALL.map((entry) => [entry.id, entry]));

function counters(player) {
  const saved = player.getAttribute(COUNTERS_ATTRIBUTE);
  return saved && typeof saved === "object" ? { ...saved, bosses: { ...(saved.bosses ?? {}) } } : { bosses: {} };
}

function done(player) {
  const saved = player.getAttribute(DONE_ATTRIBUTE);
  return new Set(Array.isArray(saved) ? saved : []);
}

function bump(player, field, by = 1) {
  const saved = counters(player);
  saved[field] = (Number(saved[field]) || 0) + by;
  player.setAttribute(COUNTERS_ATTRIBUTE, saved);
  check(player);
}

function levelCount(player, level) {
  const skills = player.getSkillManager();
  return core.Skill.values().filter((skill) => skill !== core.Skill.SAILING && skills.getMaxLevel(skill) >= level).length;
}

function prestigeCount(player, goal) {
  const request = { player, ranks: {}, combat: [] };
  api.emitCustomEvent("prestige:ranks", request);
  return Object.entries(request.ranks ?? {})
    .filter(([name, rank]) => rank >= goal.rank && (!goal.combat || request.combat.includes(name))).length;
}

/** [progress, target] for an achievement. */
function progress(player, entry, saved = counters(player)) {
  const goal = entry.goal;
  switch (goal.type) {
    case "total-level": return [player.getSkillManager().getTotalLevel(), goal.count];
    case "any-level": return [levelCount(player, goal.level), goal.count];
    case "talent-points": {
      const request = { player, tree: goal.tree, spent: 0 };
      api.emitCustomEvent("talents:spent", request);
      return [request.spent ?? 0, goal.count];
    }
    case "prestige": return [prestigeCount(player, goal), goal.count];
    case "npc-kills": return [Number(saved.npcKills) || 0, goal.count];
    case "slayer-tasks": return [Number(saved.slayerTasks) || 0, goal.count];
    case "clues": return [Number(saved.clues) || 0, goal.count];
    case "chests": return [Number(saved.chests) || 0, goal.count];
    case "idle-payouts": return [Number(saved.idlePayouts) || 0, goal.count];
    case "boss-kills": return [Number(saved.bosses[goal.npc.toLowerCase()]) || 0, goal.count];
    default: return [0, 1];
  }
}

/** Tokens of the achievement's own kind: [itemId, amount] (paid to the token balance). */
function tokensOf(entry) {
  const kind = DATA.categoryTokens?.[entry.category] ?? "skilling";
  return [DATA.tokenItems[kind], DATA.tokens[kind][entry.tier]];
}

/** Achievement points an achievement is worth (the achievement shop's currency). */
const pointsOf = (entry) => DATA.points[entry.tier] ?? 0;

/** What an achievement pays, most exciting first: talent orb, key, tokens, then lamps and its mystery box. */
function rewardsOf(entry) {
  const tier = DATA.rewards[entry.tier];
  const keys = tier.items.filter(([id]) => id >= 50027 && id <= 50029);
  const rest = tier.items.filter(([id]) => !(id >= 50027 && id <= 50029));
  // No tokens in the Idle World (IdleWorld.tokenAmount): left out there, shown and paid alike.
  return [[DATA.orbItems[entry.orb], tier.orbs], ...keys, tokensOf(entry), ...rest].map(([itemId, amount]) => [itemId, IdleWorld.tokenAmount(itemId, amount)]).filter(([, amount]) => amount > 0);
}

const BONUS_ATTRIBUTE = "achievements:tier-bonus"; // [tier index] paid

/** Pays a tier's completion bonus once every achievement in it is done. */
function payTierBonus(player, finished, tier) {
  const paid = Array.isArray(player.getAttribute(BONUS_ATTRIBUTE)) ? player.getAttribute(BONUS_ATTRIBUTE) : [];
  if (paid.includes(tier) || !ALL.filter((entry) => entry.tier === tier).every((entry) => finished.has(entry.key))) return;
  for (const [itemId, amount] of DATA.tierBonus[tier] ?? []) give(player, itemId, IdleWorld.tokenAmount(itemId, amount));
  player.setAttribute(BONUS_ATTRIBUTE, [...paid, tier]);
  player.sendMessage(`<col=ef1020>Every ${DATA.tiers[tier]} achievement is done! Tier bonus paid, and +${DATA.tierDropRate?.[tier] ?? 0}% drop rate for good.</col>`);
  celebrate(api, player, { title: `${DATA.tiers[tier]} tier complete!`, text: `+${DATA.tierDropRate?.[tier] ?? 0}% drop rate for good`, big: true });
}

// Idle World: no custom XP lamps (orbs and mystery boxes stay); token amounts are scaled where
// the rewards are listed (rewardsOf, the tier bonus), so the window shows what's paid.
const IDLE_SKIPPED = (id) => id >= 50005 && id <= 50009;
function give(player, itemId, amount) {
  if (IdleWorld.active() && IDLE_SKIPPED(itemId)) return;
  const token = { player, itemId, amount, handled: false };
  api.emitCustomEvent("rewards:give-token", token);
  if (token.handled) return;
  const inventory = player.getInventory();
  const item = new core.Item(itemId, amount);
  if ((inventory.getAddableAmount?.(item) ?? 0) >= amount) inventory.adds(itemId, amount);
  else player.getBank(core.Bank.getTabForItem(player, itemId)).add(item, true);
}

function complete(player, entry, finished) {
  finished.add(entry.key);
  for (const [itemId, amount] of rewardsOf(entry)) give(player, itemId, amount);
  player.sendMessage(`<col=ffd27a>Achievement complete (${DATA.tiers[entry.tier]}): ${entry.name}! +${pointsOf(entry)} progress points.</col>`);
  payTierBonus(player, finished, entry.tier);
}

/** Completes every finished achievement not yet paid. */
function check(player) {
  if (player?.isPlayer?.() !== true || player.isPlayerBot?.() === true) return;
  // Idle World: achievements are General tasks (plugins/tasks), which read these counters; nothing is paid here.
  if (IdleWorld.active()) return;
  const finished = done(player);
  const saved = counters(player);
  const completed = [];
  for (const entry of ALL) {
    if (finished.has(entry.key)) continue;
    const [have, need] = progress(player, entry, saved);
    if (have >= need) {
      complete(player, entry, finished);
      completed.push(entry);
    }
  }
  if (!completed.length) return;
  player.setAttribute(DONE_ATTRIBUTE, [...finished]);
  // One popup a check: several at once (a backlog, "Check now") share it.
  const points = completed.reduce((sum, entry) => sum + pointsOf(entry), 0);
  celebrate(api, player, completed.length === 1
    ? { title: "Achievement complete!", text: `${completed[0].name}<br>+${points} progress points` }
    : { title: `${completed.length} achievements complete!`, text: `+${points} progress points` });
}

/** Boss kill counts only keep names that some achievement asks for. */
const BOSS_NAMES = new Set(ALL.filter((entry) => entry.goal.type === "boss-kills").map((entry) => entry.goal.npc.toLowerCase()));

function npcKilled({ killer, npc }) {
  if (killer?.isPlayer?.() !== true || killer.isPlayerBot?.() === true) return;
  const name = (npc?.getDefinition?.()?.getName?.() ?? "").toLowerCase();
  const saved = counters(killer);
  saved.npcKills = (Number(saved.npcKills) || 0) + 1;
  if (BOSS_NAMES.has(name)) saved.bosses[name] = (Number(saved.bosses[name]) || 0) + 1;
  killer.setAttribute(COUNTERS_ATTRIBUTE, saved);
  check(killer);
}

const countSlayerTask = ({ player }) => player && bump(player, "slayerTasks");
const countClue = (request) => request?.player && bump(request.player, "clues");
const countChest = ({ player }) => player && bump(player, "chests");
const countIdlePayout = ({ player }) => player && bump(player, "idlePayouts");
const checkEvent = ({ player }) => player && check(player);

function attach(pluginApi) {
  api = pluginApi;
  core = pluginApi.core;
  pluginApi.persistAttribute(COUNTERS_ATTRIBUTE, { bosses: {} });
  pluginApi.persistAttribute(DONE_ATTRIBUTE, []);
  pluginApi.persistAttribute(BONUS_ATTRIBUTE, []);
  pluginApi.onNpcDeath(npcKilled);
  pluginApi.onCustomEvent("slayer:task-completed", countSlayerTask);
  pluginApi.onCustomEvent("treasure-trails:roll-casket", countClue);
  pluginApi.onCustomEvent("chest:opened", countChest);
  pluginApi.onCustomEvent("chests:opened", countChest);
  pluginApi.onCustomEvent("barrows:chest-looted", countChest);
  pluginApi.onCustomEvent("idle:paid-out", countIdlePayout);
  pluginApi.onCustomEvent("prestige:done", checkEvent);
  pluginApi.onPlayerLogin(checkEvent);
}

/** Every tier whose achievements are all done (the drop-rate bonus counts these). */
function completedTiers(player) {
  const finished = done(player);
  return DATA.tiers.map((_, tier) => tier).filter((tier) => ALL.filter((entry) => entry.tier === tier).every((entry) => finished.has(entry.key)));
}

/** Achievement points earned so far: every completed achievement's, kept as the done list is. */
function pointsEarned(player) {
  const finished = done(player);
  return ALL.filter((entry) => finished.has(entry.key)).reduce((sum, entry) => sum + pointsOf(entry), 0);
}

module.exports = {
  attach, check, progress, rewardsOf, tokensOf, pointsOf, pointsEarned, completedTiers, done, DATA, ALL, BONUS_ATTRIBUTE,
  byId: (id) => BY_ID.get(id),
};
