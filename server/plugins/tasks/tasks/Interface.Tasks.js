/**
 * The Tasks window: the cache's Leagues task list (league_tasks, 657) with our own list, on the
 * Idle World's normal character. The ids and the open/close flow are the Leagues mode's
 * (plugins/modes/data/league-task-list.json, leaguetasks/Interface.LeagueTasks.js); what differs:
 * - The list goes to the client as its own override set ("tasks" sender for the enums, the
 *   shared dbRowOverrides for the rows), sent each time the window opens: the task enum (position
 *   -> row), the tier points enum (Easy..Master, then the six combat achievement tiers as list
 *   tiers 6-11 at 5-30 points), the tier icon enum (those six reuse the five tier icons) and the
 *   Type names (enums 3411 and 3413: Skills, Quests, Bosses, Combat, Collection, General in place
 *   of the six Leagues types). Combat achievements show under the "All" tier only, since the
 *   tier dropdown keeps its five tiers.
 * - The list's scripts read the league from varbit 10032 (enum 2670 -> its struct), so the
 *   window sets it to a league with no pact filter while open and clears it on close; the points
 *   bar reads the points varps (2614, 2615), sent on open.
 * - A task's completion bit is its position in this list, from the saved task ids.
 * - The list's Leagues words (title, a row's reward, the bar's relic line) are replaced while it
 *   is open by scriptStringOverrides (data `listText`, `relicBar`), cleared again on close; the
 *   bar's line says the relic points Relics has left to spend ("relics:unspent").
 */
const Common = require("./Common.Tasks");
const Catalog = require("./Catalog.Tasks");
const Ledger = require("./Ledger.Tasks");
const LIST = require("../../modes/data/league-task-list.json");
const LEAGUES = require("../../modes/data/leagues.json");

/** if_setevents OP1. */
const FLAGS_OP1 = 1 << 1;
const BITS_PER_VARP = 32;
/** The league whose struct the list's scripts read while it is open: Raging Echoes (no pact tasks). */
const LIST_LEAGUE = 5;
/** Our rows' DB row ids start here (past every league's: 300000 + type x 10000). */
const ROW_BASE = 390000;
const ENUM_SENDER = "tasks";
const TYPE_NAMES_ENUM = 3411;
const TYPE_FILTER_ENUM = 3413;
const TIER_ICON_ENUM = 2674;
/** The cache's tier icons (enum 2674), Easy..Master. */
const TIER_ICONS = [2317, 2318, 2319, 2320, 3739];

const viewing = new WeakSet();
const searching = new WeakSet();
const uid = (group, child) => (group << 16) | child;

const VARPS = LIST.completionVarps.flatMap(([first, last]) => Array.from({ length: last - first + 1 }, (_, index) => first + index));

function enumRows(tasks) {
  const { listTiers, icons } = Common.DATA.combat;
  const tiers = [1, 2, 3, 4, 5, ...listTiers];
  const names = Common.DATA.categoryNames;
  return [
    { enumId: LIST.taskEnum, valueType: "J", defaultValue: -1, entries: tasks.map((_, index) => [index, ROW_BASE + index]) },
    { enumId: LIST.pointsEnum, valueType: "i", defaultValue: 0, entries: tiers.map((tier) => [tier, Common.pointsOfTier(tier)]) },
    { enumId: TIER_ICON_ENUM, valueType: "d", defaultValue: -1, entries: [
      ...TIER_ICONS.map((icon, index) => [index + 1, icon]),
      ...listTiers.map((tier, index) => [tier, TIER_ICONS[icons[index] - 1]]),
    ] },
    { enumId: TYPE_NAMES_ENUM, valueType: "s", defaultValue: "", entries: Object.entries(names).map(([key, name]) => [Number(key), name]) },
    { enumId: TYPE_FILTER_ENUM, valueType: "s", defaultValue: "", entries: [[-1, "Type"], [0, "All"], ...Object.entries(names).map(([key, name]) => [Number(key), name])] },
  ];
}

