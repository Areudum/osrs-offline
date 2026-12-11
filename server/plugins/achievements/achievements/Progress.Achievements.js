/**
 * The progress window (custom, ::progress): achievements, feats, the task board and the progress
 * shop in one place, all paying one currency, progress points (Points.Achievements.js). Each tab is
 * an overview with a button into the full window:
 * - Achievements: a row per tier (done of all, the points each pays, the tier's drop-rate bonus).
 * - Feats: a row per set (its current step and its perk).
 * - Tasks: the daily and weekly tasks themselves, rerolled from here.
 * - Shop: the points (and where they came from) and every perk's level.
 */
const { createProgressWindow } = require("../../interface/progressWindow");
const Tracker = require("./Tracker.Achievements");
const Points = require("./Points.Achievements");
const Shop = require("./Shop.Achievements");
const IdleWorld = require("../../idleworld/IdleWorld");

const GROUP_ID = 30061;
const TABS = ["Achievements", "Feats", "Tasks", "Shop"];
const TIER_BOXES = [51001, 51001, 51002, 51003, 51003, 51004, 51005];
const fmt = (value) => Math.floor(value).toLocaleString("en-US");

let api;
// Loaded on first use: feats and the task board are their own plugins.
const Feats = () => require("../../feats/Feats.plugin");
const TaskBoard = () => require("../../taskboard/board/Interface.TaskBoard");
const Tasks = () => require("../../taskboard/board/Tasks.TaskBoard");

function achievementRows(player) {
  const finished = Tracker.done(player);
  return Tracker.DATA.tiers.map((tier, index) => {
    const entries = Tracker.ALL.filter((entry) => entry.tier === index);
    const done = entries.filter((entry) => finished.has(entry.key)).length;
    return {
      name: tier,
      about: `${Tracker.DATA.points[index]} points each  -  all done: +${Tracker.DATA.tierDropRate[index]}% drop rate for good`,
      have: done, need: entries.length, done: done === entries.length,
      rewards: [[TIER_BOXES[index], 1]],
      button: "Open",
    };
  });
}

function featRows(player) {
  const feats = Feats();
  return feats.DATA.sets.map((set) => {
    const row = feats.setRow(player, set);
    const step = feats.currentStep(player, set);
    const points = step < 3 ? Points.FEAT_STEP_POINTS[step] : 0;
    return { ...row, name: step < 3 ? `${row.name}  (+${points})` : row.name, button: "Open" };
  });
}

function taskRows(player) {
  const board = TaskBoard();
  const label = (row, period) => ({
    ...row,
    name: `${period === "daily" ? "Daily" : "Weekly"}: ${row.name}`,
    about: row.done ? "Done - rewards paid" : `+${Points.TASK_POINTS[period]} progress points, reroll ${fmt(Tasks().DATA.rerollCost)} coins`,
  });
  return [...board.rows(player, 0).map((row) => label(row, "daily")), ...board.rows(player, 1).map((row) => label(row, "weekly"))];
}

function shopRows(player) {
  const points = Shop.points(player);
  const { achievements, feats, tasks, talents, prestige } = Points.breakdown(player);
  const next = Shop.CARDS.filter((card) => card.perk && Shop.levelOf(player, card.perk) < card.perk.costs.length)
    .map((card) => card.perk.costs[Shop.levelOf(player, card.perk)]).sort((a, b) => a - b)[0] ?? 0;
  const summary = {
    name: `${fmt(points)} progress points`,
    about: `Earned: achievements ${fmt(achievements)}, feats ${fmt(feats)}, tasks ${fmt(tasks)}${prestige ? `, prestige ${fmt(prestige)}` : ""}${talents ? `, spare talents ${fmt(talents)}` : ""}`,
    have: next ? Math.min(points, next) : 1, need: next || 1, done: !next || points >= next,
    barText: next ? (points >= next ? "A perk level is affordable" : `${fmt(points)} / ${fmt(next)} for the next perk level`) : "Every perk maxed",
    rewards: [[51005, 1]], button: "Shop",
  };
  const perks = Shop.CARDS.filter((card) => card.perk).map((card) => {
    const level = Shop.levelOf(player, card.perk);
    const max = card.perk.costs.length;
    return {
      name: `${card.perk.name}  ${level}/${max}`,
      about: level > 0 ? card.perk.describe.replace("{total}", String(card.perk.per * level))
        : `Level 1: ${card.perk.describe.replace("{total}", String(card.perk.per))}`,
      have: level, need: max, done: level >= max,
      rewards: [[card.perk.icon, 1]], button: "Shop",
    };
  });
  return [summary, ...perks];
}

const ROWS = [achievementRows, featRows, taskRows, shopRows];

/** Opens another window after this click's redraw (the progress window redraws after a button). */
const later = (fn) => queueMicrotask(fn);

const WINDOW = createProgressWindow(GROUP_ID, {
  title: "Progress",
  tabs: TABS,
  footer: null,
  rows: (player, tab) => ROWS[tab]?.(player) ?? [],
  summary: (player, tab) => {
    const points = `${fmt(Shop.points(player))} progress points`;
    if (tab === 0) return `${points}  -  ${Tracker.done(player).size}/${Tracker.ALL.length} done`;
    if (tab === 1) {
      const request = { player, done: 0, total: 0 };
      api.emitCustomEvent("feats:summary", request);
      return `${points}  -  ${request.done}/${request.total} steps`;
    }
    return points;
  },
  onButton(player, tab, index) {
    if (tab === 0) later(() => api.emitCustomEvent("achievements:open", { player, tier: index }));
    else if (tab === 1) {
      const set = Feats().DATA.sets[index];
      if (set) later(() => api.emitCustomEvent("feats:open-set", { player, key: set.key }));
    } else if (tab === 2) {
      const period = index < 3 ? "daily" : "weekly";
      player.sendMessage(Tasks().reroll(player, period, index % 3));
    } else if (tab === 3) later(() => api.emitCustomEvent("achievement-shop:open", { player }));
  },
});

function open({ player, tab }) {
  if (player?.isPlayer?.() !== true || player.isPlayerBot?.() === true) return true;
  // Idle World: achievements, feats and the task board are folded into Tasks.
  if (IdleWorld.active()) {
    api.emitCustomEvent("tasks:open", { player });
    return true;
  }
  WINDOW.open(player, Number.isInteger(tab) ? tab : null);
  return true;
}

function attach(pluginApi) {
  api = pluginApi;
  WINDOW.attach(pluginApi);
  pluginApi.registerCommand("progress", open, undefined, "Open your progress: achievements, feats, tasks and the progress shop");
  pluginApi.onCustomEvent("progress:open", open);
}

module.exports = { attach, open, achievementRows, featRows, taskRows, shopRows, GROUP_ID };
