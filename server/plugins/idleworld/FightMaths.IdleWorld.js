"use strict";

/**
 * An attack against one monster by the combat formulas (Idle World, custom), as live combat rolls it
 * (CombatFactory.rollHitDamage, AccuracyFormulasDpsCalc.specialRolls): shared by the away fights
 * (SlayerAway.IdleWorld.js) and the autopilot's simulated boss fights (BossFight.IdleWorld.js).
 * What depends on the monster counts here as it does live: the Twisted bow's scaling with its Magic
 * (registerRangedCombatModifier), Dragon hunter, Salve and demonbane hits (they read the hit's
 * victim), a spell's elemental weakness (the "combat:magic-*-hit" events' target).
 */
let core;

function bind(pluginApi) {
  core = pluginApi.core;
}

/** The highest hit of `attacker`'s ordinary attack of this type on `target`. */
function maxHit(attacker, target, type) {
  const hit = core.withHitVictim(attacker, target, () => {
    if (type === core.CombatType.RANGED) return core.PluginManager.modifyRangedMaxHit(attacker, target, core.DamageFormulas.sourceMaxHit(attacker, type) ?? 0);
    if (type === core.CombatType.MAGIC) return core.DamageFormulas.sourceHitBounds(attacker, type, target).maximum;
    return core.DamageFormulas.sourceMaxHit(attacker, type);
  });
  return Math.max(0, Math.floor(hit ?? 0));
}

/**
 * The chance `attacker` lands an attack on `defender`. The rolls are the preview's, which rolls no
 * procs and leaves out the ranged weapons' own scaling against the target: that is added here.
 * `defence`: the share left of the defender's melee or ranged defence roll (a companion's Sunder).
 * A player's perks count here too (plugins/relics): Second Aim's second roll, Sunder's drain.
 */
function hitChance(attacker, defender, type, defence = 1) {
  const F = core.AccuracyFormulasDpsCalc;
  const rolls = F.specialRolls(attacker, defender, type, undefined, undefined, undefined, true);
  const attack = type === core.CombatType.RANGED && attacker.isPlayer?.()
    ? core.withHitVictim(attacker, defender, () => core.PluginManager.modifyRangedAttackRoll(attacker, defender, rolls.attack))
    : rolls.attack;
  if (attacker.isPlayer?.() !== true) return F.hitChance(attack, type === core.CombatType.MAGIC ? rolls.defence : Math.floor(rolls.defence * defence));
  const Perks = require("../relics/relics/Combat.Relics");
  const left = type === core.CombatType.MAGIC ? sundered(Perks, attacker, defender, type) : defence;
  return Perks.landing(attacker, type, F.hitChance(attack, Math.floor(rolls.defence * left)));
}

/** The magic defence left on average after Sunder, over about the hits a kill takes. */
function sundered(Perks, attacker, defender, type) {
  if (Perks.sundered(attacker, defender, type, 1000) === 1) return 1;
  const average = maxHit(attacker, defender, type) / 2;
  return Perks.sundered(attacker, defender, type, average > 0 ? (defender.getMaxHitpoints?.() ?? 0) / average : 0);
}

module.exports = { bind, maxHit, hitChance };
