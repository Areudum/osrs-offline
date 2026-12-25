/**
 * The points ledger: every task pays its points once, the first time it is done, and Hard, Elite
 * and Master tasks also pay their rewards (data/tasks.json `rewards`). Each new collection log slot
 * pays by its rarity (data/collection-rates.json, generated). Points go into `tasks:points-earned`;
 * Relics spends them and keeps its own count.
 *
 * Tasks are checked from saved state (levels, quests, boss log counts, trials, combat achievements,
 * the log), so it never matters which system finished first: the game's events only say when to
 * look again, and every login looks at everything. The first login with Tasks credits whatever was
 * done before in one message (points only: the old systems already paid their rewards).
 *
 *   hear "tasks:completed" { player, task, points }   a task paid (task is its id)
 *   ask  "tasks:points-earned" { player } -> points (and value): relic points earned so far
 *   ask  "tasks:hard-trial-wins" { player } -> wins (and value): bosses won on a Hard or Master trial
 *   ask  "tasks:status" { player } -> completed (ids), points, total (tasks in the list)
 *   tell "tasks:grant-points" { player, points } -> added: relic points from a reward outside the
 *        list (the Idle World's weekly bounty chests); Relics hears "tasks:points-changed"
 */
const Common = require("./Common.Tasks");
const Catalog = require("./Catalog.Tasks");
const RATES = require("../data/collection-rates.json").items;
const { celebrate } = require("../../interface/celebrate");

const { DATA } = Common;
/** More tasks than this at once share one message. */
const SUMMARY_AFTER = 4;
/** Every group a full check looks at. */
const ALL_GROUPS = ["skills", "quests", "bosses", "combat", "collection", "general", "trading"];

const pending = new Map(); // player -> Set of groups to check

function completed(player) {
  const saved = player.getAttribute(Common.COMPLETED_ATTRIBUTE);
  return new Set(Array.isArray(saved) ? saved : []);
}

/** The saved points: a number of 0 or more, anything else (a list, a word, Infinity) is 0. */
function points(player) {
  const saved = player.getAttribute(Common.POINTS_ATTRIBUTE);
  const number = typeof saved === "number" || (typeof saved === "string" && /^\s*\d+\s*$/.test(saved)) ? Math.floor(Number(saved)) : 0;
  return Number.isFinite(number) && number > 0 ? number : 0;
}

function clogPaid(player) {
  const saved = player.getAttribute(Common.CLOG_PAID_ATTRIBUTE);
  return new Set(Array.isArray(saved) ? saved.map(Number) : []);
}

/** What a slot pays: its rarity's points, 0 for an item the log doesn't hold. */
const slotPoints = (itemId) => RATES[itemId]?.[0] ?? DATA.collection.custom[itemId] ?? 0;

/** What a task pays besides points: its tier's items. */
const rewardsOf = (task) => (task.tier >= 1 && task.tier <= 5 ? DATA.rewards[task.tier] ?? [] : []);

function addPoints(player, amount) {
  player.setAttribute(Common.POINTS_ATTRIBUTE, points(player) + amount);
}

/** "tasks:grant-points" { player, points } -> added. */
function grantPoints(request) {
  const amount = Math.floor(Number(request?.points) || 0);
  if (!Common.isRealPlayer(request?.player) || amount <= 0) return;
  addPoints(request.player, amount);
  request.added = amount;
  Common.api.emitCustomEvent("tasks:points-changed", { player: request.player, points: points(request.player) });
}

/**
 * Pays every task in `ids` not yet paid. `silent` (the first login): points only, no messages
 * per task and no rewards. Returns the tasks paid.
 */
function pay(player, ids, { silent = false } = {}) {
  const done = completed(player);
  const paid = [];
  for (const id of ids) {
    if (done.has(id)) continue;
    const task = Catalog.byId(id, player);
    if (!task) continue;
    done.add(id);
    paid.push(task);
  }
  if (!paid.length) return paid;
  player.setAttribute(Common.COMPLETED_ATTRIBUTE, [...done]);
  addPoints(player, paid.reduce((sum, task) => sum + task.points, 0));
  for (const task of paid) {
    if (!silent) for (const [itemId, amount] of rewardsOf(task)) Common.give(player, itemId, amount);
    Common.api.emitCustomEvent("tasks:completed", { player, task: task.id, points: task.points });
  }
  if (!silent) announce(player, paid);
  return paid;
}

