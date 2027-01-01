"use strict";

/** The gear guide's data (data/gear-guide.json, and the sets in data/boss-guide.json), and what a player has of it. */
const DATA = require("./data/gear-guide.json");
const SETS = require("./data/boss-guide.json");
// A full raid (entry, hard...) uses the sets of the short one.
for (const boss of SETS.bosses) if (boss.setsAs) boss.sets = SETS.bosses.find(({ key }) => key === boss.setsAs)?.sets ?? {};
const Common = require("../gearunlocks/unlocks/Common.GearUnlocks");
const GearLocks = require("../bossmastery/mastery/GearLocks.BossMastery");

/** Worn slots by the data's names, with where each sits in the window (as on the Worn Equipment tab). */
const SLOTS = [
  { key: "head", slot: 0, at: [1, 0] }, { key: "cape", slot: 1, at: [0, 1] }, { key: "neck", slot: 2, at: [1, 1] }, { key: "ammo", slot: 13, at: [2, 1] },
  { key: "weapon", slot: 3, at: [0, 2] }, { key: "body", slot: 4, at: [1, 2] }, { key: "shield", slot: 5, at: [2, 2] }, { key: "legs", slot: 7, at: [1, 3] },
  { key: "hands", slot: 9, at: [0, 4] }, { key: "feet", slot: 10, at: [1, 4] }, { key: "ring", slot: 12, at: [2, 4] },
];
const STYLES = [{ key: "melee", label: "Melee", skill: "ATTACK" }, { key: "ranged", label: "Ranged", skill: "RANGED" }, { key: "magic", label: "Magic", skill: "MAGIC" }];
/** A forged item is the item it was forged from. */
const FORGED = ["I", "II", "III", "IV", "V", "VI"];
/** requirement index -> skill, for "Level 70 Attack". */
const SKILLS = ["Attack", "Defence", "Strength", "Hitpoints", "Ranged", "Prayer", "Magic"];

let core = null;
let api = null;
function bind(pluginApi) { api = pluginApi; core = pluginApi.core; }

/** The guide's boss by its Boss log key, or undefined. */
const bossOf = (key) => SETS.bosses.find((boss) => boss.key === key);
const twoHanded = (itemId) => core.ItemDefinition.forId(itemId)?.isDoubleHanded?.() === true;
const nameOf = (itemId) => core.ItemDefinition.forId(itemId)?.getName?.() ?? "";

function owns(player, itemId) {
  const name = nameOf(itemId);
  return Common.owns(player, name) || FORGED.some((tier) => Common.owns(player, `${name} ${tier}`));
}

/** The highest of the guide's levels this player's level in the style's skill reaches. */
function levelFor(player, style) {
  const own = player.getSkillManager().getMaxLevel(core.Skill[STYLES.find(({ key }) => key === style).skill]);
  return SETS.levels.filter((level) => level <= own).pop() ?? SETS.levels[0];
}

/** The dearest of a level's sets (one a budget, null: none) with nothing in it a boss still locks for this player. */
function budgetFor(player, sets) {
  const open = sets.map((set) => !!set && Object.values(set.gear).every((itemId) => owns(player, itemId) || !source(player, itemId).locked));
  return Math.max(open.lastIndexOf(true), sets.findIndex(Boolean), 0);
}

/** [{ skill, level, met }], the hardest first. */
function requirements(player, itemId) {
  const levels = core.ItemDefinition.forId(itemId)?.getRequirements?.() ?? [];
  return SKILLS.map((skill, index) => ({ skill, level: Number(levels[index]) || 0 }))
    .filter(({ level }) => level > 1)
    .map((entry) => ({ ...entry, met: player.getSkillManager().getMaxLevel(core.Skill[entry.skill.toUpperCase()]) >= entry.level }))
    .sort((a, b) => b.level - a.level);
}

/** What it costs on the Grand Exchange: a charged weapon as its uncharged form, an item that is made as its parts; 0 when it isn't sold there. */
function price(itemId) {
  const parts = DATA.madeOf[itemId];
  if (parts) return parts.reduce((sum, [part, count]) => sum + price(part) * count, 0);
  const definition = core.ItemDefinition.forId(DATA.soldAs[itemId] ?? itemId);
  return definition?.isTradeable?.() ? Math.max(0, Number(definition.getGrandExchangeValue()) || 0) : 0;
}

/**
 * Where an item comes from: { price, boss (its gear lock's), locked (that boss isn't beaten yet),
 * armoury (its Armoury entry), text }.
 */
function source(player, itemId) {
  const bosses = GearLocks.bossesOf(itemId);
  // Of a raid's difficulties ("EM: ..."), the raid itself: any of them opens it.
  const first = (names) => names.find((name) => !/^(EM|HM|XM|CM): /.test(name)) ?? names[0];
  const lock = { player, itemId, locked: false, boss: null };
  api.emitCustomEvent("gear-locks:is-locked", lock);
  const armoury = Common.combatEntries().find((entry) => entry.id === itemId || entry.item.toLowerCase() === nameOf(itemId).toLowerCase()) ?? null;
  const from = DATA.from[itemId] ?? null;
  const cost = price(itemId);
  let boss = null;
  if (bosses.length) {
    const request = { player, boss: first(lock.bosses?.length ? lock.bosses : bosses), display: null };
    api.emitCustomEvent("gear-locks:boss", request);
    boss = { key: request.boss, name: (request.display ?? request.boss).replace(/^EM: (.*)$/, "$1 (Entry mode)") };
  }
  const where = armoury ? `1/${armoury.chance} from ${Common.source(armoury.source)?.short ?? "monsters"}` : from ?? (boss ? boss.name : null);
  return { price: cost, boss, locked: lock.locked, armoury, text: where };
}

module.exports = { DATA, SETS, SLOTS, STYLES, FORGED, bind, bossOf, nameOf, twoHanded, owns, levelFor, budgetFor, requirements, price, source };
