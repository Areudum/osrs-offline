/**
 * A companion's own trip: it farms a boss alone while the player does anything else.
 *
 * - Where: a boss the player has beaten, holds a silver medal (or better) at, that the
 *   companion's gear can hurt. Raids are for the whole squad together (Raid.Squad.js).
 * - How: BossAway's own maths with only the companion fighting, at its trip share, with the boss's
 *   usual respawn and bank trips. No medal speed, momentum, or relic and sacrifice bonuses of the
 *   player's runs; the drop table is rolled for the player as on any away kill.
 * - Supplies come from the bank only. The first to run out ends it, and so do 24 hours.
 *
 * It is settled from the clock (`settle`), however often that happens: `settledAt` only moves
 * forward, so a clock set back pays nothing and nothing is paid twice; what's left of a kill and of a
 * used-up potion is kept for the next time. The time counts before the loot is handed out, and both
 * are in the same player save. Everything runs in the reward scope: idle mode doesn't measure it.
 */
const Roster = require("./Roster.Squad");
const Gear = require("./Gear.Squad");
const Fight = require("./Fight.Squad");
const BossAway = require("../../idleworld/BossAway.IdleWorld");
const SlayerAway = require("../../idleworld/SlayerAway.IdleWorld");
const AwaySupplies = require("../../idleworld/AwaySupplies.IdleWorld");
const Medals = require("../../idleworld/Medals.IdleWorld");
const RewardScope = require("../../idle/RewardScope.Idle");

const { DATA } = Roster;
const HOUR = 3_600_000;
const LONGEST = DATA.trips.hours * HOUR;

let api;
let core;
const bind = (pluginApi) => { api = pluginApi; core = pluginApi.core; };

/** The monster a boss is fought as, or null. */
const npcCache = new Map();
function npcOf(boss) {
  if (!npcCache.has(boss)) {
    let npcId = null;
    try { npcId = require("../../bossmastery/mastery/BossLog.BossMastery").idleNpcOf(boss); } catch { npcId = null; }
    npcCache.set(boss, Number.isInteger(npcId) ? npcId : null);
  }
  return npcCache.get(boss);
}

/** Every boss with medal times that can be idled, in the Boss log's order: [{ boss, npcId, raid }]. */
function bosses() {
  const { TIERS } = require("../../bossmastery/mastery/Data.BossMastery");
  return TIERS.flatMap((tier) => tier.bosses).filter((boss) => Medals.timesOf(boss) && npcOf(boss) !== null)
    .map((boss) => ({ boss, npcId: npcOf(boss), raid: Roster.RAIDS.has(boss) }));
}

/** Why nobody can be sent there yet, whoever goes, or null. */
function closed(player, boss) {
  if (Roster.RAIDS.has(boss)) return "Raids are for the squad together.";
  if (!Roster.isBeaten(player, boss)) return "Beat it yourself first.";
  const medal = Medals.medalOf(player, boss);
  if (Medals.MEDALS.indexOf(medal) < Medals.MEDALS.indexOf(DATA.trips.medal)) return "Needs a silver medal.";
  return null;
}

/** Why this companion can't leave at all now, or null. */
function stays(player, member) {
  const level = Roster.levelOf(member);
  if (level < DATA.trips.level) return `Own trips open at level ${DATA.trips.level}.`;
  if (!Roster.armed(member)) return `${member.name} has no weapon.`;
  const gone = Roster.membersOf(player).filter((other) => other !== member && other.trip);
  if (gone.length >= 2) return "Two are on a trip already.";
  if (gone.length && [member, ...gone].some((one) => Roster.levelOf(one) < DATA.squadLevel)) return `${gone[0].name} is on a trip. Two at once opens at level ${DATA.squadLevel} each.`;
  return null;
}

/**
 * How the companion's trip to a boss goes at a level (its own, unless the trip has kept one):
 * { fight, supplies, pools, counts, kills (the bank covers), runsOut, reason }.
 */
function plan(player, member, boss, level = Roster.levelOf(member)) {
  return BossAway.fromBank(() => Gear.steady(player, prayersOf(player), () => planned(player, member, boss, level)));
}

/** The offensive prayers a trip pays for: your best of each style, with prayer potions in the bank. */
function prayersOf(player) {
  const counts = BossAway.held(player);
  if (!Object.keys(BossAway.DATA.restores).some((family) => BossAway.familyDoses(counts, family) > 0)) return [];
  const level = player.getSkillManager().getMaxLevel(core.Skill.PRAYER);
  return Object.values(BossAway.DATA.prayers.offensive).map((list) => list.find(([needed]) => level >= needed)?.[1]).filter(Boolean);
}