function tierLabel(task) {
  return task.tier <= 5 ? Common.tierName(task.tier) : "Combat";
}

function announce(player, paid) {
  const total = paid.reduce((sum, task) => sum + task.points, 0);
  if (paid.length <= SUMMARY_AFTER) {
    for (const task of paid) {
      const reward = rewardsOf(task).length ? " Reward sent to you." : "";
      player.sendMessage(`<col=a35400>Task complete (${tierLabel(task)}): ${task.name}. +${task.points} relic points.${reward}</col>`);
    }
  } else {
    const rewards = paid.filter((task) => rewardsOf(task).length).length;
    player.sendMessage(`<col=a35400>${paid.length} tasks complete: +${Common.fmt(total)} relic points.${rewards ? ` ${rewards === 1 ? "1 reward" : `${rewards} rewards`} sent to you.` : ""}</col>`);
  }
  celebrate(Common.api, player, paid.length === 1
    ? { title: "Task complete!", text: `${paid[0].name}<br>+${paid[0].points} relic points` }
    : { title: `${paid.length} tasks complete!`, text: `+${Common.fmt(total)} relic points` });
  Common.api.emitCustomEvent("tasks:points-changed", { player, points: points(player) });
}

/** Pays a collection log slot once by its rarity; returns the points (0 when paid before). */
function paySlot(player, itemId, { silent = false } = {}) {
  const id = Number(itemId);
  const amount = slotPoints(id);
  if (!(amount > 0)) return 0;
  const paid = clogPaid(player);
  if (paid.has(id)) return 0;
  paid.add(id);
  player.setAttribute(Common.CLOG_PAID_ATTRIBUTE, [...paid]);
  addPoints(player, amount);
  if (!silent) {
    player.sendMessage(`<col=a35400>New collection log slot: +${amount} relic point${amount === 1 ? "" : "s"}.</col>`);
    Common.api.emitCustomEvent("tasks:points-changed", { player, points: points(player) });
  }
  return amount;
}

/** Every logged slot the player holds (the log's own saved items). */
function heldSlots(player) {
  const items = player.getAttribute("clog.items") ?? {};
  return Object.entries(items).filter(([id, amount]) => Number(amount) > 0 && slotPoints(id) > 0).map(([id]) => Number(id));
}

/** Checks the groups now (all of them when none given) and pays what is newly done. */
function check(player, groups = null) {
  if (!Common.isRealPlayer(player) || player.getAttribute(Common.STARTED_ATTRIBUTE) !== true) return [];
  return pay(player, Catalog.satisfied(player, groups));
}

/** Checks after the current event's other handlers (they may be what counts the progress). */
function later(player, groups) {
  if (!Common.isRealPlayer(player)) return;
  const queued = pending.get(player);
  if (queued) {
    for (const group of groups) queued.add(group);
    return;
  }
  pending.set(player, new Set(groups));
  queueMicrotask(() => {
    const wanted = pending.get(player);
    pending.delete(player);
    if (wanted && player.isRegistered?.() !== false) check(player, [...wanted]);
  });
}

/**
 * The first login with Tasks: everything already done is credited at once, points only, in one
 * message. Later logins check everything and pay what is new.
 */
function start(player) {
  if (!Common.isRealPlayer(player)) return null;
  if (player.getAttribute(Common.STARTED_ATTRIBUTE) === true) {
    for (const itemId of heldSlots(player)) paySlot(player, itemId);
    check(player);
    return null;
  }
  const tasks = pay(player, Catalog.satisfied(player), { silent: true });
  let slots = 0;
  let slotPointsTotal = 0;
  for (const itemId of heldSlots(player)) {
    const amount = paySlot(player, itemId, { silent: true });
    if (amount > 0) { slots++; slotPointsTotal += amount; }
  }
  player.setAttribute(Common.STARTED_ATTRIBUTE, true);
  const total = tasks.reduce((sum, task) => sum + task.points, 0) + slotPointsTotal;
  player.sendMessage(`<col=a35400>Tasks are here: ${tasks.length} tasks you had already done and ${slots} collection log slots are credited, `
    + `+${Common.fmt(total)} relic points. Open Tasks in the hub menu to see them all.</col>`);
  Common.api.emitCustomEvent("tasks:points-changed", { player, points: points(player) });
  return { tasks: tasks.length, slots, points: total };
}

