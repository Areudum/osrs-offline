/**
 * Personal-best kill times for every boss (custom; OSRS times only some): a fight starts at your
 * first hit on a boss (any NPC that counts for a boss log entry), and ends when that entry's kill
 * is counted ("combat-achievements:kill-added"). The chat line is OSRS's own, "Fight duration:
 * 1:12.60 (new personal best)" or "... Personal best: 1:05.40", and the best shows in Boss mastery.
 * Bosses whose plugin already sends OSRS's fight duration (NATIVE) are timed silently, so the
 * window still has their best without a second line in chat.
 *
 * Other plugins hear about fights (the Idle World's kill-time medals, Medals.IdleWorld.js):
 * - "boss-mastery:fight-start" { player, monster, npc, trial } when a timed fight begins;
 * - "boss-mastery:fight-timed" { player, monster, ms, trial, previous } when one is counted
 *   (`previous`: the best before it, ms or null);
 * - ask "boss-mastery:best-times" { player } -> bests ({ boss log name: ms }).
 * `trial`: a hit of the fight was in a Boss trial attempt (asked with "boss-trial:in-attempt"
 * { player, npc } -> trial), an easy fight that can't be lost.
 */
const EchoAccess = require("../../modes/echobosses/Access.EchoBosses");

const BEST_ATTRIBUTE = "boss-mastery:best-times"; // { boss log name: milliseconds }
const IDLE_MS = 5 * 60_000; // a fight with no hit for this long starts over
const TICK_MS = 600;
const NATIVE = new Set(["zulrah", "duke sucellus", "leviathan", "araxxor", "yama", "royal titans", "amoxliatl",
  "vardorvis", "whisperer", "alchemical hydra", "hueycoatl", "phantom muspah", "hespori"]);

let api;
const fights = new WeakMap(); // player -> Map(boss log name -> { start, last })
const monsterByNpc = new Map(); // npc name -> boss log name | null

const plain = (name) => String(name ?? "").toLowerCase().replace(/^the\s+/, "");

/** "1:12.60", as OSRS writes fight durations (game ticks of 0.6 seconds). */
function format(ms) {
  const seconds = Math.round(ms / TICK_MS) * 0.6;
  const minutes = Math.floor(seconds / 60);
  return `${minutes}:${(seconds % 60).toFixed(2).padStart(5, "0")}`;
}

function monsterOf(npc) {
  const name = npc?.getDefinition?.()?.getName?.();
  if (!name) return null;
  if (!monsterByNpc.has(name)) {
    const request = { npcName: name, monster: null };
    api.emitCustomEvent("combat-achievements:monster-for-npc", request);
    monsterByNpc.set(name, request.monster ?? null);
  }
  return monsterByNpc.get(name);
}

/** Whether this hit is part of a Boss trial attempt (Trial.IdleWorld.js). */
function inTrial(player, npc) {
  const request = { player, npc, trial: false };
  api.emitCustomEvent("boss-trial:in-attempt", request);
  return request.trial === true;
}

const isReal = (player) => player?.isPlayer?.() === true && player.isPlayerBot?.() !== true;

function hit({ player, target }) {
  if (!isReal(player) || target?.isNpc?.() !== true || EchoAccess.isEcho(target)) return;
  const monster = monsterOf(target);
  if (!monster) return;
  if (!fights.has(player)) fights.set(player, new Map());
  const now = Date.now();
  const fight = fights.get(player).get(monster);
  const trial = inTrial(player, target);
  if (!fight || now - fight.last > IDLE_MS) {
    fights.get(player).set(monster, { start: now, last: now, trial });
    api.emitCustomEvent("boss-mastery:fight-start", { player, monster, npc: target, trial });
  } else {
    fight.last = now;
    if (trial) fight.trial = true;
  }
}

const bests = (player) => ({ ...(player.getAttribute(BEST_ATTRIBUTE) ?? {}) });

/** The personal best for a boss log entry, in milliseconds, or null. */
function bestOf(player, monster) {
  const ms = Number(bests(player)[monster]);
  return ms > 0 ? ms : null;
}

/** Records a finished fight; returns { ms, best, record } for the message. */
function record(player, monster, ms) {
  const saved = bests(player);
  const previous = Number(saved[monster]) || 0;
  const isRecord = !previous || ms < previous;
  if (isRecord) {
    saved[monster] = ms;
    player.setAttribute(BEST_ATTRIBUTE, saved);
  }
  return { ms, best: isRecord ? ms : previous, record: isRecord };
}

function killed({ player, monster }) {
  if (!isReal(player)) return;
  const fight = fights.get(player)?.get(monster);
  if (!fight) return;
  fights.get(player).delete(monster);
  const ms = Date.now() - fight.start;
  if (ms < TICK_MS) return;
  const previous = bestOf(player, monster);
  // A kill with the companion (plugins/companion) is no personal best.
  const helped = { player, boss: monster, start: false, helping: false };
  api.emitCustomEvent("companion:helping", helped);
  const result = helped.helping ? { ms, best: previous ?? ms, record: false } : record(player, monster, ms);
  if (!NATIVE.has(plain(monster))) {
    if (helped.helping) player.sendMessage(`Fight duration: <col=ff0000>${format(ms)}</col> (with your companion)`);
    else player.sendMessage(result.record
      ? `Fight duration: <col=ff0000>${format(ms)}</col> (new personal best)`
      : `Fight duration: <col=ff0000>${format(ms)}</col>. Personal best: ${format(result.best)}`);
  }
  api.emitCustomEvent("boss-mastery:fight-timed", { player, monster, ms, trial: fight.trial === true, previous });
}

/** ask "boss-mastery:best-times" { player } -> bests: every personal best, { boss log name: ms }. */
function bestTimes(request) {
  if (request?.player) request.bests = bests(request.player);
}

function attach(pluginApi) {
  api = pluginApi;
  pluginApi.persistAttribute(BEST_ATTRIBUTE, {});
  pluginApi.onPlayerDealtDamage(hit);
  pluginApi.onCustomEvent("combat-achievements:kill-added", killed);
  pluginApi.onCustomEvent("boss-mastery:best-times", bestTimes);
}

module.exports = { attach, bestOf, format, record, _test: { hit, killed, fights, NATIVE } };
