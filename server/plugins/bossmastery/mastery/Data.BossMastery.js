/**
 * Boss mastery data (data/boss-mastery.json): the boss tiers, the kill-count milestones and what
 * each one is worth, and the boss cores (custom items this plugin registers).
 */
const DATA = require("../data/boss-mastery.json");

const TIERS = DATA.tiers.map((tier, index) => ({ ...tier, index, core: DATA.cores[index] }));
const BY_BOSS = new Map(TIERS.flatMap((tier) => tier.bosses.map((boss) => [boss, tier])));
const MILESTONES = DATA.milestones;
const VARIANTS = DATA.variants;

/** The teleport list's name for a boss (its kill-count field). */
const teleportName = (boss) => DATA.teleports[boss] ?? boss;

/**
 * The variants `kills` has unlocked (Normal always); one with `prestigeSet` (Ascended) also needs
 * the Combat prestige set at that rank (`setRank`, plugins/prestige).
 */
const unlockedVariants = (kills, setRank = 0) =>
  VARIANTS.filter((variant) => kills >= variant.unlockKills && (variant.prestigeSet ?? 0) <= setRank);

/** The tier of a boss log name, or null when the boss isn't tiered. */
const tierOf = (boss) => BY_BOSS.get(boss) ?? null;

/** How many milestones `kills` has reached. */
const reached = (kills) => MILESTONES.filter((milestone) => kills >= milestone).length;

/** The next milestone above `kills`, or null past the last. */
const nextMilestone = (kills) => MILESTONES.find((milestone) => kills < milestone) ?? null;

/** The bonuses `count` milestones give: { damage, dropRate } in percent. */
function bonuses(count) {
  return { damage: count * DATA.perMilestone.damage, dropRate: count * DATA.perMilestone.dropRate };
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

module.exports = { DATA, TIERS, MILESTONES, VARIANTS, tierOf, reached, nextMilestone, bonuses, coreRows, teleportName, unlockedVariants };
