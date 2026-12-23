/**
 * The side journal's diary tab, made ours (custom, not OSRS):
 * - Every Achievement Diary is complete for every character: on first login all tasks are done,
 *   every tier is claimed and the elite reward (cloak, armour, blessing...) goes to the bank, so
 *   all diary benefits apply without doing a diary.
 * - The diary tab then lists this server's own progress instead: the achievement tiers, the task
 *   board, collection log rewards and boss mastery, green when done, yellow when started, red
 *   not yet, each opening its window (at that tab) when clicked. It refreshes while you play.
 */
const { FLAG_OP1, TYPE_TEXT, createWidgetGroup } = require("../interface/widgetGroup");
const Diaries = require("../achievements/diaries/Data.AchievementDiaries");
const Progress = require("../achievements/diaries/Progress.AchievementDiaries");
const Goals = require("./Goals.JournalProgress");
const IdleWorld = require("../idleworld/IdleWorld");
const { COLOR: LOOK } = require("../interface/designKit");

const DIARY_GROUP_ID = 259;
const GROUP_ID = 30052;
const DONE_ATTRIBUTE = "journal-progress:diaries-done";
const COLOR = { done: "4ce04c", started: "ffff00", none: "ff3030" };
const uid = (component) => (GROUP_ID << 16) | component;

let api;
let core;

// ---------------------------------------------------------------- diaries done

/** All tasks done, all tiers claimed, the elite item banked. Once per character (not in the Idle World). */
function completeDiaries(player) {
  // The Idle World starts from scratch: diaries are earned there.
  if (IdleWorld.active()) return;
  if (player.getAttribute(DONE_ATTRIBUTE) === true || player.isPlayerBot?.() === true) return;
  const tasks = { ...(player.getAttribute(Progress.TASKS_ATTRIBUTE) ?? {}) };
  const rewards = { ...(player.getAttribute(Progress.REWARDS_ATTRIBUTE) ?? {}) };
  const banked = [];
  for (const diary of Diaries.DIARIES) {
    tasks[diary.key] = Diaries.TIERS.flatMap((tier) => diary.tiers[tier].tasks.map((task) => task.key));
    const claimed = new Set(rewards[diary.key] ?? []);
    if (!claimed.has("elite")) {
      const item = diary.tiers.elite.rewardItems[0];
      if (Number.isInteger(item)) {
        player.getBank(core.Bank.getTabForItem(player, item)).add(new core.Item(item, 1), true);
        banked.push(item);
      }
    }
    rewards[diary.key] = [...Diaries.TIERS];
  }
  player.setAttribute(Progress.TASKS_ATTRIBUTE, tasks);
  player.setAttribute(Progress.REWARDS_ATTRIBUTE, rewards);
  player.setAttribute(DONE_ATTRIBUTE, true);
  for (const diary of Diaries.DIARIES) Progress.sendDiary(player, diary);
  if (banked.length) player.sendMessage(`<col=ff981f>Every Achievement Diary is complete: their benefits are yours, and ${banked.length} diary rewards are in your bank.</col>`);
}

// ---------------------------------------------------------------- the panel

const { TYPE_RECTANGLE } = require("../interface/widgetGroup");
const BARS = 12; // 7 achievement tiers, 2 task periods, collection log, boss mastery, feats
const PER_LINE = 32;
const SQUARE = 4; // px, plus a 1px gap
const MAX_SQUARES = PER_LINE * 2;
const WIDTH = PER_LINE * (SQUARE + 1);
const GOALS = 8; // "Next up" rows (Goals.JournalProgress.js has eight sources)
const GOAL_ROW = 26;
const C = { ROOT: 0, TITLE: 1, VIEW: 2, SCROLL: 3, HEAD_START: 10, LABEL_START: 20, HIT_START: 40, GOAL_TITLE_START: 60, GOAL_DETAIL_START: 70, GOAL_HIT_START: 80, SQUARE_START: 100 };
const HEADINGS = [["Achievements", 0], ["Tasks", 7], ["Collections", 9]]; // heading before bar index
const rgb15 = (rgb) => (((rgb >> 19) & 31) << 10) | (((rgb >> 11) & 31) << 5) | ((rgb >> 3) & 31);

