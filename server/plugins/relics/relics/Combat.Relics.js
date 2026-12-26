/**
 * The combat relics, in live combat and in the fights worked out by formula (the Idle World's
 * simulated boss fights, Slayer and bosses while away). Numbers: data/relics.json `effects`.
 *
 * - Speed: Archer's Embrace, Brawler's Resolve and Superior Sorcerer take a tick off their style's
 *   attack delay, two at level 2 (never below 2 ticks), and halve it at level 3.
 * - Accuracy (the accuracy modifiers, which the formula fights read too): +15% for the style
 *   relic, growing to +35%, +5% Konar's Blessing.
 * - Damage, all ADDED together with the other damage bonuses that answer "combat:damage-bonus"
 *   { player, target, style, bonuses: [{ name, percent }] } (pet perks), then applied once: Konar's
 *   Blessing (+5%, +15% on a Slayer task), Giant Slayer (+10% on targets bigger than one tile),
 *   Berserker (up to +10% as your hitpoints drop).
 * - A hit after that: Soul Stealer (never below 10% of the max), Ranged floor (ranged never below
 *   30%), Magic surge (a roll in the top quarter deals +50%), Melee echoes (10%: an extra hit at
 *   half damage), Executioner (a target under 10% dies).
 * - Taken: Xeric's Resilience (-15%). Drakan's Touch heals 5% of damage dealt. Iron Will: no
 *   dragonfire, poison or venom. Devotion: prayer drains 30% slower; Divine Restoration +1 prayer
 *   point every 9 seconds. Arcane Conduit saves 35% of runes and ammo. Exploding Attacks splash in
 *   multicombat. Guardian: a thrall hits your target every 8 ticks for up to 3.
 * The numbers here are the first ones; most grow (Growth.Relics.js).
 */
const Common = require("./Common.Relics");

let api;
let core;

const has = (player, name) => Common.has(player, name);
/** A relic's numbers (data effects). */
const E = (name, player) => Common.effect(name, player);
const STYLE_RELIC = { MELEE: "Brawler's Resolve", RANGED: "Archer's Embrace", MAGIC: "Superior Sorcerer" };
const extraHits = new WeakSet();
const guardianAt = new WeakMap(); // player -> process cycle of the thrall's last hit

function styleOf(combatType) {
  const { CombatType } = core;
  if (combatType === CombatType.MELEE) return "MELEE";
  if (combatType === CombatType.RANGED) return "RANGED";
  if (combatType === CombatType.MAGIC) return "MAGIC";
  return null;
}

/** The Leagues halving, the style relics' last level: above 4 rounds down, below 3 up (3, 4 and 5 become 2). */
const halved = (speed) => Math.max(1, speed > 4 ? Math.floor(speed / 2) : Math.ceil(speed / 2));
/** The fastest an attack gets before that (a 2-tick weapon keeps its speed). */
const FASTEST = 2;

/** The attack delay after the style relics. */
function speed(player, style, base) {
  if (!style || !has(player, STYLE_RELIC[style])) return base;
  const { faster, double } = E(STYLE_RELIC[style], player);
  return double ? halved(base) : Math.min(base, Math.max(FASTEST, halved(base), base - faster));
}

function attackSpeed(event) {
  const player = event.attacker;
  if (player?.isPlayer?.() !== true) return;
  event.speed = speed(player, styleOf(event.combatType), event.speed);
}

function accuracy(style) {
  return (entity, roll) => {
    if (entity?.isPlayer?.() !== true) return roll;
    let factor = 1;
    if (has(entity, STYLE_RELIC[style])) factor += E(STYLE_RELIC[style], entity).accuracy;
    if (has(entity, "Konar's Blessing")) factor += E("Konar's Blessing", entity).accuracy;
    return factor === 1 ? roll : roll * factor;
  };
}

function onTask(player, target) {
  if (!api || !target?.isNpc?.()) return false;
  const request = { player, npc: target, onTask: false };
  try {
    api.emitCustomEvent("slayer:on-task", request);
  } catch {
    return false;
  }
  return request.onTask === true;
}

function missingFraction(player) {
  const max = player.getSkillManager().getMaxLevel(core.Skill.HITPOINTS);
  return max > 0 ? Math.max(0, Math.min(1, (max - player.getHitpoints()) / max)) : 0;
}

