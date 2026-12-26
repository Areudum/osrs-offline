/**
 * Specialist's Eye (custom, Idle World): a level gained or a skill task finished in Mining,
 * Woodcutting or Fishing makes that skill 10% faster for a day (data effects), live and away. A new
 * one starts the time over. Nothing is kept for a player without the relic.
 */
const Common = require("./Common.Relics");

const NAME = "Specialist's Eye";
/** { skill name: the time (ms) its pace lasts to }. */
const UNTIL_ATTRIBUTE = "relics:specialist-until";
const HOUR = 60 * 60 * 1000;
const KIND_SKILL = { mine: "Mining", chop: "Woodcutting" };

const saved = (player) => {
  const value = player.getAttribute(UNTIL_ATTRIBUTE);
  return value && typeof value === "object" && !Array.isArray(value) ? value : {};
};

function start(player, skillName) {
  if (!Common.isRealPlayer(player) || !Common.has(player, NAME)) return;
  const { skills, hours, faster } = Common.effect(NAME, player);
  if (!skills.includes(skillName)) return;
  const until = saved(player);
  const running = Number(until[skillName]) > Date.now();
  player.setAttribute(UNTIL_ATTRIBUTE, { ...until, [skillName]: Date.now() + hours * HOUR });
  if (!running) player.sendMessage(`<col=a35400>${NAME}: ${skillName} is ${Math.round(faster * 100)}% faster for ${hours} hours.</col>`);
}

/** How much faster the skill goes at `at` (now): 1.1, or 1. */
function paceOf(player, skillName, at = Date.now()) {
  if (!Common.has(player, NAME) || !(Number(saved(player)[skillName]) > (at ?? Date.now()))) return 1;
  return 1 + Common.effect(NAME, player).faster;
}

/** A part of a tick is a chance of one. Away, the trip's own time decides (gather-modifiers `pace`), not now. */
function quicken(request, skillName) {
  if (request.away) return;
  const pace = paceOf(request.player, skillName);
  if (pace === 1) return;
  const ticks = request.ticks / pace;
  request.ticks = Math.max(1, Math.floor(ticks) + (Math.random() < ticks % 1 ? 1 : 0));
}

/** "Mining 5 h, Fishing 22 h": what runs now, or null. */
function runningText(player) {
  const now = Date.now();
  const list = Object.entries(saved(player)).filter(([, until]) => Number(until) > now).map(([name, until]) => `${name} ${Math.ceil((until - now) / HOUR)} h`);
  return list.length ? list.join(", ") : null;
}

function attach(api) {
  api.persistAttribute(UNTIL_ATTRIBUTE, {});
  api.onPlayerLevelUp?.(({ player, skill }) => start(player, skill?.getName?.() ?? String(skill ?? "")));
  api.onCustomEvent("tasks:completed", ({ player, task }) => {
    const match = /^skill-(.+)-\d+$/.exec(String(task));
    if (match) start(player, match[1][0].toUpperCase() + match[1].slice(1));
  });
  api.onCustomEvent("skills:action-interval", (request) => { if (KIND_SKILL[request.kind]) quicken(request, KIND_SKILL[request.kind]); });
  api.onCustomEvent("fishing:interval", (request) => quicken(request, "Fishing"));
}

module.exports = { attach, start, paceOf, runningText, NAME, UNTIL_ATTRIBUTE };
