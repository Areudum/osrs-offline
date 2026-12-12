/**
 * Skilling teleports start here (custom): a card per skill, with your level and how many spots it
 * has. One tap opens the teleports window's Skilling tab with only that skill's spots, by level.
 * The hub menu's "Skilling teleports" and the teleports window's Skilling tab both open it.
 */
const { createCardWindow } = require("./cardWindow");
const { destinations: SPOTS } = require("./data/teleport-skilling.json");

const GROUP_ID = 30112;
const WINDOW = createCardWindow(GROUP_ID, ["Skills"], ["All teleports", "Close"], null);
const { COMPONENT, COLOR, uid } = WINDOW;
const ROW_UIDS = [COMPONENT.CARD_HIT_START, COMPONENT.CARD_NAME_START, COMPONENT.CARD_BORDER_START]
  .flatMap((start) => Array.from({ length: WINDOW.SLOTS }, (_, slot) => uid(start + slot)));

/** Each skill's card picture: its symbol from the Stats tab (the 25x25 skill icon sprites). */
const SPRITES = {
  Agility: 204, Thieving: 206, Crafting: 207, Mining: 209, Smithing: 210, Fishing: 211, Cooking: 212,
  Firemaking: 213, Woodcutting: 214, Runecrafting: 215, Farming: 217, Hunter: 220, Construction: 221, Prayer: 201,
};
// Gathering first (what idles best), then the rest in the order the data lists them.
const ORDER = ["Woodcutting", "Mining", "Fishing", "Hunter", "Thieving", "Agility", "Farming", "Runecrafting"];

const SKILLS = (() => {
  const bySkill = new Map();
  for (const spot of SPOTS) {
    if (!bySkill.has(spot.skill)) bySkill.set(spot.skill, []);
    bySkill.get(spot.skill).push(spot);
  }
  const rank = (name) => (ORDER.includes(name) ? ORDER.indexOf(name) : ORDER.length);
  return [...bySkill.entries()]
    .sort(([a], [b]) => rank(a) - rank(b))
    .map(([name, spots], index) => ({
      key: index + 1, name, count: spots.length, sprite: SPRITES[name] ?? 222,
      min: Math.min(...spots.map((spot) => spot.level)), max: Math.max(...spots.map((spot) => spot.level)),
    }));
})();

let api;
let core;

const isOpen = (player) => player.getInterfaceId?.() === GROUP_ID;

function levelOf(player, name) {
  const skill = core?.Skill?.[name.toUpperCase()];
  return skill === undefined ? 0 : player.getSkillManager().getMaxLevel(skill);
}

function rows(player) {
  return SKILLS.map((skill) => {
    const level = player ? levelOf(player, skill.name) : 0;
    const usable = player ? SPOTS.filter((spot) => spot.skill === skill.name && spot.level <= level).length : skill.count;
    const levels = skill.min === skill.max ? `level ${skill.min}` : `levels ${skill.min} to ${skill.max}`;
    return {
      id: skill.key, name: skill.name, sprite: skill.sprite, terms: skill.name.toLowerCase(),
      panel: {
        title: `${skill.name} teleports`, info: player ? `Your level: ${level}` : "", favourite: "All teleports", rank: `${skill.count} spots`, hit: "",
        description: `${skill.count} spots, ${levels}. You can use ${usable} of them now. Tap the card to see them all.`,
      },
      colors: usable > 0 ? COLOR.open : COLOR.locked,
    };
  });
}

function open({ player }) {
  player.setInterfaceId(GROUP_ID);
  player.getPacketSender().sendSubInterface(WINDOW.MAIN_MODAL_UID, GROUP_ID, 0, {
    postScripts: [{ scriptId: 227, args: [uid(COMPONENT.FRAME), "Skilling teleports"] }],
  });
  WINDOW.sendRows(player, rows(player));
  player.getPacketSender()
    .sendString(JSON.stringify({ tabs: [SKILLS.map((skill) => skill.key)], active: 0 }), uid(COMPONENT.LAYOUT))
    .sendString("Pick a skill to see its teleports", uid(COMPONENT.POINTS))
    .sendString("Skilling teleports", uid(COMPONENT.PANEL_TITLE))
    .sendString("", uid(COMPONENT.PANEL_RANK))
    .sendString("Every spot is free in the Idle World. Tap a skill to see its spots, lowest level first.", uid(COMPONENT.PANEL_DESCRIPTION))
    .sendString("All teleports", uid(COMPONENT.ADD_LABEL))
    .sendString("Close", uid(COMPONENT.RESET_LABEL));
  return true;
}

/** A card: the teleports window on the Skilling tab, that skill only. */
function clickRow({ player, slot }) {
  if (!isOpen(player)) return false;
  const skill = SKILLS.find((entry) => entry.key === slot);
  if (!skill) return true;
  player.getPacketSender().closeInterface(GROUP_ID);
  api.emitCustomEvent("teleports:open", { player, tab: "skilling", skill: skill.name });
  return true;
}

function allTeleports({ player }) {
  if (!isOpen(player)) return false;
  player.getPacketSender().closeInterface(GROUP_ID);
  api.emitCustomEvent("teleports:open", { player, tab: "training" });
  return true;
}

function close({ player }) {
  if (isOpen(player)) player.getPacketSender().closeInterface(GROUP_ID);
  return true;
}

module.exports = {
  name: "SkillingTeleports",
  description: "Skill cards that open the teleports window's Skilling tab for one skill.",
  rows,
  SKILLS,
  register(pluginApi) {
    api = pluginApi;
    core = pluginApi.core;
    pluginApi.registerCustomInterface(WINDOW.definition);
    pluginApi.onCustomEvent("skilling-teleports:open", open);
    pluginApi.onInterfaceActionButton(ROW_UIDS, clickRow);
    pluginApi.onInterfaceActionButton([uid(COMPONENT.ADD_BUTTON)], allTeleports);
    pluginApi.onInterfaceActionButton([uid(COMPONENT.RESET_BUTTON)], close);
  },
};
