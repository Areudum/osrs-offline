/**
 * The task board window (::tasks): the shared progress window with Daily and Weekly tabs, a row per
 * task with its progress bar and rewards (paid the moment it's done). Reroll swaps an unfinished
 * task for a new one of its kind, for coins.
 */
const { createProgressWindow } = require("../../interface/progressWindow");
const IdleWorld = require("../../idleworld/IdleWorld");
const Tasks = require("./Tasks.TaskBoard");
const Points = require("../../achievements/achievements/Points.Achievements");

const GROUP_ID = 30046;
const TABS = ["Daily", "Weekly"];
const TAB_ATTRIBUTE = "task-board:tab";
const KIND_LABEL = { skilling: "Skilling", slayer: "Slayer", bossing: "Bossing" };
const fmt = (value) => value.toLocaleString("en-US");

let core;

function rows(player, tab) {
  const period = Tasks.PERIODS[tab];
  return Tasks.board(player)[period].tasks.map((task) => {
    const { tokens } = Tasks.rewardOf(period, task);
    return {
      name: task.name,
      about: task.done ? `${KIND_LABEL[task.kind] ?? task.kind} - done, rewards paid` : `+${Points.TASK_POINTS[period]} progress points, reroll ${fmt(Tasks.DATA.rerollCost)} coins`,
      have: task.progress, need: task.amount, done: task.done,
      rewards: tokens.slice(0, 3),
      button: task.done ? null : "Reroll",
    };
  });
}

function summary(player) {
  const state = Tasks.board(player);
  const done = (period) => state[period].tasks.filter((task) => task.done).length;
  return `Daily ${done("daily")}/3  -  Weekly ${done("weekly")}/3`;
}

const WINDOW = createProgressWindow(GROUP_ID, {
  title: "Task board",
  tabs: TABS,
  footer: null,
  rows,
  summary,
  onButton(player, tab, index) {
    player.sendMessage(Tasks.reroll(player, Tasks.PERIODS[tab], index));
    player.setAttribute(TAB_ATTRIBUTE, tab);
  },
});

function openCommand({ player }) {
  // Idle World: ::tasks is the Tasks list (plugins/tasks), which takes the command when this declines.
  if (IdleWorld.active()) return false;
  const tab = Number(player.getAttribute(TAB_ATTRIBUTE));
  WINDOW.open(player, Number.isInteger(tab) && tab >= 0 && tab < TABS.length ? tab : 0);
  return true;
}

function attach(pluginApi) {
  core = pluginApi.core;
  WINDOW.attach(pluginApi);
  pluginApi.persistAttribute(TAB_ATTRIBUTE, 0);
  pluginApi.registerCommand("tasks", openCommand, undefined, "Open the task board");
  pluginApi.onCustomEvent("task-board:open", openCommand);
}

module.exports = { attach, rows, GROUP_ID };
