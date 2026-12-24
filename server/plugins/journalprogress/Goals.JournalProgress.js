/**
 * "Next up": the next step in each system, picked from the player's own progress, so there is
 * always something close to aim for. Each goal is { title, detail, action }; a system with
 * nothing to say (no boss killed yet, nothing to forge) is left out. A system that throws is
 * skipped rather than breaking the panel.
 */
const IdleWorld = require("../idleworld/IdleWorld");

/** 950, 12.5k, 2M: the panel is narrow. */
function fmt(value) {
  const n = Math.floor(value);
  const short = (x, unit) => `${Number.isInteger(x) ? x : x.toFixed(1).replace(/\.0$/, "")}${unit}`;
  if (n >= 1e9) return short(Math.floor(n / 1e8) / 10, "b");
  if (n >= 1e6) return short(Math.floor(n / 1e5) / 10, "M");
  if (n >= 1e4) return short(Math.floor(n / 100) / 10, "k");
  return n.toLocaleString("en-US");
}
const MAX_CHARS = 27;
const clip = (text) => (text.length > MAX_CHARS ? `${text.slice(0, MAX_CHARS - 2).trimEnd()}..` : text);

/** A forge refusal, in a few words. */
function shortReason(why) {
  const number = (text) => text.replace(/[\d,]{4,}/g, (digits) => fmt(Number(digits.replace(/,/g, ""))));
  let match;
  if ((match = why.match(/needs (\w+) prestige (\d+)/))) return `Needs ${match[1]} prestige ${match[2]}`;
  if ((match = why.match(/costs ([\d,]+) coins/))) return number(`Needs ${match[1]} coins`);
  if ((match = why.match(/costs ([\d,]+) boss tokens/))) return number(`Needs ${match[1]} boss tokens`);
  if ((match = why.match(/needs ([\d,]+) x ([^;]+);/))) return number(`Needs ${match[1]} x ${match[2]}`);
  if (/Carry your/.test(why)) return "Carry it to forge";
  return why;
}

let api;

function open(player, attribute, tab, event) {
  if (attribute) player.setAttribute(attribute, tab);
  api.emitCustomEvent(event, { player });
}

/** The unfinished achievement nearest to done (started ones first). */
function achievement(player) {
  const Tracker = require("../achievements/achievements/Tracker.Achievements");
  const finished = Tracker.done(player);
  const saved = player.getAttribute("achievements:counters") ?? { bosses: {} };
  saved.bosses ??= {};
  let best = null;
  for (const entry of Tracker.ALL) {
    if (finished.has(entry.key)) continue;
    const [have, need] = Tracker.progress(player, entry, saved);
    const fraction = Math.min(0.999, have / Math.max(1, need));
    // Nearest first; a lower tier wins a tie, so the list starts easy.
    const score = fraction - entry.tier * 0.001;
    if (!best || score > best.score) best = { entry, have, need, score };
  }
  if (!best) return null;
  return {
    title: best.entry.name,
    detail: `${Tracker.DATA.tiers[best.entry.tier]}  ${fmt(best.have)}/${fmt(best.need)}`,
    action: () => open(player, "achievements:tab", best.entry.tier, "achievements:open"),
  };
}

/** The daily (else weekly) task nearest to done. */
function task(player) {
  const board = require("../taskboard/board/Tasks.TaskBoard").board(player);
  for (const [period, tab] of [["daily", 0], ["weekly", 1]]) {
    const open_ = board[period].tasks.filter((entry) => !entry.done);
    if (!open_.length) continue;
    const next = open_.sort((a, b) => b.progress / b.amount - a.progress / a.amount)[0];
    return {
      title: next.name,
      detail: `${period === "daily" ? "Daily" : "Weekly"} task  ${fmt(next.progress)}/${fmt(next.amount)}`,
      action: () => open(player, "task-board:tab", tab, "task-board:open"),
    };
  }
  return null;
}

