/**
 * The companion: who it is, its level and what each level opens. All of it is one saved object
 * (`companion:state`), written by the same player save as the bank its gear comes from.
 *
 * - It joins once the player has beaten a tier II boss themself, as boss gear locks count them
 *   ("gear-locks:beaten": the ones already on the account too, never trials). There is only one.
 * - Levels, 1 to 99 on the game's own XP curve, come from fighting. They open abilities; how hard it
 *   hits is up to its gear (Power.Companion.js).
 * - A save with the three-member Squad this replaced becomes a companion here (Migration.Companion.js).
 */
const DATA = require("../data/companion.json");
const Medals = require("../../idleworld/Medals.IdleWorld");
const BossAway = require("../../idleworld/BossAway.IdleWorld");
const Mastery = require("../../bossmastery/mastery/Data.BossMastery");

/**
 * { companion: { key, name, xp, items: { id: stored }, sets: { melee: { slot: id }, ranged, magic }, debt, trip, news, last } | null,
 *   leaving: [the same, of an old squad], owed: [stored items the bank had no room for], farewell: [{ name, news }],
 *   alone, idles (it joins the bosses you idle), target (the boss it farms alone, null: it chooses), job: "boss" | "slayer" | null, raid: { day, count }, moved, seenAt }
 */
const STATE_ATTRIBUTE = "companion:state";
/** The Squad's own saved object, of saves from before the companion. */
const OLD_ATTRIBUTE = "squad:state";
const COLOUR = "8a4a00";
const RAIDS = new Set(DATA.raids);
const STYLES = ["melee", "ranged", "magic"];

let api;
let core;
const bind = (pluginApi) => { api = pluginApi; core = pluginApi.core; };

const isReal = (player) => player?.isPlayer?.() === true && player.isPlayerBot?.() !== true;
const say = (player, words) => player.sendMessage(`<col=${COLOUR}>${words}</col>`);
const ask = (name, request) => { api.emitCustomEvent(name, request); return request; };
const shown = (boss) => String(boss).replace(/^(.*), The$/, "The $1");

const fresh = (key, name) => ({ key, name, xp: 0, items: {}, sets: { melee: {}, ranged: {}, magic: {} }, debt: {}, trip: null, news: null, last: null });

function stateOf(player) {
  let state = player.getAttribute(STATE_ATTRIBUTE);
  const old = player.getAttribute(OLD_ATTRIBUTE);
  if (!state || typeof state !== "object" || old) {
    const moved = old && typeof old === "object" ? require("./Migration.Companion").convert(old, state) : state ?? {};
    // Both in the same step, so both in the same save: the old squad's gear is in one place only.
    player.setAttribute(STATE_ATTRIBUTE, moved);
    if (old) player.setAttribute(OLD_ATTRIBUTE, null);
    state = moved;
  }
  state.companion ??= null;
  state.leaving ??= [];
  state.owed ??= [];
  state.farewell ??= [];
  state.alone ??= true;
  state.idles ??= true;
  state.target ??= null;
  if (state.job === undefined) state.job = "boss";
  state.raid ??= { day: "", count: 0 };
  return state;
}
const companionOf = (player) => stateOf(player).companion;
/** Whether the player has one, without making a state for everyone who hasn't. */
const hasOne = (player) => !!(player.getAttribute(STATE_ATTRIBUTE)?.companion || player.getAttribute(OLD_ATTRIBUTE)?.members?.length);
const lookOf = (companion) => (DATA.looks.find(({ key }) => key === companion.key) ?? DATA.looks[0]).look;

// ---------------------------------------------------------------- joining

const isBeaten = (player, boss) => ask("gear-locks:beaten", { player, boss, beaten: false }).beaten === true;
/** Whether the player has beaten a boss of the joining tier, or a harder one. */
const earned = (player) => Mastery.TIERS.slice(DATA.joinTier - 1).some((tier) => tier.bosses.some((boss) => isBeaten(player, boss)));
/** The bosses that bring it, for the window. */
const joinBosses = () => Mastery.TIERS[DATA.joinTier - 1].bosses.filter((boss) => !RAIDS.has(boss));

/** The companion joins, once the player has earned it. Returns it when it just did. */
function join(player) {
  const state = stateOf(player);
  if (state.companion || !earned(player)) return null;
  const { key, name } = DATA.looks[0];
  state.companion = fresh(key, name);
  say(player, `${name} joins you! Give them gear from your bank: open Companion in the hub menu, or type ::companion.`);
  return state.companion;
}

