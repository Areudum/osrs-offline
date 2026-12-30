/**
 * The combat perks, in live combat and in the fights worked out by formula (the Idle World's
 * simulated boss fights, Slayer and bosses while away). Numbers: data/relics.json `effects`.
 *
 * - Speed: Archer's Embrace, Brawler's Resolve and Superior Sorcerer come as I, II and III, and the
 *   best one owned counts: one tick off their style's attack delay, two (never below 2 ticks), half.
 * - Accuracy, added (the accuracy modifiers, which the formula fights read too): the style perk's,
 *   Sharp Eyes / Keen Edge / Focus, Konar's Blessing, Eagle Prayer. Second Aim rolls a ranged miss
 *   again (live "combat:accuracy-rolled"; by formula `landing`, FightMaths.IdleWorld.js).
 * - Damage, all ADDED together with the other damage bonuses that answer "combat:damage-bonus"
 *   { player, target, style, bonuses: [{ name, percent }] } (pet perks), then applied once.
 * - A hit after that: Soul Stealer and Steady Aim (minimum hits), Magic Surge, Executioner.
 * - Extra hits beside a landed one (`extras`: live, and the simulated boss fights): Echo and Endless
 *   Echo, Light Hands, Blindbag, Kindling, Echo Shot; Guardian's thrall and Exploding Attacks.
 * - Specials: Weapon Master and Specialist are the Leagues' (League.Relics.js); Free Strike here.
 *   Fights by formula use no specials, so each adds its average damage (`away`) to a weapon that has one.
 * - Taken: Thick Skin, Xeric's Resilience, Iron Will. Healing: Drakan's Touch, Tide and Blood.
 *   Prayer: Devotion, Divine Restoration. Saving: the Regenerates, Full Quiver, Rune Thrift.
 */
const Common = require("./Common.Relics");

let api;
let core;

const has = (player, name) => Common.has(player, name);
/** A relic's numbers (data effects). */
const E = (name) => Common.effect(name);
const STYLE_RELIC = { MELEE: "Brawler's Resolve", RANGED: "Archer's Embrace", MAGIC: "Superior Sorcerer" };
/** The numbers of the best relic owned for the style, or null. */
function styleRelic(player, style) {
  const best = ["III", "II", "I"].map((step) => `${STYLE_RELIC[style]} ${step}`).find((name) => has(player, name));
  return best ? E(best) : null;
}
const guardianAt = new WeakMap(); // player -> process cycle of the thrall's last hit

function styleOf(combatType) {
  const { CombatType } = core;
  if (combatType === CombatType.MELEE) return "MELEE";
  if (combatType === CombatType.RANGED) return "RANGED";
  if (combatType === CombatType.MAGIC) return "MAGIC";
  return null;
}

/** The Leagues halving, the last style relics (III): above 4 rounds down, below 3 up (3, 4 and 5 become 2). */
const halved = (speed) => Math.max(1, speed > 4 ? Math.floor(speed / 2) : Math.ceil(speed / 2));
/** The fastest an attack gets before that (a 2-tick weapon keeps its speed). */
const FASTEST = 2;

/** The attack delay after the style relics. */
function speed(player, style, base) {
  const relic = style ? styleRelic(player, style) : null;
  if (!relic) return base;
  return relic.double ? halved(base) : Math.min(base, Math.max(FASTEST, halved(base), base - relic.faster));
}

function attackSpeed(event) {
  const player = event.attacker;
  if (player?.isPlayer?.() !== true) return;
  event.speed = speed(player, styleOf(event.combatType), event.speed);
}

const ACCURACY = { MELEE: "Keen Edge", RANGED: "Sharp Eyes", MAGIC: "Focus" };
/** Each style's third attack speed step. */
const STYLE_STEP = { MELEE: "Brawler's Resolve III", RANGED: "Archer's Embrace III", MAGIC: "Superior Sorcerer III" };
const DAMAGE = { MELEE: "Brute Force", RANGED: "Strong Draw", MAGIC: "Spellpower" };
const SPECIAL_PERKS = ["Weapon Master", "Free Strike", "Specialist"];