/** The boss nearest its next mastery milestone, among bosses already killed. */
function mastery(player) {
  const Data = require("../bossmastery/mastery/Data.BossMastery");
  const Kills = require("../bossmastery/mastery/Kills.BossMastery");
  const { BOSSES } = require("../bossmastery/mastery/Interface.BossMastery");
  let best = null;
  for (const boss of BOSSES) {
    const kills = Kills.killsOf(player, boss.name);
    const next = Data.nextMilestone(kills, boss.name);
    if (kills <= 0 || next === null) continue;
    const fraction = kills / next;
    if (!best || fraction > best.fraction) best = { boss, kills, next, fraction, reached: Data.reached(kills, boss.name) };
  }
  if (!best) return null;
  const numeral = ["I", "II", "III", "IV", "V", "VI", "VII", "VIII"][best.reached] ?? String(best.reached + 1);
  return {
    title: `${best.boss.name} mastery`,
    detail: `${fmt(best.kills)}/${fmt(best.next)} kills: milestone ${numeral}`,
    action: () => api.emitCustomEvent("boss-mastery:open", { player }),
  };
}

/** The next collection log milestone: claim it, or how many slots it needs. */
function collection(player) {
  const DATA = require("../clogrewards/data/clog-rewards.json");
  const request = { player, category: null, count: 0 };
  api.emitCustomEvent("collection-log:slots", request);
  const slots = request.count;
  const claimed = player.getAttribute("clog-rewards:claimed") ?? [];
  const ready = DATA.milestones.find((entry) => slots >= entry.slots && !claimed.includes(entry.slots));
  const next = ready ?? DATA.milestones.find((entry) => slots < entry.slots);
  if (!next) return null;
  return {
    title: ready ? "Collection log reward!" : "Collection log",
    detail: ready ? `${fmt(ready.slots)} slots: claim it` : `${fmt(slots)}/${fmt(next.slots)} slots: next reward`,
    action: () => api.emitCustomEvent("clog-rewards:open", { player }),
  };
}

/** A forge upgrade: one ready now, else what the next tier of an owned item needs. */
function forge(player) {
  const Items = require("../forge/forge/Items.Forge");
  const Upgrade = require("../forge/forge/Upgrade.Forge");
  let waiting = null;
  for (const item of Items.ITEMS) {
    const best = Upgrade.bestTier(player, item);
    if (best < 0 || best >= Items.MAX_TIER) continue;
    const why = Upgrade.refusal(player, item);
    const next = Items.nameOf(item, best + 1);
    if (!why) return { title: "Forge upgrade ready!", detail: next, action: () => api.emitCustomEvent("forge:open", { player }) };
    waiting ??= { title: `Forge ${next}`, detail: shortReason(why), action: () => api.emitCustomEvent("forge:open", { player }) };
  }
  return waiting;
}

/** Unspent talent points. */
function talents(player) {
  if (IdleWorld.active()) return null; // relics took their place there
  const Common = require("../talents/talents/Common.Talents");
  const free = Common.DATA.trees.map((tree) => [tree.label, Common.available(player, tree.key)]).filter(([, points]) => points > 0);
  if (!free.length) return null;
  return {
    title: `${free.reduce((sum, [, points]) => sum + points, 0)} talent points to spend`,
    detail: free.map(([label, points]) => `${label.slice(0, 4)} ${points}`).join(" "),
    action: () => api.emitCustomEvent("talents:open", { player }),
  };
}

/** The slayer task, or a nudge to get one. */
function slayer(player) {
  const Tasks = require("../skills/slayer/Tasks.Slayer");
  const current = Tasks.current(player);
  return {
    title: current ? `Slayer: ${Tasks.taskName(current.task)}` : "Slayer: no task",
    detail: current ? `${fmt(current.count)} of ${fmt(current.original)} left` : "Get one from a slayer master",
    action: () => api.emitCustomEvent("slayer:check", { player }),
  };
}

/** The feat task nearest to done (Feats.plugin.js). */
function feat(player) {
  const request = { player, goal: null };
  api.emitCustomEvent("feats:next-task", request);
  return request.goal ? { ...request.goal, action: () => api.emitCustomEvent("feats:open", { player }) } : null;
}

const SOURCES = [talents, collection, forge, achievement, feat, mastery, task, slayer];

/** Every goal that applies, ready ones (claims, upgrades, points) first by construction. */
function goals(player) {
  const list = [];
  for (const source of SOURCES) {
    try {
      const goal = source(player);
      if (goal) list.push({ ...goal, title: clip(goal.title), detail: clip(goal.detail) });
    } catch {
      // A system that isn't loaded (or changed shape) just has no goal.
    }
  }
  return list;
}

module.exports = { goals, init: (pluginApi) => { api = pluginApi; } };
