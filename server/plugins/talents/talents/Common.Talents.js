/**
 * Talent ranks, points and rules shared by the talent units (custom, not OSRS).
 * Ranks are saved per character as { talentKey: rank } in RANKS_ATTRIBUTE.
 */
const DATA = require("../data/talents.json");
const IdleWorld = require("../../idleworld/IdleWorld");

const RANKS_ATTRIBUTE = "talents:ranks";
const BONUS_ATTRIBUTE = "talents:bonus-points"; // { pvm, skilling, utility } from talent point orbs and rewards
/**
 * A point every 40 levels gained (August's rate), Skilling from non-combat skills, Utility from
 * any; PvM (ours) every 20 combat levels, so every melee, ranged and magic talent can be owned.
 * Prestige (its own plugin) pays the big batches through "talents:add-points".
 */
const LEVELS_PER_POINT = { pvm: 20, skilling: 40, utility: 40 };
/** Ours: each boss mastery milestone reached (50/100/250/500 kills of a boss) is a PvM point. */
const PVM_POINTS_PER_MILESTONE = 1;
/**
 * Orbs (achievement rewards) are a small extra on top of levels and prestige, never the main
 * source: each tree holds at most this many orb points; an orb past the cap isn't used up.
 */
const ORB_ATTRIBUTE = "talents:orb-points"; // { pvm, skilling, utility } absorbed from orbs
const ORB_CAP = { pvm: 25, skilling: 25, utility: 15 };
const TALENTS = DATA.talents.map((talent, index) => ({ ...talent, id: index + 1, max: talent.values.length }));
const BY_KEY = new Map(TALENTS.map((talent) => [talent.key, talent]));
const BY_ID = new Map(TALENTS.map((talent) => [talent.id, talent]));
const TIERS = new Map(Object.entries(DATA.tiers).flatMap(([tree, tiers]) => tiers.map((tier) => [`${tree}:${tier.tier}`, tier])));
const tierOf = (talent) => TIERS.get(`${talent.tree}:${talent.tier}`);

let core;
let api;

const COMBAT_SKILLS = ["ATTACK", "STRENGTH", "DEFENCE", "RANGED", "MAGIC", "HITPOINTS", "PRAYER"];

function init(pluginApi) {
  api = pluginApi;
  core = pluginApi.core;
}

/** PvM points from boss mastery milestones ("boss-mastery:milestones" { player } -> reached). */
function milestonePoints(player) {
  if (!api) return 0;
  const request = { player, reached: 0 };
  api.emitCustomEvent("boss-mastery:milestones", request);
  return Math.max(0, Math.floor(Number(request.reached) || 0)) * PVM_POINTS_PER_MILESTONE;
}

function ranks(player) {
  const saved = player?.getAttribute?.(RANKS_ATTRIBUTE);
  return saved && typeof saved === "object" ? saved : {};
}

function rank(player, key) {
  // The Idle World replaced talents with relics (plugins/relics): no rank counts there (the
  // ranks are kept, and were refunded once as relic points).
  if (IdleWorld.active()) return 0;
  const value = Number(ranks(player)[key]);
  return Number.isInteger(value) && value > 0 ? value : 0;
}

/** The talent's value at the player's rank (its `values` list), or 0 when not taken. */
/** Extra talent values from outside the trees (item sacrifice perks): player -> { key: amount }. */
const extras = new WeakMap();

function value(player, key, field = "values") {
  if (player?.isPlayer?.() !== true) return 0;
  const extra = field === "values" ? Number(extras.get(player)?.[key]) || 0 : 0;
  const taken = rank(player, key);
  if (taken === 0) return extra;
  const talent = BY_KEY.get(key);
  const list = talent?.[field] ?? [];
  return (Number(list[Math.min(taken, list.length) - 1]) || 0) + extra;
}

/** "talents:set-extra" { player, extras }: values added on top of the trees (item sacrifice perks). */
function setExtra({ player, extras: values }) {
  if (player?.isPlayer?.() !== true) return;
  extras.set(player, { ...(values ?? {}) });
  changed(player);
}

function chance(percent) {
  return percent > 0 && Math.random() * 100 < percent;
}

/**
 * Idle World (no prestige): a level is worth its own number (level 50 weighs 50, level 99 weighs
 * 99), so points keep coming at the same pace through the slow high levels instead of front-loading
 * the first 70s. PvM weighs a level by its square (level 50 weighs 2,500), so the quick early
 * combat levels give few points (all 40s: 36 of 508, all 70s: 194) and the slow 80s and 90s most.
 * The levels pay out a whole tree at IDLE_FULL_AT of the tree's skills' total weight (about level
 * 96 in every skill), so every talent is owned before maxing; boss mastery milestones, orbs and
 * quest points (Utility) come on top and get there sooner.
 */
