"use strict";

/**
 * Monsters with a Slayer level can't be attacked below it, on a task or not (Wiki: Slayer).
 * The level is the NPC definition's (NpcDefinitionLoader); the messages are captured: most monsters
 * give the generic line, a few name the level (data/slayer-level-messages.json). The core sends it
 * on the player's own attack (event.message), which a refusal resets, so once per attempt.
 */
const LEVEL_MESSAGES = require("../data/slayer-level-messages.json").byName;
const LEVEL_TOO_LOW = "You need a higher Slayer level to know how to wound this monster.";

let core = null;

function init(api) {
  core = api.core;
}

function definitionOf(npc) {
  return npc.getCurrentDefinition?.() ?? npc.getDefinition?.();
}

function slayerLevel(npc) {
  return definitionOf(npc)?.getSlayerLevel?.() ?? 0;
}

function levelTooLow(npc, required) {
  return LEVEL_MESSAGES[definitionOf(npc)?.getName?.()]?.replace("#", required) ?? LEVEL_TOO_LOW;
}

/**
 * Bosses: the cache marks them with param 1361, and npc-drop-overrides.json's bossNpcs lists the
 * Wiki bosses it leaves unmarked (Araxxor, the Shellbane gryphon). This server has no boss
 * prerequisites, so a boss's Slayer level (Kraken 87, Cerberus 91, the Sire 85, the Hydra 95,
 * Araxxor 92...) is not asked; ordinary Slayer monsters still need theirs.
 */
const NPC_BOSS_PARAM = 1361;
const UNMARKED_BOSSES = new Set(Object.keys(require("../../../data/definitions/npc-drop-overrides.json").bossNpcs ?? {})
  .filter((key) => /^\d+$/.test(key)).map(Number));

function isBoss(npc) {
  const id = npc.getId?.();
  if (!Number.isInteger(id)) return false;
  if (UNMARKED_BOSSES.has(id)) return true;
  return Number.isInteger(core?.CacheDefinitions?.getNpc?.(id)?.params?.get?.(NPC_BOSS_PARAM));
}

function canAttack(event) {
  const { attacker, target } = event;
  if (!attacker?.isPlayer?.() || !target?.isNpc?.()) return;
  const required = slayerLevel(target);
  if (required <= 1 || isBoss(target)) return;
  if (attacker.getSkillManager().getCurrentLevel(core.Skill.SLAYER) >= required) return;
  event.allow = false;
  event.message = levelTooLow(target, required);
}

function attach(api) {
  api.onCanAttack(canAttack);
}

module.exports = { init, attach, canAttack, LEVEL_TOO_LOW };
