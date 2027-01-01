/**
 * What the companion does by itself while the player is skilling: it farms a boss, or (from
 * `slayerSolo`) works on the player's Slayer task. `state.job` says which; null keeps it home.
 *
 * - It leaves when the player trains anything but combat, online or as they log out, and is back
 *   beside them the moment they fight a boss or a monster of their task.
 * - Bosses: the one picked in the window, else the hardest one the player has beaten with a silver medal
 *   or better that its gear is good for. BossAway's own maths with only the companion fighting, at
 *   `solo.share` of its power (all of it at 99), with the boss's usual respawn and bank trips. No medal
 *   speed, momentum, or relic and sacrifice bonuses; the drop table is rolled for the player as on any away kill.
 * - Slayer: the task's monster at the same share; the kills count for the task and the loot is banked,
 *   the player gets no Slayer XP, and it ends with the task.
 * - Supplies come from the bank only. The first to run out ends it, and so do 24 hours.
 *
 * A trip is settled from the clock (`settle`), however often that happens: `settledAt` only moves
 * forward, so a clock set back pays nothing and nothing is paid twice; what's left of a kill and of a
 * used-up potion is kept for the next time. The time counts before the loot is handed out, and both
 * are in the same player save. Everything runs in the reward scope: idle mode doesn't measure it.
 */
const State = require("./State.Companion");
const Gear = require("./Gear.Companion");
const Fight = require("./Fight.Companion");
const BossAway = require("../../idleworld/BossAway.IdleWorld");
const FightBoosts = require("../../idleworld/FightBoosts.IdleWorld");
const SlayerAway = require("../../idleworld/SlayerAway.IdleWorld");
const AwaySupplies = require("../../idleworld/AwaySupplies.IdleWorld");
const Medals = require("../../idleworld/Medals.IdleWorld");
const RewardScope = require("../../idle/RewardScope.Idle");

const { DATA } = State;
const HOUR = 3_600_000;
const LONGEST = DATA.solo.hours * HOUR;
/** Skilling this recently, with no fight this recently, sends it off. */
const SKILLING_MS = 60_000;
const FOUGHT_MS = 20_000;
/** After it couldn't leave, or came home by itself, it's tried again this much later. */
const RETRY_MS = 5 * 60_000;
const TICKS_PER_HOUR = 6000;

let core;
const bind = (pluginApi) => { core = pluginApi.core; };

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

/** Every boss with medal times that can be idled, in the Boss log's order: [{ boss, npcId, raid, tier }]. */
let listed = null;
function bosses() {
  if (!listed) {
    const { TIERS } = require("../../bossmastery/mastery/Data.BossMastery");
    listed = TIERS.flatMap((tier) => tier.bosses.map((boss) => ({ boss, tier: tier.index + 1 }))).filter(({ boss }) => Medals.timesOf(boss) && npcOf(boss) !== null && !BossAway.isInside(boss))
      .map((entry) => ({ ...entry, npcId: npcOf(entry.boss), raid: State.RAIDS.has(entry.boss) }));
  }
  return listed;
}

/** Why it can't be sent to a boss alone yet, or null. */
function closed(player, boss) {
  if (State.RAIDS.has(boss)) return "Raids are for the two of you.";
  if (!State.isBeaten(player, boss)) return "Beat it yourself first.";
  const medal = Medals.medalOf(player, boss);
  if (Medals.MEDALS.indexOf(medal) < Medals.MEDALS.indexOf(DATA.solo.medal)) return "Win a silver medal to send them alone.";
  return null;
}

/** The offensive prayers a trip pays for: your best of each style, with prayer potions in the bank. */
function prayersOf(player) {
  const counts = BossAway.held(player);
  if (!Object.keys(BossAway.DATA.restores).some((family) => BossAway.familyDoses(counts, family) > 0)) return [];
  return Object.keys(BossAway.DATA.prayers.offensive).map((style) => FightBoosts.offensive(player, style)?.name).filter(Boolean);
}

/**
 * How a trip goes at a level (its own, unless the trip has kept one): { fight, supplies, pools, counts,
 * kills (the bank covers), runsOut, reason, killsPerHour }. `task`: a monster of the Slayer task, not a boss.
 */