const IDLE_FULL_AT = 0.93;
const IDLE_QUEST_POINTS_PER_UTILITY = 2;
const weightTo = (level) => (level * (level + 1)) / 2;
const squaredWeightTo = (level) => (level * (level + 1) * (2 * level + 1)) / 6;
/** Raise to reset every character's PvM tree once more at login (a change in how points come). */
const PVM_RESET_VERSION = 1;
const PVM_RESET_ATTRIBUTE = "talents:pvm-reset";

function idleLevelPoints(player, tree) {
  const skills = player.getSkillManager();
  const combat = new Set(COMBAT_SKILLS.map((name) => core.Skill[name]));
  const weight = tree === "pvm" ? squaredWeightTo : weightTo;
  let have = 0;
  let most = 0;
  for (const skill of core.Skill.values()) {
    const isCombat = combat.has(skill);
    if (tree === "pvm" && !isCombat) continue;
    if (tree === "skilling" && isCombat) continue;
    const start = weight(skill === core.Skill.HITPOINTS ? 10 : 1);
    have += Math.max(0, weight(Math.min(99, skills.getMaxLevel(skill))) - start);
    most += weight(99) - start;
  }
  if (most <= 0) return 0;
  return Math.floor(fullCost(tree) * Math.min(1, have / (most * IDLE_FULL_AT)));
}

function questPoints(player) {
  return Math.max(0, Number(player.getAttribute("quest.points")) || 0);
}

/** Points earned in a tree, from levels gained (LEVELS_PER_POINT; the Idle World: idleLevelPoints). */
function earned(player, tree) {
  if (IdleWorld.active()) {
    const quests = tree === "utility" ? Math.floor(questPoints(player) / IDLE_QUEST_POINTS_PER_UTILITY) : 0;
    return idleLevelPoints(player, tree) + bonus(player, tree) + quests + (tree === "pvm" ? milestonePoints(player) : 0);
  }
  const skills = player.getSkillManager();
  const combat = new Set(COMBAT_SKILLS.map((name) => core.Skill[name]));
  let levels = 0;
  for (const skill of core.Skill.values()) {
    const isCombat = combat.has(skill);
    if (tree === "pvm" && !isCombat) continue;
    if (tree === "skilling" && isCombat) continue;
    const start = skill === core.Skill.HITPOINTS ? 10 : 1;
    levels += Math.max(0, skills.getMaxLevel(skill) - start);
  }
  return Math.floor(levels / LEVELS_PER_POINT[tree]) + bonus(player, tree) + (tree === "pvm" ? milestonePoints(player) : 0);
}

function bonus(player, tree) {
  return Math.max(0, Number(player.getAttribute(BONUS_ATTRIBUTE)?.[tree]) || 0) + orbPoints(player, tree);
}

function orbPoints(player, tree) {
  return Math.max(0, Number(player.getAttribute(ORB_ATTRIBUTE)?.[tree]) || 0);
}

/** "talents:spent" { player, tree, spent }: the points spent in a tree (achievements). */
function answerSpent(request) {
  if (request?.player && request.tree) request.spent = spent(request.player, request.tree);
}

/**
 * "talents:add-points" { player, tree, points, source? }: bonus points in a tree. source "orb" (a
 * talent point orb) counts toward the tree's ORB_CAP and sets `capped` instead when it's full;
 * anything else (prestige) is uncapped.
 */
function addPoints(request) {
  const { player, tree } = request;
  const points = Math.floor(Number(request.points) || 0);
  if (!player || !DATA.trees.some((entry) => entry.key === tree) || points === 0) return;
  if (request.source === "orb") {
    const have = orbPoints(player, tree);
    if (have + points > ORB_CAP[tree]) {
      request.capped = true;
      request.cap = ORB_CAP[tree];
      return;
    }
    player.setAttribute(ORB_ATTRIBUTE, { ...(player.getAttribute(ORB_ATTRIBUTE) ?? {}), [tree]: have + points });
    request.handled = true;
    return;
  }
  const saved = { ...(player.getAttribute(BONUS_ATTRIBUTE) ?? {}) };
  saved[tree] = Math.max(0, (Number(saved[tree]) || 0) + points);
  player.setAttribute(BONUS_ATTRIBUTE, saved);
  request.handled = true;
}

function costOf(talent) {
  return tierOf(talent).cost;
}

function spent(player, tree) {
  let total = 0;
  for (const [key, taken] of Object.entries(ranks(player))) {
    const talent = BY_KEY.get(key);
    if (talent?.tree === tree) total += costOf(talent) * (Number(taken) || 0);
  }
  return total;
}

/** What every rank of a tree costs together. */
function fullCost(tree) {
  return TALENTS.filter((talent) => talent.tree === tree).reduce((sum, talent) => sum + costOf(talent) * talent.max, 0);
}

/** Points earned past what the whole tree costs: they can never be spent, so they count elsewhere. */
function spare(player, tree) {
  return Math.max(0, earned(player, tree) - fullCost(tree));
}

