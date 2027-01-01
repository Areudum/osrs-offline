"use strict";

/**
 * Auto-prayer (Idle World, custom; off until switched on in the hub menu or with ::autoprayer).
 * When a boss starts an attack whose style is known (the same moment and data the attack hints
 * use: onCombatHitPrepare, or a boss script's "boss-trial:attack-style"), the matching protection
 * prayer goes on before the hit is queued, so it blocks that attack, and stays on until the boss
 * attacks with another style or stops attacking for a while. It needs the prayer's level and prayer
 * points like a click would, never turns on any other prayer and never eats or moves for you.
 * It shows on the hint line ("Auto: Magic", PrayerHint.IdleWorld.js). A Boss trial fought with it
 * on counts as hinted (no Hard or Master win).
 *
 * The autopilot's simulated boss fights pray by themselves (BossFight.IdleWorld.js); this is for the
 * fights you play.
 */
const IdleWorld = require("./IdleWorld");
const PrayerHint = require("./PrayerHint.IdleWorld");

const ON_ATTRIBUTE = "idleworld:auto-prayer";
const PROTECT_LEVELS = { magic: 37, ranged: 40, melee: 43 };
/** Ticks with no boss attack before the prayer it turned on goes off again (saves prayer points). */
const IDLE_OFF_TICKS = 12;

let api;
let core;
let tick = 0;
const state = new WeakMap(); // player -> { prayer, style, lastTick, warned }

const isReal = (player) => player?.isPlayer?.() === true && player.isPlayerBot?.() !== true;
const isOn = (player) => IdleWorld.active() && isReal(player) && player.getAttribute(ON_ATTRIBUTE) === true;

function prayerOf(style) {
  const P = core.PrayerHandler;
  return { melee: P.PROTECT_FROM_MELEE, ranged: P.PROTECT_FROM_MISSILES, magic: P.PROTECT_FROM_MAGIC }[style];
}

/** Turns auto-prayer on or off ("idleworld:auto-prayer" { player, on? } -> on). */
function set(player, on) {
  player.setAttribute(ON_ATTRIBUTE, on ? true : undefined);
  if (!on) release(player);
  player.sendMessage(on
    ? "<col=2f8f2f>Auto-prayer on: your protection prayer switches before each boss attack. You still eat and dodge.</col>"
    : "<col=a35400>Auto-prayer off.</col>");
  return on;
}

const toggle = (player) => set(player, !isOn(player));

/** Turns off the protection prayer auto-prayer turned on, if it's still the one on. */
function release(player) {
  const held = state.get(player);
  state.delete(player);
  if (held?.prayer !== undefined && core.PrayerHandler.isActivated(player, held.prayer)) {
    core.PrayerHandler.deactivatePrayer(player, held.prayer, false);
  }
}

/**
 * A boss is about to attack `player` with `style`: the matching protection prayer goes on.
 * Returns whether it's up.
 */
function attackComing(player, npc, style) {
  if (!isOn(player) || !PROTECT_LEVELS[style] || !PrayerHint.helpsAgainst(npc)) return false;
  const P = core.PrayerHandler;
  const prayer = prayerOf(style);
  const skills = player.getSkillManager();
  const held = state.get(player) ?? { warned: false };
  held.lastTick = tick;
  held.style = style;
  held.again = null;
  state.set(player, held);
  if (P.isActivated(player, prayer)) {
    held.prayer = held.prayer ?? prayer;
    return true;
  }
  if (skills.getMaxLevel(core.Skill.PRAYER) < PROTECT_LEVELS[style] || skills.getCurrentLevel(core.Skill.PRAYER) <= 0) {
    if (!held.warned) {
      held.warned = true;
      player.sendMessage(skills.getCurrentLevel(core.Skill.PRAYER) <= 0
        ? "<col=ef1020>Auto-prayer: you're out of prayer points.</col>"
        : `<col=ef1020>Auto-prayer: ${PrayerHint.PRAYER_NAMES[style]} needs Prayer ${PROTECT_LEVELS[style]}.</col>`);
    }
    return false;
  }
  // Protection prayers knocked out for a few seconds (Sotetseg's ball, K'ril): on again as soon as they can be.
  held.again = player.getCombat().getPrayerBlockTimer().finished() ? null : { npc };
  if (held.again) return false;
  P.activatePrayerPrayerId(player, prayer);
  const up = P.isActivated(player, prayer);
  if (up) {
    held.prayer = prayer;
    held.warned = false;
    PrayerHint.show(player, style, { auto: true });
  }
  return up;
}

