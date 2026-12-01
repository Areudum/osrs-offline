/**
 * Prestige (custom, not OSRS; August's rules, data/prestige.json): reset a skill that has the
 * XP for its next prestige back to level 1 (Hitpoints to 10) for a batch of talent points.
 * - Talent points: the levels the skill gained times its bonus (245% at prestige 1), one point per
 *   40, to the PvM tree for combat skills and the Skilling tree for the rest ("talents:add-points").
 * - Attack, Defence, Ranged and Magic keep a hidden bonus to their combat rolls.
 * - Gear stays wearable: the highest level a skill reached counts for requirements.
 * - Every rank also adds the skill's perk, a little drop rate for combat skills, and pays a
 *   mystery box that climbs the rarity scale with the rank (Perks.Prestige.js).
 * The Prestige Master at the hub ("prestige:open") and ::prestige open the menu.
 */
const DATA = require("./data/prestige.json");
/** Levels a prestige counts per talent point: combat skills (the PvM tree) at `pvmLevelsPerTalentPoint`. */
const levelsPerPoint = (tree) => (tree === "pvm" ? DATA.pvmLevelsPerTalentPoint ?? DATA.levelsPerTalentPoint : DATA.levelsPerTalentPoint);
const { celebrate } = require("../interface/celebrate");
const Window = require("./Window.Prestige");
const Perks = require("./Perks.Prestige");
const Sets = require("./Sets.Prestige");

const RANKS_ATTRIBUTE = "prestige:ranks"; // { skillName: prestige count }
const PEAKS_ATTRIBUTE = "prestige:peaks"; // { skillName: highest level reached before a reset }
const OWED_ATTRIBUTE = "prestige:owed-points"; // { pvm, skilling, utility }: fractions of a talent point
const UTILITY_SHARE = 0.5; // Utility progress from a prestige, as a share of what its own tree gets
const COMBAT_SKILLS = ["ATTACK", "STRENGTH", "DEFENCE", "RANGED", "MAGIC", "HITPOINTS", "PRAYER"];
const ROLL_SKILL = { MELEE: "ATTACK", RANGED: "RANGED", MAGIC: "MAGIC" };
const MENU_OPTIONS = 5;

let api;
let core;

const record = (player, key) => ({ ...(player.getAttribute(key) ?? {}) });
const rankOf = (player, skill) => Math.max(0, Number(record(player, RANKS_ATTRIBUTE)[skill.getName()]) || 0);
const isCombat = (skill) => COMBAT_SKILLS.some((name) => core.Skill[name] === skill);
const skills = () => core.Skill.values().filter((skill) => skill !== core.Skill.SAILING);

function next(player, skill) {
  const rank = rankOf(player, skill);
  return rank < DATA.maxPrestige ? DATA.levels[rank] : null;
}

function ready(player, skill) {
  const target = next(player, skill);
  return !!target && player.getSkillManager().getExperience(skill) >= target.xp;
}

function line(player, skill) {
  const rank = rankOf(player, skill);
  const target = next(player, skill);
  if (!target) return `${skill.getName()}: P${rank} (max)`;
  return `${skill.getName()}: P${rank}${ready(player, skill) ? " - ready!" : ""}`;
}

/** What prestiging `skill` now would pay: the tree, levels given up, bonus % and points. */
function preview(player, skill) {
  const rank = rankOf(player, skill);
  const target = DATA.levels[Math.min(rank, DATA.levels.length - 1)];
  const startLevel = skill === core.Skill.HITPOINTS ? 10 : 1;
  const gained = Math.max(0, Math.min(player.getSkillManager().getMaxLevel(skill), 99) - startLevel);
  const tree = isCombat(skill) ? "pvm" : "skilling";
  const owed = record(player, OWED_ATTRIBUTE);
  const owedBefore = Number(owed[tree]) || 0;
  const progress = owedBefore + (gained * target.talentBonus) / 100 / levelsPerPoint(tree);
  const utilityProgress = (Number(owed.utility) || 0) + (gained * target.talentBonus * UTILITY_SHARE) / 100 / DATA.levelsPerTalentPoint;
  return {
    tree, treeLabel: tree === "pvm" ? "PvM" : "Skilling", gained, bonus: target.talentBonus * gained / levelsPerPoint(tree),
    points: Math.floor(progress), utility: Math.floor(utilityProgress), progress, owedBefore,
  };
}

function earnedPoints(player, tree) {
  const request = { player, tree, earned: 0 };
  api.emitCustomEvent("talents:earned", request);
  return request.earned;
}