/** "talents:spare" { player } -> spare: spare points over every tree (progress points, plugins/achievements). */
function answerSpare(request) {
  if (request?.player?.getSkillManager) request.spare = DATA.trees.reduce((sum, tree) => sum + spare(request.player, tree.key), 0);
}

function available(player, tree) {
  return earned(player, tree) - spent(player, tree);
}

/** Why the next rank can't be bought, or null when it can. */
function blocker(player, talent) {
  const taken = rank(player, talent.key);
  if (taken >= talent.max) return "Already at its max rank.";
  const tier = tierOf(talent);
  const inTree = spent(player, talent.tree);
  if (inTree < tier.needs) return `Spend ${tier.needs - inTree} more point(s) in this tree to open tier ${talent.tier}.`;
  const clash = (talent.excludes ?? []).find((key) => rank(player, key) > 0);
  if (clash) return `Can't be taken with ${BY_KEY.get(clash)?.name ?? clash}.`;
  const needed = talent.requires ? BY_KEY.get(talent.requires) : null;
  if (needed && rank(player, needed.key) < needed.max) return `Needs ${needed.name} at its max rank first.`;
  if (available(player, talent.tree) < costOf(talent)) return `Needs ${costOf(talent)} point(s); you have ${available(player, talent.tree)}.`;
  return null;
}

function buy(player, talent) {
  const reason = blocker(player, talent);
  if (reason) return reason;
  player.setAttribute(RANKS_ATTRIBUTE, { ...ranks(player), [talent.key]: rank(player, talent.key) + 1 });
  changed(player);
  return null;
}

function resetTree(player, tree) {
  const kept = Object.fromEntries(Object.entries(ranks(player)).filter(([key]) => BY_KEY.get(key)?.tree !== tree));
  player.setAttribute(RANKS_ATTRIBUTE, kept);
  changed(player);
}

/** Talents that change equipment bonuses take effect at once. */
function changed(player) {
  try {
    core.BonusManager?.update?.(player);
    player.getEquipment?.()?.refreshItems?.();
  } catch (error) {
    // Bonuses also refresh on the next equipment change.
  }
}

/** Saved ranks of talents that no longer exist (or rank past their max) are dropped, refunding their points. */
function tidy(player) {
  const saved = ranks(player);
  const kept = {};
  let dropped = false;
  for (const [key, taken] of Object.entries(saved)) {
    const talent = BY_KEY.get(key);
    const n = Number(taken) || 0;
    if (!talent || n <= 0) { dropped = dropped || n > 0; continue; }
    kept[key] = Math.min(n, talent.max);
    if (kept[key] !== n) dropped = true;
  }
  if (dropped) player.setAttribute(RANKS_ATTRIBUTE, kept);
  // A tree with more spent than earned (the point rate changed, a prestige reset) is refunded whole.
  for (const tree of DATA.trees) {
    if (spent(player, tree.key) > earned(player, tree.key)) {
      resetTree(player, tree.key);
      dropped = true;
    }
  }
  return dropped;
}

/**
 * Idle World, at login: the PvM tree is reset once per PVM_RESET_VERSION (its points now come
 * slower early on), so the points can be spent again under the new pace. Returns true when reset.
 */
function resetPvmOnce(player) {
  if (!IdleWorld.active() || player?.isPlayer?.() !== true || player.isPlayerBot?.() === true) return false;
  if ((Number(player.getAttribute(PVM_RESET_ATTRIBUTE)) || 0) >= PVM_RESET_VERSION) return false;
  player.setAttribute(PVM_RESET_ATTRIBUTE, PVM_RESET_VERSION);
  const had = spent(player, "pvm");
  resetTree(player, "pvm");
  return had > 0;
}

/** The talent's description with this rank's (or the first rank's) numbers filled in. */
function describe(talent, atRank) {
  const index = Math.max(0, Math.min(talent.max, Math.max(1, atRank)) - 1);
  const v = talent.values[index];
  return talent.text
    .replace(/\{v\}/g, String(v))
    .replace(/\{s\}/g, String(Math.round(v * 0.6 * 10) / 10))
    .replace(/\{(\w+)\}/g, (whole, field) => (Array.isArray(talent[field]) ? String(talent[field][index]) : whole));
}

module.exports = {
  DATA, TALENTS, TIERS, idleLevelPoints, fullCost, PVM_POINTS_PER_MILESTONE, milestonePoints, RANKS_ATTRIBUTE, BONUS_ATTRIBUTE, ORB_ATTRIBUTE, ORB_CAP, orbPoints, LEVELS_PER_POINT, addPoints, answerSpent, setExtra, init, ranks, rank, value, chance, earned, spent, available, blocker,
  buy, resetTree, resetPvmOnce, PVM_RESET_ATTRIBUTE, describe, costOf, tierOf, tidy, fullCost, spare, answerSpare,
  byKey: (key) => BY_KEY.get(key),
  byId: (id) => BY_ID.get(id),
  get core() { return core; },
};
