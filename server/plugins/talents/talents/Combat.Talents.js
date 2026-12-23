/**
 * The PvM tree's combat effects (August's PvM talents): attack speed and flurries, gear bonuses,
 * damage dealt and taken, elemental procs, reflection, splash damage, healing, specials,
 * poison and dragonfire protection, and ammo/rune saving.
 */
const T = require("./Common.Talents");

const FLURRY_ATTACKS = 2;
const PROC_COOLDOWN_TICKS = 3;
const SUNDER_MAX_STACKS = 10;
const SUNDER_PER_STACK = 0.03;
const SUNDER_ATTRIBUTE = "talents:sunder-stacks";
const FREEZE_SECONDS = 3;
const BURN_HITS = 3;
const BURN_INTERVAL_TICKS = 2;
const PORCUPINE_SHARE = 0.2;
const EXPLODE_RADIUS = 1;
const EXPLODE_TARGETS = 9;
const PRECISION_HITS = 5;
const SPECIAL_DISCOUNT = 0.9;
const ELEMENTS = ["", "air", "water", "earth", "fire"];

const flurries = new WeakMap(); // player -> { MELEE: attacks left, ... }
const cooldowns = new WeakMap(); // player -> { name: process cycle last used }
const precision = new WeakMap(); // player -> { target, hits }
const halvedSpecial = new WeakMap(); // player -> true while this special costs half
const freeSpecial = new WeakSet(); // players whose next special is Adrenaline Assault's

let api;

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

function now() {
  return T.core.World.getProcessCycle();
}

/** True (and starts the cooldown) when the named proc is off cooldown. */
function ready(player, name, ticks = PROC_COOLDOWN_TICKS) {
  const state = cooldowns.get(player) ?? {};
  if (now() - (state[name] ?? -Infinity) < ticks) return false;
  state[name] = now();
  cooldowns.set(player, state);
  return true;
}

function hit(target, damage, source, reflected = false) {
  if (!(damage > 0) || !target || target.getHitpoints?.() <= 0) return;
  const { HitDamage, HitMask } = T.core;
  const splat = new HitDamage(Math.floor(damage), HitMask.RED).setSource(source);
  if (reflected) splat.markReflected().setOrigin("recoil");
  target.getCombat().getHitQueue().addPendingDamage([splat]);
}

/**
 * The delay before a player's next attack in this style: the tier 1 halving, and flurries (the two
 * attacks after one comes up have no delay). Live combat and the simulated boss fights share it.
 */
function nextAttackSpeed(player, style, speed) {
  const names = STYLE[style];
  if (!names) return speed;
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
  return Math.max(1, speed);
}

/** Attack delay: the tier 1 halving and flurries (no delay). Key Stones are damage now (damageDealt). */
function attackSpeed(event) {
  const player = event.attacker;
  const style = styleOf(event.combatType);
  if (!style || player?.isPlayer?.() !== true) return;
  event.speed = nextAttackSpeed(player, style, event.speed);
}

/** Deft Strikes (attack bonuses), Fortification (defence bonuses), Holey Vestments (prayer). */
function bonuses({ player, bonuses: list }) {
  if (player?.isPlayer?.() !== true) return;
  const deft = T.value(player, "deft_strikes");
  const fort = T.value(player, "fortification");
  for (let i = 0; i <= 4 && deft > 0; i++) if (list[i] > 0) list[i] += Math.floor((list[i] * deft) / 100);
  for (let i = 5; i <= 9 && fort > 0; i++) if (list[i] > 0) list[i] += Math.floor((list[i] * fort) / 100);
  list[13] += T.value(player, "holey_vestments");
}

function missingHitpointsFraction(player) {
  const max = player.getSkillManager().getMaxLevel(T.core.Skill.HITPOINTS);
  return max > 0 ? Math.max(0, max - player.getHitpoints()) / max : 0;
}

/** The damage % your talents add in this style: Aggression, Unholy, Berserker, Giant Slayer, the style's Key Stone. */
function damageBonusPercent(player, style, target) {
  let bonus = T.value(player, "aggression");
  if (player.getSkillManager().getCurrentLevel(T.core.Skill.PRAYER) <= 0) bonus += T.value(player, "unholy");
  bonus += T.value(player, "berserker") * Math.floor(missingHitpointsFraction(player) * 10);
  if (style === "MELEE" && target?.isNpc?.()) bonus += T.value(player, "giant_slayer") * (target.size?.() ?? 1);
  // Ours: a Key Stone is +15% damage in its own style (all three can be owned).
  if (style) bonus += T.value(player, STYLE[style].keystone);
  return bonus;
}

/**
 * A hit after the damage talents: the bonus %, Headshot, Firebender, Consistency (on every hit,
 * misses included: no more zeroes) and Executioner. `hitpoints`/`maxHitpoints`: the target's, for
 * Executioner. Live combat and the simulated boss fights share it.
 */
