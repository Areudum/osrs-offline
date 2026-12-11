/**
 * Boss mastery data (data/boss-mastery.json): the boss tiers, the kill-count milestones and what
 * each one is worth, and the boss cores (custom items this plugin registers).
 */
const DATA = require("../data/boss-mastery.json");
const IdleWorld = require("../../idleworld/IdleWorld");

const TIERS = DATA.tiers.map((tier, index) => ({ ...tier, index, core: DATA.cores[index] }));
const BY_BOSS = new Map(TIERS.flatMap((tier) => tier.bosses.map((boss) => [boss, tier])));
const MILESTONES = DATA.milestones;
const VARIANTS = DATA.variants;

/** The teleport list's name for a boss (its kill-count field). */
const teleportName = (boss) => DATA.teleports[boss] ?? boss;

/**
 * The Idle World's star lines (data/idle-stars.json): away kills count in full there, so stars sit
 * higher, lower again for raids and slow bosses. The normal game keeps `milestones`.
 */
const STARS = require("../data/idle-stars.json");
const SLOW = new Set([...STARS.raids, ...STARS.slow]);
const RAIDS = new Set(STARS.raids);
const idle = () => IdleWorld.active();

/** Whether a boss counts as a raid (or a wave: Inferno, Colosseum) for its star line and trial. */
const isRaid = (boss) => RAIDS.has(boss);
/** Raids and slow bosses: the lower star line. */
const isSlow = (boss) => SLOW.has(boss);

/** The kill counts of a boss's milestones (its stars in the Idle World). */
function milestonesOf(boss = null) {
  if (!idle()) return MILESTONES;
  return boss && isSlow(boss) ? STARS.slowStars : STARS.stars;
}

/** The kills a variant unlocks at for this boss: its star in the Idle World. */
function unlockKillsOf(variant, boss = null) {
  if (!idle() || variant.unlockKills === 0) return variant.unlockKills;
  const star = STARS.variantStars[variant.name];
  return star ? milestonesOf(boss)[star - 1] : variant.unlockKills;
}

/**
 * The variants `kills` has unlocked (Normal always); one with `prestigeSet` (Ascended) also needs
 * the Combat prestige set at that rank (`setRank`, plugins/prestige).
 */
const unlockedVariants = (kills, setRank = 0, boss = null) =>
  VARIANTS.filter((variant) => kills >= unlockKillsOf(variant, boss) && (variant.prestigeSet ?? 0) <= setRank);

/** The tier of a boss log name, or null when the boss isn't tiered. */
const tierOf = (boss) => BY_BOSS.get(boss) ?? null;

/** How many milestones `kills` has reached. */
const reached = (kills, boss = null) => milestonesOf(boss).filter((milestone) => kills >= milestone).length;

/** The next milestone above `kills`, or null past the last. */
const nextMilestone = (kills, boss = null) => milestonesOf(boss).find((milestone) => kills < milestone) ?? null;

/**
 * Veteran's Mark (Idle World): past the last star, every `veteran.everyKills` more kills add
 * +`veteran.dropRate`% drop rate against the boss, up to `veteran.maxDropRate`. 0 elsewhere.
 */
function veteranMark(kills, boss = null) {
  if (!idle()) return 0;
  const last = milestonesOf(boss).at(-1);
  const { everyKills, dropRate, maxDropRate } = STARS.veteran;
  if (!(kills >= last + everyKills)) return 0;
  return Math.min(maxDropRate, Math.floor((kills - last) / everyKills) * dropRate);
}

/** The bonuses `count` milestones give: { damage, dropRate } in percent (stars in the Idle World). */
function bonuses(count) {
  const per = idle() ? STARS.perStar : DATA.perMilestone;
  return { damage: count * per.damage, dropRate: count * per.dropRate };
}

/** What idling the boss uses in supplies, as a share (★★ in the Idle World: 10% fewer). */
function suppliesFactor(kills, boss = null) {
  if (!idle() || reached(kills, boss) < STARS.suppliesSavedStar) return 1;
  return 1 - STARS.suppliesSaved;
}

/** The "custom-items" rows for the cores: a cut onyx with the tier's glow. */
function coreRows() {
  return DATA.cores.map((core) => ({
    id: core.id,
    baseItemId: DATA.coreBaseItemId,
    objType: { name: core.name, examine: core.examine, iconOutline: core.glow, inventoryActions: [null, null, null, null, "Drop"] },
    itemDef: { tradeable: false, stackable: true, value: 1 },
  }));
}

module.exports = {
  DATA, STARS, TIERS, MILESTONES, VARIANTS, tierOf, reached, nextMilestone, bonuses, coreRows, teleportName, unlockedVariants,
  milestonesOf, unlockKillsOf, veteranMark, suppliesFactor, isRaid, isSlow,
};
