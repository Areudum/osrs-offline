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

const DIARY_GROUP_ID = 259;
const GROUP_ID = 30052;
const DONE_ATTRIBUTE = "journal-progress:diaries-done";
const COLOR = { done: "4ce04c", started: "ffff00", none: "ff3030" };
const uid = (component) => (GROUP_ID << 16) | component;

let api;
let core;

// ---------------------------------------------------------------- diaries done

/** All tasks done, all tiers claimed, the elite item banked. Once per character. */
function completeDiaries(player) {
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

const ROWS = 16;
function definition() {
  const { widgets, add } = createWidgetGroup(GROUP_ID);
  const root = add(0, -1, { widthMode: 1, heightMode: 1, width: 190, height: 261 });
  add(1, root, { type: TYPE_TEXT, rawX: 4, rawY: 2, rawWidth: 8, widthMode: 1, rawHeight: 22, height: 22, fontId: 496, textColor: 0xff981f, textShadowed: true, xTextAlignment: 1, yTextAlignment: 1, text: "Progress" });
  for (let row = 0; row < ROWS; row++) {
    add(10 + row, root, {
      type: TYPE_TEXT, rawX: 8, rawY: 26 + row * 14, rawWidth: 16, widthMode: 1, rawHeight: 14, height: 14,
      fontId: 494, textColor: 0xff981f, textShadowed: true, yTextAlignment: 1, actions: ["Open"], flags: FLAG_OP1,
    });
  }
  return { groupId: GROUP_ID, widgets };
}

const ask = (event, request) => { api.emitCustomEvent(event, request); return request; };
const colour = (have, need) => (have >= need ? COLOR.done : have > 0 ? COLOR.started : COLOR.none);

/** The rows: [text, action], headings with a null action. */
function rows(player) {
  const list = [["<col=ff981f>Achievements</col>", null]];
  const Tracker = require("../achievements/achievements/Tracker.Achievements");
  const finished = Tracker.done(player);
  Tracker.DATA.tiers.forEach((name, tier) => {
    const all = Tracker.ALL.filter((entry) => entry.tier === tier);
    const have = all.filter((entry) => finished.has(entry.key)).length;
    list.push([`<col=${colour(have, all.length)}>${name}  ${have}/${all.length}</col>`, () => open(player, "achievements:tab", tier, "achievements:open")]);
  });
  list.push(["<col=ff981f>Tasks</col>", null]);
  const board = require("../taskboard/board/Tasks.TaskBoard").board(player);
  ["daily", "weekly"].forEach((period, tab) => {
    const have = board[period].tasks.filter((task) => task.done).length;
    list.push([`<col=${colour(have, 3)}>${period === "daily" ? "Daily" : "Weekly"} tasks  ${have}/3</col>`, () => open(player, "task-board:tab", tab, "task-board:open")]);
  });
  list.push(["<col=ff981f>Collections</col>", null]);
  const slots = ask("collection-log:slots", { player, category: null, count: 0 }).count;
  const total = ask("collection-log:total-slots", { total: 0 }).total;
  list.push([`<col=${colour(slots, total)}>Collection log  ${slots}/${total}</col>`, () => api.emitCustomEvent("clog-rewards:open", { player })]);
  list.push([`<col=${COLOR.started}>Boss mastery</col>`, () => api.emitCustomEvent("boss-mastery:open", { player })]);
  return list;
}

function open(player, attribute, tab, event) {
  player.setAttribute(attribute, tab);
  api.emitCustomEvent(event, { player });
}

const mounted = new WeakMap(); // player -> { actions, text, nextRefresh }

function render(player) {
  const panel = mounted.get(player);
  if (!panel) return;
  const list = rows(player).slice(0, ROWS);
  panel.actions = list.map(([, action]) => action);
  const sender = player.getPacketSender();
  for (let row = 0; row < ROWS; row++) {
    const text = list[row]?.[0] ?? "";
    if (panel.text[row] !== text) sender.sendString(text, uid(10 + row));
    panel.text[row] = text;
  }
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
  mounted.set(player, { actions: [], text: [], nextRefresh: 0 });
  render(player);
}

function click({ player, buttonId }) {
  const panel = mounted.get(player);
  if (!panel) return false;
  panel.actions[(buttonId & 0xffff) - 10]?.();
  return true;
}

module.exports = {
  name: "JournalProgress",
  description: "Every Achievement Diary done for every character; the diary tab lists our achievements, tasks and collections instead.",
  _test: { completeDiaries, rows },
  register(pluginApi) {
    api = pluginApi;
    core = pluginApi.core;
    pluginApi.persistAttribute(DONE_ATTRIBUTE, false);
    pluginApi.registerCustomInterface(definition());
    pluginApi.onPlayerLogin(({ player }) => completeDiaries(player));
    pluginApi.onCustomEvent("side-journal:resolve-content", resolveContent);
    pluginApi.onCustomEvent("side-journal:mounted", journalMounted);
    pluginApi.onInterfaceActionButton(Array.from({ length: ROWS }, (_, row) => uid(10 + row)), click);
    pluginApi.onPlayerProcess(({ player }) => {
      const panel = mounted.get(player);
      if (panel && Date.now() >= panel.nextRefresh) render(player);
    });
    pluginApi.onPlayerLogout(({ player }) => mounted.delete(player));
  },
};
