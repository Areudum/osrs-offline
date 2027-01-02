"use strict";

/**
 * Slayer while away (Idle World, custom). A run on a Slayer task carries on while you're away by
 * the combat maths instead of the measured rate, so every task, the one you left on and the ones
 * that follow, takes as long as your gear and stats say:
 * - your accuracy and max hit against the monster's defence (the formulas the simulated boss
 *   fights use), at your weapon's speed, plus `killOverheadTicks` a kill to find and loot the next,
 *   with your PvM talents' attack speed, flurries, damage, minimum hits and Executioner on average;
 * - the monster's accuracy and max hit against your defence, less your damage-reduction talents,
 *   paid in supplies from your inventory and bank (FightSupplies.IdleWorld.js: a protection prayer
 *   on prayer potions, food for the hits left after regeneration, a carried boosting potion); out
 *   of food, the run stops there;
 * - XP as a kill pays it (4 or 2 per damage in your style's skills, 4/3 Hitpoints, the monster's
 *   hitpoints in Slayer), times `xpShare`; drops rolled from the monster's own table.
 * A finished task is followed by the next from the same master, after `swapMinutes`, up to the
 * trip's chain (`chain`, raised by contracts: Contracts.SlayerAway). Boss tasks, Wilderness-only
 * tasks and monsters you can't hurt stop the chain. The monster fought for a task is the Slayer
 * teleporter's recommended one (SlayerTeleporter.plugin.js), so it's where you'd be sent anyway.
 * Settings: data/idle-world.json "slayerAway".
 */
const IdleWorld = require("./IdleWorld");
const GearSwitch = require("./GearSwitch.IdleWorld");
const FightMaths = require("./FightMaths.IdleWorld");
const StyleLimits = require("./StyleLimits.IdleWorld");
const { hitChance } = FightMaths;

const TICKS_PER_HOUR = 6000;
/** Hitpoints regenerate 1 every 100 ticks (60 an hour) without boosts. */
const REGEN_PER_HOUR = 60;
const CONTRACT_ATTRIBUTE = "slayer-away:contract";
const FOODS = require("../items/data/food.json").foods;
const CombatTalents = () => require("../talents/talents/Combat.Talents");
const CombatRelics = () => require("../relics/relics/Combat.Relics");
const Drinks = () => require("../tradegoods/tradegoods/Drinks.TradeGoods");
const Enchantments = () => require("../tradegoods/tradegoods/Enchantments.TradeGoods");

let api;
let core;

function settings() {
  return IdleWorld.setting("slayerAway", { chain: 4, xpShare: 0.75, pointsShare: 0.5, swapMinutes: 5, killOverheadTicks: 7, contracts: [] });
}

/** The tasks one trip away may work through: the base chain or the best contract bought. */
function chainSize(player) {
  const bought = Number(player.getAttribute(CONTRACT_ATTRIBUTE)) || 0;
  return Math.max(settings().chain, bought);
}

/**
 * What other systems change about time away: "idle-world:away-modifiers" { player, timeFactor,
 * bankTripFactor, chainExtra, endlessChain, slayerPointsFactor, healFactor } (relics: Time Dilation,
 * Packrat, Contract Killer, Endless Expedition, Slay 'n' Pay, Hearty Meals).
 */
function awayModifiers(player) {
  const request = { player, timeFactor: 1, bankTripFactor: 1, chainExtra: 0, endlessChain: false, slayerPointsFactor: 1, healFactor: 1 };
  if (api) api.emitCustomEvent("idle-world:away-modifiers", request);
  return request;
}

/** The tasks a trip away really works through: the contract's, plus Contract Killer's; Endless Expedition: no end. */
function tripChain(player) {
  const mods = awayModifiers(player);
  return mods.endlessChain ? Infinity : chainSize(player) + Math.max(0, Math.floor(Number(mods.chainExtra) || 0));
}

// ---------------------------------------------------------------- the maths

function playerType(player) {
  try {
    return core.CombatFactory.getMethod(player).type();
  } catch {
    return core.CombatType.MELEE;
  }
}