/**
 * The relics' damage bonuses against `target`, [{ name, percent }]. `away`: the formula fights,
 * which leave out the situational Berserker (hitpoints change all fight long).
 */
function relicDamageBonuses(player, target, style, { away = false } = {}) {
  const list = [];
  if (has(player, "Konar's Blessing")) {
    const konar = E("Konar's Blessing", player);
    list.push({ name: "Konar's Blessing", percent: onTask(player, target) ? konar.onTask : konar.damage });
  }
  if (has(player, "Giant Slayer") && (target?.size?.() ?? 1) > 1) list.push({ name: "Giant Slayer", percent: E("Giant Slayer", player).damage });
  if (!away && has(player, "Berserker")) {
    const percent = Math.round(E("Berserker", player).damage * missingFraction(player) * 10) / 10;
    if (percent > 0) list.push({ name: "Berserker", percent });
  }
  return list;
}

/** "combat:damage-bonus": the relics' share (every source answers its own). */
function answerDamageBonus(request) {
  if (!request?.player || !Array.isArray(request.bonuses)) return;
  request.bonuses.push(...relicDamageBonuses(request.player, request.target, request.style, { away: request.away === true }));
}

/** Every damage bonus that adds together, asked of every system: [{ name, percent }]. */
function damageBonuses(player, target, style, options = {}) {
  if (!api) return [];
  const request = { player, target, style, away: options.away === true, bonuses: [] };
  api.emitCustomEvent("combat:damage-bonus", request);
  return request.bonuses.filter((entry) => Number.isFinite(entry.percent) && entry.percent !== 0);
}

const totalPercent = (list) => list.reduce((sum, entry) => sum + entry.percent, 0);

/**
 * A hit after the relics: the added damage %, the minimum hits, Magic surge and Executioner.
 * Shared by live combat and the simulated boss fights.
 */
function relicHit(player, style, target, damage, accurate, maxHit, hitpoints, maxHitpoints, percent = null) {
  let hit = damage;
  if (accurate && maxHit > 0) {
    let floor = 0;
    if (has(player, "Soul Stealer")) floor = Math.max(floor, E("Soul Stealer", player).minimum);
    if (style === "RANGED" && has(player, "Ranged floor")) floor = Math.max(floor, E("Ranged floor", player).minimum);
    hit = Math.max(hit, Math.floor(maxHit * floor));
    if (style === "MAGIC" && has(player, "Magic surge") && damage >= maxHit * (1 - E("Magic surge", player).top)) {
      hit = Math.floor(hit * (1 + E("Magic surge", player).damage));
    }
  }
  const bonus = percent ?? totalPercent(damageBonuses(player, target, style));
  if (bonus !== 0 && hit > 0) hit = Math.max(1, Math.floor(hit * (1 + bonus / 100)));
  if (has(player, "Executioner") && target?.isNpc?.() && hitpoints > 0 && hitpoints < maxHitpoints * E("Executioner", player).below) {
    hit = Math.max(hit, hitpoints);
  }
  return hit;
}

function maxHitOf(attacker, target, combatType) {
  try {
    return require("../../modes/leaguerelics/Common.LeagueRelics").maxHitFor(attacker, target, combatType);
  } catch {
    return 0;
  }
}

/** Live damage: everything in relicHit. */
function damageDealt(event) {
  const player = event.attacker;
  if (player?.isPlayer?.() !== true || !event.damage) return;
  const style = styleOf(event.combatType);
  const target = event.target;
  const before = event.damage.getDamage();
  const hitpoints = target?.isNpc?.() ? (target.getHitpointsAfterPendingDamage?.() ?? target.getHitpoints()) : 0;
  const needsMax = event.accurate && ["Soul Stealer", "Ranged floor", "Magic surge"].some((name) => has(player, name));
  const maxHit = needsMax ? maxHitOf(player, target, event.combatType) : 0;
  const after = relicHit(player, style, target, before, event.accurate, maxHit, hitpoints, target?.getMaxHitpoints?.() ?? 0);
  if (after !== before) event.damage.setDamage(after);
}

/**
 * "combat:damage-reduction" { player, reductions: [{ name, percent }] }: every cut to damage taken,
 * added together, uncapped (the Idle World's rule); the relics answer Xeric's Resilience.
 */
function damageReductions(player) {
  if (!api) return [];
  const request = { player, reductions: [] };
  api.emitCustomEvent("combat:damage-reduction", request);
  return request.reductions.filter((entry) => Number.isFinite(entry.percent) && entry.percent !== 0);
}