/** Squares a bar has room for: one per achievement (two lines for big tiers), one line otherwise. */
function capacities() {
  const Tracker = require("../achievements/achievements/Tracker.Achievements");
  const tiers = Tracker.DATA.tiers.map((_, tier) => Tracker.ALL.filter((entry) => entry.tier === tier).length);
  return [...tiers.map((count) => Math.min(MAX_SQUARES, Math.max(1, count))), PER_LINE, PER_LINE, PER_LINE, PER_LINE, 36];
}

/** Each bar's top inside the scroll view, headings included. */
function layout() {
  const caps = capacities();
  const tops = [];
  const heads = [];
  heads.push(["Next up", 0]);
  let y = 17 + GOALS * GOAL_ROW + 4;
  for (let bar = 0; bar < BARS; bar++) {
    const heading = HEADINGS.find(([, at]) => at === bar);
    if (heading) {
      heads.push([heading[0], y]);
      y += 17;
    }
    tops.push(y);
    y += 15 + Math.ceil(caps[bar] / PER_LINE) * (SQUARE + 2) + 5;
  }
  return { tops, heads, caps, height: y };
}

function definition() {
  const { widgets, add } = createWidgetGroup(GROUP_ID);
  const root = add(C.ROOT, -1, { widthMode: 1, heightMode: 1, width: 190, height: 261 });
  add(C.TITLE, root, { type: TYPE_TEXT, rawX: 4, rawY: 2, rawWidth: 8, widthMode: 1, rawHeight: 20, height: 20, fontId: 496, textColor: LOOK.orange, textShadowed: true, xTextAlignment: 1, yTextAlignment: 1, text: "Progress" });
  const { tops, heads, caps, height } = layout();
  const view = add(C.VIEW, root, { rawX: 6, rawY: 24, rawWidth: 26, rawHeight: 28, widthMode: 1, heightMode: 1, width: 164, height: 233 });
  add(C.SCROLL, root, { rawX: 2, rawY: 24, xPositionMode: 2, rawWidth: 16, width: 16, rawHeight: 28, heightMode: 1, height: 233, noClickThrough: true });
  heads.forEach(([text, y], index) => add(C.HEAD_START + index, view, {
    type: TYPE_TEXT, rawX: 0, rawY: y, rawWidth: WIDTH, rawHeight: 16, width: WIDTH, height: 16, fontId: 495, textColor: LOOK.orange, textShadowed: true, yTextAlignment: 1, text,
  }));
  for (let goal = 0; goal < GOALS; goal++) {
    const y = 17 + goal * GOAL_ROW;
    add(C.GOAL_TITLE_START + goal, view, { type: TYPE_TEXT, rawX: 0, rawY: y, rawWidth: WIDTH, rawHeight: 13, width: WIDTH, height: 13, fontId: 494, textColor: LOOK.tabOnText, textShadowed: true, yTextAlignment: 1 });
    add(C.GOAL_DETAIL_START + goal, view, { type: TYPE_TEXT, rawX: 6, rawY: y + 12, rawWidth: WIDTH - 6, rawHeight: 12, width: WIDTH - 6, height: 12, fontId: 494, textColor: LOOK.muted, textShadowed: true, yTextAlignment: 1 });
    add(C.GOAL_HIT_START + goal, view, { type: TYPE_TEXT, rawX: 0, rawY: y, rawWidth: WIDTH, rawHeight: GOAL_ROW - 1, width: WIDTH, height: GOAL_ROW - 1, actions: ["Open"], flags: FLAG_OP1 });
  }
  tops.forEach((y, bar) => {
    add(C.LABEL_START + bar, view, { type: TYPE_TEXT, rawX: 0, rawY: y, rawWidth: WIDTH, rawHeight: 14, width: WIDTH, height: 14, fontId: 494, textColor: LOOK.tabOnText, textShadowed: true, yTextAlignment: 1 });
    for (let square = 0; square < caps[bar]; square++) {
      const x = (square % PER_LINE) * (SQUARE + 1);
      const top = y + 15 + Math.floor(square / PER_LINE) * (SQUARE + 2);
      add(C.SQUARE_START + bar * MAX_SQUARES + square, view, { type: TYPE_RECTANGLE, rawX: x, rawY: top, rawWidth: SQUARE, rawHeight: SQUARE + 1, width: SQUARE, height: SQUARE + 1, filled: true, color: LOOK.redBar });
    }
    const rowHeight = 15 + Math.ceil(caps[bar] / PER_LINE) * (SQUARE + 2);
    add(C.HIT_START + bar, view, { type: TYPE_TEXT, rawX: 0, rawY: y, rawWidth: WIDTH, rawHeight: rowHeight, width: WIDTH, height: rowHeight, actions: ["Open"], flags: FLAG_OP1 });
  });
  return { groupId: GROUP_ID, widgets, scroll: [{ viewComponent: C.VIEW, scrollbarComponent: C.SCROLL, contentHeight: height }] };
}

