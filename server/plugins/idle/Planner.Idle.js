/**
 * The idle planner (Idle World): saved activities and a queue that runs while you're away.
 *
 * - An activity is a measured run of real play (Idle.plugin.js's session): what you gained and
 *   used per hour, its kills and Slayer kills. Playing it is "watching"; sending it idle replays
 *   those exact rates, so both give the same per hour.
 * - The queue runs top to bottom from the moment you leave. Each step ends at the first of its stop
 *   rule (a time, a number of kills, the Slayer task done), its supplies running out, or the bank
 *   having no room; then the next starts. A step still running when you come back keeps the rest
 *   of its time or kills and carries on next time you leave.
 * - With nothing queued, leaving keeps your current activity going until its supplies run out.
 *
 * Window: plugins/interface/progressWindow.js, tabs Plan and Activities. Opened with ::plan, the
 * hub menu's "Idle planner" panel, or "idle:planner".
 */
const { createProgressWindow } = require("../interface/progressWindow");

const GROUP_ID = 30075;
const PLAN_ATTRIBUTE = "idle:plan"; // { activities: [{ id, name, task, savedAt }], queue: [{ activityId, stop }] }
const MAX_ACTIVITIES = 8;
const MAX_QUEUE = 6;
const HOUR = 3_600_000;
const MINUTE = 60_000;
const STOPS = {
  time: (minutes) => ({ type: "time", minutes }),
  kills: (count) => ({ type: "kills", count }),
  task: () => ({ type: "task" }),
  supplies: () => ({ type: "supplies" }),
};

let deps; // { api, core, hours, itemName, totals, currentTask, capHours }

function plan(player) {
  const stored = player.getAttribute(PLAN_ATTRIBUTE);
  const value = stored && typeof stored === "object" ? stored : {};
  value.activities = Array.isArray(value.activities) ? value.activities : [];
  value.queue = Array.isArray(value.queue) ? value.queue.filter((step) => value.activities.some((a) => a.id === step.activityId)) : [];
  return value;
}
const savePlan = (player, value) => player.setAttribute(PLAN_ATTRIBUTE, { activities: value.activities, queue: value.queue });
const fmt = (value) => Math.floor(Number(value) || 0).toLocaleString("en-US");

/** Per-hour figures of a measured run. */
function rates(task) {
  const perHour = HOUR / Math.max(1, task.span);
  const xp = Object.values(task.xp ?? {}).reduce((sum, value) => sum + value, 0) * perHour;
  const items = Object.entries(task.items ?? {}).map(([id, delta]) => [Number(id), delta * perHour]);
  return {
    xp, kills: (Number(task.kills) || 0) * perHour, taskKills: (Number(task.taskKills) || 0) * perHour,
    inputs: items.filter(([, d]) => d < 0).map(([id, d]) => [id, -d]),
    outputs: items.filter(([, d]) => d > 0),
  };
}

function stopLabel(stop) {
  if (!stop || stop.type === "supplies") return "until supplies run out";
  if (stop.type === "time") return `for ${deps.hours(stop.minutes * MINUTE)}`;
  if (stop.type === "kills") return `for ${fmt(stop.count)} kills`;
  if (stop.type === "task") return "until the Slayer task is done";
  return "";
}

/** How long a step would run (ms), from your current bank, capped at the idle cap. */
function estimate(player, task, stop) {
  const r = rates(task);
  const have = deps.totals(player);
  let ms = deps.capHours() * HOUR;
  for (const [id, perHour] of r.inputs) if (perHour > 0) ms = Math.min(ms, ((have.get(id) ?? 0) / perHour) * HOUR);
  if (stop?.type === "time") ms = Math.min(ms, stop.minutes * MINUTE);
  if (stop?.type === "kills" && r.kills > 0) ms = Math.min(ms, (stop.count / r.kills) * HOUR);
  if (stop?.type === "task" && r.taskKills > 0) {
    const current = { player, task: null };
    deps.api.emitCustomEvent("slayer:current-task", current);
    if (current.task?.count > 0) ms = Math.min(ms, (current.task.count / r.taskKills) * HOUR);
  }
  return Math.max(0, ms);
}