function answerReduction(request) {
  if (has(request?.player, "Xeric's Resilience") && Array.isArray(request.reductions)) {
    request.reductions.push({ name: "Xeric's Resilience", percent: E("Xeric's Resilience", request.player).reduction });
  }
}

function damageTaken({ player, hit: incoming }) {
  if (player?.isPlayer?.() !== true || !incoming || !Common.isRealPlayer(player)) return;
  const total = incoming.getTotalDamage();
  if (total <= 0) return;
  const factor = damageTakenFactor(player);
  if (factor < 1) incoming.setTotalDamage(Math.max(0, Math.round(total * factor)));
}

/** The share of damage taken that's left (live and the formula fights): 1 - every reduction added. */
function damageTakenFactor(player) {
  return Math.max(0, 1 - totalPercent(damageReductions(player)) / 100);
}

function splat(target, damage, source) {
  if (!(damage > 0) || !target || target.getHitpoints?.() <= 0) return;
  target.getCombat().getHitQueue().addPendingDamage([new core.HitDamage(Math.floor(damage), core.HitMask.RED).setSource(source)]);
}

/** After your hit is queued: Drakan's Touch, Melee echoes, Exploding Attacks. */
function dealt({ player, target, hit: queued }) {
  if (player?.isPlayer?.() !== true || !queued || extraHits.has(queued)) return;
  const damage = queued.getTotalDamage?.() ?? 0;
  if (damage <= 0) return;
  if (has(player, "Drakan's Touch")) {
    const heal = Math.floor(damage * E("Drakan's Touch", player).heal);
    if (heal > 0) player.heal(heal);
  }
  if (!target?.isNpc?.()) return;
  const type = queued.getCombatType?.();
  if (styleOf(type) === "MELEE" && has(player, "Melee echoes") && Math.random() < E("Melee echoes", player).chance) {
    splat(target, Math.max(1, Math.floor(damage * E("Melee echoes", player).damage)), player);
  }
  if (has(player, "Exploding Attacks") && api.getAreaManager?.()?.inMulti?.(target)) {
    const { radius, targets, share } = E("Exploding Attacks", player);
    let struck = 0;
    for (const npc of core.World.getNpcsNear(target.getLocation(), radius) ?? []) {
      if (struck >= targets) break;
      if (npc === target || npc.getHitpoints() <= 0 || npc.getDefinition?.()?.isAttackable?.() === false) continue;
      splat(npc, Math.floor(damage * Math.random() * share), player);
      struck++;
    }
  }
}

/**
 * Asked for the average (`expected`, away fights) it saves nothing here: away, Arcane Conduit is its
 * supply cut (Away.Relics.js, "idle-boss:supplies"), which every fight away applies.
 */
function conduit(request) {
  if (request.expected) return;
  if (!request.saved && has(request.player, "Arcane Conduit") && Math.random() < E("Arcane Conduit", request.player).save) request.saved = true;
}

/** `ranged:ammo-saving` counts a volley's shots. */
function conduitAmmo(request) {
  if (!has(request.player, "Arcane Conduit")) return;
  if (request.expected) return;
  const save = E("Arcane Conduit", request.player).save;
  for (let shot = request.saved ?? 0; shot < (request.amount ?? 0); shot++) if (Math.random() < save) request.saved++;
}

function ironWillStatus(status) {
  if (has(status.target, "Iron Will") && ["poison", "venom", "dragonfire"].includes(status.kind)) status.allow = false;
}

function ironWillPoison(request) {
  if (has(request.target, "Iron Will")) request.damage = 0;
}

function ironWillDragonfire(request) {
  if (has(request.player, "Iron Will")) request.damage = 0;
}

function devotion(entity, drainEffect) {
  return has(entity, "Devotion") ? drainEffect * (1 - E("Devotion", entity).slower) : drainEffect;
}