/** A new name: letters, digits, spaces, hyphens; 2 to 12 of them. Returns it, or null. */
function rename(player, words) {
  const companion = companionOf(player);
  const name = String(words ?? "").replace(/[^A-Za-z0-9 -]/g, "").replace(/\s+/g, " ").trim().slice(0, 12).trim();
  if (!companion || name.length < 2) return null;
  companion.name = name[0].toUpperCase() + name.slice(1);
  return companion.name;
}

// ---------------------------------------------------------------- levels

const { abilities } = DATA;
const MASTER = abilities.master;
const levelAt = (xp) => Math.max(1, Math.min(MASTER, core.SkillManager.getLevelForExperience(Math.floor(xp))));
const levelOf = (companion) => levelAt(companion.xp);
const xpFor = (level) => core.SkillManager.getExperienceForLevel(level);
/** How far into the level: 0 to 1 (1 at 99). */
function progressOf(companion) {
  const level = levelOf(companion);
  if (level >= MASTER) return 1;
  return Math.max(0, Math.min(1, (companion.xp - xpFor(level)) / Math.max(1, xpFor(level + 1) - xpFor(level))));
}
/** Whether an ability (data/companion.json `abilities`) is open at a level. */
const can = (level, ability) => level >= abilities[ability];

/** What each level opens, for the window. */
const LADDER = [
  { level: 1, name: "Fights beside you", text: "At every boss you've beaten yourself." },
  { level: abilities.looter, name: "Looter", text: `${DATA.loot.seconds} seconds faster per kill.` },
  { level: abilities.slayer, name: "Slayer partner", text: "Joins your Slayer tasks at half power." },
  { level: abilities.move, name: "Signature move", text: "Sunder, Pierce or Hex, by the set worn." },
  { level: abilities.bestSet, name: "Changes sets", text: "Best set for each monster in a fight." },
  { level: abilities.allMoves, name: "All three moves", text: "Picks the best one for each boss." },
  { level: abilities.superiors, name: "Superior hunter", text: "Superior monsters appear twice as often." },
  { level: abilities.solo, name: "Goes bossing alone", text: "While you're skilling." },
  { level: abilities.clues, name: "Clue finder", text: "Twice as many clue scrolls from bosses." },
  { level: abilities.strongMoves, name: "Stronger moves", text: "All three hit half again as hard." },
  { level: abilities.slayerSolo, name: "Works on your task", text: "Your Slayer task, while you're skilling." },
  { level: abilities.raid, name: "Daily raid together", text: "A raid chest a day." },
  { level: abilities.twoMoves, name: "Two moves at once", text: "The best two together." },
  { level: MASTER, name: "Skillcape", text: "A second daily raid and faster solo trips." },
];
const nextUnlock = (level) => LADDER.find((entry) => entry.level > level) ?? null;

/** The seconds a kill of this boss takes at a silver medal's pace, with its respawn and bank trips. */
function parSeconds(boss, npcId) {
  const settings = { ...BossAway.DATA.defaults, ...(BossAway.DATA.bosses[boss] ?? {}) };
  const silver = Medals.timesOf(boss)?.[DATA.solo.medal];
  const hitpoints = Number(core.NpcDefinition.forId(Number(npcId))?.getHitpoints?.()) || 0;
  const fight = silver ? silver / 1000 : Math.max(30, Math.min(900, hitpoints * DATA.level.secondsPerHitpoint));
  return fight + settings.respawnSeconds + settings.bankTripSeconds / settings.killsPerTrip;
}
const xpPerKill = (boss, npcId) => (DATA.level.xpPerHour * parSeconds(boss, npcId)) / 3600;

/** Adds XP; a level gained is said (unless `quiet`: the recap tells it). Returns { from, to }. */
function addXp(player, companion, xp, { quiet = false } = {}) {
  const from = levelOf(companion);
  companion.xp = Math.min(200_000_000, companion.xp + Math.max(0, xp));
  const to = levelOf(companion);
  if (to > from && !quiet) {
    say(player, `${companion.name} is now level ${to}.`);
    for (const entry of LADDER) if (entry.level > from && entry.level <= to) say(player, `${companion.name} unlocked ${entry.name}: ${entry.text}`);
  }
  return { from, to };
}

module.exports = {
  bind, DATA, STATE_ATTRIBUTE, OLD_ATTRIBUTE, RAIDS, STYLES, LADDER, isReal, say, ask, shown, fresh, stateOf, companionOf, hasOne, lookOf, isBeaten, earned, joinBosses, join,
  rename, levelAt, levelOf, xpFor, progressOf, can, nextUnlock, parSeconds, xpPerKill, addXp,
};