function plan(player, companion, npcId, { boss = null, task = false, level = State.levelOf(companion) } = {}) {
  return BossAway.fromBank(() => Gear.steady(player, prayersOf(player), () => planned(player, companion, npcId, boss, task, level)));
}
function planned(player, companion, npcId, boss, task, level) {
  const fight = BossAway.estimate(player, npcId, { team: Fight.teamAlone(player, companion, boss, level) });
  if (!(fight.killsPerHour > 0)) return { fight, reason: Gear.armedStyles(companion).length ? SlayerAway.cantHurt(fight, companion.name) : `${companion.name} has no weapon.` };
  // The supplies as its own gear needs them (an anti-dragon shield worn, a prayer bonus).
  const style = fight.companion.parts[0].style;
  const supplies = Gear.dressed(player, companion, style, () => BossAway.suppliesPerKill(player, npcId, fight, { trip: true }));
  if (supplies.missing.length) return { fight, reason: `Needs ${supplies.missing.map(BossAway.needName).join(" and ")}.` };
  const pools = BossAway.pools(player, supplies);
  const counts = BossAway.held(player);
  let kills = Infinity;
  let runsOut = null;
  for (const pool of pools) {
    const covers = Math.max(0, Math.floor((pool.have(counts) - (companion.debt[pool.key] ?? 0)) / pool.perKill + 1e-9));
    if (covers < kills) { kills = covers; runsOut = pool.label; }
  }
  // A monster of a task is one of many: on to the next, as the player's own Slayer goes.
  const killsPerHour = task ? TICKS_PER_HOUR / (fight.fightTicks + SlayerAway.settings().killOverheadTicks) : fight.killsPerHour;
  return { fight, supplies, pools, counts, kills, runsOut, killsPerHour, reason: kills < 1 ? `Your bank is out of ${runsOut}.` : null };
}

// ---------------------------------------------------------------- where it goes

/** The bosses it may farm alone. */
const open = (player) => bosses().filter(({ boss }) => !closed(player, boss));
/**
 * The boss it goes to: the picked one while it's open, else of the hardest tier with one it can fight, the one
 * where it does best against a silver medal's pace. Returns { boss, npcId, plan } or { reason }.
 */
function target(player, companion) {
  const all = open(player);
  if (!all.length) return { reason: "Win a silver medal at a boss first." };
  const { target: picked } = State.stateOf(player);
  const chosen = all.find(({ boss }) => boss === picked);
  if (chosen) return { ...chosen, plan: plan(player, companion, chosen.npcId, { boss: chosen.boss }) };
  let reason = null;
  for (const tier of [...new Set(all.map((entry) => entry.tier))].sort((a, b) => b - a)) {
    const able = all.filter((entry) => entry.tier === tier).map((entry) => ({ ...entry, plan: plan(player, companion, entry.npcId, { boss: entry.boss }) }));
    reason ??= able[0].plan.reason;
    const best = able.filter((entry) => !entry.plan.reason)
      .sort((a, b) => b.plan.killsPerHour * State.parSeconds(b.boss, b.npcId) - a.plan.killsPerHour * State.parSeconds(a.boss, a.npcId))[0];
    if (best) return best;
  }
  return { reason };
}

/** The player's Slayer task as it can work on it: { npcId, name, left } or { reason }. */
function taskOf(player) {
  const task = SlayerAway.currentTask(player);
  if (!task?.count) return { reason: "You have no Slayer task." };
  const Data = require("../../skills/slayer/Data.Slayer");
  if (task.taskId === Data.BOSS_TASK_ID) return { reason: "Boss tasks are yours to do." };
  const npcId = SlayerAway.monsterFor(player)?.npcId;
  if (!Number.isInteger(npcId)) return { reason: `Your task (${task.name}) is only in the Wilderness.` };
  return { npcId, name: task.name, left: task.count, id: `${task.master}:${task.taskId}` };
}

/** The jobs open at its level: "boss", "slayer". */
const jobs = (companion) => [State.can(State.levelOf(companion), "solo") ? "boss" : null, State.can(State.levelOf(companion), "slayerSolo") ? "slayer" : null].filter(Boolean);
/** What it does while the player is skilling, or null: the picked job, as far as its level goes. */
function jobOf(player) {
  const state = State.stateOf(player);
  return state.companion && jobs(state.companion).includes(state.job) ? state.job : null;
}
/** Picks a job (null: stay home). One that's out on the other comes home. */
function setJob(player, job, now = Date.now()) {
  const state = State.stateOf(player);
  state.job = job;
  tried.delete(player);
  if (state.companion?.trip && state.companion.trip.job !== job) callHome(player, state.companion, "You called them back.", now);
}
/** Picks the boss it farms (null: it chooses). A trip to another one ends. */
function setTarget(player, boss, now = Date.now()) {
  const state = State.stateOf(player);
  state.target = boss;
  tried.delete(player);
  const trip = state.companion?.trip;
  if (trip?.job === "boss" && boss && trip.boss !== boss) callHome(player, state.companion, "You picked another boss.", now);
}

