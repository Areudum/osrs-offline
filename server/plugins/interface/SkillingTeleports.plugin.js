/**
 * Skilling teleports start here (custom, design kit): a card per skill, with your level and how many
 * of its spots you can use. One tap opens the teleports window's Skilling tab with only that skill's spots, by level.
 * The hub menu's "Skilling teleports" and the teleports window's Skilling tab both open it.
 */
const { createKitWindow, skillSprite } = require("./designKit");
const { questLock } = require("./teleportinterface/Skilling.TeleportInterface");
const { destinations: SPOTS } = require("./data/teleport-skilling.json");

const GROUP_ID = 30112;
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
      key: index + 1, name, count: spots.length, sprite: skillSprite(name),
      min: Math.min(...spots.map((spot) => spot.level)), max: Math.max(...spots.map((spot) => spot.level)),
    }));
})();

let api;
let core;

function levelOf(player, name) {
  const skill = core?.Skill?.[name.toUpperCase()];
  return skill === undefined ? 0 : player.getSkillManager().getMaxLevel(skill);
}

/** The cards: { id, name, sprite, level, count, usable }. */
function rows(player) {
  return SKILLS.map((skill) => {
    const level = player ? levelOf(player, skill.name) : 0;
    const usable = player ? SPOTS.filter((spot) => spot.skill === skill.name && spot.level <= level && !questLock(player, spot)).length : skill.count;
    return { id: skill.key, name: skill.name, sprite: skill.sprite, level, count: skill.count, usable };
  });
}

function drawCard(cell, player, row) {
  const open = row.usable > 0;
  cell.panel(0, 0, cell.width, cell.height, open ? "card" : "off");
  cell.sprite(row.sprite, 12, 12, 25, 25, { faint: !open });
  cell.text(row.name, 46, 8, cell.width - 52, 16, { font: "bold", color: open ? "orange" : "muted" });
  cell.text(`Level ${row.level}`, 46, 26, cell.width - 52, 14, { color: "muted" });
  cell.bar(8, 50, cell.width - 16, 16, row.usable / row.count, { words: `${row.usable} / ${row.count} places` });
  cell.hit(0, 0, cell.width, cell.height, () => go(player, { tab: "skilling", skill: row.name }));
}

const WINDOW = createKitWindow({
  groupId: GROUP_ID,
  title: "Skilling teleports",
  desktop: { maxWidth: 600, maxHeight: 520 },
  pools: { view: { card: 40, box: 80, sprite: 20, text: 80, hit: 20, item: 0, well: 0, model: 0, shade: 0, over: 0, go: 0 }, fixed: { item: 0, sprite: 0 } },
  draw(pen, { player }) {
    pen.grid(rows(player), { minWidth: 140, maxColumns: 4, height: 74 }, (cell, row) => drawCard(cell, player, row));
  },
  footHeight: 34,
  foot(pen, { player }) {
    pen.button("All teleports", 0, 0, 130, 34, () => go(player, { tab: "training" }));
    pen.text("Pick a skill", 140, 0, pen.width - 140, 34, { color: "muted", align: "right" });
  },
});

/** Opens the teleports window in its place, on a tab (and one skill). */
function go(player, where) {
  WINDOW.close(player);
  api.emitCustomEvent("teleports:open", { player, ...where });
}

const open = ({ player }) => WINDOW.open(player);

module.exports = {
  name: "SkillingTeleports",
  description: "Skill cards that open the teleports window's Skilling tab for one skill.",
  rows,
  SKILLS,
  WINDOW,
  register(pluginApi) {
    api = pluginApi;
    core = pluginApi.core;
    WINDOW.attach(pluginApi);
    pluginApi.onCustomEvent("skilling-teleports:open", open);
  },
};