function talentHit(player, style, target, damage, accurate, hitpoints, maxHitpoints) {
  damage = Math.floor(damage * (1 + damageBonusPercent(player, style, target) / 100));
  if (style === "RANGED" && accurate && T.chance(T.value(player, "headshot"))) damage *= 2;
  if (accurate && T.chance(T.value(player, "firebender")) && ready(player, "firebender")) {
    const max = Math.max(1, Math.floor(player.getSkillManager().getMaxLevel(T.core.Skill.FIREMAKING) / 10));
    damage += 1 + Math.floor(Math.random() * max);
  }
  damage += T.value(player, "consistency");
  const execute = T.value(player, "executioner");
  if (execute > 0 && target?.isNpc?.() && hitpoints > 0 && hitpoints < maxHitpoints * (execute / 100)) damage = Math.max(damage, hitpoints);
  return Math.max(0, damage);
}

/** Damage you deal (talentHit); a magic hit may also be Elementalist's. */
function damageDealt(event) {
  const player = event.attacker;
  if (player?.isPlayer?.() !== true || !event.damage) return;
  const style = styleOf(event.combatType);
  const target = event.target;
  const hitpoints = target?.isNpc?.() ? (target.getHitpointsAfterPendingDamage?.() ?? target.getHitpoints()) : 0;
  const damage = talentHit(player, style, target, event.damage.getDamage(), event.accurate, hitpoints, target?.getMaxHitpoints?.() ?? 0);
  event.damage.setDamage(damage);
  if (style === "MAGIC" && event.accurate && target?.isNpc?.()) elementalist(player, target, damage);
}

/** Elementalist: a magic hit may freeze, burn or sunder. */
function elementalist(player, target, damage) {
  if (!T.chance(T.value(player, "elementalist"))) return;
  const roll = Math.floor(Math.random() * 3);
  if (roll === 0) {
    T.core.CombatFactory.freeze(target, FREEZE_SECONDS, "", player);
  } else if (roll === 1) {
    burn(target, player, Math.max(1, Math.floor(damage * 0.2)));
  } else {
    const stacks = Math.min(SUNDER_MAX_STACKS, (Number(target.getAttribute?.(SUNDER_ATTRIBUTE)) || 0) + 1);
    target.setAttribute?.(SUNDER_ATTRIBUTE, stacks);
  }
}

function burn(target, source, damage) {
  let left = BURN_HITS;
  const task = new T.core.Task(BURN_INTERVAL_TICKS);
  task.execute = () => {
    if (left-- <= 0 || !target.isRegistered?.() || target.getHitpoints() <= 0) {
      task.stop();
      return;
    }
    hit(target, damage, source);
  };
  api.getTaskManager().submit(task);
}

/** Sunder: each stack takes 3% off the target's defence roll. */
function sunder(request) {
  const stacks = Number(request.target?.getAttribute?.(SUNDER_ATTRIBUTE)) || 0;
  if (stacks > 0 && Number.isFinite(request.defenceRoll)) request.defenceRoll *= 1 - stacks * SUNDER_PER_STACK;
}

/** Is this thing on?: your protection prayers may fail against a monster's attack. */
function prayerFailure(roll) {
  const player = roll.target;
  if (player?.isPlayer?.() !== true || roll.attacker?.isNpc?.() !== true) return;
  if (T.chance(T.value(player, "is_this_thing_on", "fail"))) roll.bypassProtectionPrayer = true;
}

function protectedFrom(player, style) {
  const { PrayerHandler } = T.core;
  const prayer = { MELEE: PrayerHandler.PROTECT_FROM_MELEE, RANGED: PrayerHandler.PROTECT_FROM_MISSILES, MAGIC: PrayerHandler.PROTECT_FROM_MAGIC }[style];
  const active = PrayerHandler.PROTECTION_PRAYERS.filter((id) => PrayerHandler.isActivated(player, id));
  if (active.length === 0) return null;
  return active.includes(prayer);
}

/** Damage you take after Resilience I/II, Absolute Unit, Aggression and Pious Protection. */
function reducedDamage(player, total, style) {
  let reduction = T.value(player, "resilience_1") + T.value(player, "resilience_2") + T.value(player, "absolute_unit");
  let increase = T.value(player, "aggression", "taken");
  const pious = T.value(player, "pious_protection");
  if (pious > 0 && style) {
    const right = protectedFrom(player, style);
    if (right === true) reduction += pious;
    else if (right === false) increase += pious;
  }
  return Math.max(0, Math.round(total * (1 - Math.min(100, reduction) / 100) * (1 + increase / 100)));
}