const ask = (event, request) => { api.emitCustomEvent(event, request); return request; };

/**
 * The bars: { label, done, started, total, action }. Started counts things with progress but not
 * finished (an achievement partly done, a task underway).
 */
function bars(player) {
  const list = [];
  const Tracker = require("../achievements/achievements/Tracker.Achievements");
  const finished = Tracker.done(player);
  const saved = player.getAttribute("achievements:counters") ?? { bosses: {} };
  saved.bosses ??= {};
  Tracker.DATA.tiers.forEach((name, tier) => {
    const all = Tracker.ALL.filter((entry) => entry.tier === tier);
    const done = all.filter((entry) => finished.has(entry.key)).length;
    const started = all.filter((entry) => !finished.has(entry.key) && Tracker.progress(player, entry, saved)[0] > 0).length;
    list.push({ label: name, done, started, total: all.length, action: () => open(player, "achievements:tab", tier, "achievements:open") });
  });
  const board = require("../taskboard/board/Tasks.TaskBoard").board(player);
  ["daily", "weekly"].forEach((period, tab) => {
    const tasks = board[period].tasks;
    list.push({
      label: period === "daily" ? "Daily tasks" : "Weekly tasks", total: tasks.length,
      done: tasks.filter((task) => task.done).length, started: tasks.filter((task) => !task.done && task.progress > 0).length,
      action: () => open(player, "task-board:tab", tab, "task-board:open"),
    });
  });
  const slots = ask("collection-log:slots", { player, category: null, count: 0 }).count;
  const total = ask("collection-log:total-slots", { total: 0 }).total || 1;
  list.push({ label: "Collection log", total, done: slots, started: 0, action: () => api.emitCustomEvent("clog-rewards:open", { player }) });
  const mastery = ask("boss-mastery:progress", { player, milestones: 0, total: 0 });
  list.push({ label: "Boss mastery", total: mastery.total || 1, done: mastery.milestones, started: 0, action: () => api.emitCustomEvent("boss-mastery:open", { player }) });
  const feats = ask("feats:summary", { player, done: 0, total: 0 });
  list.push({ label: "Feats", total: feats.total || 1, done: feats.done, started: 0, action: () => api.emitCustomEvent("feats:open", { player }) });
  return list;
}

/** The panel's row text, kept for tests and the old callers: [text, action]. */
function rows(player) {
  return bars(player).map((bar) => [`${bar.label}  ${bar.done}/${bar.total}`, bar.action]);
}

function open(player, attribute, tab, event) {
  player.setAttribute(attribute, tab);
  api.emitCustomEvent(event, { player });
}

const CAPS = capacities();
const mounted = new WeakMap(); // player -> { actions, sent, nextRefresh }