/** The ranged prayers' boosts: [PrayerHandler constant, accuracy, damage]. */
const RANGED_PRAYERS = [["RIGOUR", 0.2, 0.23], ["EAGLE_EYE", 0.15, 0.15], ["HAWK_EYE", 0.1, 0.1], ["SHARP_EYE", 0.05, 0.05]];
/** What Eagle Prayer adds to the ranged prayer that's on: { accuracy, damage } as shares. */
function eaglePrayer(player) {
  const none = { accuracy: 0, damage: 0 };
  if (!has(player, "Eagle Prayer")) return none;
  const { PrayerHandler } = core;
  const on = RANGED_PRAYERS.find(([key]) => Number.isInteger(PrayerHandler?.[key]) && PrayerHandler.isActivated(player, PrayerHandler[key]));
  const { better } = E("Eagle Prayer");
  return on ? { accuracy: on[1] * better, damage: on[2] * better } : none;
}

function accuracy(style) {
  return (entity, roll) => {
    if (entity?.isPlayer?.() !== true) return roll;
    let factor = 1;
    factor += styleRelic(entity, style)?.accuracy ?? 0;
    if (has(entity, ACCURACY[style])) factor += E(ACCURACY[style]).accuracy;
    if (has(entity, "Konar's Blessing")) factor += E("Konar's Blessing").accuracy;
    if (style === "RANGED") factor += eaglePrayer(entity).accuracy;
    return factor === 1 ? roll : roll * factor;
  };
}

/** spellId -> its CombatSpells name (WATER_STRIKE, BLOOD_BARRAGE). */
let spellNames = null;
/** The element of the spell in use: "WATER", "BLOOD", "FIRE", "EARTH", "SHADOW"..., or null. `live`: the one just cast. */
function element(player, live = false) {
  const combat = player.getCombat?.();
  const spell = (live ? combat?.getCastSpell?.() ?? combat?.getPreviousCast?.() : null) ?? combat?.getSelectedSpell?.();
  if (typeof spell?.spellId !== "function") return null;
  spellNames ??= new Map(Object.entries(core.CombatSpells ?? {}).filter(([, entry]) => typeof entry?.spellId === "function").map(([name, entry]) => [entry.spellId(), name]));
  return spellNames.get(spell.spellId())?.split("_")[0] ?? null;
}

/** In kg: item definitions keep grams. */
const weightOf = (item) => (Number(item?.getDefinition?.()?.getWeight?.()) || 0) / 1000;
const wornWeapon = (player) => player.getEquipment?.()?.get?.(core.Equipment.WEAPON_SLOT) ?? null;
/** Light Hands: the weapon in hand weighs under 1 kg (whips, daggers, claws). */
function lightWeapon(player) {
  const weapon = wornWeapon(player);
  return weapon?.getId?.() > 0 && weightOf(weapon) < E("Light Hands").maxWeight;
}

/** Blindbag: another heavy melee weapon in the inventory. */
function heavyInBag(player) {
  const worn = wornWeapon(player)?.getId?.();
  return (player.getInventory?.()?.getItems?.() ?? []).some((item) => {
    if (!(item?.getId?.() > 0) || item.getId() === worn || weightOf(item) < E("Blindbag").minWeight) return false;
    const definition = item.getDefinition?.();
    if (definition?.getEquipmentType?.()?.getSlot?.() !== core.Equipment.WEAPON_SLOT) return false;
    const bonuses = definition.getBonuses?.() ?? [];
    return Math.max(bonuses[0] ?? 0, bonuses[1] ?? 0, bonuses[2] ?? 0) > Math.max(bonuses[3] ?? 0, bonuses[4] ?? 0, 0);
  });
}

/** Second Aim by formula: the chance of a hit when a ranged miss may roll again. */
function landing(player, combatType, chance) {
  if (styleOf(combatType) !== "RANGED" || !has(player, "Second Aim")) return chance;
  return chance + (1 - chance) * E("Second Aim").reroll * chance;
}

/** Second Aim live. */
function secondAim(roll) {
  if (roll.accurate || styleOf(roll.combatType) !== "RANGED" || !has(roll.attacker, "Second Aim") || Math.random() >= E("Second Aim").reroll) return;
  const upTo = (max) => Math.floor(Math.random() * (Math.max(0, Math.floor(max)) + 1));
  if (upTo(roll.attack) > upTo(roll.defence)) roll.accurate = true;
}

