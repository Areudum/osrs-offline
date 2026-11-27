const { ObjectIds } = require("../../../../src/main/typescript/elvarg/util/IdEnums");
const { Skill } = require("../../../../src/main/typescript/elvarg/game/model/Skill");
const { Anim } = require("../Constants.Agility");
const { balance } = require("../Steps.Agility");
const { pipe } = require("../shortcuts/Builders.Agility");

/**
 * AFK zone training track (custom, not OSRS): a pen in the AFK zone south of Edgeville
 * (plugins/afkzone), from level 1. A lap is the log balance south (3089, 3436 to 3429), then the
 * obstacle pipe back north (3091, 3428 to 3436). It reuses the Gnome Stronghold's log and pipe locs,
 * so every placed copy has its own `at` (an entry without one matches anywhere, and the Gnome
 * course's would send the player to its own tiles); this course is listed first so these win.
 *
 * Its obstacles pay by Agility level, about what the best ordinary course at that level pays an
 * hour (Wiki course pages: Gnome Stronghold to Ardougne), for a ~12-second lap of two obstacles.
 */
const LAPS_PER_HOUR = 285;
// [level, XP an hour]: Gnome 1, Draynor 10, Al Kharid 20, Varrock 30, Canifis 40, Falador 50,
// Seers' 60, Pollnivneach 70, Rellekka 80, Ardougne 90; 99 is Ardougne with the diary.
const XP_PER_HOUR = [[1, 6000], [10, 9000], [20, 12000], [30, 14000], [40, 19000], [50, 27000],
  [60, 42000], [70, 50000], [80, 55000], [90, 62000], [99, 65000]];

function xpPerHour(level) {
  let below = XP_PER_HOUR[0];
  for (const point of XP_PER_HOUR) {
    if (point[0] > level) {
      const share = (level - below[0]) / (point[0] - below[0]);
      return below[1] + (point[1] - below[1]) * share;
    }
    below = point;
  }
  return below[1];
}

/** Half a lap's XP for this player's Agility level, to a tenth. */
function halfLap(player) {
  const level = player.getSkillManager().getMaxLevel(Skill.AGILITY);
  return Math.round(xpPerHour(level) / LAPS_PER_HOUR / 2 * 10) / 10;
}

const LOG = { at: [3089, 3435, 0], start: [3089, 3436, 0], end: [3089, 3429] };
const PIPE = { start: [3091, 3428, 0], middle: [3091, 3432], end: [3091, 3436] };

function pipeEntry(at) {
  return {
    object: ObjectIds.OBSTACLE_PIPE_10,
    at,
    index: 2,
    level: 1,
    xp: halfLap,
    route: PIPE.start,
    start: "You pull yourself through the pipe...",
    steps: pipe(PIPE.middle, PIPE.end),
  };
}

module.exports = {
  key: "afk-zone",
  name: "AFK zone training track",
  lapXp: 0,
  marks: { level: 1, tiles: [[3090, 3432, 0], [3093, 3430, 0], [3092, 3435, 0]] },
  obstacles: [
    {
      object: ObjectIds.LOG_BALANCE_21,
      at: LOG.at,
      index: 1,
      level: 1,
      xp: halfLap,
      route: LOG.start,
      render: Anim.BALANCE_WALK,
      start: "You walk carefully across the log...",
      end: "...You make it safely to the other side.",
      steps: balance(LOG.end),
    },
    // Both halves of the pipe start the same crawl from its south end.
    pipeEntry([3091, 3429, 0]),
    pipeEntry([3091, 3433, 0]),
  ],
  xpPerHour,
};
