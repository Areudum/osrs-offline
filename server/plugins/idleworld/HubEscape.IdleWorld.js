"use strict";

/**
 * The Hub button (Idle World, custom): three taps in a row on the phone hotkey bar's Hub
 * (client TouchHotkeysPlugin, through web/idle/host/idle-host.js) take you to the hub at once, whatever is going on: a fight, an
 * aggressive crowd, a dialogue, the autopilot, a teleport block or a place you'd otherwise have
 * to walk out of. Everything in progress stops and you land in the hub's courtyard.
 * Also ::hubnow.
 */
let api;

function hubLocation() {
  const request = { location: null };
  api.emitCustomEvent("home:destination", request);
  return request.location;
}

/** Takes the player to the hub now. False when they can't go (dead, or no hub). */
function escape(player) {
  if (!player || player.getHitpoints?.() <= 0) return false;
  const destination = hubLocation();
  if (!destination) return false;
  api.emitCustomEvent("autopilot:stop", { player, why: null });
  try { player.getCombat().reset(); } catch { /* nothing to stop */ }
  player.setMobileInteraction?.(null);
  player.getMovementQueue().reset();
  try { player.getDialogueManager().reset(); } catch { /* no dialogue */ }
  player.getPacketSender().sendInterfaceRemoval();
  player.moveTo(destination.clone ? destination.clone() : destination);
  player.sendMessage("<col=2f8f2f>Back at the hub.</col>");
  return true;
}

function attach(pluginApi) {
  api = pluginApi;
  // The browser worker (web/idle/runtime/worker.js) calls this for the page's button.
  globalThis.__idleWorldHub = (player) => escape(player);
  pluginApi.registerCommand("hubnow", ({ player }) => { escape(player); return true; }, undefined, "Go to the hub at once, even mid-fight");
}

module.exports = { attach, escape };
