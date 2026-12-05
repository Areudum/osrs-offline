/**
 * Rested (custom, not OSRS): time away builds rested time, `rested.minutesPerHourAway` minutes an
 * hour (from `rested.minimumAwayMinutes` away), up to `rested.maxMinutes`. While you have some,
 * the XP and tokens you earn by playing are `rested.bonus` higher. It's only used up while you're
 * gaining XP (each XP drop uses the time since the last one, at most `rested.activeGapSeconds`),
 * so standing around or banking doesn't waste it. Idle payouts and XP lamps never get the bonus.
 *
 * The time left is shown as an infobox: varp RESTED_MINUTES_VARP, whole minutes left, read by
 * client/game/plugins/statustimer (RestedOverlay).
 */
const DATA = require("./data/idle.json");

const RESTED_ATTRIBUTE = "idle:rested-ms";
const LOGOUT_ATTRIBUTE = "idle:logout-at";
const RESTED_MINUTES_VARP = 7994;
const MINUTE = 60_000;
const CONFIG = DATA.rested;

let api;
const lastActive = new WeakMap(); // player -> Date.now() of their last XP drop
const shown = new WeakMap(); // player -> the minutes last sent to the client

const isReal = (player) => player?.isPlayer?.() === true && player.isPlayerBot?.() !== true;
const restedMs = (player) => Math.max(0, Number(player.getAttribute(RESTED_ATTRIBUTE)) || 0);
const minutesLeft = (player) => Math.ceil(restedMs(player) / MINUTE);

function show(player, force = false) {
  const minutes = minutesLeft(player);
  if (!force && shown.get(player) === minutes) return;
  shown.set(player, minutes);
  player.getPacketSender?.()?.sendConfig?.(RESTED_MINUTES_VARP, minutes);
}

/** Rested time earned for `awayMs` away, on top of what's left (never past the cap). */
function earn(player, awayMs) {
  if (!(awayMs >= CONFIG.minimumAwayMinutes * MINUTE)) return 0;
  const cap = CONFIG.maxMinutes * MINUTE;
  const before = restedMs(player);
  const after = Math.min(cap, before + (awayMs / (60 * MINUTE)) * CONFIG.minutesPerHourAway * MINUTE);
  player.setAttribute(RESTED_ATTRIBUTE, after);
  return after - before;
}

function isLampXp(player) {
  const lamp = { player, lamp: false };
  api.emitCustomEvent("rewards:lamp-xp", lamp);
  return lamp.lamp;
}

function loggedIn({ player }) {
  if (!isReal(player)) return;
  const logoutAt = Number(player.getAttribute(LOGOUT_ATTRIBUTE)) || 0;
  const gained = logoutAt > 0 ? earn(player, Date.now() - logoutAt) : 0;
  shown.delete(player);
  show(player, true);
  if (gained >= MINUTE) {
    player.sendMessage(`<col=8fd1ff>You feel rested: +${Math.round(gained / MINUTE)} minutes (${minutesLeft(player)} in all) of +${Math.round(CONFIG.bonus * 100)}% XP and tokens while you play.</col>`);
  }
}

function loggedOut({ player }) {
  if (isReal(player)) player.setAttribute(LOGOUT_ATTRIBUTE, Date.now());
}

/**
 * XP about to land: uses up rested time for the time played since the last drop, and raises the
 * XP while some is left. `isPaying(player)`: an idle payout, which never gets the bonus.
 */
function makeXpHook(isPaying) {
  return (event) => {
    const player = event.player;
    if (!isReal(player) || event.allow === false || !(event.experience > 0) || isPaying(player) || isLampXp(player)) return;
    const now = Date.now();
    const played = Math.min(now - (lastActive.get(player) ?? now), CONFIG.activeGapSeconds * 1000);
    lastActive.set(player, now);
    const left = restedMs(player);
    if (left <= 0) return;
    event.multiplier = (Number(event.multiplier) || 1) * (1 + CONFIG.bonus);
    const after = Math.max(0, left - Math.max(0, played));
    player.setAttribute(RESTED_ATTRIBUTE, after);
    if (after === 0) player.sendMessage("<col=8fd1ff>You're no longer rested. Log out for a while to rest again.</col>");
    show(player);
  };
}

/** "rewards:token-multiplier": kill and skilling tokens are raised too while rested. */
function tokenMultiplier(isPaying) {
  return (request) => {
    const player = request?.player;
    if (!isReal(player) || isPaying(player) || restedMs(player) <= 0) return;
    request.multiplier = (Number(request.multiplier) || 1) * (1 + CONFIG.bonus);
  };
}

/** ::rested: the rested time left. */
function status({ player }) {
  const minutes = minutesLeft(player);
  player.sendMessage(minutes > 0
    ? `<col=8fd1ff>Rested: ${minutes} minutes of +${Math.round(CONFIG.bonus * 100)}% XP and tokens left (only used while you gain XP).</col>`
    : `You aren't rested. Every hour logged out gives ${CONFIG.minutesPerHourAway} minutes (up to ${CONFIG.maxMinutes}).`);
  return true;
}

/** ::setrested <minutes> (developer): sets the rested time, to try the bonus and its infobox. */
function setRested({ player, parts }) {
  const minutes = Math.max(0, Math.min(CONFIG.maxMinutes, Number(parts?.[1]) || 0));
  player.setAttribute(RESTED_ATTRIBUTE, minutes * MINUTE);
  show(player, true);
  player.sendMessage(`Rested time set to ${minutes} minutes.`);
  return true;
}

function attach(pluginApi, isPaying) {
  api = pluginApi;
  pluginApi.persistAttribute(RESTED_ATTRIBUTE);
  pluginApi.persistAttribute(LOGOUT_ATTRIBUTE);
  pluginApi.onPlayerLogin(loggedIn);
  pluginApi.onPlayerLogout(loggedOut);
  pluginApi.onCanGainExperience(makeXpHook(isPaying));
  pluginApi.onCustomEvent("rewards:token-multiplier", tokenMultiplier(isPaying));
  pluginApi.registerCommand("rested", status, undefined, "Your rested time left (bonus XP and tokens)");
  pluginApi.registerCommand("setrested", setRested, pluginApi.core.PlayerRights.DEVELOPER, "Set your rested time (minutes)");
}

module.exports = { attach, earn, restedMs, RESTED_ATTRIBUTE, LOGOUT_ATTRIBUTE, RESTED_MINUTES_VARP, makeXpHook, tokenMultiplier };