/** Sunder by formula: the share left of the target's magic defence, on average over a fight of `hits` hits. */
function sundered(player, target, combatType, hits) {
  if (styleOf(combatType) !== "MAGIC" || !target?.isNpc?.() || !has(player, "Sunder") || !["EARTH", "SHADOW"].includes(element(player))) return 1;
  const { step, max } = E("Sunder");
  const level = Number(target.getCurrentLevel?.(core.Skill.MAGIC)) || 0;
  const full = max / step;
  const lowered = hits <= full ? (step * Math.max(0, hits - 1)) / 2 : max - (max * (full + 1)) / (2 * hits);
  return Math.max(0, level + 9 - Math.min(level, lowered)) / (level + 9);
}

/** target -> levels Sunder took off it. */
const sunderedBy = new WeakMap();
function sunder(player, target) {
  const { step, max } = E("Sunder");
  const taken = target.getHitpoints() >= target.getMaxHitpoints?.() ? 0 : sunderedBy.get(target) ?? 0;
  if (taken >= max) return;
  sunderedBy.set(target, taken + step);
  for (const skill of [core.Skill.DEFENCE, core.Skill.MAGIC]) target.setCurrentLevels?.(skill, Math.max(0, target.getCurrentLevel(skill) - step));
}

/** Long Draw: player -> { target, hits } of the hits landed on the same target. */
const draws = new WeakMap();
function drawPercent(player, target) {
  const draw = draws.get(player);
  return draw?.target === target ? Math.min(E("Long Draw").max, draw.hits * E("Long Draw").step) : 0;
}

/** A landed ranged hit; `fresh`: the target is back at full health (a boss come again). */
function drew(player, target, fresh) {
  const draw = draws.get(player);
  if (draw?.target === target && !fresh) draw.hits++;
  else draws.set(player, { target, hits: 1 });
}