/** onCombatHitPrepare: a boss starting an attack on a real player. */
function hitPrepare({ attacker, target, combatType }) {
  if (!attacker?.isNpc?.() || !isOn(target)) return;
  if (PrayerHint.tellsStyle(attacker) || !isBoss(attacker, target)) return;
  attackComing(target, attacker, styleOf(combatType));
}

function styleOf(combatType) {
  if (combatType === core.CombatType.MAGIC) return "magic";
  if (combatType === core.CombatType.RANGED) return "ranged";
  if (combatType === core.CombatType.MELEE) return "melee";
  return null;
}

/** A tiered boss (boss mastery), or one the cache marks as a boss. */
function isBoss(npc, player) {
  const request = { player, npcName: npc.getCurrentDefinition?.(player)?.getName?.() ?? npc.getDefinition?.()?.getName?.(), boss: null };
  api.emitCustomEvent("boss-mastery:against-npc", request);
  if (request.boss) return true;
  try {
    return require("./BossFight.IdleWorld").isBoss(npc);
  } catch {
    return false;
  }
}

/** Each tick: a prayer left on after the boss stopped attacking goes off. */
function process() {
  tick += 1;
}

function playerTick({ player }) {
  const held = state.get(player);
  if (held?.again && tick - held.lastTick < IDLE_OFF_TICKS && player.getCombat().getPrayerBlockTimer().finished()) {
    const last = held.lastTick;
    attackComing(player, held.again.npc, held.style);
    held.lastTick = last;
  }
  if (!held || held.prayer === undefined || tick - held.lastTick < IDLE_OFF_TICKS) return;
  release(player);
}

function command({ player }) {
  toggle(player);
  return true;
}

/** The hub menu panel reads its state: "Auto-prayer: on". */
function hubStatus(request) {
  if (!request?.player) return;
  const on = isOn(request.player);
  request.name = `Auto-prayer: ${on ? "on" : "off"}`;
  request.text = on
    ? "On: your protection prayer switches before each boss attack. Tap to switch it off."
    : "Off. Tap to switch your protection prayer automatically before each boss attack.";
  request.note = `Tap to switch it ${on ? "off" : "on"}`;
}

function attach(pluginApi) {
  api = pluginApi;
  core = pluginApi.core;
  PrayerHint.attach(pluginApi);
  pluginApi.persistAttribute(ON_ATTRIBUTE, false);
  pluginApi.onCombatHitPrepare(hitPrepare);
  pluginApi.onCustomEvent("boss-trial:attack-style", ({ player, npc, style }) => player && attackComing(player, npc, style));
  pluginApi.onCustomEvent("idleworld:auto-prayer", (request) => {
    if (!request?.player) return;
    request.on = typeof request.on === "boolean" ? set(request.player, request.on) : toggle(request.player);
  });
  pluginApi.onCustomEvent("idleworld:auto-prayer-status", hubStatus);
  pluginApi.onPlayerProcess(playerTick);
  pluginApi.onPlayerLogout(({ player }) => state.delete(player));
  pluginApi.registerCommand("autoprayer", command, undefined, "Switch protection prayers automatically before boss attacks (Idle World)");
  const ticker = new core.Task(1, "idle-world-auto-prayer", false);
  ticker.execute = process;
  pluginApi.getTaskManager().submit(ticker);
}

module.exports = { attach, isOn, set, toggle, attackComing, release, ON_ATTRIBUTE, PROTECT_LEVELS, _test: { state, hitPrepare, playerTick, advance: (ticks) => { tick += ticks; } } };
