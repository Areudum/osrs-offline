/**
 * The companion (Idle World, custom): one friend in gear you give them, who fights bosses, raids and
 * Slayer tasks with you, and works alone while you're skilling. The Guildmaster in the hub, the hub menu's
 * "Companion" and ::companion open its window.
 *
 * - companion/State.Companion.js: who it is, levels and what they open.
 * - companion/Gear.Companion.js: its three sets, real items out of your bank.
 * - companion/Power.Companion.js: what each piece adds to how hard it hits.
 * - companion/Fight.Companion.js: how it fights, away, in the autopilot's fights and beside you for real.
 * - companion/Solo.Companion.js: what it does alone. companion/Raid.Companion.js: the daily raid.
 * - companion/Visible.Companion.js: the companion in the world. companion/Window.Companion.js: the window.
 * - companion/Comments.Companion.js: what it says now and then (words only).
 * - companion/Migration.Companion.js: saves from the three-member Squad this replaced.
 * - data/companion.json, data/gear-power.json: every number.
 *
 * Trips are settled from the clock when you log in (after your own away run, which has first call on
 * the bank), every few seconds while you play and whenever the window is used. The Welcome back recap
 * tells what it did, else a chat line does.
 */
const IdleWorld = require("../idleworld/IdleWorld");
const State = require("./companion/State.Companion");
const Gear = require("./companion/Gear.Companion");
const Fight = require("./companion/Fight.Companion");
const Solo = require("./companion/Solo.Companion");
const Raid = require("./companion/Raid.Companion");
const Migration = require("./companion/Migration.Companion");
const Visible = require("./companion/Visible.Companion");
const Window = require("./companion/Window.Companion");
const Comments = require("./companion/Comments.Companion");

const CHECK_TICKS = 10;
/** Away longer than this, trips are told in the recap window rather than in chat. */
const RECAP_MS = 2 * 60_000;
/** Your own away run: while it waits to be paid, trips wait too. */
const IDLE_TASK_ATTRIBUTE = "idle:task";
const { announceMinutes } = State.DATA;

let api;
const said = new WeakMap(); // player -> when trips were last told in chat (or they arrived)
const arrived = new WeakMap(); // player -> ticks since login, until its trip is settled

/** Passed on to its comments once the login's away run is paid: that one is the recap's to tell. */
const heard = (say) => (event) => { if (event?.player && !arrived.has(event.player)) say(event); };

/** Logging in: Idle.plugin.js pays your own run first and asks for the companion's part of the recap. */
function loggedIn({ player }) {
  if (!State.isReal(player)) return;
  arrived.set(player, 0);
  said.set(player, Date.now());
}

/** What a trip up to now has to pay, once your own run has had its share of the bank. */
function settleAll(player, now = Date.now()) {
  if (State.stateOf(player).moved) Migration.finish(player, now);
  Solo.settle(player, now);
}

function recap(player) {
  const trips = Solo.takeNews(player);
  const beside = Fight.takeAwayNews(player);
  if (!trips.length && !beside) return null;
  return {
    comment: Comments.recapLine(player, trips, beside),
    trips: trips.map(Solo.recapOf),
    beside: beside ? [{ name: beside.name, about: `${beside.name} dealt ${Solo.fmt(beside.damage)} damage`, level: Solo.levelText(beside.from, beside.to) }] : [],
    lines: [...(beside ? [`${beside.name} dealt ${Solo.fmt(beside.damage)} damage.${beside.to > beside.from ? ` Now level ${beside.to}.` : ""}`] : []), ...trips.map(Solo.lineOf)],
  };
}

/** "idle-world:companion-away" { player } -> companion: your own away run is paid, now its trip. */
function away(request) {
  const { player } = request;
  if (!State.hasOne(player)) return;
  arrived.delete(player);
  settleAll(player);
  State.stateOf(player).seenAt = Date.now();
  request.companion = recap(player);
}

/** A few ticks after login, with no away run to be told: its trip has the recap for itself. */
function settleArrival(player) {
  const ticks = arrived.get(player);
  if (ticks === undefined) return true;
  if (player.getAttribute(IDLE_TASK_ATTRIBUTE)) return false;
  arrived.set(player, ticks + CHECK_TICKS);
  if (ticks < CHECK_TICKS) return false;
  arrived.delete(player);
  const state = State.stateOf(player);
  const now = Date.now();
  const gone = now - (Number(state.seenAt) || now);
  settleAll(player, now);
  if (gone >= RECAP_MS) {
    const companion = recap(player);
    if (companion) api.emitCustomEvent("idle:companion-recap", { player, away: gone, companion });
  }
  return true;
}

/** Trips told in chat: when one has ended, else once in a while. */
function tell(player, now) {
  const state = State.stateOf(player);
  const news = [state.companion?.news, ...state.farewell.map((entry) => entry.news)].filter(Boolean);
  if (!news.length) return;
  if (!news.some((entry) => entry.stopped) && now - (said.get(player) ?? 0) < announceMinutes * 60_000) return;
  said.set(player, now);
  for (const entry of Solo.takeNews(player)) State.say(player, Solo.lineOf(entry));
}

