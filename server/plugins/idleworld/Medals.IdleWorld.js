"use strict";

/**
 * Kill-time medals (Idle World, custom): idling a boss away goes at a share of the speed the combat
 * maths gives (BossAway.IdleWorld.js), set by the best kill time you have made against it yourself.
 * Each boss has bronze, silver and gold times (data/kill-medals.json); your best ever decides:
 * no medal 60%, bronze 80%, silver 100%, gold 120% (Momentum still adds its +25% on top). A medal
 * is never lost. Bosses with no times (those the Boss log can't idle) stay at 100%.
 *
 * Kill times are boss mastery's personal bests (Times.BossMastery.js, first hit to the kill);
 * Barrows' is a full set of the six brothers on their mounds, timed by the Barrows plugin
 * (Hills.Barrows.js: "barrows:hill-set-start", "barrows:hill-set-timed"); a raid run's is the whole
 * run, rooms and final boss ("idle-medals:run-timed", RaidRuns.IdleWorld.js). The
 * medal best is its own record: Boss trial kills (an easy fight that can't be lost) and kills the
 * autopilot fights don't count. Bests recorded before medals existed are taken as they are, once
 * (`migrate`), trial kills among them, as they can't be told apart.
 *
 * A normal (timed) fight against a boss with medals says so at its start, in chat and on the
 * fight's line at the top (PrayerHint.IdleWorld.js): "Vorkath: best 1:58, silver at 1:45".
 * A new medal is announced in chat.
 */
const IdleWorld = require("./IdleWorld");
const PrayerHint = require("./PrayerHint.IdleWorld");
const DATA = require("./data/kill-medals.json");

const BEST_ATTRIBUTE = "idleworld:medal-times"; // { boss log name: ms }, trial kills left out
const MIGRATED_ATTRIBUTE = "idleworld:medal-times-migrated";
const MEDALS = ["bronze", "silver", "gold"];
const TITLES = { bronze: "Bronze", silver: "Silver", gold: "Gold" };
/** The medals' colours on the Boss log; an unearned one is dimmed. */
const COLOURS = { bronze: 0xd08a4a, silver: 0xd8d8e0, gold: 0xffd700, dim: 0x5a5247 };
/** The chat's medal news: a dark gold that reads on the chatbox's light background. */
const CHAT_COLOUR = "a35400";
/** A normal fight's line at the top shows this long (game ticks) unless the kill comes first. */
const FIGHT_LINE_TICKS = 50;
const TICK_MS = 600;

let api;

const isReal = (player) => player?.isPlayer?.() === true && player.isPlayerBot?.() !== true;

/** "1:20" -> 80000 ms. */
function parse(text) {
  const [minutes, seconds] = String(text).split(":").map(Number);
  return (minutes * 60 + seconds) * 1000;
}

const TIMES = new Map(Object.entries(DATA.times).map(([boss, [bronze, silver, gold]]) => [boss, { bronze: parse(bronze), silver: parse(silver), gold: parse(gold) }]));

/** A boss's medal times in ms ({ bronze, silver, gold }), or null when it has none. */
const timesOf = (boss) => TIMES.get(boss) ?? null;

/** A kill time in whole game ticks, as boss mastery writes it ("Fight duration: 1:40.20"). */
const ticked = (ms) => Math.round(ms / TICK_MS) * TICK_MS;