/** Each tick: Divine Restoration's prayer point, Guardian's thrall. */
function process({ player }) {
  if (!Common.isRealPlayer(player) || Common.owned(player).size === 0) return;
  const cycle = core.World.getProcessCycle();
  if (has(player, "Divine Restoration") && cycle % E("Divine Restoration", player).ticks === 0) {
    const skills = player.getSkillManager();
    const level = skills.getCurrentLevel(core.Skill.PRAYER);
    if (level < skills.getMaxLevel(core.Skill.PRAYER)) skills.setCurrentLevel(core.Skill.PRAYER, level + 1, true);
  }
  if (has(player, "Guardian")) {
    const { ticks, maxHit } = E("Guardian", player);
    const target = player.getCombat?.()?.getTarget?.();
    if (!target?.isNpc?.() || target.getHitpoints() <= 0 || cycle - (guardianAt.get(player) ?? -Infinity) < ticks) return;
    guardianAt.set(player, cycle);
    splat(target, Math.floor(Math.random() * (maxHit + 1)), player);
  }
}

/**
 * Averages for fights worked out by formula (Slayer and bosses while away, SlayerAway.estimate):
 * - ticksPerAttack(base), scale(perHit, maxHit, chance): an attack's average damage after the
 *   relics (the added damage %, the minimum hits, Magic surge, Melee echoes, Guardian's thrall);
 * - hitpointsToKill(hp): Executioner; damageTakenFactor: Xeric's Resilience.
 * `percent`: the damage bonuses that add together (relics and the rest).
 */
function expectedEffects(player, combatType, target) {
  const style = styleOf(combatType);
  const percent = totalPercent(damageBonuses(player, target, style, { away: true }));
  let floor = 0;
  if (has(player, "Soul Stealer")) floor = Math.max(floor, E("Soul Stealer", player).minimum);
  if (style === "RANGED" && has(player, "Ranged floor")) floor = Math.max(floor, E("Ranged floor", player).minimum);
  // A landed hit is uniform on 0..max: the floor lifts the low ones (avg x (1 + f^2)), Magic surge
  // adds half of the top quarter's rolls (avg x 2 x 0.5 x 0.25 x 0.875).
  const surge = style === "MAGIC" && has(player, "Magic surge");
  const top = E("Magic surge", player);
  const landed = 1 + floor * floor + (surge ? 2 * top.damage * top.top * (1 - top.top / 2) : 0);
  const echo = style === "MELEE" && has(player, "Melee echoes") ? 1 + E("Melee echoes", player).chance * E("Melee echoes", player).damage : 1;
  const guardian = has(player, "Guardian") ? E("Guardian", player) : null;
  const execute = has(player, "Executioner") ? E("Executioner", player).below : 0;
  return {
    percent,
    ticksPerAttack: (base) => speed(player, style, base),
    /** `perHit`: the average damage of an attack before the relics; `ticks`: the attack delay. */
    scale: (perHit, ticks = 4) => perHit * landed * (1 + percent / 100) * echo + (guardian ? (guardian.maxHit / 2) * (ticks / guardian.ticks) : 0),
    hitpointsToKill: (hitpoints) => hitpoints * (1 - execute),
    damageTakenFactor: damageTakenFactor(player),
  };
}

function attach(pluginApi) {
  api = pluginApi;
  core = pluginApi.core;
  pluginApi.onAttackSpeed(attackSpeed);
  pluginApi.registerMeleeAttackAccuracyModifier(accuracy("MELEE"));
  pluginApi.registerRangedAttackAccuracyModifier(accuracy("RANGED"));
  pluginApi.registerMagicAttackAccuracyModifier(accuracy("MAGIC"));
  pluginApi.onCustomEvent("combat:damage-bonus", answerDamageBonus);
  pluginApi.onCustomEvent("combat:damage-reduction", answerReduction);
  pluginApi.onCombatHitDamage(damageDealt);
  pluginApi.onPlayerHitModify(damageTaken);
  pluginApi.onPlayerDealtDamage(dealt);
  pluginApi.onCustomEvent("magic:rune-saving", conduit);
  pluginApi.onCustomEvent("combat:ammo-saving", conduit);
  pluginApi.onCustomEvent("ranged:ammo-saving", conduitAmmo);
  pluginApi.onCustomEvent("combat:status-apply", ironWillStatus);
  pluginApi.onCustomEvent("combat:poison-damage", ironWillPoison);
  pluginApi.onCustomEvent("combat:dragonfire-damage", ironWillDragonfire);
  pluginApi.registerPrayerDrainRateModifier(devotion);
  pluginApi.onPlayerProcess(process);
}

module.exports = {
  attach, speed, styleOf, relicHit, relicDamageBonuses, damageBonuses, damageReductions, totalPercent, expectedEffects, damageTakenFactor, maxHitOf,
};