/** A stand-in for the monster, never registered: the formulas read its stats and bonuses. */
function dummy(npcId, player) {
  return new core.NPC(npcId, player.getLocation().clone());
}

/**
 * How a fight with this monster goes: { killsPerHour, damagePerHour, xpPerKill: { skill: xp },
 * hitpoints, name, fightTicks, attackTicks, loadout }, or { killsPerHour: 0 } when you can't hurt it. In the worn gear or
 * the fastest switch the inventory holds (GearSwitch.IdleWorld.js: `loadout` says which, and what
 * an attack uses). With an overload of the style it's fought in, where the player has one (`overload`:
 * Drinks.TradeGoods.js), and the enchantments on its weapon.
 */
function estimate(player, npcId, override = null, around = (_style, run) => run()) {
  // `override.outfits`: fought in gear of its own, never yours (the Gauntlet's: Away.Gauntlet.js).
  if (override?.outfits) return GearSwitch.among(player, override.outfits, (style) => around(style, () => fightWith(player, npcId, override), { inside: true }));
  return GearSwitch.best(player, () => {
    const style = GearSwitch.styleOfType(playerType(player));
    return around(style, () => Drinks().fight(player, style, () => fightWith(player, npcId, override)));
  });
}

/**
 * What a swing is worth against one hit of its max, on average: a multi-hit weapon's extra hits
 * ("combat:expected-swing", answered by the weapon's plugin: the Scythe of Vitur on a large target).
 */
function swingFactor(player, target, maxHit, chance) {
  const request = { player, target, maxHit, chance, factor: 1 };
  api?.emitCustomEvent("combat:expected-swing", request);
  return Number.isFinite(request.factor) && request.factor > 0 ? request.factor : 1;
}

/** Ticks between attacks before talents and relics: the weapon's, or an autocast spell's own, as live casts it (MagicCombatMethod). */
function attackTicks(player, type) {
  const spell = type === core.CombatType.MAGIC ? player.getCombat().getSelectedSpell?.() : null;
  // A powered staff's own spell goes by the staff's speed (PoweredStaff.js).
  if (!spell || spell.poweredStaffSpell === true || core.CombatFactory.getMethod(player)?.poweredStaff) return Math.max(1, Number(player.getBaseAttackSpeed?.()) || 4);
  const request = { player, spell, ticks: Number(spell.getAttackSpeed?.()) || 5 };
  api?.emitCustomEvent("combat:expected-cast-ticks", request);
  return Math.max(1, request.ticks);
}

/**
 * What the worn gear blocks and heals of `damage` taken an hour, as a share left of it (0.2 at the
 * least): "combat:expected-recovery" { player, dealt, taken: 1, healed: 0 }, `dealt` your damage an hour.
 */
function recovered(player, damage, dealt) {
  const request = { player, dealt, taken: 1, healed: 0 };
  api?.emitCustomEvent("combat:expected-recovery", request);
  if (!(damage > 0)) return 1;
  return Math.max(0.2, Math.min(1, request.taken - request.healed / damage));
}

/** The share of the worn weapon's hits that land on this monster (StyleLimits.IdleWorld.js). */
function styleShare(player, npcId, name, type = playerType(player)) {
  const weapon = player.getEquipment?.()?.getItems?.()?.[core.Equipment?.WEAPON_SLOT];
  return StyleLimits.share(npcId, name, GearSwitch.styleOfType(type), weapon?.getDefinition?.()?.getName?.());
}

/** The XP a cast of the selected spell pays by itself, on average; none for a powered staff's own. */
function spellXp(player, chance) {
  if (core.CombatFactory.getMethod(player)?.poweredStaff) return 0;
  const spell = player.getCombat().getSelectedSpell?.();
  const hit = Number(spell?.baseExperience?.()) || 0;
  const splash = Number(spell?.splashExperience?.() ?? hit) || 0;
  return hit * chance + splash * (1 - chance);
}

/** A boss's hitpoints over all its forms, by NPC id, where its definition has only one form's. */
const { fullHitpoints: FULL_HITPOINTS, slayerXp: SLAYER_XP, averageDefence: AVERAGE_DEFENCE } = require("./data/boss-supplies.json");

