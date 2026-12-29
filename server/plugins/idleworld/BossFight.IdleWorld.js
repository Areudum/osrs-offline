"use strict";

/**
 * Simulated boss fights (Idle World autopilot, custom). Attacking a boss starts a fight that runs on
 * the combat formulas instead of the boss's own script, so no mechanic wipes out an unattended
 * character, but the gear still decides whether it lives:
 * - your attacks roll your real accuracy and max hit (gear, levels, boosts, prayers) against the
 *   boss's defence, at your weapon's speed, and pay the usual combat XP; your PvM talents work as
 *   in live combat (attack speed, flurries, damage, minimum hits, Executioner, damage taken);
 * - the boss attacks at its speed with its accuracy and max hit against your defence; those hits
 *   are real damage, blocked by the right protection prayer;
 * - the autopilot eats and drinks from the inventory meanwhile; out of food, it dies like anyone;
 * - a kill is a real NPC death (onNpcDeath): the boss's drops land on the floor for the autopilot to
 *   pick up, and tokens, kill count, the Slayer task, the collection log and the rest count it; the
 *   boss comes back a few ticks later.
 * The boss stands there with its real model and animations; its script never targets you.
 * Momentum (Momentum.IdleWorld.js) stored for the boss is used up tick by tick while it's alive, and
 * your hits deal 25% more meanwhile.
 * The companion (plugins/companion) fights along: "idle-boss:sim-companion" { player, npc, companion }
 * -> companion { defence, hits, lootTicks, spawned(now), tick(now, hp, max) -> damages, killed() }.
 */
let api;
let core;
const Talents = () => require("../talents/talents/Combat.Talents");
// The Idle World's relics (plugins/relics) as in live combat: speed, added damage, minimum hits, Executioner, damage taken.
const Relics = () => require("../relics/relics/Combat.Relics");
const Momentum = require("./Momentum.IdleWorld");
const GearSwitch = require("./GearSwitch.IdleWorld");
const FightMaths = require("./FightMaths.IdleWorld");
const { hitChance } = FightMaths;
const SlayerAway = () => require("./SlayerAway.IdleWorld");
const StyleLimits = require("./StyleLimits.IdleWorld");
const FightBoosts = require("./FightBoosts.IdleWorld");
// Tide, Ember and Frost on the weapon (plugins/tradegoods).
const Enchantments = () => require("../tradegoods/tradegoods/Enchantments.TradeGoods").simulate;

const RESPAWN_TICKS = 8;
/** However fast the companions loot, the boss needs a moment to come back. */
const MIN_RESPAWN_TICKS = 2;
const DAMAGE_SPLAT = { mine: 16, others: 17 };
const COMPANION_SPLAT = { mine: 17, others: 17 };
const BLOCK_SPLAT = { mine: 12, others: 13 };
const NPC_BOSS_PARAM = 1361;

function bind(pluginApi) {
  api = pluginApi;
  core = pluginApi.core;
  FightMaths.bind(pluginApi);
}

/** Bosses: the cache's boss param, or a boss with a mastery tier. */
function isBoss(npc) {
  try {
    if (Number.isInteger(core.CacheDefinitions.getNpc(npc.getId())?.params?.get?.(NPC_BOSS_PARAM))) return true;
  } catch {
    // no cache entry: ask the mastery tiers
  }
  const request = { npc, tier: 0 };
  api.emitCustomEvent("boss-mastery:npc-tier", request);
  return Boolean(request.boss);
}

function start(player, npc) {
  const request = { player, npc, companion: null };
  api.emitCustomEvent("idle-boss:sim-companion", request);
  // Every form of it, as the away maths count a kill (the Kalphite Queen's two, the Nightmare's shields and totems).
  const hitpoints = SlayerAway().fullHitpoints(npc.getId()) ?? npc.getMaxHitpoints?.() ?? npc.getDefinition().getHitpoints();
  return {
    companion: request.companion,
    boss: npc,
    bossId: npc.getId(),
    bossHp: hitpoints,
    bossMax: hitpoints,
    bossMaxHit: bossMaxHit(npc, player),
    bossName: momentumBoss(player, npc),
    nextPlayerHit: 0,
    nextBossHit: 2,
    respawnAt: null,
    kills: 0,
    enchanted: {},
  };
}