/** Sends it off to its job. Returns a reason it can't go, or null. */
function send(player, now = Date.now()) {
  const state = State.stateOf(player);
  const { companion } = state;
  const job = companion ? jobOf(player) : null;
  if (!job) return "Nothing to do.";
  if (companion.trip) return null;
  if (!Gear.armedStyles(companion).length) return `${companion.name} has no weapon.`;
  companion.debt = {};
  let trip;
  if (job === "slayer") {
    const task = taskOf(player);
    if (task.reason) return task.reason;
    const made = plan(player, companion, task.npcId, { task: true });
    if (made.reason) return made.reason;
    trip = { boss: task.name, npcId: task.npcId, task: task.id, msPerKill: HOUR / made.killsPerHour };
  } else {
    const goal = target(player, companion);
    if (goal.reason ?? goal.plan.reason) return goal.reason ?? goal.plan.reason;
    trip = { boss: goal.boss, npcId: goal.npcId, msPerKill: HOUR / goal.plan.killsPerHour };
  }
  // As it left: its pace is the one it was sent with, so it doesn't matter how often it's settled.
  companion.trip = { job, ...trip, level: State.levelOf(companion), startedAt: now, settledAt: now, progress: 0, kills: 0 };
  State.say(player, `${companion.name} sets off for ${job === "slayer" ? `your task: ${trip.boss}` : State.shown(trip.boss)}.`);
  return null;
}

// ---------------------------------------------------------------- when it goes and comes back

const skilledAt = new WeakMap(); // player -> when they last trained anything but combat
const foughtAt = new WeakMap(); // player -> when they last fought anything
const tried = new WeakMap(); // player -> { at, reason }: it couldn't leave
let combat = null;
const isCombat = (skill) => {
  combat ??= new Set([core.Skill.ATTACK, core.Skill.STRENGTH, core.Skill.DEFENCE, core.Skill.HITPOINTS, core.Skill.RANGED, core.Skill.SLAYER]);
  return combat.has(skill);
};
/** The player trained a skill (a reward's XP is no training). */
function trained({ player, skill, experience }, now = Date.now()) {
  if (!(experience > 0) || isCombat(skill) || RewardScope.active() || !State.isReal(player) || !State.hasOne(player)) return;
  if (State.ask("rewards:lamp-xp", { player, lamp: false }).lamp) return;
  skilledAt.set(player, now);
}
/** The player hurt some monster: they aren't skilling just now. */
const hurt = (player, now = Date.now()) => { if (State.hasOne(player)) foughtAt.set(player, now); };
/** The player fights a boss or their task: it comes back beside them. */
function fought(player, now = Date.now()) {
  if (!State.hasOne(player)) return;
  foughtAt.set(player, now);
  const companion = State.companionOf(player);
  if (companion?.trip && !companion.trip.last) callHome(player, companion, "Back beside you for the fight.", now);
}
const skilling = (player, now) => now - (skilledAt.get(player) ?? -Infinity) < SKILLING_MS && now - (foughtAt.get(player) ?? -Infinity) > FOUGHT_MS;

/** Sends it off when the player is skilling. A reason it can't go is said once. */
function consider(player, now = Date.now()) {
  const companion = State.companionOf(player);
  if (!companion || companion.trip || !jobOf(player) || !skilling(player, now) || Fight.fighting(player)) return;
  const last = tried.get(player);
  if (last && now - last.at < RETRY_MS && now >= last.at) return;
  const reason = send(player, now);
  if (!reason) return tried.delete(player);
  if (last?.reason !== reason) State.say(player, `${companion.name} stays home: ${reason}`);
  tried.set(player, { at: now, reason });
}
/** Why it stays home while the player skills, as last tried, or null. */
const staysFor = (player) => tried.get(player)?.reason ?? null;

/**
 * The player's own away run was fought with it beside them: a trip left running from before stops where
 * they were last seen online (it can't be in two places).
 */
