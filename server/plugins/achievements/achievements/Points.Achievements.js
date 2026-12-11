/**
 * Progress points (custom): the one currency achievements, feats and the task board pay, spent in
 * the progress shop (Shop.Achievements.js). Earned points are counted, not stored, where they can
 * be: every completed achievement's (achievements.json `points`) and every finished feat step's
 * (FEAT_STEP_POINTS, Bronze/Silver/Gold), so both count backwards for what was done before;
 * task board tasks repeat, so theirs add up in an attribute as each is done. Talent points earned
 * past what a whole tree costs (spare, plugins/talents) are worth SPARE_TALENT_POINT_VALUE each,
 * so prestiging past a full tree still pays.
 */
const Tracker = require("./Tracker.Achievements");
const IdleWorld = require("../../idleworld/IdleWorld");

const FEAT_STEP_POINTS = [25, 75, 200];
const TASK_POINTS = { daily: 10, weekly: 60 };
const TASK_ATTRIBUTE = "progress:task-points";
const SPARE_TALENT_POINT_VALUE = 5;
/** A prestige to rank r pays r x this (plugins/prestige data `progressPointsPerRank`). */
const PRESTIGE_POINTS_PER_RANK = require("../../prestige/data/prestige.json").progressPointsPerRank ?? 25;

let api;
const FEATS_DONE_ATTRIBUTE = "feats:done"; // ["<set>:<step>"] (plugins/feats)

/** Points from finished feat steps: "<set>:<step>", step 0-2 for Bronze, Silver, Gold. */
function featPoints(player) {
  const done = player.getAttribute(FEATS_DONE_ATTRIBUTE);
  if (!Array.isArray(done)) return 0;
  return done.reduce((sum, key) => sum + (FEAT_STEP_POINTS[Number(String(key).split(":").pop())] ?? 0), 0);
}

const taskPoints = (player) => Math.max(0, Math.floor(Number(player.getAttribute(TASK_ATTRIBUTE)) || 0));

/** Progress points from spare talent points ("talents:spare"). */
function talentPoints(player) {
  if (!api) return 0;
  const request = { player, spare: 0 };
  api.emitCustomEvent("talents:spare", request);
  return Math.max(0, Math.floor(Number(request.spare) || 0)) * SPARE_TALENT_POINT_VALUE;
}

/** Progress points from prestiges, counted from the ranks: rank r of a skill paid 1+2+...+r times the rate. */
function prestigePoints(player) {
  if (!api) return 0;
  const request = { player, ranks: null };
  api.emitCustomEvent("prestige:ranks", request);
  return Object.values(request.ranks ?? {}).reduce((sum, rank) => {
    const r = Math.max(0, Math.floor(Number(rank) || 0));
    return sum + (r * (r + 1)) / 2 * PRESTIGE_POINTS_PER_RANK;
  }, 0);
}

/** Every progress point earned: achievements, feats, tasks, prestige and spare talent points. */
function earned(player) {
  return Tracker.pointsEarned(player) + featPoints(player) + taskPoints(player) + talentPoints(player) + prestigePoints(player);
}

/** Where the points came from, for the progress window. */
function breakdown(player) {
  return {
    achievements: Tracker.pointsEarned(player), feats: featPoints(player), tasks: taskPoints(player),
    talents: talentPoints(player), prestige: prestigePoints(player),
  };
}

function taskDone({ player, period }) {
  if (player?.isPlayer?.() !== true || player.isPlayerBot?.() === true || IdleWorld.active()) return;
  const points = TASK_POINTS[period] ?? 0;
  if (!points) return;
  player.setAttribute(TASK_ATTRIBUTE, taskPoints(player) + points);
  player.sendMessage(`<col=ffd27a>+${points} progress points.</col>`);
}

function attach(pluginApi) {
  api = pluginApi;
  pluginApi.persistAttribute(TASK_ATTRIBUTE, 0);
  pluginApi.onCustomEvent("task-board:task-done", taskDone);
}

module.exports = { attach, earned, breakdown, featPoints, taskPoints, talentPoints, prestigePoints, SPARE_TALENT_POINT_VALUE, PRESTIGE_POINTS_PER_RANK, FEAT_STEP_POINTS, TASK_POINTS, TASK_ATTRIBUTE };
