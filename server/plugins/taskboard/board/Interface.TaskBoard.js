/**
 * The task board window (::tasks): the shared progress window with Daily and Weekly tabs, a row per
 * task with its progress bar and rewards (paid the moment it's done). Reroll swaps an unfinished
 * task for a new one of its kind, for coins.
 */
const { createProgressWindow } = require("../../interface/progressWindow");
const Tasks = require("./Tasks.TaskBoard");

const GROUP_ID = 30046;
const TABS = ["Daily", "Weekly"];
const TAB_ATTRIBUTE = "task-board:tab";
const KIND_LABEL = { skilling: "Skilling", slayer: "Slayer", bossing: "Bossing" };
const fmt = (value) => value.toLocaleString("en-US");

let core;

function rows(player, tab) {
  const period = Tasks.PERIODS[tab];
  return Tasks.board(player)[period].tasks.map((task) => {
    const { tokens, coins } = Tasks.rewardOf(period, task);
    const mine = tokens.find(([itemId]) => itemId === Tasks.DATA.tokens[task.kind]);
    return {
      name: task.name,
      about: `${KIND_LABEL[task.kind] ?? task.kind} task${task.done ? " - rewards paid" : ` - reroll for ${fmt(Tasks.DATA.rerollCost)} coins`}`,
      have: task.progress, need: task.amount, done: task.done,
      rewards: [mine, ...tokens.filter((entry) => entry !== mine), [core.ItemIdentifiers.COINS, coins]].slice(0, 3),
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