/** The queue as payout steps: each a measured run with its stop rule. */
function steps(player) {
  const value = plan(player);
  return value.queue.map((step) => {
    const activity = value.activities.find((a) => a.id === step.activityId);
    return { ...activity.task, stop: step.stop ?? null, activityId: activity.id, activity: activity.name };
  });
}

/** After a payout: the steps still going when you came back stay queued with what's left of them. */
function setRemaining(player, leftover) {
  const value = plan(player);
  value.queue = leftover.filter((step) => value.activities.some((a) => a.id === step.activityId))
    .map((step) => ({ activityId: step.activityId, stop: step.stop ?? null }));
  savePlan(player, value);
}

/** The rest of a step paid for `result.elapsed` (and `result.kills`) of it. */
function remainderOf(step, result) {
  const stop = step.stop;
  if (stop?.type === "time") return { ...step, stop: STOPS.time(Math.max(1, Math.round(stop.minutes - result.elapsed / MINUTE))) };
  if (stop?.type === "kills") return { ...step, stop: STOPS.kills(Math.max(1, stop.count - (result.kills ?? 0))) };
  return step;
}

function iconsOf(task) {
  const r = rates(task);
  return [...r.outputs].sort((a, b) => b[1] - a[1]).slice(0, 3).map(([id, perHour]) => [id, Math.max(1, Math.round(perHour))]);
}

function describe(player, task) {
  const r = rates(task);
  const parts = [];
  if (r.xp > 0) parts.push(`${fmt(r.xp)} XP/h`);
  if (r.kills > 0) parts.push(`${fmt(r.kills)} kills/h`);
  const firstInput = [...r.inputs].sort((a, b) => b[1] - a[1])[0];
  if (firstInput) {
    const have = deps.totals(player).get(firstInput[0]) ?? 0;
    parts.push(`${fmt(firstInput[1])} ${deps.itemName(firstInput[0])}/h (${deps.hours((have / firstInput[1]) * HOUR)} left)`);
  }
  return parts.join(" · ");
}

// ---------------------------------------------------------------- the window

function planRows(player) {
  const value = plan(player);
  if (!value.queue.length) {
    const current = deps.currentTask(player);
    return [{
      name: "Nothing queued",
      about: current ? `Leave now and you keep ${current.activity} until its supplies run out.` : "Save an activity, then queue it here.",
      have: 0, need: 1, done: false, barText: "Empty",
    }];
  }
  let at = 0;
  return value.queue.map((step, index) => {
    const activity = value.activities.find((a) => a.id === step.activityId);
    const ms = estimate(player, activity.task, step.stop);
    at += ms;
    return {
      name: `${index + 1}. ${activity.name}`,
      about: `${stopLabel(step.stop)} · about ${deps.hours(ms)}, done ${deps.hours(at)} after you leave`,
      have: ms, need: deps.capHours() * HOUR, done: false, barText: `~${deps.hours(ms)}`,
      rewards: iconsOf(activity.task), button: "Remove",
    };
  });
}

function activityRows(player) {
  const value = plan(player);
  const rows = [];
  const current = deps.currentTask(player);
  rows.push(current
    ? { name: `Now: ${current.activity}`, about: describe(player, current), have: current.span, need: current.span, done: false, barText: `Measured ${deps.hours(current.span)}`, rewards: iconsOf(current), button: "Save" }
    : { name: "Now: nothing measured", about: "Train or fight for 2 minutes, then save it here.", have: 0, need: 1, done: false, barText: "-" });
  for (const activity of value.activities) {
    rows.push({
      name: activity.name, about: describe(player, activity.task),
      have: activity.task.span, need: activity.task.span, done: true, barText: `Measured ${deps.hours(activity.task.span)}`,
      rewards: iconsOf(activity.task), button: "Queue",
    });
  }
  return rows;
}

const WINDOW = createProgressWindow(GROUP_ID, {
  title: "Idle planner",
  tabs: ["Plan", "Activities"],
  footer: "Close",
  rows: (player, tab) => (tab === 0 ? planRows(player) : activityRows(player)),
  summary: (player, tab) => {
    if (tab === 1) return "Saved activities replay your own measured rates while you're away.";
    const value = plan(player);
    const total = value.queue.reduce((sum, step) => {
      const activity = value.activities.find((a) => a.id === step.activityId);
      return sum + estimate(player, activity.task, step.stop);
    }, 0);
    return value.queue.length ? `Runs top to bottom while you're away: about ${deps.hours(total)} in all.` : "Queue activities from the Activities tab.";
  },
  onButton: (player, tab, index) => (tab === 0 ? removeStep(player, index) : activityButton(player, index)),
  onFooter: (player) => player.getPacketSender().sendInterfaceRemoval(),
});

