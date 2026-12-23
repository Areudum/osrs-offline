/**
 * The Squad's companions: who has joined, their level, what each level opens, and who stands beside
 * the player. All of it is one saved object (`squad:state`), written by the same player save as the
 * bank their gear comes from.
 *
 * - Joining (data/squad.json `recruit`): a first tier II boss, a first tier III boss that isn't a raid,
 *   and a first raid, as boss gear locks count them ("gear-locks:beaten": kills made yourself, the
 *   ones already on the account too, never trials). Each step lets the player pick who joins.
 * - Levels, 1 to 99 on the game's own XP curve, only from bosses killed with them.
 * - Beside the player: one companion, two when both are 60, three when all are 90; never one on a trip.
 */
const DATA = require("../data/squad.json");
const Medals = require("../../idleworld/Medals.IdleWorld");
const BossAway = require("../../idleworld/BossAway.IdleWorld");
const Mastery = require("../../bossmastery/mastery/Data.BossMastery");

/** { members: [{ key, name, xp, worn: { slot: item }, pack: [item], beside, debt, trip, news }], alone, target, raid: { day, count }, told, seenAt } */
const STATE_ATTRIBUTE = "squad:state";
const COLOUR = "8a4a00";
const RAIDS = new Set(DATA.raids);

let api;
let core;
const bind = (pluginApi) => { api = pluginApi; core = pluginApi.core; };

const isReal = (player) => player?.isPlayer?.() === true && player.isPlayerBot?.() !== true;
const say = (player, words) => player.sendMessage(`<col=${COLOUR}>${words}</col>`);
const ask = (name, request) => { api.emitCustomEvent(name, request); return request; };
const shown = (boss) => String(boss).replace(/^(.*), The$/, "The $1");

function stateOf(player) {
  let state = player.getAttribute(STATE_ATTRIBUTE);
  if (!state || typeof state !== "object") {
    state = {};
    player.setAttribute(STATE_ATTRIBUTE, state);
  }
  state.members ??= [];
  state.alone ??= true;
  state.target ??= null;
  state.raid ??= { day: "", count: 0 };
  state.told ??= 0;
  for (const member of state.members) {
    member.worn ??= {};
    member.pack ??= [];
    member.debt ??= {};
    member.trip ??= null;
    member.news ??= null;
  }
  return state;
}
const membersOf = (player) => stateOf(player).members;
const memberOf = (player, key) => membersOf(player).find((member) => member.key === key) ?? null;
const infoOf = (key) => DATA.companions.find((entry) => entry.key === key) ?? null;

// ---------------------------------------------------------------- joining

const isBeaten = (player, boss) => ask("gear-locks:beaten", { player, boss, beaten: false }).beaten === true;

function stepDone(player, step) {
  if (step.raid) return DATA.raids.some((boss) => isBeaten(player, boss));
  return Mastery.TIERS[step.tier - 1].bosses.some((boss) => (step.tier < 3 || !RAIDS.has(boss)) && isBeaten(player, boss));
}

/** Each step with whether it's done. */
const steps = (player) => DATA.recruit.map((step) => ({ ...step, done: stepDone(player, step) }));
/** How many more companions may join now. */
const picks = (player) => Math.max(0, steps(player).filter((step) => step.done).length - membersOf(player).length);
/** Who hasn't joined yet. */
const candidates = (player) => DATA.companions.filter(({ key }) => !memberOf(player, key));

/** The picked companion joins, when a step allows it; returns the member or null. */
function recruit(player, key) {
  const info = infoOf(key);
  if (!info || memberOf(player, key) || picks(player) < 1) return null;
  const members = membersOf(player);
  members.push({ key, name: info.name, xp: 0, worn: {}, pack: [], beside: members.length === 0, debt: {}, trip: null, news: null });
  say(player, `${info.name} joins your squad. Give them gear from your bank (::squad).`);
  return memberOf(player, key);
}

/** Says once per step that someone wants to join. */
function announcePicks(player) {
  const state = stateOf(player);
  const done = steps(player).filter((step) => step.done).length;
  if (done <= state.told) return;
  state.told = done;
  if (picks(player) > 0) say(player, "A companion wants to join your squad! Open Squad in the hub menu, or type ::squad.");
}

// ---------------------------------------------------------------- names

/** A companion's new name: letters, digits, spaces, hyphens; 2 to 12 of them. Returns it, or null. */
function rename(player, key, words) {
  const member = memberOf(player, key);
  const name = String(words ?? "").replace(/[^A-Za-z0-9 -]/g, "").replace(/\s+/g, " ").trim().slice(0, 12).trim();
  if (!member || name.length < 2) return null;
  member.name = name[0].toUpperCase() + name.slice(1);
  return member.name;
}

// ---------------------------------------------------------------- levels

const MASTER = DATA.masterLevel;
const levelAt = (xp) => Math.max(1, Math.min(MASTER, core.SkillManager.getLevelForExperience(Math.floor(xp))));
const levelOf = (member) => levelAt(member.xp);
const xpFor = (level) => core.SkillManager.getExperienceForLevel(level);
/** How far into the level: 0 to 1 (1 at 99). */
function progressOf(member) {
  const level = levelOf(member);
  if (level >= MASTER) return 1;
  return (member.xp - xpFor(level)) / Math.max(1, xpFor(level + 1) - xpFor(level));
}