/** Damage you take (reducedDamage); Porcupine reflects. */
function damageTaken({ player, hit: incoming }) {
  if (player?.isPlayer?.() !== true || !incoming) return;
  const total = incoming.getTotalDamage();
  if (total <= 0) return;
  const changed = reducedDamage(player, total, styleOf(incoming.getCombatType?.()));
  if (changed !== total) incoming.setTotalDamage(changed);
  porcupine(player, incoming.getAttacker?.(), changed);
}

function porcupine(player, attacker, damage) {
  if (!attacker || damage <= 0 || !T.chance(T.value(player, "porcupine"))) return;
  if (!T.core.CombatFactory.canReceiveRecoil(attacker)) return;
  const share = PORCUPINE_SHARE * (T.value(player, "absolute_unit") > 0 ? 2 : 1);
  hit(attacker, Math.max(1, Math.floor(damage * share)), player, true);
}

/** After your attack is queued: Draining Strikes, Exploding Attacks, Adrenaline Assault. */
function dealt({ player, target, hit: queued }) {
  if (player?.isPlayer?.() !== true || !queued) return;
  const damage = queued.getTotalDamage();
  if (damage > 0 && T.chance(T.value(player, "draining_strikes")) && ready(player, "draining")) {
    player.heal(Math.max(1, Math.floor(damage * 0.1)));
  }
  if (damage > 0 && target?.isNpc?.() && T.chance(T.value(player, "exploding_attacks"))) explode(player, target, damage);
  adrenaline(player);
}

function explode(player, target, damage) {
  if (!api.getAreaManager?.()?.inMulti?.(target)) return;
  const around = T.core.World.getNpcsNear(target.getLocation(), EXPLODE_RADIUS) ?? [];
  let struck = 0;
  for (const npc of around) {
    if (struck >= EXPLODE_TARGETS) break;
    if (npc === target || npc.getHitpoints() <= 0 || npc.getDefinition?.()?.isAttackable?.() === false) continue;
    hit(npc, Math.floor(damage * Math.random() * 0.5), player);
    struck++;
  }
}

/** Adrenaline Assault: after a hit, a chance that the next attack is the weapon's special, for free. */
function adrenaline(player) {
  const base = T.value(player, "adrenaline_assault");
  const special = player.getCombatSpecial?.();
  if (base <= 0 || !special || player.isSpecialActivated()) return;
  const cost = Math.max(1, special.getDrainAmount?.() ?? 50);
  // August's examples at 20%: 25% cost procs 30%, 50% procs 20%, 100% procs 13.33%.
  const chance = base * Math.pow(50 / cost, Math.log2(1.5));
  if (!T.chance(chance) || !ready(player, "adrenaline")) return;
  freeSpecial.add(player);
  player.setSpecialActivated(true);
  T.core.CombatSpecial.updateBar(player);
}

/** Special costs: Adrenaline Assault's are free; Energy Efficiency takes 10% off and may halve. */
function specialCost(request) {
  const player = request.player;
  if (player?.isPlayer?.() !== true) return;
  if (freeSpecial.has(player)) {
    request.cost = 0;
    request.allow = true;
    return;
  }
  const chance = T.value(player, "energy_efficiency");
  if (chance <= 0) return;
  if (request.phase === "check") halvedSpecial.set(player, T.chance(chance));
  const half = halvedSpecial.get(player) === true;
  request.cost = Math.floor(request.cost * SPECIAL_DISCOUNT * (half ? 0.5 : 1));
}

function specialPerformed({ player }) {
  freeSpecial.delete(player);
  halvedSpecial.delete(player);
}

