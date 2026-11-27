/**
 * Talent ranks, points and rules shared by the talent units (custom, not OSRS).
 * Ranks are saved per character as { talentKey: rank } in RANKS_ATTRIBUTE.
 */
const DATA = require("../data/talents.json");

const RANKS_ATTRIBUTE = "talents:ranks";
const UTILITY_LEVELS_PER_POINT = 20;
const TALENTS = DATA.talents.map((talent, index) => ({ ...talent, id: index + 1, max: talent.values.length }));
const BY_KEY = new Map(TALENTS.map((talent) => [talent.key, talent]));
const BY_ID = new Map(TALENTS.map((talent) => [talent.id, talent]));
const TIERS = new Map(DATA.tiers.map((tier) => [tier.tier, tier]));

let core;

const COMBAT_SKILLS = ["ATTACK", "STRENGTH", "DEFENCE", "RANGED", "MAGIC", "HITPOINTS", "PRAYER"];

function init(api) {
  core = api.core;
}

function ranks(player) {
  const saved = player?.getAttribute?.(RANKS_ATTRIBUTE);
  return saved && typeof saved === "object" ? saved : {};
}

function rank(player, key) {
  const value = Number(ranks(player)[key]);
  return Number.isInteger(value) && value > 0 ? value : 0;
}

/** The talent's value at the player's rank (its `values` list), or 0 when not taken. */
function value(player, key, field = "values") {
  if (player?.isPlayer?.() !== true) return 0;
  const taken = rank(player, key);
  if (taken === 0) return 0;
  const talent = BY_KEY.get(key);
  const list = talent?.[field] ?? [];
  return Number(list[Math.min(taken, list.length) - 1]) || 0;
}

function chance(percent) {
  return percent > 0 && Math.random() * 100 < percent;
}

/** Points earned in a tree, from levels gained. */
function earned(player, tree) {
  const skills = player.getSkillManager();
  const combat = new Set(COMBAT_SKILLS.map((name) => core.Skill[name]));
  if (tree === "utility") return Math.floor(skills.getTotalLevel() / UTILITY_LEVELS_PER_POINT);
  let points = 0;
  for (const skill of core.Skill.values()) {
    const isCombat = combat.has(skill);
    if ((tree === "pvm") !== isCombat) continue;
    const start = skill === core.Skill.HITPOINTS ? 10 : 1;
    points += Math.max(0, skills.getMaxLevel(skill) - start);
  }
  return points;
}

function costOf(talent) {
  return TIERS.get(talent.tier).cost;
}

function spent(player, tree) {
  let total = 0;
  for (const [key, taken] of Object.entries(ranks(player))) {
    const talent = BY_KEY.get(key);
    if (talent?.tree === tree) total += costOf(talent) * (Number(taken) || 0);
  }
  return total;
}

function available(player, tree) {
  return earned(player, tree) - spent(player, tree);
}

/** Why the next rank can't be bought, or null when it can. */
function blocker(player, talent) {
  const taken = rank(player, talent.key);
  if (taken >= talent.max) return "Already at its max rank.";
  const tier = TIERS.get(talent.tier);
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
  return null;
}

function resetTree(player, tree) {
  const kept = Object.fromEntries(Object.entries(ranks(player)).filter(([key]) => BY_KEY.get(key)?.tree !== tree));
  player.setAttribute(RANKS_ATTRIBUTE, kept);
}

/** The talent's description with this rank's (or the first rank's) numbers filled in. */
function describe(talent, atRank) {
  const index = Math.max(0, Math.min(talent.max, Math.max(1, atRank)) - 1);
  const v = talent.values[index];
  return talent.text
    .replace(/\{v\}/g, String(v))
    .replace(/\{t\}/g, String(talent.taken?.[index] ?? ""))
    .replace(/\{s\}/g, String(Math.round(v * 0.6 * 10) / 10));
}

module.exports = {
  DATA, TALENTS, TIERS, RANKS_ATTRIBUTE, init, ranks, rank, value, chance, earned, spent, available, blocker,
  buy, resetTree, describe, costOf,
  byKey: (key) => BY_KEY.get(key),
  byId: (id) => BY_ID.get(id),
  get core() { return core; },
};
