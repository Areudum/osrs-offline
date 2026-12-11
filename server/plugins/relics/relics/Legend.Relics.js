/**
 * "the Legend" (owning all four Legendary relics): a lasting gold aura, the gold glow Golden Hour
 * already uses (premier_club_emote_spotanim_gold), every 25 ticks while you aren't fighting or
 * teleporting (::aura switches it off and on), and the title, shown where the Idle World shows who
 * you are: the hub menu's status line and the Relics window's header. The game has no title next
 * to names in chat, and in a world of one nobody else would read it there.
 *
 *   ask "relics:title" { player } -> title   "the Legend", or nothing
 */
const Common = require("./Common.Relics");

const AURA_ATTRIBUTE = "relics:legend-aura";
const AURA_TICKS = 25;

let api;
let core;

const title = (player) => (Common.isRealPlayer(player) && Common.owned(player).size >= 4 && Common.legend(player) ? Common.DATA.legendTitle : null);
const auraOn = (player) => player.getAttribute(AURA_ATTRIBUTE) !== false;

/** Not over a teleport, a fight or another graphic of the game's own. */
function calm(player) {
  if (player.getCombat?.()?.getTarget?.()) return false;
  if (player.getMovementQueue?.()?.isMovementBlocked?.()) return false;
  return player.isTeleportingReturn?.() !== true;
}

function process({ player }) {
  if (core.World.getProcessCycle() % AURA_TICKS !== 0 || !title(player) || !auraOn(player) || !calm(player)) return;
  const id = core.CacheDefinitions.getSpotanimId?.("premier_club_emote_spotanim_gold");
  if (Number.isInteger(id)) player.performGraphic(new core.Graphic(id));
}

function toggle({ player }) {
  if (!title(player)) {
    player.sendMessage("The gold aura is for the Legend: own all four Legendary relics.");
    return true;
  }
  const on = !auraOn(player);
  player.setAttribute(AURA_ATTRIBUTE, on);
  player.sendMessage(on ? "<col=8a6400>Your Legend's aura shines again.</col>" : "Your Legend's aura is hidden.");
  return true;
}

function attach(pluginApi) {
  api = pluginApi;
  core = pluginApi.core;
  pluginApi.persistAttribute(AURA_ATTRIBUTE, true);
  pluginApi.onPlayerProcess(process);
  pluginApi.registerCommand("aura", toggle, undefined, "The Legend: show or hide your gold aura");
  pluginApi.onCustomEvent("relics:title", (request) => {
    const own = request?.player ? title(request.player) : null;
    if (own) request.title = own;
  });
}

module.exports = { attach, title, process, toggle, AURA_ATTRIBUTE, get api() { return api; } };