function planned(player, member, boss, level) {
  const npcId = npcOf(boss);
  const fight = BossAway.estimate(player, npcId, { team: Fight.teamAlone(player, member, level) });
  if (!(fight.killsPerHour > 0)) return { fight, reason: SlayerAway.cantHurt(fight, member.name) };
  const supplies = Gear.inKit(player, member, () => BossAway.suppliesPerKill(player, npcId, fight, { trip: true }), { armed: true });
  if (supplies.missing.length) return { fight, reason: `Needs ${supplies.missing.map(BossAway.needName).join(" and ")}.` };
  const pools = BossAway.pools(player, supplies);
  const counts = BossAway.held(player);
  let kills = Infinity;
  let runsOut = null;
  for (const pool of pools) {
    const covers = Math.max(0, Math.floor((pool.have(counts) - (member.debt[pool.key] ?? 0)) / pool.perKill + 1e-9));
    if (covers < kills) { kills = covers; runsOut = pool.label; }
  }
  return { fight, supplies, pools, counts, kills, runsOut, reason: kills < 1 ? `Your bank is out of ${runsOut}.` : null };
}

/** Sends a companion off. Returns a reason it can't go, or null. */
function send(player, member, boss, now = Date.now()) {
  if (member.trip) return `${member.name} is on a trip already.`;
  const why = stays(player, member) ?? closed(player, boss);
  if (why) return why;
  member.debt = {};
  const planned = plan(player, member, boss);
  if (planned.reason) return planned.reason;
  // As it left: its pace is the one it was sent with, so it doesn't matter how often it's settled.
  member.trip = { boss, npcId: npcOf(boss), level: Roster.levelOf(member), startedAt: now, settledAt: now, msPerKill: HOUR / planned.fight.killsPerHour, progress: 0, kills: 0 };
  Roster.say(player, `${member.name} sets off for ${Roster.shown(boss)}.`);
  return null;
}

/** When something next happens on a trip. */
const nextDue = (trip) => Math.min(trip.startedAt + LONGEST, trip.settledAt + Math.max(1, trip.msPerKill - trip.progress));
const endsAt = (trip) => trip.startedAt + LONGEST;

/** Pays out every trip up to `now`. Returns the companions that came home. */
function settle(player, now = Date.now()) {
  const back = [];
  if (!Roster.isReal(player)) return back;
  // One after another, in the squad's order: two trips share one bank.
  for (const member of Roster.membersOf(player)) {
    if (!member.trip || !(now > member.trip.settledAt)) continue;
    RewardScope.run(player, () => settleOne(player, member, now));
    if (!member.trip) back.push(member);
  }
  return back;
}

function settleOne(player, member, now) {
  const { trip } = member;
  const upTo = Math.min(now, endsAt(trip));
  const passed = trip.progress + (upTo - trip.settledAt);
  let kills = Math.floor(passed / trip.msPerKill + 1e-9);
  // The time is spent before anything is handed out: it can't be paid again.
  trip.settledAt = upTo;
  trip.progress = passed - kills * trip.msPerKill;
  let stopped = null;
  if (kills > 0) {
    const planned = plan(player, member, trip.boss, trip.level);
    if (!planned.pools) return home(member, planned.reason);
    if (planned.kills < kills) {
      kills = planned.kills;
      stopped = `Out of ${planned.runsOut}.`;
    }
    if (kills > 0) stopped = pay(player, member, planned, kills) ?? stopped;
  }
  if (!stopped && upTo >= endsAt(trip)) stopped = `${DATA.trips.hours} hours are up.`;
  if (stopped) home(member, stopped);
}

const add = (list, entries) => { for (const [id, amount] of entries) list[id] = (list[id] ?? 0) + amount; };