/** Precision: after 5 magic hits in a row on a target's elemental weakness, the next max hit is higher. */
function precisionHit(bounds) {
  const player = bounds.attacker;
  const boost = T.value(player, "precision");
  // The away maths' stand-in for a monster (never registered) is no cast at it: a streak stays as it is.
  if (boost <= 0 || !bounds.target?.isNpc?.() || bounds.target.isRegistered?.() !== true) return;
  const weakness = bounds.target.getAsNpc?.()?.getCurrentDefinition?.()?.getElementalWeakness?.();
  const element = ELEMENTS[weakness?.type ?? 0];
  const spellName = String(bounds.spell?.spellId?.() ?? bounds.spell?.name?.() ?? "").toLowerCase();
  const exploits = !!element && spellName.includes(element);
  const state = precision.get(player);
  if (!exploits || state?.target !== bounds.target) {
    precision.set(player, { target: bounds.target, hits: exploits ? 1 : 0 });
    return;
  }
  if (state.hits >= PRECISION_HITS) {
    bounds.maxHit = Math.floor(bounds.maxHit * (1 + boost / 100));
    state.hits = 0;
    return;
  }
  state.hits += 1;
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

/** Bottomless Quiver and Runic Efficiency; asked for the average (`expected`), `keep` takes the share saved off. */
function ammoSaving(request) {
  if (request.expected) { request.keep *= 1 - Math.min(100, Math.max(0, T.value(request.player, "bottomless_quiver"))) / 100; return; }
  if (!request.saved && T.chance(T.value(request.player, "bottomless_quiver"))) request.saved = true;
}

function runeSaving(request) {
  if (request.expected) { request.keep *= 1 - Math.min(100, Math.max(0, T.value(request.player, "runic_efficiency"))) / 100; return; }
  if (!request.saved && T.chance(T.value(request.player, "runic_efficiency"))) request.saved = true;
}

/** Antipoison and Antifire: less poison and dragonfire damage, none at all at rank 5. */
function poisonDamage(request) {
  const cut = T.value(request.target, "antipoison");
  if (cut > 0) request.damage = Math.floor(request.damage * (1 - cut / 100));
}

function dragonfireDamage(request) {
  const cut = T.value(request.player, "antifire");
  if (cut > 0) request.damage = Math.floor(request.damage * (1 - cut / 100));
}

function statusImmunity(status) {
  const player = status.target;
  if (player?.isPlayer?.() !== true) return;
  if ((status.kind === "poison" || status.kind === "venom") && T.value(player, "antipoison") >= 100) status.allow = false;
  if (status.kind === "dragonfire" && T.value(player, "antifire") >= 100) status.allow = false;
}

/**
 * Averages for fights worked out by formula (Slayer while away): what the talents above do to a
 * player's attacks in this combat type against this monster, on average.
 * - ticksPerAttack(base): the weapon's delay after the halving, with flurries (each normal attack
 *   has the flurry chance of being followed by two with no delay);
 * - hit(average, chance): the average damage of an attack (`average` when it lands,
 *   which it does `chance` of the time) with the bonus %, Headshot and Consistency;
 * - hitpointsToKill(hitpoints): Executioner finishes the target below its share;
 * - damageTakenFactor: Resilience I/II, Absolute Unit and Aggression (no prayers while away).
 * Situational effects (Berserker, Unholy, Firebender, procs, healing) are left out.
 */
function expectedEffects(player, combatType, target) {
  const style = styleOf(combatType);
  const names = STYLE[style];
  const flurry = names ? Math.min(100, T.value(player, names.flurry)) / 100 : 0;
  const halved = names ? T.value(player, names.halve) > 0 : false;
  let bonus = T.value(player, "aggression");
  if (style === "MELEE" && target?.isNpc?.()) bonus += T.value(player, "giant_slayer") * (target.size?.() ?? 1);
  if (style) bonus += T.value(player, names.keystone);
  const headshot = style === "RANGED" ? Math.min(100, T.value(player, "headshot")) / 100 : 0;
  const minimum = T.value(player, "consistency");
  const execute = Math.min(100, T.value(player, "executioner")) / 100;
  const reduction = Math.min(100, T.value(player, "resilience_1") + T.value(player, "resilience_2") + T.value(player, "absolute_unit"));
  const increase = T.value(player, "aggression", "taken");
  return {
    ticksPerAttack(base) {
      const speed = Math.max(1, halved ? Math.ceil(base / 2) : base);
      return (speed + 2 * flurry) / (1 + 2 * flurry);
    },
    hit(average, chance) {
      return chance * average * (1 + bonus / 100) * (1 + headshot) + minimum;
    },
    hitpointsToKill(hitpoints) {
      return hitpoints * (1 - execute);
    },
    damageTakenFactor: (1 - reduction / 100) * (1 + increase / 100),
  };
}

module.exports = function attachCombat(pluginApi) {
  api = pluginApi;
  pluginApi.onAttackSpeed(attackSpeed);
  pluginApi.registerBonusProvider({ apply: bonuses });
  pluginApi.onCombatHitRoll(prayerFailure);
  pluginApi.onCombatHitDamage(damageDealt);
  pluginApi.onPlayerHitModify(damageTaken);
  pluginApi.onPlayerDealtDamage(dealt);
  pluginApi.onNpcDeath(victoryRush);
  pluginApi.onCombatAttackDistance(reach);
  pluginApi.onCustomEvent("combat:defence-roll", sunder);
  pluginApi.onCustomEvent("combat:magic-hit-bounds", precisionHit);
  pluginApi.onCustomEvent("combat-special:cost", specialCost);
  pluginApi.onCustomEvent("combat-special:performed", specialPerformed);
  pluginApi.onCustomEvent("combat:ammo-saving", ammoSaving);
  pluginApi.onCustomEvent("magic:rune-saving", runeSaving);
  pluginApi.onCustomEvent("combat:poison-damage", poisonDamage);
  pluginApi.onCustomEvent("combat:dragonfire-damage", dragonfireDamage);
  pluginApi.onCustomEvent("combat:status-apply", statusImmunity);
};

Object.assign(module.exports, { nextAttackSpeed, talentHit, reducedDamage, expectedEffects, styleOf });
