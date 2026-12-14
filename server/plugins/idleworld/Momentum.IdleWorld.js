"use strict";

/**
 * Momentum (Idle World, custom): every boss kill you make yourself banks an hour of +25% kill speed
 * for idling that same boss, up to 24 hours a boss. Idling it uses the hours up in real time:
 * - the autopilot's live boss fight (BossFight.IdleWorld.js): your hits there deal 25% more while
 *   Momentum lasts, one tick of Momentum a tick of fighting;
 * - the away payout (BossAway.IdleWorld.js): the first stored hours of the run go 25% faster
 *   (`killsIn`/`timeFor`), and the time they cover is used up; supplies, XP and loot follow the kills.
 * "Yourself" means a real kill with the autopilot not fighting it for you: your own fights and
 * your Boss trials. Kills the autopilot's simulated fight makes, and kills paid while away, bank
 * nothing (they are the idling the hours are for).
 *
 *   ask "idleworld:momentum" { player, boss } -> ms (stored for that boss)
 */
const IdleWorld = require("./IdleWorld");

const ATTRIBUTE = "idleworld:momentum"; // { boss log name: ms stored }
const HOUR = 3_600_000;
const PER_KILL_MS = HOUR;
const CAP_MS = 24 * HOUR;
const SPEED = 1.25;
const TICK_MS = 600;

let api;

const isReal = (player) => player?.isPlayer?.() === true && player.isPlayerBot?.() !== true;
const stored = (player) => {
  const saved = player.getAttribute(ATTRIBUTE);
  return saved && typeof saved === "object" && !Array.isArray(saved) ? { ...saved } : {};
};

/** Momentum stored for `boss` (ms). */
function of(player, boss) {
  if (!IdleWorld.active() || !boss) return 0;
  return Math.max(0, Math.min(CAP_MS, Number(stored(player)[boss]) || 0));
}

function setFor(player, boss, ms) {
  const all = stored(player);
  if (ms > 0) all[boss] = Math.min(CAP_MS, Math.round(ms));
  else delete all[boss];
  player.setAttribute(ATTRIBUTE, all);
}

/** Banks one kill's Momentum for `boss`; returns the new total (ms). */
function bank(player, boss) {
  const before = of(player, boss);
  const after = Math.min(CAP_MS, before + PER_KILL_MS);
  setFor(player, boss, after);
  return after;
}

/** Uses up to `ms` of `boss`'s Momentum; returns what it used. */
function consume(player, boss, ms) {
  const have = of(player, boss);
  const used = Math.max(0, Math.min(have, ms));
  if (used > 0) setFor(player, boss, have - used);
  return used;
}

/** Kills in `limit` ms at `msPerKill`, the first `momentumMs` of it at SPEED. */
function killsIn(limit, msPerKill, momentumMs) {
  const boosted = Math.min(limit, Math.max(0, momentumMs));
  return Math.floor((boosted * SPEED + Math.max(0, limit - boosted)) / msPerKill + 1e-9);
}

/** The time `kills` kills take at `msPerKill`, the first `momentumMs` of it at SPEED. */
function timeFor(kills, msPerKill, momentumMs) {
  const work = kills * msPerKill;
  const boostedWork = Math.max(0, momentumMs) * SPEED;
  return work <= boostedWork ? work / SPEED : Math.max(0, momentumMs) + (work - boostedWork);
}

/** "3h 20m" */
function hoursText(ms) {
  const minutes = Math.floor(ms / 60_000);
  if (minutes >= 60) return `${Math.floor(minutes / 60)}h${minutes % 60 ? ` ${minutes % 60}m` : ""}`;
  return `${minutes}m`;
}

/**
 * The autopilot's live boss fight: one tick of Momentum used, and the damage factor for this tick
 * (SPEED while there was any, else 1).
 */
function liveTick(player, boss) {
  if (!IdleWorld.active() || !boss) return 1;
  return consume(player, boss, TICK_MS) > 0 ? SPEED : 1;
}

/** The boss log name an NPC counts for, or null. */
function bossOf(player, npc) {
  const request = { player, npcName: npc?.getCurrentDefinition?.(player)?.getName?.() ?? npc?.getDefinition?.()?.getName?.(), boss: null };
  api.emitCustomEvent("boss-mastery:against-npc", request);
  return request.boss ?? null;
}

/** Whether the autopilot is fighting a boss for `player` (its kills are idling, not yours). */
function autopilotFighting(player) {
  const request = { player, run: null };
  api.emitCustomEvent("autopilot:running", request);
  return request.run?.kind === "boss";
}

/**
 * A boss kill you made yourself, or null: { player, boss }. Shared with the weekly bounties
 * (Bounties.IdleWorld.js) through "idleworld:own-boss-kill".
 */
function ownKill({ killer, npc }) {
  if (!IdleWorld.active() || !isReal(killer) || !npc) return null;
  if (autopilotFighting(killer)) return null;
  const boss = bossOf(killer, npc);
  return boss ? { player: killer, boss } : null;
}

function npcDied(event) {
  const kill = ownKill(event);
  if (!kill) return;
  const before = of(kill.player, kill.boss);
  const after = bank(kill.player, kill.boss);
  if (after > before) kill.player.sendMessage(`<col=2f8f2f>Momentum: ${kill.boss} ${hoursText(after)} stored (+25% idle kill speed).</col>`);
  api.emitCustomEvent("idleworld:own-boss-kill", kill);
}

/** The recap's line for what an away run used. */
function recapLine(boss, usedMs, leftMs) {
  return `Momentum: ${hoursText(usedMs)} at +25% kill speed on ${boss}${leftMs > 0 ? `, ${hoursText(leftMs)} left` : ", all used"}`;
}

function attach(pluginApi) {
  api = pluginApi;
  pluginApi.persistAttribute(ATTRIBUTE, {});
  pluginApi.onNpcDeath(npcDied);
  pluginApi.onCustomEvent("idleworld:momentum", (request) => {
    if (request?.player && request.boss) request.ms = of(request.player, request.boss);
  });
}

module.exports = {
  attach, of, bank, consume, killsIn, timeFor, liveTick, hoursText, recapLine, ownKill, bossOf,
  ATTRIBUTE, SPEED, CAP_MS, PER_KILL_MS, _test: { npcDied, setFor },
};
