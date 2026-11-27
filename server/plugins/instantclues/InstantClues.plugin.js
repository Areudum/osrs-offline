/**
 * Instant clues (custom, not OSRS): reading a clue scroll, or opening a scroll box, clue bottle,
 * clue nest or clue geode, skips the trail. The clue becomes its tier's reward casket and opens
 * on the spot, so every tier pays out its normal casket roll, milestones, pets and the Mimic
 * included. Treasure trails asks through "treasure-trails:skip-trail"; the casket swap and
 * opening are its own ("treasure-trails:reward-now").
 */

let api;

/** "treasure-trails:skip-trail" { player, slot, tier, handled }: trade the clue for its casket now. */
function skipTrail(request) {
  if (request.handled || !request.player) return;
  const reward = { player: request.player, slot: request.slot, tier: request.tier, handled: false };
  api.emitCustomEvent("treasure-trails:reward-now", reward);
  request.handled = reward.handled;
}

module.exports = {
  name: "InstantClues",
  description: "Clue scrolls and scroll boxes skip their trail and open as the tier's reward casket.",
  register(pluginApi) {
    api = pluginApi;
    pluginApi.onCustomEvent("treasure-trails:skip-trail", skipTrail);
  },
};