function dbRows(tasks) {
  const { table, columns } = LIST;
  return tasks.map((task, index) => ({
    rowId: ROW_BASE + index,
    tableId: table,
    columns: {
      [columns.name]: [task.name],
      // The list's script adds the full stop itself.
      [columns.description]: [String(task.description ?? "").replace(/\.+$/, "")],
      [columns.difficulty]: [task.tier],
      [columns.inCurrentLeague]: [1],
      [columns.category]: [task.category],
      [columns.area]: [0],
    },
  }));
}

/** The bar's relic line: the points Relics has left to spend, or how to earn some. */
function relicMessage(player) {
  const request = Common.ask("relics:unspent", { player, points: 0 });
  const points = Math.max(0, Math.floor(Number(request.points) || 0));
  if (points === 1) return Common.DATA.relicMessageOne;
  return points > 0 ? Common.DATA.relicMessage.replace("{points}", Common.fmt(points)) : Common.DATA.relicNone;
}

/** The list's Leagues words, replaced for ours while it is open. */
function textRows(player) {
  const { listText, relicBar } = Common.DATA;
  return [
    ...listText.map(({ scriptId, from, to }) => ({ scriptId, from, to })),
    { scriptId: relicBar.scriptId, from: relicBar.from, to: relicMessage(player) },
  ];
}

function sendText(player, rows) {
  player.getPacketSender().sendContentData(ENUM_SENDER, [{ key: "scriptStringOverrides", rows }]);
}

function sendContent(player, tasks) {
  const sender = player.getPacketSender();
  sender.sendContentData(ENUM_SENDER, [{ key: "enumOverrides", rows: enumRows(tasks) }, { key: "scriptStringOverrides", rows: textRows(player) }]);
  sender.sendContentData("server", [{ key: "dbRowOverrides", rows: dbRows(tasks) }]);
}

/** The completion varps for the saved task ids, by list position. */
function bitsOf(player, tasks) {
  const done = Ledger.completed(player);
  const values = new Array(VARPS.length).fill(0);
  tasks.forEach((task, index) => {
    if (!done.has(task.id)) return;
    const slot = Math.floor(index / BITS_PER_VARP);
    if (slot < values.length) values[slot] |= 1 << (index % BITS_PER_VARP);
  });
  return values;
}

function sendState(player, tasks) {
  const sender = player.getPacketSender();
  const points = Ledger.points(player);
  bitsOf(player, tasks).forEach((value, slot) => sender.sendConfig(VARPS[slot], value));
  sender.sendVarbit(LEAGUES.varbits.totalTasks, Ledger.completed(player).size);
  sender.sendConfig(LEAGUES.varps.pointsCompleted, points);
  sender.sendConfig(LEAGUES.varps.pointsClaimed, points);
  sender.sendConfig(LEAGUES.varps.pointsPrevious, 0);
}

function filtersOf(player) {
  const value = player.getAttribute(Common.FILTERS_ATTRIBUTE);
  return value && typeof value === "object" && !Array.isArray(value) ? value : {};
}

function open({ player }) {
  if (!Common.isRealPlayer(player)) return true;
  Ledger.check(player);
  const tasks = Catalog.tasks(player);
  const { group, floater, overlay, rows, menuFrame, menuFrameSlots } = LIST.interface;
  const sender = player.getPacketSender();
  sendContent(player, tasks);
  sender.sendVarbit(LEAGUES.varbits.type, LIST_LEAGUE);
  sendState(player, tasks);
  const saved = filtersOf(player);
  for (const [key, filter] of Object.entries(LIST.filters)) sender.sendVarbit(filter.varbit, key === "mastery" || key === "area" ? 0 : Number(saved[key]) || 0);
  sender.sendInterfaceRemoval();
  sender.sendSubInterface(uid(floater[0], floater[1]), group, overlay);
  for (const filter of Object.values(LIST.filters)) sender.sendInterfaceFlagsRange(uid(group, filter.component), filter.slots[0], filter.slots[1], FLAGS_OP1);
  sender.sendInterfaceFlagsRange(uid(group, rows), 0, tasks.length, FLAGS_OP1);
  sender.sendInterfaceFlagsRange(uid(group, menuFrame), menuFrameSlots[0], menuFrameSlots[1], FLAGS_OP1);
  sender.sendInterfaceScript(LIST.interface.scripts.taskWipe, []);
  viewing.add(player);
  searching.delete(player);
  return true;
}