// ---------------------------------------------------------------- events

function login({ player }) {
  start(player);
}

function slotFilled({ player, itemId }) {
  if (!Common.isRealPlayer(player) || player.getAttribute(Common.STARTED_ATTRIBUTE) !== true) return;
  paySlot(player, itemId);
  later(player, ["collection", "general"]);
}

/** "bosstrial:won" { player, boss, difficulty }: kept as the best difficulty won, then checked. */
function trialWon({ player, boss, difficulty }) {
  if (!Common.isRealPlayer(player) || !boss) return;
  const rank = Catalog.TRIAL_ORDER.indexOf(String(difficulty ?? "normal"));
  if (rank < 0) return;
  const saved = { ...(player.getAttribute(Common.TRIALS_ATTRIBUTE) ?? {}) };
  if (Catalog.TRIAL_ORDER.indexOf(saved[boss]) >= rank) return later(player, ["bosses"]);
  saved[boss] = Catalog.TRIAL_ORDER[rank];
  player.setAttribute(Common.TRIALS_ATTRIBUTE, saved);
  later(player, ["bosses"]);
}

/** "sacrifice:rank" { player, rank }: the highest rank reached. */
function sacrificeRank({ player, rank }) {
  if (!Common.isRealPlayer(player)) return;
  const value = Math.floor(Number(rank) || 0);
  if (value > (Number(player.getAttribute(Common.SACRIFICE_ATTRIBUTE)) || 0)) player.setAttribute(Common.SACRIFICE_ATTRIBUTE, value);
  later(player, ["general"]);
}

const onGroups = (groups) => (event) => later(event?.player ?? event?.killer, groups);

function pointsQuery(request) {
  if (!request?.player) return;
  request.points = points(request.player);
  request.value = request.points;
}

function hardTrialsQuery(request) {
  if (!request?.player) return;
  request.wins = Catalog.hardTrialWins(request.player);
  request.value = request.wins;
}

function statusQuery(request) {
  if (!request?.player) return;
  request.completed = [...completed(request.player)];
  request.points = points(request.player);
  request.total = Catalog.tasks(request.player).length;
}

function attach(api) {
  api.persistAttribute(Common.COMPLETED_ATTRIBUTE, []);
  api.persistAttribute(Common.POINTS_ATTRIBUTE, 0);
  api.persistAttribute(Common.CLOG_PAID_ATTRIBUTE, []);
  api.persistAttribute(Common.TRIALS_ATTRIBUTE, {});
  api.persistAttribute(Common.SACRIFICE_ATTRIBUTE, 0);
  api.persistAttribute(Common.STARTED_ATTRIBUTE, false);
  api.onPlayerLogin(login);
  api.onPlayerLevelUp?.(onGroups(["skills", "general"]));
  api.onCustomEvent("quest:completed", onGroups(["quests"]));
  api.onCustomEvent("combat-achievements:kill-added", onGroups(["bosses", "general"]));
  api.onCustomEvent("combat-achievements:completed", onGroups(["combat"]));
  api.onCustomEvent("collection-log:slot-filled", slotFilled);
  api.onCustomEvent("bosstrial:won", trialWon);
  api.onCustomEvent("sacrifice:rank", sacrificeRank);
  api.onNpcDeath(onGroups(["general"]));
  api.onCustomEvent("slayer:task-completed", onGroups(["general"]));
  api.onCustomEvent("treasure-trails:roll-casket", onGroups(["general"]));
  api.onCustomEvent("loot-chest:opened", onGroups(["general"]));
  api.onCustomEvent("chest:opened", onGroups(["general"]));
  api.onCustomEvent("idle:paid-out", onGroups(ALL_GROUPS));
  api.onCustomEvent("trading:progress", onGroups(["trading"]));
  api.onCustomEvent("agility:lap", onGroups(["general"]));
  api.onCustomEvent("tasks:points-earned", pointsQuery);
  api.onCustomEvent("tasks:grant-points", grantPoints);
  api.onCustomEvent("tasks:hard-trial-wins", hardTrialsQuery);
  api.onCustomEvent("tasks:status", statusQuery);
}

module.exports = { attach, check, start, pay, paySlot, completed, points, clogPaid, slotPoints, rewardsOf, heldSlots };