function momentumBoss(player, npc) {
  try {
    return Momentum.bossOf(player, npc);
  } catch {
    return null;
  }
}

function bossMaxHit(npc, player) {
  const definition = npc.getCurrentDefinition?.(player) ?? npc.getDefinition();
  const type = definition.getAttackType?.() ?? core.CombatType.MELEE;
  return Math.max(0, npc.getCurrentMaxHit?.(type) ?? definition.getMaxHit?.() ?? 0);
}

const nameOf = (npc, player) => (npc.getCurrentDefinition?.(player) ?? npc.getDefinition()).getName?.() ?? "it";
const random = (max) => Math.floor(Math.random() * (max + 1));

function playerType(player) {
  try {
    return core.CombatFactory.getMethod(player).type();
  } catch {
    return core.CombatType.MELEE;
  }
}

function payXp(player, type, damage) {
  if (damage <= 0) return;
  const skills = player.getSkillManager();
  const all = core.Skill.values();
  const byIndex = (index) => all.find((skill) => skill.getIndex() === index);
  for (const { index, per } of SlayerAway().styleXp(player, type)) {
    const skill = byIndex(index);
    if (skill) skills.addExperience(skill, damage * per, true);
  }
  skills.addExperience(core.Skill.HITPOINTS, (damage * 4) / 3, true);
}

const PROTECTS = () => ({
  [core.CombatType.MELEE]: core.PrayerHandler.PROTECT_FROM_MELEE,
  [core.CombatType.RANGED]: core.PrayerHandler.PROTECT_FROM_MISSILES,
  [core.CombatType.MAGIC]: core.PrayerHandler.PROTECT_FROM_MAGIC,
});

/** The boss's attack style this hit (a boss with several styles is read from its current form). */
function bossType(npc, player) {
  const definition = npc.getCurrentDefinition?.(player) ?? npc.getDefinition();
  return definition.getAttackType?.() ?? core.CombatType.MELEE;
}

/**
 * Prays against what the boss is about to hit with, as a player would: the matching protection prayer
 * goes on (if your Prayer level and points allow it), the others off. Between kills it is switched off
 * to save points. Returns whether the right prayer is up.
 */
function autoPray(player, fight, type) {
  const protects = PROTECTS();
  const wanted = type === null ? undefined : protects[type];
  for (const prayer of Object.values(protects)) {
    if (prayer !== wanted && fight.prayed?.has(prayer) && core.PrayerHandler.isActivated(player, prayer)) {
      core.PrayerHandler.deactivatePrayer(player, prayer, false);
      fight.prayed.delete(prayer);
    }
  }
  if (wanted === undefined) return false;
  if (!core.PrayerHandler.isActivated(player, wanted) && player.getSkillManager().getCurrentLevel(core.Skill.PRAYER) > 0) {
    core.PrayerHandler.activatePrayerPrayerId(player, wanted);
    if (core.PrayerHandler.isActivated(player, wanted)) (fight.prayed ??= new Set()).add(wanted);
    else if (!fight.prayerWarned) {
      fight.prayerWarned = true;
      player.sendMessage("<col=ef1020>You can't use the protection prayer this boss needs, so its hits land in full.</col>");
    }
  }
  return core.PrayerHandler.isActivated(player, wanted);
}

/**
 * The best offensive prayer for your style too, while there's something to restore prayer with, as the
 * away maths have it (FightBoosts.IdleWorld.js). Worked out once a kill.
 */
function autoBoost(player, fight) {
  const style = GearSwitch.styleOfType(playerType(player));
  if (fight.offensive?.style !== style) fight.offensive = { style, prayer: FightBoosts.restores(player) ? FightBoosts.offensive(player, style) : null };
  if (!(player.getSkillManager().getCurrentLevel(core.Skill.PRAYER) > 0)) return;
  for (const id of fight.offensive.prayer?.ids ?? []) {
    if (core.PrayerHandler.isActivated(player, id)) continue;
    core.PrayerHandler.activatePrayerPrayerId(player, id);
    if (core.PrayerHandler.isActivated(player, id)) (fight.boosted ??= new Set()).add(id);
  }
}