function render(player) {
  const panel = mounted.get(player);
  if (!panel) return;
  const sender = player.getPacketSender();
  const list = bars(player);
  panel.actions = list.map((bar) => bar.action);
  const goals = Goals.goals(player);
  panel.goals = goals.map((goal) => goal.action);
  for (let index = 0; index < GOALS; index++) {
    const goal = goals[index];
    const key = goal ? `${goal.title}|${goal.detail}` : "";
    if (panel.sentGoals[index] === key) continue;
    panel.sentGoals[index] = key;
    for (const start of [C.GOAL_TITLE_START, C.GOAL_DETAIL_START, C.GOAL_HIT_START]) sender.sendInterfaceDisplayState(uid(start + index), !goal);
    if (!goal) continue;
    const ready = /!$/.test(goal.title);
    sender.sendString(`<col=${ready ? "4ce04c" : "ff981f"}>${goal.title}</col>`, uid(C.GOAL_TITLE_START + index));
    sender.sendString(goal.detail, uid(C.GOAL_DETAIL_START + index));
  }
  list.forEach((bar, index) => {
    const colour = bar.done >= bar.total ? "4ce04c" : bar.done + bar.started > 0 ? "ffff00" : "ff3030";
    const label = `${bar.label}  ${bar.done}/${bar.total}`;
    const text = `<col=${colour}>${label}</col>`;
    const key = `${text}|${bar.done}|${bar.started}|${bar.total}`;
    if (panel.sent[index] === key) return;
    panel.sent[index] = key;
    sender.sendString(text, uid(C.LABEL_START + index));
    const count = Math.min(CAPS[index], Math.max(1, bar.total));
    const scale = count / Math.max(1, bar.total);
    const done = Math.round(bar.done * scale);
    const started = Math.min(count - done, bar.started > 0 ? Math.max(1, Math.round(bar.started * scale)) : 0);
    for (let square = 0; square < CAPS[index]; square++) {
      const component = uid(C.SQUARE_START + index * MAX_SQUARES + square);
      sender.sendInterfaceDisplayState(component, square >= count);
      if (square < count) sender.sendInterfaceColour(component, rgb15(square < done ? 0x3c9a3c : square < done + started ? 0xd8c020 : LOOK.redBar));
    }
  });
  panel.nextRefresh = Date.now() + 3000;
}

function resolveContent(request) {
  if (request.groupId === DIARY_GROUP_ID) request.groupId = GROUP_ID;
}

function journalMounted({ player, groupId }) {
  if (groupId !== GROUP_ID) {
    mounted.delete(player);
    return;
  }
  mounted.set(player, { actions: [], goals: [], sent: [], sentGoals: [], nextRefresh: 0 });
  render(player);
}

function click({ player, buttonId }) {
  const panel = mounted.get(player);
  if (!panel) return false;
  const component = buttonId & 0xffff;
  if (component >= C.GOAL_HIT_START && component < C.GOAL_HIT_START + GOALS) panel.goals[component - C.GOAL_HIT_START]?.();
  else panel.actions[component - C.HIT_START]?.();
  return true;
}

module.exports = {
  name: "JournalProgress",
  description: "Every Achievement Diary done for every character; the diary tab lists our achievements, tasks and collections instead.",
  _test: { completeDiaries, rows, bars, goals: (player) => Goals.goals(player) },
  register(pluginApi) {
    api = pluginApi;
    core = pluginApi.core;
    Goals.init(pluginApi);
    pluginApi.persistAttribute(DONE_ATTRIBUTE, false);
    pluginApi.registerCustomInterface(definition());
    pluginApi.onPlayerLogin(({ player }) => completeDiaries(player));
    pluginApi.onCustomEvent("side-journal:resolve-content", resolveContent);
    pluginApi.onCustomEvent("side-journal:mounted", journalMounted);
    pluginApi.onInterfaceActionButton([
      ...Array.from({ length: BARS }, (_, bar) => uid(C.HIT_START + bar)),
      ...Array.from({ length: GOALS }, (_, goal) => uid(C.GOAL_HIT_START + goal)),
    ], click);
    pluginApi.onPlayerProcess(({ player }) => {
      const panel = mounted.get(player);
      if (panel && Date.now() >= panel.nextRefresh) render(player);
    });
    pluginApi.onPlayerLogout(({ player }) => mounted.delete(player));
  },
};
