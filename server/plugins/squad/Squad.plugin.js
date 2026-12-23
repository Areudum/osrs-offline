/**
 * The Squad (Idle World, custom): up to three companions who fight bosses and raids with you, in gear
 * you give them. The Guildmaster in the hub, the hub menu's "Squad" and ::squad open their window.
 *
 * - squad/Roster.Squad.js: who joins and when, levels, what they open, who stands beside you.
 * - squad/Gear.Squad.js: their gear, real items out of your bank.
 * - squad/Fight.Squad.js: how they fight, away, in the autopilot's fights and beside you for real.
 * - squad/Trips.Squad.js: a companion farming a boss alone. squad/Raid.Squad.js: their raid a day.
 * - squad/Visible.Squad.js: the companions in the world. squad/Window.Squad.js: the window.
 * - data/squad.json: every number.
 *
 * Trips are settled from the clock when you log in (after your own away run, which has first call on
 * the bank), every few seconds while you play and whenever the window is used. The Welcome back recap
 * tells what they did, else a chat line does.
 */
const IdleWorld = require("../idleworld/IdleWorld");
const Roster = require("./squad/Roster.Squad");
const Gear = require("./squad/Gear.Squad");
const Fight = require("./squad/Fight.Squad");
const Trips = require("./squad/Trips.Squad");
const Raid = require("./squad/Raid.Squad");
const Visible = require("./squad/Visible.Squad");
const Window = require("./squad/Window.Squad");

const CHECK_TICKS = 10;
/** Away longer than this, trips are told in the recap window rather than in chat. */
const RECAP_MS = 2 * 60_000;
/** Your own away run: while it waits to be paid, trips wait too. */
const IDLE_TASK_ATTRIBUTE = "idle:task";
const { announceMinutes } = Roster.DATA;

let api;
const said = new WeakMap(); // player -> when trips were last told in chat (or they arrived)
const arrived = new WeakMap(); // player -> ticks since login, until their trips are settled

const hasMembers = (player) => (player.getAttribute(Roster.STATE_ATTRIBUTE)?.members?.length ?? 0) > 0;

/** Logging in: Idle.plugin.js pays your own run first and asks for the squad's part of the recap. */
function loggedIn({ player }) {
  if (!Roster.isReal(player)) return;
  arrived.set(player, 0);
  said.set(player, Date.now());
}

function recap(player) {
  const trips = Trips.takeNews(player);
  const beside = Fight.takeAwayNews(player);
  if (!trips.length && !beside.length) return null;
  return {
    trips: trips.map(Trips.recapOf),
    beside: beside.map(({ name, damage, from, to }) => ({ name, about: `${name} dealt ${Trips.fmt(damage)} damage`, level: Trips.levelText(from, to) })),
    lines: [...beside.map(({ name, damage, from, to }) => `${name} dealt ${Trips.fmt(damage)} damage.${to > from ? ` Now level ${to}.` : ""}`), ...trips.map(Trips.lineOf)],
  };
}

/** "idle-world:squad-away" { player } -> squad: your own away run is paid, now the trips. */
function away(request) {
  const { player } = request;
  if (!hasMembers(player)) return;
  arrived.delete(player);
  Trips.settle(player);
  Roster.stateOf(player).seenAt = Date.now();
  request.squad = recap(player);
}

/** A few ticks after login, with no away run to be told: the trips have the recap for themselves. */
function settleArrival(player) {
  const ticks = arrived.get(player);
  if (ticks === undefined) return true;
  if (player.getAttribute(IDLE_TASK_ATTRIBUTE)) return false;
  arrived.set(player, ticks + CHECK_TICKS);
  if (ticks < CHECK_TICKS) return false;
  arrived.delete(player);
  const state = Roster.stateOf(player);
  const now = Date.now();
  const gone = now - (Number(state.seenAt) || now);
  Trips.settle(player, now);
  if (gone >= RECAP_MS) {
    const squad = recap(player);
    if (squad) api.emitCustomEvent("idle:squad-recap", { player, away: gone, squad });
  }
  return true;
}