/** "1:45" for a target; a best as the fight duration has it, less trailing zeros: "1:40.2", "1:58". */
function clock(ms, target = false) {
  const tenths = Math.round((target ? ms : ticked(ms)) / 100);
  const seconds = Math.floor(tenths / 10);
  const rest = tenths % 10;
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}${rest ? `.${rest}` : ""}`;
}

/** The best medal a kill time earns against `boss`, or null. */
function medalFor(boss, ms) {
  const times = timesOf(boss);
  if (!times || !(ms > 0)) return null;
  return [...MEDALS].reverse().find((medal) => ticked(ms) <= times[medal]) ?? null;
}

/** Bests from before medals (boss mastery's personal bests): taken once, as they are. */
function migrate(player, override = null) {
  if (player.getAttribute(MIGRATED_ATTRIBUTE) === true) return;
  const request = { player, bests: {} };
  api?.emitCustomEvent("boss-mastery:best-times", request);
  const bests = { ...(request.bests ?? {}), ...(override ?? {}) };
  const saved = { ...(player.getAttribute(BEST_ATTRIBUTE) ?? {}) };
  for (const [boss, ms] of Object.entries(bests)) {
    if (!(Number(ms) > 0)) continue;
    if (!(Number(saved[boss]) > 0) || Number(ms) < Number(saved[boss])) saved[boss] = Number(ms);
  }
  player.setAttribute(BEST_ATTRIBUTE, saved);
  player.setAttribute(MIGRATED_ATTRIBUTE, true);
}

/** The best kill time that counts for medals (ms), or null. */
function bestOf(player, boss) {
  migrate(player);
  const ms = Number((player.getAttribute(BEST_ATTRIBUTE) ?? {})[boss]);
  return ms > 0 ? ms : null;
}

/** The player's medal against `boss`: "bronze" | "silver" | "gold" | null. */
const medalOf = (player, boss) => medalFor(boss, bestOf(player, boss));

/**
 * The idle (away) kill speed factor against `boss`: its medal's factor, `none` without one; 1 for
 * a boss with no medal times and outside the Idle World.
 */
function factorOf(player, boss) {
  if (!IdleWorld.active() || !timesOf(boss)) return 1;
  return DATA.factors[medalOf(player, boss) ?? "none"];
}

/** { medal, factor, percent, text } for the Boss log and the recaps, or null (no medals: 100%). */
function speedOf(player, boss) {
  if (!IdleWorld.active() || !timesOf(boss)) return null;
  const medal = medalOf(player, boss);
  const factor = factorOf(player, boss);
  const percent = Math.round(factor * 100);
  return { medal, factor, percent, text: `${percent}% (${medal ?? "no medal"})` };
}

/** The next medal to go for and its time: { medal, ms }, or null with gold (or no medals). */
function nextOf(player, boss) {
  const times = timesOf(boss);
  if (!times) return null;
  const have = medalOf(player, boss);
  const medal = MEDALS[have ? MEDALS.indexOf(have) + 1 : 0];
  return medal ? { medal, ms: times[medal] } : null;
}

/** "best 1:58, silver at 1:45" / "bronze at 2:30" / "gold, best 1:12". */
function targetText(player, boss) {
  const best = bestOf(player, boss);
  const next = nextOf(player, boss);
  const bestText = best ? `best ${clock(best)}` : "no best yet";
  if (!next) return `gold, ${bestText}`;
  return `${best ? `${bestText}, ` : ""}${next.medal} at ${clock(next.ms, true)}`;
}

/**
 * The Boss log's medals line (its Status block), or null for a boss with no medals: the three
 * medals, the earned ones lit, then your best and the next target.
 */
function boardLine(player, boss) {
  if (!IdleWorld.active() || !timesOf(boss)) return null;
  const have = medalOf(player, boss);
  const earned = have ? MEDALS.slice(0, MEDALS.indexOf(have) + 1) : [];
  const hex = (rgb) => rgb.toString(16).padStart(6, "0");
  const medals = MEDALS.map((medal) => `<col=${hex(earned.includes(medal) ? COLOURS[medal] : COLOURS.dim)}>${TITLES[medal]}</col>`).join(" ");
  const best = bestOf(player, boss);
  const next = nextOf(player, boss);
  const bestText = best ? `Best ${clock(best)}` : "No best yet";
  return `${medals}  ${bestText}${next ? `, ${next.medal} at ${clock(next.ms, true)}` : ""}`;
}

/** The recap's and check-in card's line for an away boss run (`speed`: speedOf's): "Vorkath at 80% idle speed (bronze)". */
function recapLine(boss, speed) {
  return speed ? `${boss} at ${speed.percent}% idle speed (${speed.medal ?? "no medal"})` : null;
}

/** Whether the autopilot fights this boss for the player (its kills are idling, not yours): a boss, or a set boss's run. */
function autopilotFighting(player) {
  const request = { player, run: null };
  api.emitCustomEvent("autopilot:running", request);
  return request.run?.kind === "boss" || !!request.run?.boss;
}

/**
 * Whether the player's companion fights along ("companion:helping" { player, boss, start, helping }):
 * such a kill never earns or improves a medal. `start`: a new fight, which settles it.
 */
function withCompanion(player, boss, start = false) {
  const request = { player, boss, start, helping: false };
  api.emitCustomEvent("companion:helping", request);
  return request.helping === true;
}

/** "boss-mastery:fight-start": a normal fight against a boss with medals says what it is going for. */
function fightStart({ player, monster, trial }) {
  if (!IdleWorld.active() || !isReal(player)) return;
  // The companion (plugins/companion) decides now whether it joins, and says so.
  if (withCompanion(player, monster, true) || trial || !timesOf(monster) || autopilotFighting(player)) return;
  const target = targetText(player, monster);
  player.sendMessage(`<col=${CHAT_COLOUR}>${monster}: a normal kill, timed for medals (${target}).</col>`);
  const lesson = { player, on: false };
  api.emitCustomEvent("boss-coach:in-lesson", lesson); // the line is the lesson's
  if (!lesson.on) PrayerHint.setStatus(player, `${monster}: ${target}`, { ticks: FIGHT_LINE_TICKS });
}

/**
 * "boss-mastery:fight-timed": a counted fight. Not a trial or the autopilot's: its time is the
 * new medal best when faster, and a new medal is announced.
 */
function fightTimed({ player, monster, ms, trial, previous }) {
  if (!IdleWorld.active() || !isReal(player) || !monster) return;
  // Times saved this fight already: what it had before is what migrates.
  migrate(player, { [monster]: previous ?? 0 });
  if (PrayerHint.statusOf(player)?.startsWith(`${monster}:`)) PrayerHint.clearStatus(player);
  if (trial || !(ms > 0) || autopilotFighting(player) || withCompanion(player, monster)) return;
  record(player, monster, ms);
}

/** "barrows:hill-set-start": a set of the six brothers begun, timed for Barrows' medals. */
function barrowsSetStart({ player }) {
  fightStart({ player, monster: "Barrows", trial: false });
}

/** "barrows:hill-set-timed": a full set of the brothers, its time said and counted like a kill's. */
function barrowsSetTimed({ player, ms }) {
  if (!IdleWorld.active() || !isReal(player) || !(ms > 0)) return;
  if (!autopilotFighting(player)) player.sendMessage(`<col=${CHAT_COLOUR}>Barrows set time: ${clock(ms)}.</col>`);
  fightTimed({ player, monster: "Barrows", ms, trial: false, previous: null });
}

/**
 * "idle-medals:run-timed" { player, boss, ms, what }: a whole run timed by its own content (a raid run's
 * rooms and final boss, RaidRuns.IdleWorld.js), or with `what` "kill" a fight that is (the Hunllefs), said and counted like a kill's.
 */
function runTimed({ player, boss, ms, what = "run" }) {
  if (!IdleWorld.active() || !isReal(player) || !boss || !(ms > 0)) return;
  player.sendMessage(`<col=${CHAT_COLOUR}>${boss} ${what} time: ${clock(ms)} (${targetText(player, boss)}).</col>`);
  fightTimed({ player, monster: boss, ms, trial: false, previous: null });
}

/** Saves a kill time that counts; returns the new medal, or null. */
function record(player, boss, ms) {
  const before = medalOf(player, boss);
  const saved = { ...(player.getAttribute(BEST_ATTRIBUTE) ?? {}) };
  if (Number(saved[boss]) > 0 && ms >= Number(saved[boss])) return null;
  saved[boss] = ms;
  player.setAttribute(BEST_ATTRIBUTE, saved);
  const after = medalOf(player, boss);
  if (!after || after === before) return null;
  player.sendMessage(`<col=${CHAT_COLOUR}>${TITLES[after]} medal for ${boss} (${clock(ms)})! Idle speed against it is now ${Math.round(DATA.factors[after] * 100)}%.</col>`);
  return after;
}

/** The (?) help's line. */
function helpLine() {
  const pct = (key) => `${Math.round(DATA.factors[key] * 100)}%`;
  return `kill a boss yourself fast enough for a bronze, silver or gold time and idling it runs at ${pct("bronze")}, ${pct("silver")} or ${pct("gold")} speed (${pct("none")} without a medal). Trial kills and kills with your companion don't count.`;
}

function attach(pluginApi) {
  api = pluginApi;
  pluginApi.persistAttribute(BEST_ATTRIBUTE, {});
  pluginApi.persistAttribute(MIGRATED_ATTRIBUTE, false);
  pluginApi.onPlayerLogin(({ player }) => isReal(player) && migrate(player));
  pluginApi.onCustomEvent("boss-mastery:fight-start", fightStart);
  pluginApi.onCustomEvent("boss-mastery:fight-timed", fightTimed);
  pluginApi.onCustomEvent("barrows:hill-set-start", barrowsSetStart);
  pluginApi.onCustomEvent("barrows:hill-set-timed", barrowsSetTimed);
  pluginApi.onCustomEvent("idle-medals:run-timed", runTimed);
}

module.exports = {
  attach, timesOf, medalFor, medalOf, bestOf, factorOf, speedOf, nextOf, targetText, boardLine, recapLine, helpLine, migrate, clock,
  MEDALS, DATA, BEST_ATTRIBUTE, MIGRATED_ATTRIBUTE,
  _test: { fightStart, fightTimed, record, barrowsSetStart, barrowsSetTimed, runTimed },
};
