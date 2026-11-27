/**
 * The PvM tree's combat effects: attack speed, accuracy, damage dealt and taken, reach,
 * healing, and ammo/rune saving.
 */
const T = require("./Common.Talents");

const FLURRY_ATTACKS = 2;
const DRAIN_COOLDOWN_TICKS = 3;
const flurries = new WeakMap(); // player -> { MELEE: attacks left, ... }
const lastDrain = new WeakMap(); // player -> process cycle of the last Draining Strikes heal

const STYLE = {
  MELEE: { halve: "fluid_strikes", flurry: "feral_fighter", keystone: "vanguard" },
  RANGED: { halve: "quick_shot", flurry: "ruthless_ranger", keystone: "trickster" },
  MAGIC: { halve: "double_cast", flurry: "menacing_mage", keystone: "battlemage" },
};

function styleOf(combatType) {
  const { CombatType } = T.core;
  if (combatType === CombatType.MELEE) return "MELEE";
  if (combatType === CombatType.RANGED) return "RANGED";
  if (combatType === CombatType.MAGIC) return "MAGIC";
  return null;
}

/** Attack delay: Key Stones (-1 tick, not below 3), the tier 1 halving, and flurries (no delay). */
function attackSpeed(event) {
  const player = event.attacker;
  const style = styleOf(event.combatType);
  if (!style || player?.isPlayer?.() !== true) return;
  const names = STYLE[style];
  let speed = event.speed;
  if (T.value(player, names.keystone) > 0 && speed > 3) speed = Math.max(3, speed - 1);
  if (T.value(player, names.halve) > 0) speed = Math.ceil(speed / 2);
  const state = flurries.get(player) ?? {};
  if ((state[style] ?? 0) > 0) {
    state[style] -= 1;
    speed = 1;
  } else if (T.chance(T.value(player, names.flurry))) {
    state[style] = FLURRY_ATTACKS;
    player.sendMessage?.("<col=ff981f>Flurry!</col>");
  }
  flurries.set(player, state);
  event.speed = Math.max(1, speed);
}

function deftStrikes(roll) {
  if (!roll.forceAccurate && T.chance(T.value(roll.attacker, "deft_strikes"))) roll.forceAccurate = true;
}

function missingHitpointsFraction(player) {
  const max = player.getSkillManager().getMaxLevel(T.core.Skill.HITPOINTS);
  return max > 0 ? Math.max(0, max - player.getHitpoints()) / max : 0;
}

/** Damage you deal: Aggression, Unholy, Berserker, Giant Slayer, Headshot, Consistency, Executioner. */
function damageDealt(event) {
  const player = event.attacker;
  if (player?.isPlayer?.() !== true || !event.damage) return;
  const style = styleOf(event.combatType);
  let damage = event.damage.getDamage();
  let bonus = T.value(player, "aggression");
  const skills = player.getSkillManager();
  if (skills.getCurrentLevel(T.core.Skill.PRAYER) <= 0) bonus += T.value(player, "unholy");
  bonus += T.value(player, "berserker") * Math.floor(missingHitpointsFraction(player) * 10);
  const target = event.target;
  if (style === "MELEE" && target?.isNpc?.()) bonus += T.value(player, "giant_slayer") * (target.size?.() ?? 1);
  damage = Math.floor(damage * (1 + bonus / 100));
  if (style === "RANGED" && T.chance(T.value(player, "headshot"))) damage *= 2;
  if (event.accurate) damage += T.value(player, "consistency");
  const execute = T.value(player, "executioner");
  if (execute > 0 && event.accurate && target?.isNpc?.()) {
    const hitpoints = target.getHitpointsAfterPendingDamage?.() ?? target.getHitpoints();
    if (hitpoints > 0 && hitpoints < target.getMaxHitpoints() * (execute / 100)) damage = Math.max(damage, hitpoints);
  }
  event.damage.setDamage(Math.max(0, damage));
}

const secondWindAt = new WeakMap(); // player -> Date.now() of the last Second Wind

/** Damage you take: Resilience I/II, Absolute Unit, Aggression's drawback; Second Wind. */
function damageTaken({ player, hit }) {
  if (player?.isPlayer?.() !== true || !hit) return;
  const total = hit.getTotalDamage();
  if (total <= 0) return;
  const reduction = T.value(player, "resilience_1") + T.value(player, "resilience_2") + T.value(player, "absolute_unit");
  const increase = T.value(player, "aggression", "taken");
  const changed = Math.max(0, Math.round(total * (1 - reduction / 100) * (1 + increase / 100)));
  if (changed !== total) hit.setTotalDamage(changed);
  secondWind(player, changed);
}

function secondWind(player, incoming) {
  const minutes = T.value(player, "second_wind");
  if (minutes <= 0) return;
  const max = player.getSkillManager().getMaxLevel(T.core.Skill.HITPOINTS);
  if (player.getHitpoints() - incoming >= max * 0.2) return;
  const last = secondWindAt.get(player) ?? 0;
  if (Date.now() - last < minutes * 60_000) return;
  secondWindAt.set(player, Date.now());
  player.heal(Math.floor(max * 0.2));
  player.sendMessage("<col=00a000>Second Wind! You heal.</col>");
}

function drainingStrikes({ player, hit }) {
  if (player?.isPlayer?.() !== true || !hit) return;
  const dealt = hit.getTotalDamage();
  if (dealt <= 0 || !T.chance(T.value(player, "draining_strikes"))) return;
  const now = T.core.World.getProcessCycle();
  if (now - (lastDrain.get(player) ?? -Infinity) < DRAIN_COOLDOWN_TICKS) return;
  lastDrain.set(player, now);
  player.heal(Math.max(1, Math.floor(dealt * 0.1)));
}

function victoryRush(event) {
  const player = event.killer;
  if (player?.isPlayer?.() !== true || !T.chance(T.value(player, "victory_rush"))) return;
  const max = event.npc?.getMaxHitpoints?.() ?? 0;
  if (max > 0) player.heal(Math.max(1, Math.floor(max * 0.1)));
}

function reach(event) {
  if (styleOf(event.combatType) !== "MELEE" || event.attacker?.isPlayer?.() !== true) return;
  const tiles = T.value(event.attacker, "reach_around");
  if (tiles > 0) event.distance += tiles;
}

function ammoSaving(request) {
  if (!request.saved && T.chance(T.value(request.player, "bottomless_quiver"))) request.saved = true;
}

function runeSaving(request) {
  if (!request.saved && T.chance(T.value(request.player, "runic_efficiency"))) request.saved = true;
}

module.exports = function attachCombat(api) {
  api.onAttackSpeed(attackSpeed);
  api.onCombatHitRoll(deftStrikes);
  api.onCombatHitDamage(damageDealt);
  api.onPlayerHitModify(damageTaken);
  api.onPlayerDealtDamage(drainingStrikes);
  api.onNpcDeath(victoryRush);
  api.onCombatAttackDistance(reach);
  api.onCustomEvent("combat:ammo-saving", ammoSaving);
  api.onCustomEvent("magic:rune-saving", runeSaving);
};