/** `kills` kills of a trip: supplies, loot, kill count, half XP. Returns a reason it has to end, or null. */
function pay(player, member, { fight, pools }, kills) {
  const { trip } = member;
  const used = new Map();
  BossAway.fromBank(() => {
    for (const pool of pools) {
      const due = pool.perKill * kills + (member.debt[pool.key] ?? 0);
      member.debt[pool.key] = due <= 1e-9 ? due : due - (Number(pool.take(due, used)) || 0);
    }
  });
  Gear.keepItems(member);
  const made = new Map();
  const credited = [];
  let full = null;
  if (fight.set) {
    full = BossAway.setLoot(player, fight, kills, made, credited, {
      bankLoot: (_player, loot, scale, into) => Roster.ask("idle:plain-loot", { player, loot, scale, made: into, full: null }).full,
    });
  } else full = Roster.ask("idle:plain-loot", { player, killed: { [trip.npcId]: kills }, kills, made, credited, full: null }).full;
  trip.kills += kills;
  const { from, to } = Roster.addXp(player, member, Roster.xpPerKill(trip.boss, trip.npcId) * DATA.level.tripShare * kills, { quiet: true });
  const news = member.news ??= { boss: trip.boss, kills: 0, made: {}, used: {}, from, to, stopped: null };
  news.kills += kills;
  news.to = to;
  add(news.made, made);
  add(news.used, used);
  add(news.charges ??= {}, AwaySupplies.chargesUsed(used));
  return full;
}

function home(member, why) {
  const { boss, kills } = member.trip;
  member.news ??= { boss, kills: 0, made: {}, used: {}, from: Roster.levelOf(member), to: Roster.levelOf(member), stopped: null };
  member.news.stopped = why;
  member.last = { boss, kills, why };
  member.trip = null;
  member.debt = {};
}

/** Calls a companion back, with what it has made so far. */
function callHome(player, member, now = Date.now()) {
  settle(player, now);
  if (!member.trip) return;
  home(member, "You called them home.");
}

/** Moves the clock of the trips on (testing: "agent:advance-time"). */
function advance(player, ms) {
  let any = false;
  for (const { trip } of Roster.membersOf(player)) {
    if (!trip || !(ms > 0)) continue;
    trip.startedAt -= ms;
    trip.settledAt -= ms;
    any = true;
  }
  return any;
}

// ---------------------------------------------------------------- telling

const fmt = (value) => Math.floor(value).toLocaleString("en-US");
const priceOf = (id) => Number(core.ItemDefinition.forId(Number(id))?.getValue?.()) || 0;
/** The most valuable of what a trip made: [[id, amount]]. */
const bestOf = (made, most) => Object.entries(made).map(([id, amount]) => [Number(id), amount]).sort((a, b) => priceOf(b[0]) * b[1] - priceOf(a[0]) * a[1]).slice(0, most);

/** What a trip brought since it was last told, and forgets it: { member, news }[]. */
function takeNews(player) {
  const told = [];
  for (const member of Roster.membersOf(player)) {
    if (!member.news) continue;
    told.push({ member, news: member.news });
    member.news = null;
  }
  return told;
}
const levelText = (from, to) => (to > from ? `Level ${from} to ${to}` : `Level ${to}`);

/** The three supplies most used, in words, or null. */
function suppliesOf(news) {
  const list = [...Object.entries(news.used).map(([id, amount]) => [Gear.itemName(id), amount]), ...Object.entries(news.charges ?? {})];
  return list.sort((a, b) => b[1] - a[1]).slice(0, 3).map(([name, amount]) => `${fmt(amount)} ${name}`).join(", ") || null;
}

/** The recap's part for a trip (Recap.Idle.js squadRows). */
function recapOf({ member, news }) {
  const used = Object.entries(news.used).map(([id, amount]) => [Number(id), amount]);
  return {
    name: member.name, boss: Roster.shown(news.boss), about: news.kills ? `${fmt(news.kills)} kill${news.kills === 1 ? "" : "s"}` : "No kills yet",
    best: bestOf(news.made, 3), supplies: suppliesOf(news),
    level: levelText(news.from, news.to), stopped: news.stopped, made: Object.entries(news.made).map(([id, amount]) => [Number(id), amount]), used,
  };
}
/** A trip in one chat line. */
function lineOf({ member, news }) {
  const best = bestOf(news.made, 2).map(([id, amount]) => `${fmt(amount)} ${Gear.itemName(id)}`).join(", ");
  const done = news.kills ? `${fmt(news.kills)} x ${Roster.shown(news.boss)}${best ? ` (${best})` : ""}` : `no kills at ${Roster.shown(news.boss)}`;
  return `${member.name}: ${done}.${news.to > news.from ? ` Now level ${news.to}.` : ""}${news.stopped ? ` Home: ${news.stopped}` : ""}`;
}

module.exports = {
  bind, npcOf, bosses, closed, stays, plan, send, settle, nextDue, endsAt, callHome, advance, takeNews, recapOf, lineOf, levelText, fmt, HOUR, LONGEST,
};
