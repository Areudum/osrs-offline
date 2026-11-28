/**
 * The task board window (::tasks): the shared card window with Daily and Weekly tabs, a card per
 * task (green done, brown in progress). The details bar shows the progress and rewards; Reroll
 * swaps the selected unfinished task for a new one of its kind, for coins.
 */
const { createCardWindow } = require("../../interface/cardWindow");
const Tasks = require("./Tasks.TaskBoard");

const GROUP_ID = 30046;
const TABS = ["Daily", "Weekly"];
const WINDOW = createCardWindow(GROUP_ID, TABS, ["Reroll", "Close"]);
const { COMPONENT, COLOR, uid } = WINDOW;
const TAB_ATTRIBUTE = "task-board:tab";
const TAB_UIDS = TABS.map((_, index) => uid(COMPONENT.TAB_START + index));
const ROW_UIDS = [COMPONENT.CARD_HIT_START, COMPONENT.CARD_NAME_START, COMPONENT.CARD_BORDER_START]
  .flatMap((start) => Array.from({ length: WINDOW.SLOTS }, (_, slot) => uid(start + slot)));
const TOKEN_NAMES = { skilling: "skilling", slayer: "PvM", bossing: "boss" };

let core;
const selected = new WeakMap(); // player -> card key
const isOpen = (player) => player.getInterfaceId?.() === GROUP_ID;
const fmt = (value) => value.toLocaleString("en-US");
const short = (value) => (value >= 1e6 && value % 1e5 === 0 ? `${value / 1e6}M` : fmt(value));

/** Card keys: daily tasks 1-3, weekly 4-6. */
const keyOf = (periodIndex, index) => periodIndex * Tasks.KINDS.length + index + 1;
function taskAt(state, key) {
  const periodIndex = Math.floor((key - 1) / Tasks.KINDS.length);
  const period = Tasks.PERIODS[periodIndex];
  const index = (key - 1) % Tasks.KINDS.length;
  const task = state[period]?.tasks?.[index];
  return task ? { period, index, task } : null;
}

function rewardLine(period, task) {
  const { tokens, coins } = Tasks.rewardOf(period, task);
  const parts = Tasks.KINDS.map((kind, i) => `${fmt(tokens[i][1])} ${TOKEN_NAMES[kind]}`);
  return `${parts.join(", ")} tokens, ${short(coins)} coins`;
}

function panelOf(period, task) {
  return {
    title: task.name,
    info: task.done ? "Done" : `${fmt(task.progress)} / ${fmt(task.amount)}`,
    description: `<col=b8ab94>${period === "daily" ? "Daily" : "Weekly"} ${task.kind} task.</col> ${task.done ? "Complete: rewards paid." : "Rewards are paid the moment it's done."}<br>`
      + `<col=b8ab94>Rewards:</col> ${rewardLine(period, task)}`,
    favourite: "Reroll",
    rank: task.done ? "Done" : `${Math.floor((task.progress / task.amount) * 100)}%`,
    hit: "",
  };
}

function rows(player) {
  const state = Tasks.board(player);
  return Tasks.PERIODS.flatMap((period, periodIndex) => state[period].tasks.map((task, index) => ({
    id: keyOf(periodIndex, index), name: task.name, icon: Tasks.DATA.tokens[task.kind],
    terms: `${period} ${task.kind}`, panel: panelOf(period, task), colors: task.done ? COLOR.maxed : COLOR.open,
  })));
}

function selectedTab(player) {
  const tab = Number(player.getAttribute(TAB_ATTRIBUTE));
  return Number.isInteger(tab) && tab >= 0 && tab < TABS.length ? tab : 0;
}

function titleLine(player) {
  const state = Tasks.board(player);
  const done = (period) => state[period].tasks.filter((task) => task.done).length;
  return `Task board  -  Daily: ${done("daily")} / 3 done  -  Weekly: ${done("weekly")} / 3 done`;
}

function send(player, activeTab = undefined) {
  WINDOW.sendRows(player, rows(player));
  const layout = { tabs: Tasks.PERIODS.map((_, periodIndex) => Tasks.KINDS.map((__, index) => keyOf(periodIndex, index))) };
  if (activeTab !== undefined) layout.active = activeTab;
  player.getPacketSender().sendString(JSON.stringify(layout), uid(COMPONENT.LAYOUT));
  player.getPacketSender().sendString(titleLine(player), uid(COMPONENT.POINTS));
}

function showIntro(player) {
  player.getPacketSender()
    .sendString("Task board", uid(COMPONENT.PANEL_TITLE))
    .sendString("", uid(COMPONENT.PANEL_RANK))
    .sendString(`Three daily and three weekly tasks: one skilling, one slayer, one bossing. Each pays its own tokens, some of the others and coins. Dailies reset at midnight, weeklies on Monday. Reroll an unfinished task for ${short(Tasks.DATA.rerollCost)} coins.`,
      uid(COMPONENT.PANEL_DESCRIPTION))
    .sendString("Reroll", uid(COMPONENT.ADD_LABEL))
    .sendString("Close", uid(COMPONENT.RESET_LABEL));
}

function open(player) {
  player.setInterfaceId(GROUP_ID);
  player.getPacketSender().sendSubInterface(WINDOW.MAIN_MODAL_UID, GROUP_ID, 0, {
    postScripts: [{ scriptId: 227, args: [uid(COMPONENT.FRAME), "Task board"] }],
  });
  selected.delete(player);
  send(player, selectedTab(player));
  showIntro(player);
}

function showPanel(player, key) {
  const found = taskAt(Tasks.board(player), key);
  if (!found) return;
  const panel = panelOf(found.period, found.task);
  player.getPacketSender()
    .sendString(panel.title, uid(COMPONENT.PANEL_TITLE))
    .sendString(panel.info, uid(COMPONENT.PANEL_RANK))
    .sendString(panel.description, uid(COMPONENT.PANEL_DESCRIPTION));
}

function clickRow({ player, slot }) {
  if (!isOpen(player)) return false;
  selected.set(player, slot);
  showPanel(player, slot);
  return true;
}

function clickTab({ player, buttonId }) {
  if (!isOpen(player)) return false;
  const tab = TAB_UIDS.indexOf(buttonId);
  if (tab >= 0) player.setAttribute(TAB_ATTRIBUTE, tab);
  return true;
}

function clickReroll({ player }) {
  if (!isOpen(player)) return false;
  const key = selected.get(player);
  const found = key ? taskAt(Tasks.board(player), key) : null;
  player.sendMessage(found ? Tasks.reroll(player, found.period, found.index) : "Pick a task first.");
  send(player);
  if (key) showPanel(player, key);
  return true;
}

function clickClose({ player }) {
  if (isOpen(player)) player.getPacketSender().closeInterface(GROUP_ID);
  return true;
}

function openCommand({ player }) {
  open(player);
  return true;
}

function attach(pluginApi) {
  core = pluginApi.core;
  pluginApi.registerCustomInterface(WINDOW.definition);
  pluginApi.persistAttribute(TAB_ATTRIBUTE, 0);
  pluginApi.registerCommand("tasks", openCommand, undefined, "Open the task board");
  pluginApi.onCustomEvent("task-board:open", openCommand);
  pluginApi.onInterfaceActionButton(TAB_UIDS, clickTab);
  pluginApi.onInterfaceActionButton(ROW_UIDS, clickRow);
  pluginApi.onInterfaceActionButton([uid(COMPONENT.ADD_BUTTON)], clickReroll);
  pluginApi.onInterfaceActionButton([uid(COMPONENT.RESET_BUTTON)], clickClose);
}

module.exports = { attach, rows, GROUP_ID };