function besideAway(player, companion) {
  if (!companion.trip) return;
  settle(player, Math.max(companion.trip.settledAt, Number(State.stateOf(player).seenAt) || 0));
  if (companion.trip) home(companion, "Back beside you for the fight.");
}

/** When something next happens on a trip. */
const nextDue = (trip) => Math.min(endsAt(trip), trip.settledAt + Math.max(1, trip.msPerKill - trip.progress));
const endsAt = (trip) => trip.startedAt + LONGEST;

/** Pays out its trip up to `now`. Returns whether it came home. */
function settle(player, now = Date.now()) {
  const companion = State.isReal(player) ? State.companionOf(player) : null;
  if (!companion?.trip || companion.trip.last || !(now > companion.trip.settledAt)) return false;
  RewardScope.run(player, () => settleOne(player, companion, now));
  if (companion.trip) return false;
  tried.set(player, { at: now, reason: companion.last?.why ?? null });
  return true;
}
/** A trip from before the companion replaced the Squad: paid up to `now`, then over (Migration.Companion.js). */
function settleLast(player, one, now) {
  if (now > one.trip.settledAt) RewardScope.run(player, () => settleOne(player, one, now));
  if (one.trip) home(one, "Your squad became one companion.");
}

function settleOne(player, companion, now) {
  const { trip } = companion;
  const upTo = Math.min(now, endsAt(trip));
  if (!(upTo > trip.settledAt)) return home(companion, `${DATA.solo.hours} hours are up.`);
  const passed = trip.progress + (upTo - trip.settledAt);
  let kills = Math.floor(passed / trip.msPerKill + 1e-9);
  // The time is spent before anything is handed out: it can't be paid again.
  trip.settledAt = upTo;
  trip.progress = passed - kills * trip.msPerKill;
  let stopped = null;
  const task = trip.job === "slayer" ? SlayerAway.currentTask(player) : null;
  if (trip.job === "slayer" && (!task?.count || `${task.master}:${task.taskId}` !== trip.task)) return home(companion, "The task is over.");
  if (kills > 0) {
    if (task) kills = Math.min(kills, task.count);
    const made = plan(player, companion, trip.npcId, { boss: task ? null : trip.boss, task: !!task, level: trip.level });
    if (!made.pools) return home(companion, made.reason);
    if (made.kills < kills) {
      kills = made.kills;
      stopped = `Out of ${made.runsOut}.`;
    }
    if (kills > 0) stopped = pay(player, companion, made, kills) ?? stopped;
  }
  if (!stopped && upTo >= endsAt(trip)) stopped = `${DATA.solo.hours} hours are up.`;
  if (stopped) home(companion, stopped);
}

const add = (list, entries) => { for (const [id, amount] of entries) list[id] = (list[id] ?? 0) + amount; };

/** `kills` kills of a trip: supplies, loot, kill count, half XP. Returns a reason it has to end, or null. */
function pay(player, companion, { fight, pools }, kills) {
  const { trip } = companion;
  const used = new Map();
  BossAway.fromBank(() => {
    for (const pool of pools) {
      const due = pool.perKill * kills + (companion.debt[pool.key] ?? 0);
      companion.debt[pool.key] = due <= 1e-9 ? due : due - (Number(pool.take(due, used)) || 0);
    }
  });
  Gear.keepItems(companion);
  let over = null;
  if (trip.job === "slayer") {
    const count = State.ask("slayer:idle-kills", { player, kills, pointsMultiplier: SlayerAway.settings().pointsShare * SlayerAway.awayModifiers(player).slayerPointsFactor, completed: false });
    if (count.completed) over = "Your task is done.";
  }
  const made = new Map();
  const credited = [];
  let full = null;
  if (fight.set) {
    full = BossAway.setLoot(player, fight, kills, made, credited, {
      bankLoot: (_player, loot, scale, into) => State.ask("idle:plain-loot", { player, loot, scale, made: into, full: null }).full,
    });
  } else full = State.ask("idle:plain-loot", { player, killed: { [trip.npcId]: kills }, kills, made, credited, full: null }).full;
  trip.kills += kills;
  add(trip.made ??= {}, made);
  const xp = trip.job === "slayer" ? (DATA.level.xpPerHour * trip.msPerKill) / HOUR : State.xpPerKill(trip.boss, trip.npcId);
  const { from, to } = State.addXp(player, companion, xp * DATA.level.soloShare * kills, { quiet: true });
  const news = companion.news ??= { boss: trip.boss, kills: 0, made: {}, used: {}, from, to, stopped: null };
  news.kills += kills;
  news.to = to;
  add(news.made, made);
  add(news.used, used);
  add(news.charges ??= {}, AwaySupplies.chargesUsed(used));
  return full ?? over;
}