const DEFENCE_STAT = 2;
const fullHitpoints = (npcId) => FULL_HITPOINTS[npcId] ?? null;

/** The skills a style trains and the XP each gets a damage, as live pays it: [{ index, per }] (fightWith, BossFight.IdleWorld.js). */
function styleXp(player, type) {
  const fightStyle = player.getFightType?.()?.getStyle?.();
  if (type !== core.CombatType.MAGIC) {
    const skills = fightStyle?.skill?.(type) ?? [];
    return skills.map((index) => ({ index, per: 4 / skills.length }));
  }
  // Magic trains Magic (and Defence on a defensive style) whatever the staff's melee style says:
  // FightStyle.skill gives a staff's accurate or aggressive style Attack or Strength.
  const magic = core.Skill.MAGIC.getIndex();
  return fightStyle === core.FightStyle.DEFENSIVE ? [{ index: magic, per: 4 / 3 }, { index: core.Skill.DEFENCE.getIndex(), per: 1 }] : [{ index: magic, per: 2 }];
}

/** The ticks between kills that aren't fighting: the walk to the next monster, 8% shorter with Light Feet. */
function overheadTicks(player) {
  const Perks = require("../relics/relics/Common.Relics");
  return settings().killOverheadTicks * (Perks.has(player, "Light Feet") ? 1 - Perks.effect("Light Feet").walk : 1);
}

/** The fight in the gear worn now (estimate's fields, without `loadout`; `castXp`: the spells' own share of the Magic XP). */
function fightWith(player, npcId, override = null) {
  const definition = core.NpcDefinition.forId(npcId);
  // `override`: the stats the monster really fights with where its definition's aren't (a raid's
  // scaled monsters): { hitpoints, prepare(npc) } sets them on the stand-in.
  const hitpoints = Math.max(1, Number(override?.hitpoints ?? FULL_HITPOINTS[npcId] ?? definition?.getHitpoints?.()) || 1);
  const name = definition?.getName?.() ?? "monster";
  const npc = dummy(npcId, player);
  if (AVERAGE_DEFENCE[npcId]) npc.setCombatOverride({ stats: definition.getStats().map((stat, index) => (index === DEFENCE_STAT ? AVERAGE_DEFENCE[npcId] : stat)) });
  override?.prepare?.(npc);
  const type = playerType(player);
  // A style that can't hurt it (melee at Kree'arra), or only a part (Ranged at the Kraken).
  const lands = styleShare(player, npcId, name, type);
  if (!(lands > 0)) return { killsPerHour: 0, name, hitpoints, cannot: StyleLimits.why(npcId, name) };
  const maxHit = FightMaths.maxHit(player, npc, type);
  const chance = hitChance(player, npc, type);
  // Your PvM talents (Combat.Talents.js): attack speed and flurries, damage, minimum hits, Executioner.
  const talents = CombatTalents().expectedEffects(player, type, npc);
  // The Idle World's relics (Combat.Relics.js): speed, added damage, minimum hits, Executioner, Xeric's.
  const relics = CombatRelics().expectedEffects(player, type, npc);
  const speed = relics.ticksPerAttack(talents.ticksPerAttack(attackTicks(player, type)));
  const single = maxHit > 0 ? relics.scale(talents.hit(maxHit / 2, chance), speed, { hitpoints, chance }) * lands : 0;
  const perHit = single > 0 ? single * swingFactor(player, npc, maxHit, chance) : 0;
  if (!(perHit > 0)) return { killsPerHour: 0, name, hitpoints };
  // Overkill wastes part of the last hit: at least one hit a kill.
  const toKill = relics.hitpointsToKill(talents.hitpointsToKill(hitpoints));
  const fightTicks = Math.max(1, Enchantments().attacks(player, { hitpoints: toKill, perHit, chance, single })) * speed;
  const ticksPerKill = fightTicks + overheadTicks(player);
  const killsPerHour = TICKS_PER_HOUR / ticksPerKill;
  // Its attacks, only while the fight lasts.
  const npcType = definition?.getAttackType?.() ?? core.CombatType.MELEE;
  const npcMax = Math.max(0, Number(npc.getCurrentMaxHit?.(npcType) ?? definition?.getMaxHit?.()) || 0);
  const npcSpeed = Math.max(1, Number(definition?.getAttackSpeed?.()) || 4);
  let npcChance = 0;
  try { npcChance = hitChance(npc, player, npcType); } catch { npcChance = 0.5; }
  const taken = (npcChance * npcMax / 2 / npcSpeed) * fightTicks * killsPerHour * talents.damageTakenFactor * relics.damageTakenFactor;
  const left = recovered(player, taken, hitpoints * killsPerHour);
  const damagePerHour = taken * left;
  // XP a kill pays.
  const xpPerKill = {};
  const all = core.Skill.values();
  for (const { index, per } of styleXp(player, type)) {
    const skill = all.find((entry) => entry.getIndex() === index);
    if (skill) xpPerKill[skill.getName()] = (xpPerKill[skill.getName()] ?? 0) + hitpoints * per;
  }
  // A spell's own XP, paid every cast, less for a splash (MagicCombatMethod.payBaseExperience).
  const castXp = type === core.CombatType.MAGIC ? spellXp(player, chance) * (fightTicks / speed) : 0;
  if (castXp > 0) xpPerKill.Magic = (xpPerKill.Magic ?? 0) + castXp;
  xpPerKill.Hitpoints = (xpPerKill.Hitpoints ?? 0) + (hitpoints * 4) / 3;
  xpPerKill.Slayer = SLAYER_XP[npcId] ?? hitpoints;
  // `fightTicks`, `attackTicks`: how long the monster is alive and an attack takes (the supplies count attacks).
  return { killsPerHour, damagePerHour, takenFactor: talents.damageTakenFactor * relics.damageTakenFactor * left, xpPerKill, castXp, hitpoints, name, fightTicks, attackTicks: speed };
}

