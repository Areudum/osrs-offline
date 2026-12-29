/**
 * The perks that reach into the rest of the Idle World (custom), each asked for where it counts:
 *   Long Haul         "idle-world:extra-time" { player, away, extra, notes }: every 4 hours of a trip
 *                     make the hours after it 1% longer, up to 5% (Idle.plugin.js)
 *   Well Rested       after a trip of 8 hours, +10% XP for the first hour back (never replayed away)
 *   Brothers in Arms  the companion's power on trips x1.15 (Fight.Companion.js)
 *   Caravan Captain   a caravan's trip x0.85 (Kingdoms.Trading.js); Road Finder: its finds x1.25
 *   Green Thumb       the farm manager's growing time x0.85 (Farm.FarmManager.js)
 *   Hard Bargain      your Grand Exchange sales pay no 2% fee ("ge:sale-fee" { player, feeless })
 */
const Common = require("./Common.Relics");
const RewardScope = require("../../idle/RewardScope.Idle");

const HOUR = 60 * 60_000;
/** Well Rested runs until then (ms). */
const RESTED_ATTRIBUTE = "relics:rested-until";
const E = (name) => Common.effect(name);

let api;
let giving = false;

/** `value` times what an owned perk makes of it: 1 + its `field`, or 1 - it (`less`). */
const factor = (player, name, field, less = false) => (Common.has(player, name) ? 1 + (less ? -1 : 1) * E(name)[field] : 1);
const companionPower = (player) => factor(player, "Brothers in Arms", "stronger");
const caravanTime = (player) => factor(player, "Caravan Captain", "faster", true);
const roadFinds = (player) => factor(player, "Road Finder", "more");
const growTime = (player) => factor(player, "Green Thumb", "faster", true);

/** What Long Haul adds to `ms` away: each hour is worth 1% more for every 4 hours before it, at most 5%. */
function longHaul(ms) {
  const { perHours, percent, max } = E("Long Haul");
  const step = perHours * HOUR;
  let extra = 0;
  for (let from = 0, share = 0; from < ms; from += step, share = Math.min(max, share + percent)) extra += (Math.min(ms, from + step) - from) * (share / 100);
  return extra;
}

function extraTime(request) {
  if (!Common.has(request.player, "Long Haul")) return;
  const extra = longHaul(request.away);
  if (!(extra >= 60_000)) return;
  request.extra += extra;
  request.notes.push(`Long Haul: ${Math.round(extra / 60_000)} minutes more from a long trip.`);
}

function paidOut({ player, result }) {
  if (!Common.has(player, "Well Rested") || !(result?.away >= E("Well Rested").awayMinutes * 60_000)) return;
  player.setAttribute(RESTED_ATTRIBUTE, Date.now() + E("Well Rested").minutes * 60_000);
  player.sendMessage(`<col=a35400>Well Rested: +${E("Well Rested").percent}% XP for the next hour.</col>`);
}

function experience({ player, skill, experience: gained }) {
  if (giving || !(gained > 0) || RewardScope.active() || !Common.has(player, "Well Rested")) return;
  if (!(Number(player.getAttribute(RESTED_ATTRIBUTE)) > Date.now())) return;
  giving = true;
  try {
    // As a reward: a run measured now isn't paid 10% faster for the whole night.
    RewardScope.run(player, () => player.getSkillManager().addExperience(skill, (gained * E("Well Rested").percent) / 100, false));
  } finally {
    giving = false;
  }
}

function attach(pluginApi) {
  api = pluginApi;
  api.persistAttribute(RESTED_ATTRIBUTE, 0);
  api.onCustomEvent("idle-world:extra-time", extraTime);
  api.onCustomEvent("idle:paid-out", paidOut);
  api.onExperienceGained(experience);
  api.onCustomEvent("ge:sale-fee", (request) => { if (Common.has(request.player, "Hard Bargain")) request.feeless = true; });
}

module.exports = { attach, companionPower, caravanTime, roadFinds, growTime, longHaul, extraTime, paidOut, RESTED_ATTRIBUTE };