const between = ([low, high], from, to, level) => low + (high - low) * Math.max(0, Math.min(1, (level - from) / (to - from)));
/** The share of its gear's damage a companion deals beside the player. */
const besideShare = (level) => between(DATA.share.beside, 1, MASTER, level);
/** And on a trip of its own. */
const tripShare = (level) => (level >= MASTER ? DATA.share.tripMaster : between(DATA.share.trip, DATA.trips.level, MASTER - 1, level));

/** What each level opens, for the window. */
const LADDER = [
  { level: 1, name: "At your side", text: "Fights bosses and raids with you. Every level hits harder." },
  { level: DATA.loot.level, name: "Looter", text: `Saves ${DATA.loot.seconds} seconds a kill. One Looter is enough.` },
  { level: DATA.moves.level, name: "Signature move", text: "Melee: Sunder, 10% less Defence. Ranged: Pierce, 5% of its health each minute (20 at most). Magic: Hex, 7% harder hits for all." },
  { level: DATA.duoLevel, name: "Duo", text: "Two companions at one boss, when both are 60." },
  { level: DATA.trips.level, name: "Own trips", text: "Farms a boss alone, where you hold a silver medal." },
  { level: DATA.moves.strongLevel, name: "Stronger move", text: "Sunder 20%, Pierce every 30 seconds, Hex 15%." },
  { level: DATA.squadLevel, name: "Full squad", text: "At 90 each: all three at one boss, or two on trips at once. Together, a raid a day." },
  { level: MASTER, name: "Master", text: "A cape, and trips half again as fast. All three at 99: two raids a day." },
];
const nextUnlock = (level) => LADDER.find((entry) => entry.level > level) ?? null;

/** The seconds a kill of this boss takes at a silver medal's pace, with its respawn and bank trips. */
function parSeconds(boss, npcId) {
  const settings = { ...BossAway.DATA.defaults, ...(BossAway.DATA.bosses[boss] ?? {}) };
  const silver = Medals.timesOf(boss)?.[DATA.trips.medal];
  const hitpoints = Number(core.NpcDefinition.forId(Number(npcId))?.getHitpoints?.()) || 0;
  const fight = silver ? silver / 1000 : Math.max(30, Math.min(900, hitpoints * DATA.level.secondsPerHitpoint));
  return fight + settings.respawnSeconds + settings.bankTripSeconds / settings.killsPerTrip;
}
const xpPerKill = (boss, npcId) => (DATA.level.xpPerHour * parSeconds(boss, npcId)) / 3600;

/** Adds XP; a level gained is said (unless `quiet`: the recap tells it). Returns { from, to }. */
function addXp(player, member, xp, { quiet = false } = {}) {
  const from = levelOf(member);
  member.xp = Math.min(200_000_000, member.xp + Math.max(0, xp));
  const to = levelOf(member);
  if (to > from && !quiet) {
    say(player, `${member.name} is now level ${to}.`);
    for (const entry of LADDER) if (entry.level > from && entry.level <= to) say(player, `${member.name} unlocked ${entry.name}. ${entry.text}`);
  }
  return { from, to };
}

// ---------------------------------------------------------------- beside the player

const armed = (member) => Number(member.worn[core.Equipment.WEAPON_SLOT]?.id) > 0;

/** How many of these may be at one boss: all three at 90, two at 60, else one. */
function mostBeside(members) {
  const low = Math.min(...members.map(levelOf));
  if (members.length >= 3) return low >= DATA.squadLevel ? 3 : 2;
  return low >= DATA.duoLevel ? members.length : 1;
}
const mayStand = (members) => members.length <= 1 || (members.length === 2 ? mostBeside(members) >= 2 : mostBeside(members) >= members.length);

/** The companions picked to stand beside the player who are home, as many as may (roster order). */
function chosen(player) {
  const home = membersOf(player).filter((member) => member.beside && !member.trip);
  const kept = [];
  for (const member of home) if (mayStand([...kept, member])) kept.push(member);
  return kept;
}
/** Those who can fight: with a weapon. */
const besideOf = (player) => chosen(player).filter(armed);

/** Picks a companion to fight along, or lets it rest; one too many swaps with the last. Returns a line to say, or null. */
function setBeside(player, key, wanted) {
  const member = memberOf(player, key);
  if (!member || member.trip) return member ? `${member.name} is on a trip.` : null;
  member.beside = wanted;
  if (!wanted) return null;
  const others = membersOf(player).filter((other) => other !== member && other.beside && !other.trip);
  let swapped = null;
  while (others.length && !mayStand([...others, member])) {
    swapped = others.pop();
    swapped.beside = false;
  }
  if (!swapped) return null;
  return others.length ? `Three companions at one boss opens when all are level ${DATA.squadLevel}.` : `Two companions at one boss opens when both are level ${DATA.duoLevel}.`;
}

const hasLooter = (members) => members.some((member) => levelOf(member) >= DATA.loot.level);

module.exports = {
  bind, DATA, STATE_ATTRIBUTE, RAIDS, LADDER, isReal, say, ask, shown, stateOf, membersOf, memberOf, infoOf, isBeaten, steps, picks, candidates,
  recruit, announcePicks, rename, levelAt, levelOf, xpFor, progressOf, besideShare, tripShare, nextUnlock, parSeconds, xpPerKill, addXp,
  armed, mayStand, chosen, besideOf, setBeside, hasLooter,
};