/**
 * Why a fight can't be fought (killsPerHour 0), for the recap and the Boss log: "Your character
 * can't hurt Sarachnis with this gear.", or with the worn weapon's supplies used up (GearSwitch:
 * `loadout.cannot`) "... can't hurt Sarachnis: no ammo left to fire.", or with a style that can't hurt it
 * (`cannot`, a whole line of StyleLimits') "... can't hurt Zulrah. Melee can't reach it. ..." `who`: "Your character" or "You".
 */
function cantHurt(fight, who = "Your character") {
  const cannot = fight?.loadout?.cannot ?? fight?.cannot;
  const what = { ammo: "no ammo left to fire", runes: "no runes left to cast with", charges: "no charges left" }[cannot];
  if (cannot && !what) return `${who} can't hurt ${fight?.name ?? "it"}. ${cannot}`;
  return what ? `${who} can't hurt ${fight?.name ?? "it"}: ${what}.` : `${who} can't hurt ${fight?.name ?? "it"} with this gear.`;
}

/** What a bite of food heals, from data/food.json (special foods count as 20). */
function healOf(itemId) {
  const name = core.ItemDefinition.forId(Number(itemId))?.getName?.();
  if (!name) return 0;
  for (const food of Object.values(FOODS)) {
    // `bites`: the names an item goes through as it's eaten, or how many bites one item takes.
    const names = Array.isArray(food.bites) ? food.bites : [];
    if (food.name !== name && !names.includes(name)) continue;
    if (food.special) return 20;
    const heal = typeof food.heal === "number" ? food.heal : Number(food.heal?.max ?? food.heal?.flat ?? 0);
    const bitesLeft = names.length ? names.length - Math.max(0, names.indexOf(name)) : Math.max(1, Number(food.bites) || 1);
    return heal * bitesLeft;
  }
  return 0;
}

// ---------------------------------------------------------------- tasks

function slayerModules() {
  return { Tasks: require("../skills/slayer/Tasks.Slayer"), Data: require("../skills/slayer/Data.Slayer") };
}

function currentTask(player) {
  const request = { player, task: null };
  api.emitCustomEvent("slayer:current-task", request);
  return request.task;
}

