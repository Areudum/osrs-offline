/**
 * The Skilling side's speed and saving (custom, Idle World). Every "faster" ADDS to one pace a skill:
 *   Steady Hands     Mining, Woodcutting, Fishing            +4%
 *   Busy Workshop    Smithing, Crafting, Fletching, Cooking, Herblore  +4%
 *   Nimble Fingers   Thieving, Agility, Hunter               +4%
 *   Specialist's Eye the day after a level or task           +10%  (Eye.Relics.js)
 *   Master's Touch   +1% for each other skill at 99, up to   +10%
 *   Fresh Start      the lowest of those skills              +10%
 * Live it shortens the wait to the next action ("skills:action-interval", "fishing:interval"; a part
 * of a tick is a chance of one). A lap, a trap and a pickpocket go by their own animation, so those are
 * faster in away pay only. Away it is the gather rate's `pace` ("idle-world:gather-modifiers") and a
 * recipe's ("idle-world:production-pace"), and it lifts the skill's XP ceiling (AwaySpeeds) as much.
 * Deep Pockets: bank and altar trips 10% shorter. Thrifty Hands: 5% of the materials stay.
 */
const Common = require("./Common.Relics");
const Eye = require("./Eye.Relics");

const GROUPS = ["Steady Hands", "Busy Workshop", "Nimble Fingers"];
/** Every skill these perks can speed up. */
const SKILLS = GROUPS.flatMap((name) => Common.effect(name).skills);
const WORKSHOP = new Set(Common.effect("Busy Workshop").skills);
const KIND_SKILL = { mine: "Mining", chop: "Woodcutting", cook: "Cooking" };
const E = (name) => Common.effect(name);

let api;
let all = null;

const nameOf = (skill) => skill?.getName?.() ?? (typeof skill === "string" ? skill : null);
const levels = (player) => {
  all ??= api.core.Skill.values();
  const manager = player.getSkillManager();
  return all.map((skill) => [skill.getName(), manager.getMaxLevel(skill)]);
};

/** Skills at 99, `except` left out. */
const masters = (player, except = null) => levels(player).filter(([name, level]) => level >= 99 && name !== except).length;

/** Fresh Start's skill: the lowest that can go faster, under 99; the first of equals. */
function freshSkill(player) {
  const level = new Map(levels(player));
  return SKILLS.filter((name) => level.get(name) < 99).sort((a, b) => level.get(a) - level.get(b))[0] ?? null;
}

/** How fast the skill goes: 1, or more. `at`: the moment, for Specialist's Eye (a trip's own). */
function paceOf(player, skillName, at = Date.now()) {
  if (!Common.isRealPlayer(player) || !Common.owned(player).size || !SKILLS.includes(skillName)) return 1;
  let pace = Eye.paceOf(player, skillName, at);
  for (const name of GROUPS) if (Common.has(player, name) && E(name).skills.includes(skillName)) pace += E(name).faster;
  if (Common.has(player, "Master's Touch")) pace += Math.min(E("Master's Touch").max, E("Master's Touch").each * masters(player, skillName));
  if (Common.has(player, "Fresh Start") && freshSkill(player) === skillName) pace += E("Fresh Start").faster;
  return pace;
}

/** Live: the wait to the next action, a part of a tick as a chance of one. Away, the trip's own rate has it. */
function quicken(request, skillName) {
  if (request.away || !skillName) return;
  const pace = paceOf(request.player, skillName);
  if (pace === 1) return;
  const ticks = request.ticks / pace;
  request.ticks = Math.max(1, Math.floor(ticks) + (Math.random() < ticks % 1 ? 1 : 0));
}

const trips = (player) => (Common.has(player, "Deep Pockets") ? 1 - E("Deep Pockets").trips : 1);

function gatherModifiers(request) {
  if (!Common.owned(request.player).size) return;
  request.pace *= paceOf(request.player, request.skillName, request.at);
  request.bankTripFactor *= trips(request.player);
  if (WORKSHOP.has(request.skillName) && Common.has(request.player, "Thrifty Hands")) request.saved = (Number(request.saved) || 0) + E("Thrifty Hands").keep;
}

/** "idle-world:production-pace" { player, skill, pace, trip, saved }: a recipe's speed, its trips and the materials kept. */
function productionPace(request) {
  const { player, skill } = request;
  if (!Common.owned(player)?.size) return;
  request.pace *= paceOf(player, skill);
  request.trip *= trips(player);
  if (WORKSHOP.has(skill) && Common.has(player, "Thrifty Hands")) request.saved += E("Thrifty Hands").keep;
}

/** "idle-world:action-made" { player, skill, inputs }: Thrifty Hands puts what was used in the bank. */
function made({ player, skill, inputs }) {
  if (!WORKSHOP.has(skill) || !Common.has(player, "Thrifty Hands") || Math.random() >= E("Thrifty Hands").keep) return;
  const { Bank, Item } = api.core;
  for (const [id, amount] of inputs) player.getBank?.(Bank.getTabForItem(player, id))?.add(new Item(id, amount), true);
  player.sendMessage("<col=a35400>Thrifty Hands: the materials went back to your bank.</col>", 109);
}

function attach(pluginApi) {
  api = pluginApi;
  api.onCustomEvent("skills:action-interval", (request) => quicken(request, KIND_SKILL[request.kind] ?? nameOf(request.skill)));
  api.onCustomEvent("fishing:interval", (request) => quicken(request, "Fishing"));
  api.onCustomEvent("idle-world:gather-modifiers", gatherModifiers);
  api.onCustomEvent("idle-world:production-pace", productionPace);
  api.onCustomEvent("idle-world:runecraft-lap", (lap) => { lap.seconds *= trips(lap.player); });
  api.onCustomEvent("idle-world:action-made", made);
}

module.exports = { attach, paceOf, masters, freshSkill, quicken, made, SKILLS };
