// Every away target of the Idle World's six fixed-rate skills (Fishing, Woodcutting, Mining, Hunter,
// Thieving, Agility), enumerated from the skill code itself, with a test player that has 99s and
// a full tool kit. Used by tests/idle-away-gathering.test.cjs, whose rows are the audit list
// (plugins/idleworld/docs/away-gathering-audit.md).
const { SkillManager } = require("../../dist/game/content/skill/SkillManager");
const { Player } = require("../../dist/game/entity/impl/player/Player");
const { PlayerSession } = require("../../dist/net/PlayerSession");

const KIT = [
  "DRAGON_PICKAXE", "DRAGON_AXE", "CHISEL", "HAMMER", "KNIFE", "LOCKPICK",
  "SMALL_FISHING_NET", "BIG_FISHING_NET", "FISHING_ROD", "FLY_FISHING_ROD", "OILY_FISHING_ROD", "BARBARIAN_ROD",
  "HARPOON", "LOBSTER_POT", "KARAMBWAN_VESSEL", "KARAMBWAN_VESSEL_3", "FIRE_CAPE", "ICE_GLOVES", "BUTTERFLY_NET", "BLACKJACK", "FALCONERS_GLOVE",
];
const STOCK = [
  "FISHING_BAIT", "FEATHER", "SANDWORMS", "RAW_KARAMBWANJI", "DARK_FISHING_BAIT", "FISH_OFFCUTS", "KING_WORM", "SPIRIT_FLAKES",
  "IMPLING_JAR", "BUTTERFLY_JAR", "ROPE", "TEASING_STICK", "LOGS", "OAK_LOGS", "WILLOW_LOGS", "TEAK_LOGS", "MAPLE_LOGS", "MAHOGANY_LOGS", "YEW_LOGS", "MAGIC_LOGS", "REDWOOD_LOGS",
  "DARK_KEY", "DRIFT_NET", "SHARK", "BANANA", "RAW_RAINBOW_FISH", "HUNTER_POTION_4_", "MAGIC_IMP_BOX",
];

const TRAPS = ["BIRD_SNARE", "BOX_TRAP", "MAGIC_BOX", "RABBIT_SNARE", "SMALL_FISHING_NET"];

let next = 9400;
/** A registered test player with every skill at `level`, the tool kit carried and supplies banked. */
function testPlayer(core, level = 99) {
  const channel = { kind: "test", remoteAddress: "127.0.0.1", isOpen: () => true, send: () => true, close() {}, onData() {}, onError() {}, onClose() {} };
  const player = new Player(new PlayerSession(channel));
  player.setIndex(next++);
  player.setUsername(`awaygather${next}`);
  player.setRegistered(true);
  player.setAttribute("bot-skip-persistence", true);
  player.setLocation(new core.Location(3233, 3295, 0));
  player.sendMessage = () => {};
  setLevels(core, player, level);
  const I = core.ItemIdentifiers;
  for (const key of KIT) if (Number.isInteger(I[key])) player.getInventory().adds(I[key], 1);
  for (const key of STOCK) if (Number.isInteger(I[key])) player.getBank(0).add(new core.Item(I[key], 5000), true);
  // Traps are counted where they're laid from: the inventory.
  for (const key of TRAPS) if (Number.isInteger(I[key])) player.getInventory().adds(I[key], 5);
  // The quests pickpocket targets ask for (elves, vyres, the Fremennik, cave goblins ...).
  const keys = require("../../plugins/skills/thieving/Pickpocket.Thieving").TARGETS.map((target) => target.quest?.key).filter(Boolean);
  require("../../plugins/quests/QuestCommand.plugin")._test.adminQuestRequest({ player, action: "complete-silent", keys });
  return player;
}

function setLevels(core, player, level) {
  for (const skill of core.Skill.values()) {
    player.getSkillManager().setCurrentLevel(skill, level, false).setMaxLevels(skill, level, false)
      .setExperience(skill, SkillManager.getExperienceForLevel(level));
  }
}

/**
 * Every target: { key, skill, name, target } where `key` is how the audit names it
 * (rock:, tree:, spot:, pickpocket:, stall:, course:, trap:, method:).
 */
