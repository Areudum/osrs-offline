"use strict";

/**
 * The exact chance of a hit under the core's roll (attack > defence, both from 0 to their maximum)
 * when the attack is rolled `rolls` times against one defence roll and the highest kept.
 * P(miss) is the mean over the defence roll d of P(every attack roll <= d) = ((min(d, attack) + 1) / (attack + 1))^rolls.
 */
function hitChance(attack, defence, rolls = 1) {
  const a = Math.max(0, Math.floor(attack));
  const d = Math.max(0, Math.floor(defence));
  const below = Math.min(d, a) + 1;
  // sum over k = 1..below of k^rolls, then (d - a) more defence rolls that every attack roll is under.
  const powerSum = rolls === 1 ? (below * (below + 1)) / 2 : (below * (below + 1) * (2 * below + 1)) / 6;
  const rest = Math.max(0, d - a) * Math.pow(a + 1, rolls);
  return 1 - (powerSum + rest) / (Math.pow(a + 1, rolls) * (d + 1));
}

/**
 * What a second attack roll adds to a hit already landing at `chance` (the "combat:expected-swing"
 * factor for a weapon that rolls its accuracy twice); 1 when the rolls can't be read.
 */
function secondRollFactor(core, player, target, type, chance) {
  const rolls = core.AccuracyFormulasDpsCalc.specialRolls(player, target, type, undefined, undefined, undefined, true);
  const single = rolls ? hitChance(rolls.attack, rolls.defence, 1) : 0;
  return single > 0 ? Math.min(1 / Math.max(single, chance), hitChance(rolls.attack, rolls.defence, 2) / single) : 1;
}

module.exports = { hitChance, secondRollFactor };