function prestige(player, skill) {
  if (!ready(player, skill)) return;
  const manager = player.getSkillManager();
  const rank = rankOf(player, skill);
  const target = DATA.levels[rank];
  const startLevel = skill === core.Skill.HITPOINTS ? 10 : 1;
  const reached = manager.getMaxLevel(skill);
  const gained = Math.max(0, Math.min(reached, 99) - startLevel);

  const ranks = record(player, RANKS_ATTRIBUTE);
  ranks[skill.getName()] = rank + 1;
  player.setAttribute(RANKS_ATTRIBUTE, ranks);
  const peaks = record(player, PEAKS_ATTRIBUTE);
  peaks[skill.getName()] = Math.max(Number(peaks[skill.getName()]) || 0, reached);
  player.setAttribute(PEAKS_ATTRIBUTE, peaks);
  manager.setLevel(skill, startLevel);

  const tree = isCombat(skill) ? "pvm" : "skilling";
  const owed = record(player, OWED_ATTRIBUTE);
  const progress = (Number(owed[tree]) || 0) + (gained * target.talentBonus) / 100 / levelsPerPoint(tree);
  const points = Math.floor(progress);
  owed[tree] = progress - points;
  player.setAttribute(OWED_ATTRIBUTE, owed);
  if (points > 0) api.emitCustomEvent("talents:add-points", { player, tree, points });
  // Every prestige, combat or skilling, also feeds the Utility tree, at UTILITY_SHARE of the rate.
  const utilityProgress = (Number(owed.utility) || 0) + (gained * target.talentBonus * UTILITY_SHARE) / 100 / DATA.levelsPerTalentPoint;
  const utility = Math.floor(utilityProgress);
  owed.utility = utilityProgress - utility;
  player.setAttribute(OWED_ATTRIBUTE, owed);
  if (utility > 0) api.emitCustomEvent("talents:add-points", { player, tree: "utility", points: utility });
  player.sendMessage(`<col=ff981f>You prestige ${skill.getName()} to P${rank + 1}: +${points} ${tree === "pvm" ? "PvM" : "Skilling"} and +${utility} Utility talent points.</col>`);
  api.emitCustomEvent("prestige:done", { player, skill, rank: rank + 1 });
  celebrate(api, player, { title: `${skill.getName()} prestige ${rank + 1}!`, text: `+${points} ${tree === "pvm" ? "PvM" : "Skilling"} and +${utility} Utility talent points`, big: true });
}

function confirm(player, skill, after = null) {
  const target = next(player, skill);
  if (!target) {
    player.sendMessage(`${skill.getName()} is at its highest prestige.`);
    return;
  }
  if (!ready(player, skill)) {
    const have = player.getSkillManager().getExperience(skill);
    player.sendMessage(`${skill.getName()} needs ${target.xp.toLocaleString()} XP (virtual level ${target.level}) for P${rankOf(player, skill) + 1}; it has ${Math.floor(have).toLocaleString()}.`);
    return;
  }
  api.sendMultiChatboxPrompt(player, `Reset ${skill.getName()} to level 1 for P${rankOf(player, skill) + 1}?`,
    "Yes, prestige it.", () => { prestige(player, skill); after?.(); },
    "No.", () => after?.());
}

function menu(player, page = 0) {
  const list = skills().sort((a, b) => Number(ready(player, b)) - Number(ready(player, a)));
  const perPage = MENU_OPTIONS - 1;
  const start = page * perPage;
  const pairs = [];
  for (const skill of list.slice(start, start + perPage)) pairs.push(line(player, skill), () => confirm(player, skill));
  if (start + perPage < list.length) pairs.push("More...", () => menu(player, page + 1));
  else pairs.push("Back to start", () => menu(player, 0));
  api.sendMultiChatboxPrompt(player, "Prestige a skill", ...pairs);
}

let window = null;

function open({ player }) {
  window.open(player);
  return true;
}

/** Attack, Ranged and Magic: the prestige bonus raises the attack roll as extra levels would. */
function bonusFactor(player, skillName) {
  const skill = core.Skill[skillName];
  const rank = rankOf(player, skill);
  if (rank <= 0) return 1;
  // OSRS rolls scale with the effective level (level + 8 before stance and gear); the bonus adds levels to it.
  const effective = Math.max(1, player.getSkillManager().getCurrentLevel(skill)) + 8;
  return (effective + DATA.levels[rank - 1].combatBonus) / effective;
}

function attackRoll(request) {
  const player = request.attacker;
  if (player?.isPlayer?.() !== true) return;
  const style = Object.entries(ROLL_SKILL).find(([name]) => core.CombatType[name] === request.combatType)?.[1];
  if (style) request.attackRoll *= bonusFactor(player, style);
}

function defenceRoll(request) {
  if (request.target?.isPlayer?.() === true) request.defenceRoll *= bonusFactor(request.target, "DEFENCE");
}