/** The monster a task is fought on: the Slayer teleporter's recommended place, outside the Wilderness. */
function monsterFor(player) {
  const Teleporter = require("../slayerteleporter/SlayerTeleporter.plugin")._test;
  const places = Teleporter.recommend(player, Teleporter.taskPlaces(player));
  const place = places.find((entry) => !(entry.info?.wilderness > 0) && entry.npcId != null);
  return place ? { npcId: place.npcId, where: place.place, spot: place.spot } : null;
}

/** The next task from this master, or a reason the chain stops there. */
function nextTask(player, masterId) {
  const { Tasks, Data } = slayerModules();
  const master = Data.get().masters.get(masterId);
  if (!master) return { stop: "No Slayer master for the next task." };
  // Endless Expedition: a boss task is fought too, where the teleporter knows a place for it;
  // one it can't be is swapped for another task (a few tries).
  const endless = awayModifiers(player).endlessChain;
  for (let attempt = 0; ; attempt++) {
    const given = Tasks.assign(player, master);
    if (given.refused) return { stop: given.refused };
    const task = currentTask(player);
    if (!task) return { stop: "No new Slayer task." };
    const raw = Tasks.current(player);
    if (raw?.taskId !== Data.BOSS_TASK_ID) return { task };
    if (!endless) return { task, stop: `Your next task is a boss (${task.name}): go and fight it yourself.` };
    if (monsterFor(player) || attempt >= 4) return { task };
    if (typeof Tasks.clear === "function") Tasks.clear(player); else return { task };
  }
}

module.exports = {
  CONTRACT_ATTRIBUTE,
  bind(pluginApi) { api = pluginApi; core = pluginApi.core; FightMaths.bind(pluginApi); GearSwitch.bind(pluginApi); },
  settings, attackTicks, overheadTicks, fullHitpoints, styleXp, spellXp, chainSize, tripChain, awayModifiers, estimate, swingFactor, styleShare, healOf, cantHurt, currentTask, monsterFor, nextTask,
};

// ---------------------------------------------------------------- contracts

/**
 * Slayer contracts (the hub menu's "Slayer contracts"): each raises how many tasks a trip away
 * works through, bought in order with Slayer points (settings().contracts).
 */
function openContracts(player) {
  const State = require("../skills/slayer/State.Slayer");
  const points = State.varbit(player, "slayer_points");
  const chain = chainSize(player);
  const next = (settings().contracts ?? []).find((contract) => contract.tasks > chain);
  const line = `Away Slayer: ${chain} tasks a trip. You have ${points.toLocaleString("en-US")} Slayer points.`;
  if (!next) {
    player.sendMessage(`<col=a35400>${line} You hold the best contract.</col>`);
    return;
  }
  api.sendMultiChatboxPrompt(player, `${next.tasks} tasks a trip for ${next.cost} points?`,
    `Buy (${next.cost} points)`, () => buyContract(player, next),
    "Not now", () => {});
  player.sendMessage(`<col=a35400>${line}</col>`);
}

function buyContract(player, contract) {
  const State = require("../skills/slayer/State.Slayer");
  const points = State.varbit(player, "slayer_points");
  if (chainSize(player) >= contract.tasks) return player.sendMessage("You already have that contract.");
  if (points < contract.cost) return player.sendMessage(`You need ${contract.cost} Slayer points (you have ${points}).`);
  State.setVarbit(player, "slayer_points", points - contract.cost);
  player.setAttribute(CONTRACT_ATTRIBUTE, contract.tasks);
  player.sendMessage(`<col=2f8f2f>Slayer contract: a trip away now works through ${contract.tasks} tasks.</col>`);
}

function attachContracts(pluginApi) {
  pluginApi.persistAttribute(CONTRACT_ATTRIBUTE, 0);
  pluginApi.onCustomEvent("slayer-away:contracts", ({ player }) => player && openContracts(player));
  pluginApi.registerCommand("contracts", ({ player }) => { openContracts(player); return true; }, undefined, "Slayer contracts: more tasks a trip away");
}

module.exports.openContracts = openContracts;
module.exports.buyContract = buyContract;
module.exports.attachContracts = attachContracts;
module.exports._test = { fightWith };