function filterClick(key) {
  return ({ player, slot }) => {
    if (!viewing.has(player)) return false;
    const filter = LIST.filters[key];
    const index = Number(slot);
    if (!Number.isInteger(index) || index < filter.slots[0] || index > filter.slots[1]) return true;
    const value = index - 1;
    player.setAttribute(Common.FILTERS_ATTRIBUTE, { ...filtersOf(player), [key]: value });
    player.getPacketSender().sendVarbit(filter.varbit, value);
    return true;
  };
}

function rowClick({ player }) {
  return viewing.has(player);
}

function searchClick({ player }) {
  if (!viewing.has(player)) return false;
  const { search, scripts } = LIST.interface;
  const sender = player.getPacketSender();
  sender.sendVarbit(search.searchingVarbit, 1);
  sender.sendVarbit(search.keyboardVarbit, 1);
  sender.sendInterfaceScript(scripts.stopInput, []);
  searching.add(player);
  return true;
}

function close({ player }) {
  if (!viewing.has(player)) return false;
  viewing.delete(player);
  const { group, search, scripts } = LIST.interface;
  const sender = player.getPacketSender();
  const wasSearching = searching.delete(player);
  if (wasSearching) {
    sender.sendVarbit(search.searchingVarbit, 0);
    sender.sendVarbit(search.keyboardVarbit, 0);
  }
  sender.closeInterface(group);
  if (wasSearching) sender.sendInterfaceScript(scripts.restoreInput, []);
  sender.sendInterfaceScript(scripts.close, []);
  sender.sendVarbit(LEAGUES.varbits.type, 0);
  sendText(player, []);
  return true;
}

/** A task paid while the list is open shows its tick at once. */
function pointsChanged({ player }) {
  if (!viewing.has(player)) return;
  sendText(player, textRows(player));
  sendState(player, Catalog.tasks(player));
}

/** The list is an overlay: a window opened in the main modal over it (::menu, ::relics) closes it. */
const MAIN_MODAL_UID = uid(161, 16);
function otherOpened({ player, groupId, targetUid }) {
  if (player && viewing.has(player) && targetUid === MAIN_MODAL_UID && groupId !== LIST.interface.group) close({ player });
}

function logout({ player }) {
  viewing.delete(player);
  searching.delete(player);
}

function attach(api) {
  const { group, rows, close: closeChild, search } = LIST.interface;
  api.persistAttribute(Common.FILTERS_ATTRIBUTE, {});
  api.registerCommand("tasks", open, undefined, "Open your tasks");
  api.onCustomEvent("tasks:open", open);
  for (const key of Object.keys(LIST.filters)) api.onInterfaceActionButton(uid(group, LIST.filters[key].component), filterClick(key));
  api.onInterfaceActionButton(uid(group, rows), rowClick);
  api.onInterfaceActionButton(uid(group, search.component), searchClick);
  api.onInterfaceActionButton(uid(group, closeChild), close);
  api.onCustomEvent("tasks:points-changed", pointsChanged);
  api.onCustomEvent("interface:opened", otherOpened);
  api.onPlayerLogout?.(logout);
}

module.exports = { attach, open, close, enumRows, dbRows, bitsOf, textRows, relicMessage, ROW_BASE };