function removeStep(player, index) {
  const value = plan(player);
  if (index < 0 || index >= value.queue.length) return;
  value.queue.splice(index, 1);
  savePlan(player, value);
}

function activityButton(player, index) {
  if (index === 0) return saveCurrent(player);
  const activity = plan(player).activities[index - 1];
  if (activity) chooseStop(player, activity);
}

function saveCurrent(player) {
  const current = deps.currentTask(player);
  if (!current) {
    player.sendMessage("Train or fight for 2 minutes first: the planner saves what you measured.");
    return;
  }
  const value = plan(player);
  const { logoutAt, ...task } = current;
  const id = `a${Date.now().toString(36)}`;
  value.activities.unshift({ id, name: nameOf(player, current), task, savedAt: Date.now() });
  if (value.activities.length > MAX_ACTIVITIES) {
    const dropped = value.activities.pop();
    value.queue = value.queue.filter((step) => step.activityId !== dropped.id);
  }
  savePlan(player, value);
  player.sendMessage(`<col=8fd1ff>Saved: ${value.activities[0].name}. Queue it to send it idle.</col>`);
}

/** "Chopping · Yew logs": the activity and what it makes most of. */
function nameOf(player, task) {
  const top = iconsOf(task)[0];
  const label = `${task.activity[0].toUpperCase()}${task.activity.slice(1)}`;
  return top ? `${label} · ${deps.itemName(top[0])}` : label;
}

function chooseStop(player, activity) {
  const queue = (stop) => {
    const value = plan(player);
    if (value.queue.length >= MAX_QUEUE) {
      player.sendMessage(`The queue holds ${MAX_QUEUE} steps.`);
    } else {
      value.queue.push({ activityId: activity.id, stop });
      savePlan(player, value);
      player.sendMessage(`<col=8fd1ff>Queued: ${activity.name}, ${stopLabel(stop)}.</col>`);
    }
    WINDOW.open(player, 0);
  };
  const more = () => {
    const options = [];
    options.push("30 minutes", () => queue(STOPS.time(30)), "2 hours", () => queue(STOPS.time(120)));
    if ((activity.task.kills ?? 0) > 0) options.push("100 kills", () => queue(STOPS.kills(100)), "250 kills", () => queue(STOPS.kills(250)));
    if ((activity.task.taskKills ?? 0) > 0) options.push("Until the Slayer task is done", () => queue(STOPS.task()));
    options.push("Delete this activity", () => deleteActivity(player, activity));
    deps.api.sendMultiChatboxPrompt(player, "Stop after", ...options.slice(0, 10));
  };
  deps.api.sendMultiChatboxPrompt(player, `${activity.name}: stop after`,
    "1 hour", () => queue(STOPS.time(60)),
    "4 hours", () => queue(STOPS.time(240)),
    "8 hours", () => queue(STOPS.time(480)),
    "When its supplies run out", () => queue(STOPS.supplies()),
    "More...", more);
}

function deleteActivity(player, activity) {
  const value = plan(player);
  value.activities = value.activities.filter((a) => a.id !== activity.id);
  value.queue = value.queue.filter((step) => step.activityId !== activity.id);
  savePlan(player, value);
  player.sendMessage(`Deleted ${activity.name}.`);
  WINDOW.open(player, 1);
}

function open(player, tab = 0) {
  WINDOW.open(player, tab);
}

function attach(api, dependencies) {
  deps = { api, ...dependencies };
  WINDOW.attach(api);
  api.persistAttribute(PLAN_ATTRIBUTE);
  api.registerCommand("plan", ({ player }) => { open(player); return true; }, undefined, "Open the idle planner");
  api.onCustomEvent("idle:planner", ({ player }) => player && open(player));
}

module.exports = { attach, open, steps, setRemaining, remainderOf, rates, estimate, plan, savePlan, STOPS, GROUP_ID, WINDOW, PLAN_ATTRIBUTE };
