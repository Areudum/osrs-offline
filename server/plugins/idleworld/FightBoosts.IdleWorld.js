"use strict";

/**
 * What an idled boss fight is fought with besides gear (Idle World, custom): the best offensive prayer
 * you can really use (its level, Defence, quest or scroll) while you have something to restore prayer
 * with, and the boosting potion you carry. What a trip pays for (BossAway.IdleWorld.js) is what its
 * damage counts, away and in the autopilot's fight (BossFight.IdleWorld.js):
 * - `around(player)` gives SlayerAway.estimate's wrapper: the fight worked out at your own levels plus
 *   the potion's boost, whatever your levels and prayers happen to be at that moment, with the prayer on.
 *   The result carries `prayer` ({ name, ids, drain }) and `boost` (the potion family), or null;
 * - `offensive(player, style)` is that prayer alone.
 * Data: data/boss-supplies.json (`prayers.offensive`, `families`).
 */
const DATA = require("./data/boss-supplies.json");
const Drinks = require("../tradegoods/tradegoods/Drinks.TradeGoods");

/** Prayers used as a pair: the melee ones below Chivalry. */
const PAIRS = { "Ultimate Strength": ["Ultimate Strength", "Incredible Reflexes"] };
/** A potion's boost: skills, share of the level and flat. */
const BOOSTS = {
  "boost-melee": { skills: ["ATTACK", "STRENGTH", "DEFENCE"], percent: 0.15, flat: 5 },
  "boost-ranged": { skills: ["RANGED"], percent: 0.1, flat: 4 },
  "boost-magic": { skills: ["MAGIC"], percent: 0, flat: 4 },
};
/** A boost fades a level a minute between doses, five minutes apart: 2 levels on average. A divine one doesn't. */
const FADED = 2;
const PRAYER_BONUS = 3;

let core;
const bind = (pluginApi) => { core = pluginApi.core; };

const idOf = (name) => core.PrayerHandler[name.toUpperCase().replace(/ /g, "_")];
const usable = (player, id) => {
  const prayer = core.PrayerData.prayerData.get(id);
  try { return !!prayer && core.PrayerHandler.canUse(player, prayer, false) === true; } catch { return false; }
};

/** The best offensive prayer of a style the player can use: { name, ids, drain } or null. */
function offensive(player, style) {
  const level = player.getSkillManager().getMaxLevel(core.Skill.PRAYER);
  for (const [needed, name, drain] of DATA.prayers.offensive[style] ?? []) {
    const ids = (PAIRS[name] ?? [name]).map(idOf);
    if (level >= needed && ids.every((id) => Number.isInteger(id) && usable(player, id))) return { name, ids, drain };
  }
  return null;
}

/** Whether a container holds a dose of any of these families. */
const holds = (container, families) => families.some((family) => DATA.families[family].ids.some((id) => (container?.getAmount?.(id) ?? 0) > 0));
/** Prayer potions or super restores, in the inventory or the bank. */
const restores = (player) => [player.getInventory(), ...(player.getBanks?.() ?? [])].some((container) => holds(container, Object.keys(DATA.restores)));
/** The boosting potion carried for a style, or null. */
const potionOf = (player, style) => Object.keys(DATA.families).find((name) => DATA.families[name].kind === `boost-${style}` && holds(player.getInventory(), [name])) ?? null;

/** Whether what a Prayer overload gives back pays for this drain (with the protection prayer) by itself. */
function overloadPays(player, drain) {
  const bonus = Number(player.getBonusManager?.()?.getOtherBonus?.()?.[PRAYER_BONUS]) || 0;
  return (drain + DATA.prayers.protect) / Math.max(1, 60 + 2 * bonus) <= Drinks.prayerOver(player, 1);
}

/** Runs `fn` at the player's own levels plus a potion's boost, with only these prayers on. */
function at(player, style, potion, prayer, fn) {
  const skills = player.getSkillManager().getSkills();
  const { level } = skills;
  const active = player.getPrayerActive();
  const hitpoints = core.Skill.HITPOINTS.getIndex();
  skills.level = level.map((current, index) => (index === hitpoints ? current : skills.maxLevel[index]));
  if (potion) {
    const { skills: names, percent, flat } = BOOSTS[`boost-${style}`];
    for (const name of names) {
      const index = core.Skill[name].getIndex();
      const base = skills.maxLevel[index];
      skills.level[index] = base + Math.max(0, Math.floor(base * percent) + flat - (/^Divine/.test(potion) ? 0 : FADED));
    }
  }
  const on = new Array(active.length).fill(false);
  for (const id of prayer?.ids ?? []) on[id] = true;
  player.setPrayerActives(on);
  try { return fn(); } finally {
    skills.level = level;
    player.setPrayerActives(active);
  }
}

/** The wrapper for SlayerAway.estimate: (style, fn) -> fn's fight, with `prayer` and `boost`. */
function around(player) {
  const restored = restores(player);
  const known = new Map();
  // `inside`: where nothing of yours goes in (the Gauntlet): no potion carried, and its own restores prayer.
  return (style, fn, { inside = false } = {}) => {
    if (inside) {
      const prayer = offensive(player, style);
      return { ...at(player, style, null, prayer, fn), prayer, boost: null };
    }
    if (!known.has(style)) {
      const best = offensive(player, style);
      known.set(style, { prayer: best && (restored || overloadPays(player, best.drain)) ? best : null, boost: potionOf(player, style) });
    }
    const { prayer, boost } = known.get(style);
    return { ...at(player, style, boost, prayer, fn), prayer, boost };
  };
}

module.exports = { bind, around, offensive, restores };