/** Trips told in chat: when one has ended, else once in a while. */
function tell(player, now) {
  const news = Roster.membersOf(player).filter((member) => member.news);
  if (!news.length) return;
  if (!news.some((member) => member.news.stopped) && now - (said.get(player) ?? 0) < announceMinutes * 60_000) return;
  said.set(player, now);
  for (const entry of Trips.takeNews(player)) Roster.say(player, Trips.lineOf(entry));
}

function process(event) {
  const { player } = event;
  if (!Roster.isReal(player)) return;
  Fight.process(event);
  Visible.process(player);
  if ((Visible.cycle() + player.getIndex()) % CHECK_TICKS) return;
  if (!hasMembers(player)) return Roster.announcePicks(player);
  if (!settleArrival(player)) return;
  const now = Date.now();
  // An away run that waits to be paid has first call on the bank.
  if (!player.getAttribute(IDLE_TASK_ATTRIBUTE)) {
    if (Roster.membersOf(player).some(({ trip }) => trip && Trips.nextDue(trip) <= now)) Trips.settle(player, now);
    tell(player, now);
  }
  Roster.stateOf(player).seenAt = now;
  Roster.announcePicks(player);
  Window.refresh(player);
}

/** "agent:advance-time" (testing) { player, ms, handledBy }. */
function advanced({ player, ms, handledBy }) {
  if (player && hasMembers(player) && Trips.advance(player, Number(ms))) handledBy?.push?.("Squad");
}

/** "squad:hub-status" { player, name, text }: the hub menu says when there's something to do. */
function hubStatus(request) {
  const { player } = request ?? {};
  if (!Roster.isReal(player)) return;
  if (Roster.picks(player) > 0) request.text = "A companion wants to join you.";
  else if (hasMembers(player) && !Raid.closed(player)) request.text = "Your squad is ready for today's raid.";
  else if (!hasMembers(player)) request.text = "Beat a tier II boss and a companion joins you.";
}

module.exports = {
  name: "Squad",
  description: "The Idle World's Squad: companions in your spare gear who fight bosses with you and farm them alone (::squad).",
  register(pluginApi) {
    if (!IdleWorld.active()) return;
    api = pluginApi;
    for (const unit of [Roster, Gear, Fight, Trips, Raid]) unit.bind(api);
    api.persistAttribute(Roster.STATE_ATTRIBUTE, null);
    Visible.attach(api);
    Window.attach(api);
    api.onPlayerLogin(loggedIn);
    api.onPlayerProcess(process);
    api.onPlayerLogout(({ player }) => { Fight.forget(player); Gear.forgetFights(player); });
    api.onCustomEvent("idle-boss:squad", Fight.answerTeam);
    api.onCustomEvent("idle-boss:squad-covers", Fight.covers);
    api.onCustomEvent("idle-boss:squad-paid", Fight.paid);
    api.onCustomEvent("idle-boss:sim-squad", Fight.simulated);
    api.onCustomEvent("squad:helping", Fight.helping);
    api.onCustomEvent("squad:hub-status", hubStatus);
    api.onCustomEvent("combat:hit-queued", Fight.hitQueued);
    api.onCustomEvent("combat:defence-roll", Fight.defenceRoll);
    api.onCombatHitDamage(Fight.hitDamage);
    api.onCustomEvent("combat-achievements:kill-added", Fight.killAdded);
    api.onCustomEvent("raid-runs:room-entered", Fight.roomEntered);
    api.onCustomEvent("raid-runs:completed", Fight.runCompleted);
    api.onCustomEvent("idle-world:squad-away", away);
    api.onCustomEvent("agent:advance-time", advanced);
  },
  _test: { loggedIn, away, process, recap, tell, hubStatus, settleArrival },
};