/** Gear stays wearable after a reset: the highest level reached counts as met. */
function requirementLevels(request) {
  const peaks = request.player?.getAttribute?.(PEAKS_ATTRIBUTE);
  if (!peaks) return;
  for (const [name, level] of Object.entries(peaks)) {
    const skill = core.Skill.values().find((entry) => entry.getName() === name);
    if (skill) request.levels[skill.getIndex()] = Math.max(Number(request.levels[skill.getIndex()]) || 0, Number(level) || 0);
  }
}

/**
 * "prestige:levels-reached" { player, levels: { skillName: level } }: the highest level each skill
 * has reached, for requirements met once (the Quest Broker): its peak before a reset, and 99 for
 * any skill prestiged at all (a prestige needs a 99).
 */
function levelsReached(request) {
  if (!request?.player) return;
  const levels = request.levels ?? (request.levels = {});
  const peaks = record(request.player, PEAKS_ATTRIBUTE);
  for (const [name, rank] of Object.entries(record(request.player, RANKS_ATTRIBUTE))) {
    if (Number(rank) > 0) levels[name] = Math.max(Number(levels[name]) || 0, 99, Number(peaks[name]) || 0);
  }
  for (const [name, level] of Object.entries(peaks)) levels[name] = Math.max(Number(levels[name]) || 0, Number(level) || 0);
}

/** "prestige:ranks" { player, ranks, combat }: each skill's prestige count by name, and which are combat skills. */
function answerRanks(request) {
  if (!request?.player) return;
  request.ranks = record(request.player, RANKS_ATTRIBUTE);
  request.combat = core.Skill.values().filter(isCombat).map((skill) => skill.getName());
}

function overview({ player }) {
  window.open(player);
  return true;
}

const BACKFILL_ATTRIBUTE = "prestige:pvm-rate-backfilled";

/**
 * Combat prestiges made before PvM progress doubled (pvmLevelsPerTalentPoint) are topped up once:
 * the PvM points they paid at the old rate are paid again, so every prestige counts at the new one.
 */
function backfillPvmRate({ player }) {
  if (player?.isPlayer?.() !== true || player.isPlayerBot?.() === true || player.getAttribute(BACKFILL_ATTRIBUTE) === true) return;
  player.setAttribute(BACKFILL_ATTRIBUTE, true);
  if (!(DATA.pvmLevelsPerTalentPoint < DATA.levelsPerTalentPoint)) return;
  const ranks = record(player, RANKS_ATTRIBUTE);
  let progress = 0;
  for (const name of COMBAT_SKILLS) {
    const skill = core.Skill[name];
    const done = Math.floor(Number(ranks[skill?.getName?.()]) || 0);
    const gained = skill === core.Skill.HITPOINTS ? 89 : 98;
    for (let rank = 0; rank < done; rank++) {
      const bonus = DATA.levels[Math.min(rank, DATA.levels.length - 1)].talentBonus;
      progress += (gained * bonus) / 100 * (1 / DATA.pvmLevelsPerTalentPoint - 1 / DATA.levelsPerTalentPoint);
    }
  }
  const points = Math.floor(progress);
  if (points <= 0) return;
  api.emitCustomEvent("talents:add-points", { player, tree: "pvm", points });
  player.sendMessage(`<col=ff981f>Combat prestige now pays PvM talent points twice as fast: your earlier prestiges add ${points} PvM point${points === 1 ? "" : "s"}.</col>`);
}

module.exports = {
  _test: { prestige, preview, backfillPvmRate },
  name: "Prestige",
  description: "August-style prestige: reset a skill with its next prestige's XP for talent points, combat roll bonuses and gear you keep wearing.",
  register(pluginApi) {
    api = pluginApi;
    core = pluginApi.core;
    pluginApi.persistAttribute(RANKS_ATTRIBUTE, {});
    pluginApi.persistAttribute(PEAKS_ATTRIBUTE, {});
    pluginApi.persistAttribute(OWED_ATTRIBUTE, {});
    pluginApi.persistAttribute(BACKFILL_ATTRIBUTE, false);
    pluginApi.onPlayerLogin(backfillPvmRate);
    pluginApi.onCustomEvent("prestige:open", open);
    pluginApi.onCustomEvent("prestige:ranks", answerRanks);
    pluginApi.onCustomEvent("prestige:levels-reached", levelsReached);
    pluginApi.onCustomEvent("combat:attack-roll", attackRoll);
    pluginApi.onCustomEvent("combat:defence-roll", defenceRoll);
    pluginApi.onCustomEvent("equipment:requirement-reduction", requirementLevels);
    pluginApi.registerCommand("prestige", overview, undefined, "Prestige a skill");
    Perks.attach(pluginApi);
    Sets.attach(pluginApi);
    window = Window.create({ api, skills, rankOf, next, ready, preview, earned: earnedPoints, confirm, perks: Perks, data: DATA, isCombat });
    window.attach(pluginApi);
  },
};