/** Long Draw by formula: its average percent over `hits` landed hits. */
function averageDraw(hits) {
  const { step, max } = E("Long Draw");
  const full = max / step;
  if (!(hits > 1)) return 0;
  return hits <= full + 1 ? (step * (hits - 1)) / 2 : max - (max * (full + 1)) / (2 * hits);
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

function isBoss(npc) {
  try {
    return npc?.isNpc?.() === true && require("../../idleworld/BossFight.IdleWorld").isBoss(npc);
  } catch {
    return false;
  }
}

/**
 * The perks' damage bonuses against `target`, [{ name, percent }]. `away`: the formula fights, where
 * Berserker (hitpoints change all fight long) and the special attack perks count as their average.
 */
function relicDamageBonuses(player, target, style, { away = false } = {}) {
  const list = [];
  if (!Common.owned(player).size) return list;
  const add = (name, percent) => { if (percent > 0 && has(player, name)) list.push({ name, percent: Math.round(percent * 10) / 10 }); };
  const task = has(player, "Konar's Blessing") || has(player, "Hunter's Mark") ? onTask(player, target) : false;
  if (style) add(DAMAGE[style], E(DAMAGE[style]).damage);
  const quick = style ? quickHands(player, style) : null;
  if (quick) add(quick.name, quick.percent);
  add("Konar's Blessing", task ? E("Konar's Blessing").onTask : E("Konar's Blessing").damage);
  if (task) add("Hunter's Mark", E("Hunter's Mark").damage);
  if (has(player, "Giant Slayer") || has(player, "Boss Hunter")) {
    const boss = isBoss(target);
    if (boss) add("Boss Hunter", E("Boss Hunter").damage);
    if (boss || (target?.size?.() ?? 1) > 1) add("Giant Slayer", E("Giant Slayer").damage);
  }
  if (style === "MELEE") add("Berserker", away ? E("Berserker").away : E("Berserker").damage * missingFraction(player));
  if (style === "RANGED") {
    add("Eagle Prayer", eaglePrayer(player).damage * 100);
    if (!away) add("Long Draw", drawPercent(player, target));
  }
  if (away && player.getCombatSpecial?.()) for (const name of SPECIAL_PERKS) add(name, E(name).away);
  return list;
}

/**
 * Double speed gives a weapon of 4 ticks or fewer nothing over two ticks faster (both stop at 2), so
 * the third step makes it hit harder instead: { name, percent }, or null.
 */
function quickHands(player, style) {
  const relic = styleRelic(player, style);
  if (!relic?.quick) return null;
  const { CombatType } = core;
  const ticks = require("../../idleworld/SlayerAway.IdleWorld").attackTicks(player, CombatType[style]);
  return ticks > 0 && ticks <= 4 ? { name: STYLE_STEP[style], percent: relic.quick } : null;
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

/** The least a landed hit rolls, as a share of the max: Soul Stealer (melee), Steady Aim (ranged). */
function floorOf(player, style) {
  const name = { MELEE: "Soul Stealer", RANGED: "Steady Aim" }[style];
  return name && has(player, name) ? E(name).minimum : 0;
}

/**
 * A hit after the perks: the added damage %, the minimum hits, Magic Surge and Executioner.
 * Shared by live combat and the simulated boss fights.
 */
function relicHit(player, style, target, damage, accurate, maxHit, hitpoints, maxHitpoints, percent = null) {
  let hit = damage;
  if (accurate && maxHit > 0) {
    let floor = 0;
    floor = floorOf(player, style);
    hit = Math.max(hit, Math.floor(maxHit * floor));
    if (style === "MAGIC" && has(player, "Magic Surge") && damage >= maxHit * (1 - E("Magic Surge").top)) {
      hit = Math.floor(hit * (1 + E("Magic Surge").damage));
    }
  }
  const bonus = percent ?? totalPercent(damageBonuses(player, target, style));
  if (bonus !== 0 && hit > 0) hit = Math.max(1, Math.floor(hit * (1 + bonus / 100)));
  if (has(player, "Executioner") && target?.isNpc?.() && hitpoints > 0 && hitpoints < maxHitpoints * E("Executioner").below) {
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
  const needsMax = event.accurate && ["Soul Stealer", "Steady Aim", "Magic Surge"].some((name) => has(player, name));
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
  if (!Array.isArray(request?.reductions)) return;
  for (const name of ["Xeric's Resilience", "Thick Skin"]) if (has(request.player, name)) request.reductions.push({ name, percent: E(name).reduction });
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

/** Runes, ammo and charges saved: the perks' shares, added. */
const REGENERATES = ["Regenerate I", "Regenerate II", "Regenerate III"];
const saves = {
  ammo: (player) => Common.sum(player, REGENERATES, "save") + Common.sum(player, ["Full Quiver"], "ammo"),
  runes: (player) => Common.sum(player, REGENERATES, "save") + Common.sum(player, ["Rune Thrift"], "runes"),
  charges: (player) => Common.sum(player, REGENERATES, "charges"),
};
/** Echo Shot: players whose last saved shot or rune fires a free hit with the next one that lands. */
const freeShots = new WeakSet();
const saved = (player) => { if (has(player, "Echo Shot") && Math.random() < E("Echo Shot").chance) freeShots.add(player); };

/** How often an echo comes and what it hits for: Endless Echo's numbers once owned. */
const echoOf = (player) => E(has(player, "Endless Echo") ? "Endless Echo" : "Echo");

/**
 * The extra hits a landed hit of `damage` brings, as damages: Echo (Endless Echo: full damage, and
 * each may echo again), Echo Shot, Light Hands, Blindbag, Kindling. `live`: Echo Shot by the shot
 * just saved, else by its average.
 */
function extras(player, style, damage, { live = false } = {}) {
  const list = [];
  if (!(damage > 0) || !Common.owned(player).size) return list;
  const part = (share) => list.push(Math.max(1, Math.floor(damage * share)));
  const chance = (name, share = 1) => has(player, name) && Math.random() < E(name).chance * share;
  if (style === "RANGED") {
    const endless = has(player, "Endless Echo");
    const echo = echoOf(player);
    for (let echoes = 0; echoes < 5 && has(player, "Echo") && Math.random() < echo.chance; echoes++) {
      part(echo.damage);
      if (!endless) break;
    }
  }
  if (style !== "MELEE" && has(player, "Echo Shot")) {
    if (live ? freeShots.delete(player) : chance("Echo Shot", saves[style === "MAGIC" ? "runes" : "ammo"](player))) part(E("Echo Shot").damage);
  }
  if (style === "MELEE") {
    if (has(player, "Light Hands") && lightWeapon(player) && chance("Light Hands")) part(E("Light Hands").damage);
    if (has(player, "Blindbag") && heavyInBag(player) && chance("Blindbag")) part(E("Blindbag").damage);
  }
  if (style === "MAGIC" && has(player, "Kindling") && element(player, live) === "FIRE" && chance("Kindling")) part(E("Kindling").damage);
  return list;
}

/** What a hit of this style heals, as a share of its damage: Drakan's Touch (twice with a light weapon: Bloodthirst), Tide and Blood. */
function healShare(player, style, live = false) {
  let share = 0;
  if (has(player, "Drakan's Touch")) {
    share += E("Drakan's Touch").heal * (style === "MELEE" && has(player, "Bloodthirst") && lightWeapon(player) ? E("Bloodthirst").times : 1);
  }
  if (style === "MAGIC" && has(player, "Tide and Blood") && ["WATER", "BLOOD"].includes(element(player, live))) share += E("Tide and Blood").heal;
  return share;
}

/** After your hit is queued: the healing, Sunder, the extra hits, Exploding Attacks. */
function dealt({ player, target, hit: queued }) {
  if (player?.isPlayer?.() !== true || !queued || !Common.owned(player).size) return;
  const damage = queued.getTotalDamage?.() ?? 0;
  if (damage <= 0) return;
  const style = styleOf(queued.getCombatType?.());
  const heal = Math.floor(damage * healShare(player, style, true));
  if (heal > 0) player.heal(heal);
  if (!target?.isNpc?.()) return;
  if (style === "RANGED" && has(player, "Long Draw")) drew(player, target, target.getHitpoints() >= target.getMaxHitpoints?.());
  if (style === "MAGIC" && has(player, "Sunder") && ["EARTH", "SHADOW"].includes(element(player, true))) sunder(player, target);
  for (const extra of extras(player, style, damage, { live: true })) splat(target, extra, player);
  if (has(player, "Exploding Attacks") && api.getAreaManager?.()?.inMulti?.(target)) {
    const { radius, targets, share } = E("Exploding Attacks");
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
 * Asked for the average (`expected`, away fights) the savers answer nothing here: away they are
 * supply cuts (Away.Relics.js, "idle-boss:supplies"), which every fight away applies.
 */
function saver(pool) {
  return (request) => {
    if (request.expected || request.saved || !(Math.random() < saves[pool](request.player))) return;
    request.saved = true;
    saved(request.player);
  };
}

/** `ranged:ammo-saving` counts a volley's shots. */
function shotSaver(request) {
  if (request.expected) return;
  const save = saves.ammo(request.player);
  if (!(save > 0)) return;
  for (let shot = request.saved ?? 0; shot < (request.amount ?? 0); shot++) {
    if (Math.random() >= save) continue;
    request.saved++;
    saved(request.player);
  }
}

function chargeSaver(request) {
  if (request.expected || request.skip) return;
  if (Math.random() < saves.charges(request.player)) request.skip = true;
}

/** Free Strike: one special in five costs nothing. */
function specialCost(request) {
  if (request.phase === "drain" && has(request.player, "Free Strike") && Math.random() < E("Free Strike").chance) request.cost = 0;
}

/** Healing by formula, at half strength: much of it comes while you're at full health. */
function expectedRecovery(request) {
  const { player } = request;
  if (!Common.owned(player)?.size) return;
  let style = null;
  try {
    style = styleOf(core.CombatFactory.getMethod(player).type());
  } catch {
    return;
  }
  request.healed += (Number(request.dealt) || 0) * healShare(player, style) * 0.5;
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
  return has(entity, "Devotion") ? drainEffect * (1 - E("Devotion").slower) : drainEffect;
}

/** Each tick: Divine Restoration's prayer point, Guardian's thrall. */
function process({ player }) {
  if (!Common.isRealPlayer(player) || Common.owned(player).size === 0) return;
  const cycle = core.World.getProcessCycle();
  if (has(player, "Divine Restoration") && cycle % E("Divine Restoration").ticks === 0) {
    const skills = player.getSkillManager();
    const level = skills.getCurrentLevel(core.Skill.PRAYER);
    if (level < skills.getMaxLevel(core.Skill.PRAYER)) skills.setCurrentLevel(core.Skill.PRAYER, level + 1, true);
  }
  if (has(player, "Guardian")) {
    const { ticks, maxHit } = E("Guardian");
    const target = player.getCombat?.()?.getTarget?.();
    if (!target?.isNpc?.() || target.getHitpoints() <= 0 || cycle - (guardianAt.get(player) ?? -Infinity) < ticks) return;
    guardianAt.set(player, cycle);
    splat(target, Math.floor(Math.random() * (maxHit + 1)), player);
  }
}

/** Guardian's hits over `ticks`, on average. */
const thrall = (player, ticks) => (has(player, "Guardian") ? (E("Guardian").maxHit / 2) * (ticks / E("Guardian").ticks) : 0);

/**
 * Averages for fights worked out by formula (Slayer and bosses while away, SlayerAway.estimate):
 * - ticksPerAttack(base); scale(perHit, ticks, { hitpoints, chance }): an attack's average damage
 *   after the perks (the added damage %, minimum hits, Magic Surge, Long Draw, every extra hit,
 *   Guardian's thrall);
 * - hitpointsToKill(hp): Executioner; damageTakenFactor: Thick Skin, Xeric's Resilience.
 * `percent`: the damage bonuses that add together (perks and the rest).
 */
function expectedEffects(player, combatType, target) {
  const style = styleOf(combatType);
  const percent = totalPercent(damageBonuses(player, target, style, { away: true }));
  const floor = floorOf(player, style);
  // A landed hit is uniform on 0..max: the floor lifts the low ones (avg x (1 + f^2)), Magic Surge
  // doubles the top rolls (avg x 2 x top x (1 - top/2) more).
  const surge = style === "MAGIC" && has(player, "Magic Surge") ? E("Magic Surge") : null;
  const landed = 1 + floor * floor + (surge ? 2 * surge.damage * surge.top * (1 - surge.top / 2) : 0);
  const share = (name, on = true) => (on && has(player, name) ? E(name).chance * E(name).damage : 0);
  let more = 1;
  if (style === "RANGED" && has(player, "Echo")) {
    const { chance, damage } = echoOf(player);
    more += has(player, "Endless Echo") ? (chance / (1 - chance)) * damage : chance * damage;
  }
  if (style === "MELEE") more += share("Light Hands", lightWeapon(player)) + share("Blindbag", heavyInBag(player));
  else if (style) more += share("Echo Shot") * saves[style === "MAGIC" ? "runes" : "ammo"](player);
  if (style === "MAGIC") more += share("Kindling", element(player) === "FIRE");
  const draw = style === "RANGED" && has(player, "Long Draw");
  const execute = has(player, "Executioner") ? E("Executioner").below : 0;
  return {
    percent,
    ticksPerAttack: (base) => speed(player, style, base),
    /** `perHit`: the average damage of an attack before the perks; `ticks`: the attack delay. */
    scale: (perHit, ticks = 4, { hitpoints = 0, chance = 1 } = {}) => {
      const plain = perHit * landed * more * (1 + percent / 100);
      const drawn = draw && plain > 0 ? averageDraw((hitpoints / plain) * chance) : 0;
      return perHit * landed * more * (1 + (percent + drawn) / 100) + thrall(player, ticks);
    },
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
  pluginApi.onCustomEvent("combat:accuracy-rolled", secondAim);
  pluginApi.onCustomEvent("combat:expected-recovery", expectedRecovery);
  pluginApi.onCustomEvent("magic:rune-saving", saver("runes"));
  pluginApi.onCustomEvent("combat:ammo-saving", saver("ammo"));
  pluginApi.onCustomEvent("ranged:ammo-saving", shotSaver);
  pluginApi.onCustomEvent("combat:consume-charge", chargeSaver);
  pluginApi.onCustomEvent("combat-special:cost", specialCost);
  pluginApi.onCustomEvent("combat:status-apply", ironWillStatus);
  pluginApi.onCustomEvent("combat:poison-damage", ironWillPoison);
  pluginApi.onCustomEvent("combat:dragonfire-damage", ironWillDragonfire);
  pluginApi.registerPrayerDrainRateModifier(devotion);
  pluginApi.onPlayerProcess(process);
}

module.exports = {
  attach, extras, landing, sundered, drew, thrall, saves, element, lightWeapon, heavyInBag, speed, styleOf, relicHit, relicDamageBonuses, damageBonuses, damageReductions, totalPercent, expectedEffects, damageTakenFactor, maxHitOf,
};