function process(event) {
  const { player } = event;
  if (!State.isReal(player)) return;
  Fight.process(event);
  Visible.process(player);
  if ((Visible.cycle() + player.getIndex()) % CHECK_TICKS) return;
  if (!State.hasOne(player)) {
    if (State.join(player)) Window.refresh(player);
    return;
  }
  if (!settleArrival(player)) return;
  const now = Date.now();
  const state = State.stateOf(player);
  // An away run that waits to be paid has first call on the bank.
  if (!player.getAttribute(IDLE_TASK_ATTRIBUTE)) {
    if (state.moved || (state.companion?.trip && Solo.nextDue(state.companion.trip) <= now)) settleAll(player, now);
    if (state.owed.length && !Gear.returnOwed(player)) State.say(player, "The rest of your gear is in your bank.");
    Solo.consider(player, now);
    tell(player, now);
  }
  Comments.greet(player, now);
  state.seenAt = now;
  Window.refresh(player);
}

/** Leaving with a skilling run going: it sets off too. */
function loggedOut({ player }) {
  if (State.isReal(player) && State.hasOne(player) && !player.getAttribute(State.OLD_ATTRIBUTE)) {
    try { Solo.consider(player); } catch (error) { console.warn("[companion] logout", error?.message); }
  }
  Fight.forget(player);
  Gear.forgetFights(player);
}

/** "agent:advance-time" (testing) { player, ms, handledBy }. */
function advanced({ player, ms, handledBy }) {
  if (player && State.hasOne(player) && Solo.advance(player, Number(ms))) handledBy?.push?.("Companion");
}

/** "companion:hub-status" { player, name, text }: the hub menu says when there's something to do. */
function hubStatus(request) {
  const { player } = request ?? {};
  if (!State.isReal(player)) return;
  if (!State.hasOne(player)) { request.text = "Beat a tier II boss yourself and a companion joins you."; return; }
  const { companion, owed } = State.stateOf(player);
  if (owed.length) request.text = `${owed.length} items wait: your bank is full.`;
  else if (companion.trip) request.text = `${companion.name} is out: ${State.shown(companion.trip.boss)}.`;
  else if (!Gear.armedStyles(companion).length) request.text = `${companion.name} needs a weapon.`;
  else if (!Raid.closed(player)) request.text = "Today's raid together is ready.";
}

module.exports = {
  name: "Companion",
  description: "The Idle World's companion: a friend in your spare gear who fights bosses and Slayer tasks with you, and alone while you're skilling (::companion).",
  register(pluginApi) {
    if (!IdleWorld.active()) return;
    api = pluginApi;
    for (const unit of [State, Gear, Fight, Solo, Raid, Comments]) unit.bind(api);
    api.persistAttribute(State.STATE_ATTRIBUTE, null);
    api.persistAttribute(State.OLD_ATTRIBUTE, null);
    Visible.attach(api);
    Window.attach(api);
    api.onPlayerLogin(loggedIn);
    api.onPlayerProcess(process);
    api.onPlayerLogout(loggedOut);
    api.onExperienceGained(Solo.trained);
    api.onPlayerLevelUp(heard(Comments.levelled));
    api.onPlayerDeath(heard(Comments.died));
    api.onCustomEvent("collection-log:new-item", heard(Comments.newItem));
    api.onCustomEvent("boss:personal-best", heard(Comments.personalBest));
    api.onCustomEvent("idle-boss:companion", Fight.answerTeam);
    api.onCustomEvent("companion:idle-side", Fight.idleSide);
    api.onCustomEvent("idle-boss:companion-covers", Fight.covers);
    api.onCustomEvent("idle-boss:companion-paid", Fight.paid);
    api.onCustomEvent("idle-boss:companion-loot", Fight.lootShare);
    api.onCustomEvent("idle-boss:sim-companion", Fight.simulated);
    api.onCustomEvent("idle-world:slayer-partner", Fight.slayerFight);
    api.onCustomEvent("idle-world:slayer-partner-covers", Fight.slayerCovers);
    api.onCustomEvent("idle-world:slayer-partner-paid", Fight.slayerPaid);
    api.onCustomEvent("idle-world:away-task-kills", Fight.awaySuperiors);
    api.onCustomEvent("slayer:superior-spawn", Fight.superiorChance);
    api.onCustomEvent("slayer:task-kill", Fight.taskKill);
    api.onCustomEvent("npc-drops:tertiary-chance", Fight.clueChance);
    api.onCustomEvent("companion:helping", Fight.helping);
    api.onCustomEvent("companion:hub-status", hubStatus);
    api.onCustomEvent("combat:hit-queued", Fight.hitQueued);
    api.onCustomEvent("combat:defence-roll", Fight.defenceRoll);
    api.onCombatHitDamage(Fight.hitDamage);
    api.onCustomEvent("combat-achievements:kill-added", Fight.killAdded);
    api.onCustomEvent("raid-runs:room-entered", Fight.roomEntered);
    api.onCustomEvent("raid-runs:completed", Fight.runCompleted);
    api.onCustomEvent("idle-world:companion-away", away);
    api.onCustomEvent("agent:advance-time", advanced);
  },
  _test: { loggedIn, loggedOut, away, process, recap, tell, hubStatus, settleArrival },
};