/** Turns off the prayers the fight turned on. */
function stopPraying(player, fight) {
  autoPray(player, fight, null);
  for (const id of fight.boosted ?? []) if (core.PrayerHandler.isActivated(player, id)) core.PrayerHandler.deactivatePrayer(player, id, false);
  fight.boosted?.clear();
  fight.offensive = null;
}

/** One tick of the fight; returns a stop reason, or null while it goes on. */
function tick(player, fight, now) {
  const npc = fight.boss;
  if (!npc?.isRegistered?.()) return "the boss is gone";
  player.setMobileInteraction?.(npc);
  if (fight.respawnAt !== null) {
    if (now < fight.respawnAt) {
      stopPraying(player, fight);
      return null;
    }
    fight.respawnAt = null;
    fight.bossHp = fight.bossMax;
    fight.nextBossHit = now + 2;
    Enchantments().respawn(fight.enchanted);
    fight.companion?.spawned(now);
    npc.performAnimation(new core.Animation(-1));
  }
  autoPray(player, fight, bossType(npc, player));
  autoBoost(player, fight);
  // Momentum: a tick of it used while the boss is up, your hits 25% harder meanwhile.
  const momentum = Momentum.liveTick(player, fight.bossName);
  // The companion's attacks and moves (plugins/companion).
  for (const damage of fight.companion?.tick(now, fight.bossHp, fight.bossMax) ?? []) {
    const dealt = Math.min(damage, fight.bossHp);
    fight.bossHp -= dealt;
    npc.showHitsplat(dealt, dealt > 0 ? COMPANION_SPLAT : BLOCK_SPLAT, { current: fight.bossHp, max: fight.bossMax });
    if (fight.bossHp <= 0) return kill(player, fight, now);
  }
  // Your attack.
  if (now >= fight.nextPlayerHit) {
    const type = playerType(player);
    const lands = SlayerAway().styleShare(player, npc.getId(), nameOf(npc, player), type);
    if (!(lands > 0)) return `you can't hurt ${nameOf(npc, player)}: ${StyleLimits.why(npc.getId(), nameOf(npc, player))}`;
    player.performAnimation(new core.Animation(player.getAttackAnim(npc)));
    // A powered staff's built-in spell is what the formulas read (GearSwitch.IdleWorld.js).
    const first = Enchantments().first(player, fight.enchanted); // Frost: this one lands its max hit
    const { accurate, maxHit } = GearSwitch.withBuiltInSpell(player, () => ({ accurate: first || Math.random() < hitChance(player, npc, type, fight.companion?.defence), maxHit: FightMaths.maxHit(player, npc, type) }));
    // A multi-hit weapon's extra hits (the Scythe of Vitur on a large boss), on average.
    const swing = SlayerAway().swingFactor(player, npc, maxHit, hitChance(player, npc, type, fight.companion?.defence));
    const rolled = accurate ? Math.floor((first ? maxHit : random(maxHit)) * swing * lands + Math.random()) : 0;
    // Your PvM talents and relics as in live combat: damage %, Headshot, Consistency, minimum hits, Executioner.
    const style = Talents().styleOf(type);
    const talented = style ? Talents().talentHit(player, style, npc, rolled, accurate, fight.bossHp, fight.bossMax) : rolled;
    const relicHit = Relics().relicHit(player, style, npc, talented, accurate, maxHit, fight.bossHp, fight.bossMax);
    const boost = momentum * (fight.companion?.hits ?? 1);
    const hit = boost > 1 && relicHit > 0 ? Math.floor(relicHit * boost + Math.random()) : relicHit;
    const dealt = Math.min(hit, fight.bossHp);
    fight.bossHp -= dealt;
    npc.showHitsplat(dealt, dealt > 0 ? DAMAGE_SPLAT : BLOCK_SPLAT, { current: fight.bossHp, max: fight.bossMax });
    api.emitCustomEvent("idle:fighting", { player, npc }); // before the XP, so idle mode counts it
    // A spell's own XP, every cast, hit or splash.
    const castXp = type === core.CombatType.MAGIC ? SlayerAway().spellXp(player, accurate ? 1 : 0) : 0;
    if (castXp > 0) player.getSkillManager().addExperience(core.Skill.MAGIC, castXp, true);
    payXp(player, type, dealt);
    // The perks' extra hits, their thrall for the time this attack takes, and Long Draw's count.
    const base = Math.max(1, player.getBaseAttackSpeed?.() ?? 4);
    const delay = Relics().speed(player, style, style ? Talents().nextAttackSpeed(player, style, base) : base);
    if (style === "RANGED" && dealt > 0) Relics().drew(player, npc, fight.bossHp + dealt >= fight.bossMax);
    const thrall = Math.floor(Relics().thrall(player, delay) + Math.random());
    const extras = [...Enchantments().more(player, fight.enchanted, dealt), ...Relics().extras(player, style, dealt), ...(thrall > 0 ? [thrall] : [])];
    for (const extra of extras) {
      const more = Math.min(extra, fight.bossHp);
      if (!(more > 0)) break;
      fight.bossHp -= more;
      npc.showHitsplat(more, DAMAGE_SPLAT, { current: fight.bossHp, max: fight.bossMax });
      payXp(player, type, more);
    }
    // Attack speed talents and flurries, as in live combat.
    fight.nextPlayerHit = now + delay;
    if (fight.bossHp <= 0) return kill(player, fight, now);
    npc.performAnimation(new core.Animation(npc.getBlockAnim?.() ?? -1));
  }
  // The boss's attack: real damage.
  if (now >= fight.nextBossHit) {
    const definition = npc.getCurrentDefinition?.(player) ?? npc.getDefinition();
    const type = definition.getAttackType?.() ?? core.CombatType.MELEE;
    npc.setMobileInteraction?.(player);
    npc.performAnimation(new core.Animation(npc.getAttackAnim?.() ?? -1));
    const protectedBy = PROTECTS()[type];
    const prayed = protectedBy !== undefined && core.PrayerHandler.isActivated(player, protectedBy);
    let damage = 0;
    if (!prayed && Math.random() < hitChance(npc, player, type)) {
      damage = random(fight.bossMaxHit);
    }
    // Resilience, Absolute Unit, Aggression, Pious Protection, as in live combat.
    if (damage > 0) damage = Math.round(Talents().reducedDamage(player, damage, Talents().styleOf(type)) * Relics().damageTakenFactor(player));
    damage = Math.min(damage, player.getHitpoints());
    player.getCombat().getHitQueue().addPendingDamage([new core.HitDamage(damage, damage > 0 ? core.HitMask.RED : core.HitMask.BLUE)]);
    if (damage > 0) api.emitCustomEvent("idle:damaged", { player, damage });
    fight.nextBossHit = now + Math.max(1, npc.getBaseAttackSpeed?.() ?? definition.getAttackSpeed?.() ?? 4);
  }
  return null;
}