function home(companion, why, quiet = false) {
  const { boss, kills, made } = companion.trip;
  // Called back before its first kill: nothing to tell.
  if (kills || companion.news || !quiet) companion.news ??= { boss, kills: 0, made: {}, used: {}, from: State.levelOf(companion), to: State.levelOf(companion), stopped: null };
  if (companion.news) companion.news.stopped = why;
  companion.last = { boss, kills, why, best: bestOf(made ?? {}, 3) };
  companion.trip = null;
  companion.debt = {};
}

/** Calls it back, with what it has made so far. */
function callHome(player, companion, why = "You called them back.", now = Date.now()) {
  settle(player, now);
  if (companion.trip) home(companion, why, true);
}

/** Moves the clock of the trip on (testing: "agent:advance-time"). */
function advance(player, ms) {
  const trip = State.companionOf(player)?.trip;
  if (!trip || !(ms > 0)) return false;
  trip.startedAt -= ms;
  trip.settledAt -= ms;
  return true;
}

// ---------------------------------------------------------------- telling

const fmt = (value) => Math.floor(value).toLocaleString("en-US");
const priceOf = (id) => Number(core.ItemDefinition.forId(Number(id))?.getValue?.()) || 0;
/** The most valuable of what a trip made: [[id, amount]]. */
const bestOf = (made, most) => Object.entries(made).map(([id, amount]) => [Number(id), amount]).sort((a, b) => priceOf(b[0]) * b[1] - priceOf(a[0]) * a[1]).slice(0, most);

/** What trips brought since it was last told, and forgets it: [{ name, news }]. */
function takeNews(player) {
  const state = State.stateOf(player);
  const told = [...state.farewell];
  state.farewell = [];
  if (state.companion?.news) {
    told.unshift({ name: state.companion.name, news: state.companion.news });
    state.companion.news = null;
  }
  return told;
}
const levelText = (from, to) => (to > from ? `Level ${from} to ${to}` : `Level ${to}`);

/** The three supplies most used, in words, or null. */
function suppliesOf(news) {
  const list = [...Object.entries(news.used).map(([id, amount]) => [Gear.itemName(id), amount]), ...Object.entries(news.charges ?? {})];
  return list.sort((a, b) => b[1] - a[1]).slice(0, 3).map(([name, amount]) => `${fmt(amount)} ${name}`).join(", ") || null;
}

/** The recap's part for a trip (Recap.Idle.js companionRows). */
function recapOf({ name, news }) {
  const used = Object.entries(news.used).map(([id, amount]) => [Number(id), amount]);
  return {
    name, boss: State.shown(news.boss), kills: news.kills, about: news.kills ? `${fmt(news.kills)} kill${news.kills === 1 ? "" : "s"}` : "No kills yet",
    best: bestOf(news.made, 3), supplies: suppliesOf(news),
    level: levelText(news.from, news.to), stopped: news.stopped, made: Object.entries(news.made).map(([id, amount]) => [Number(id), amount]), used,
  };
}
/** A trip in one chat line. */
function lineOf({ name, news }) {
  const best = bestOf(news.made, 2).map(([id, amount]) => `${fmt(amount)} ${Gear.itemName(id)}`).join(", ");
  const done = news.kills ? `${fmt(news.kills)} x ${State.shown(news.boss)}${best ? ` (${best})` : ""}` : `no kills at ${State.shown(news.boss)}`;
  return `${name}: ${done}.${news.to > news.from ? ` Now level ${news.to}.` : ""}${news.stopped ? ` Home: ${news.stopped}` : ""}`;
}

module.exports = {
  bind, npcOf, bosses, closed, open, plan, target, taskOf, jobs, jobOf, setJob, setTarget, send, trained, fought, consider, staysFor, hurt, besideAway, settle, settleLast, nextDue, endsAt, callHome, advance,
  takeNews, recapOf, bestOf, lineOf, levelText, fmt, HOUR, LONGEST,
};