function targets(core) {
  const rows = [];
  const Mining = require("../../plugins/skills/Mining.plugin");
  for (const rock of [...Mining.ROCKS, ...Mining.ORE_VEINS, ...Mining.ESSENCE_ROCKS]) {
    if (!rock.objectName) continue;
    rows.push({ key: `rock:${rock.objectName}`, skill: "Mining", name: rock.objectName, target: { kind: "object", objectName: rock.objectName } });
  }
  const Woodcutting = require("../../plugins/skills/Woodcutting.plugin");
  for (const tree of Woodcutting.TREES) {
    const name = tree.objectNames[0];
    if (!name) continue; // chopped on another plugin's request only (Trouble Brewing's scrapey tree)
    rows.push({ key: `tree:${tree.name}`, skill: "Woodcutting", name: tree.objectNames.join("/"), target: { kind: "object", objectName: name } });
  }
  const Fishing = require("../../plugins/skills/Fishing.plugin");
  const seenSpots = new Set();
  for (let id = 0; id < core.CacheDefinitions.getCounts().npcs; id++) {
    const definition = core.NpcDefinition.forId(id);
    if (!Fishing.FISHING_SPOT_NAMES.includes(definition?.getName?.())) continue;
    for (const { clickType, tool } of Fishing.spotTools(id, definition)) {
      const option = definition.getActions()[clickType - 1];
      const label = tool ?? `npc ${id} ${option}`;
      if (seenSpots.has(label)) continue; // one spot per tool: same fish, same rate
      seenSpots.add(label);
      rows.push({ key: `spot:${label}`, skill: "Fishing", name: `${definition.getName()} ${option} (npc ${id})`, target: { kind: "spot", npcId: id, clickType } });
    }
  }
  const Pickpocket = require("../../plugins/skills/thieving/Pickpocket.Thieving");
  for (const target of Pickpocket.TARGETS) {
    const name = target.npcs[0];
    const npcId = findNpc(core, name);
    rows.push({ key: `pickpocket:${name}`, skill: "Thieving", name: target.npcs.slice(0, 4).join("/"), target: npcId == null ? null : { kind: "spot", npcId, clickType: 3 } });
  }
  const Stalls = require("../../plugins/skills/thieving/Stalls.Thieving");
  for (const name of Stalls._test.STALLS.keys()) {
    rows.push({ key: `stall:${name}`, skill: "Thieving", name, target: { kind: "object", objectName: name } });
  }
  const { COURSES } = require("../../plugins/skills/agility/courses/Courses.Agility");
  for (const course of COURSES) {
    const first = course.obstacles.find((obstacle) => obstacle.object != null && obstacle.index != null);
    const objectId = Array.isArray(first?.object) ? first.object[0] : first?.object;
    const location = Array.isArray(first?.at) ? { x: first.at[0], y: first.at[1], z: first.at[2] ?? 0 } : null;
    rows.push({ key: `course:${course.key}`, skill: "Agility", name: course.name ?? course.key, target: objectId == null ? null : { kind: "course", objectId, location } });
  }
  const H = require("../../plugins/skills/hunter/Context.Hunter").H;
  for (const creature of H.data.creatures) {
    const name = core.NpcDefinition.forId(creature.npc)?.getName?.() ?? creature.npc;
    rows.push({ key: `trap:${creature.trap}:${name}`, skill: "Hunter", name: `${name} (${creature.trap})`, target: { kind: "hunt", trapKind: creature.trap, creatureNpc: creature.npc } });
  }
  const Methods = require("../../plugins/idleworld/GatherMethods.IdleWorld");
  for (const method of Methods.DATA.methods) {
    if (method.formula === "catch") {
      for (const impling of H.data.implings) rows.push(methodRow(method, `impling ${impling.key.toLowerCase()}`, impling.npcs[0]));
      for (const butterfly of H.data.butterflies) rows.push(methodRow(method, core.NpcDefinition.forId(butterfly.npc)?.getName?.(), butterfly.npc));
      for (const kebbit of H.data.falconry) rows.push(methodRow(method, `falconry ${core.NpcDefinition.forId(kebbit.npc)?.getName?.()}`, kebbit.npc));
      continue;
    }
    rows.push(methodRow(method, method.label, null));
  }
  return rows;
}

function methodRow(method, name, npcId) {
  return { key: `method:${method.id}${npcId != null ? `:${name}` : ""}`, skill: method.skill, name, target: { kind: "method", method: method.id, skill: method.skill, npcId } };
}

function findNpc(core, name) {
  for (let id = 0; id < core.CacheDefinitions.getCounts().npcs; id++) {
    const definition = core.NpcDefinition.forId(id);
    if (definition?.getName?.() === name && (definition.getActions?.() ?? []).some((action) => /pickpocket|steal-from|grab-feather/i.test(String(action ?? "")))) return id;
  }
  return null;
}

/** The fixed away rate an hour of a row for this player, or null. Nothing measured goes in. */
function rateOf(player, row) {
  if (!row.target) return null;
  const GatherAway = require("../../plugins/idleworld/GatherAway.IdleWorld");
  const target = row.target.kind === "object" ? GatherAway.targetFor(player, row.skill, row.target) : row.target;
  return GatherAway.perHour(player, target, true);
}

module.exports = { testPlayer, setLevels, targets, rateOf };