function kill(player, fight, now) {
  const npc = fight.boss;
  const definition = npc.getCurrentDefinition?.(player) ?? npc.getDefinition();
  npc.performAnimation(new core.Animation(definition.getDeathAnim?.() ?? -1));
  fight.kills += 1;
  fight.respawnAt = now + Math.max(MIN_RESPAWN_TICKS, RESPAWN_TICKS - Math.floor(fight.companion?.lootTicks ?? 0));
  // A real kill for everything that counts one: its drops (onto the floor, for the autopilot),
  // boss tokens, kill count and boss mastery, the Slayer task and its XP, the collection log,
  // achievements, pets. The boss itself stays (it comes back at RESPAWN_TICKS).
  const location = npc.getLocation();
  core.PluginManager.emitNpcDeath({
    killer: player, damagers: new Map([[player, fight.bossMax]]), lastDamager: player,
    lastDamagerWeaponId: player.getEquipment?.()?.getWeapon?.()?.getId?.() ?? -1,
    npc, npcId: npc.getContentId?.(player) ?? fight.bossId,
    location: { x: location.getX(), y: location.getY(), z: location.getZ() }, remains: null,
  });
  fight.companion?.killed();
  api.emitCustomEvent("idleworld:boss-kill", { player, npc, npcId: fight.bossId });
  player.sendMessage(`<col=2f8f2f>${definition.getName?.() ?? "Boss"} killed (${fight.kills} this run).</col>`);
  return null;
}

module.exports = { bind, isBoss, start, tick, kill, stopPraying, payXp, _test: { hitChance } };
