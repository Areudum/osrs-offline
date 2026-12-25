"use strict";
/**
 * What a player has bought from the kingdoms for good (tools, machines, animals, flasks): a list of
 * keys, saved with the player. A tool works because it's owned; its item is only for looking at or
 * clicking, so losing one loses nothing.
 */
const OWNED_ATTRIBUTE = "trading-owned";

const list = (player) => {
  const saved = player?.getAttribute?.(OWNED_ATTRIBUTE);
  return Array.isArray(saved) ? saved : [];
};
const has = (player, key) => list(player).includes(key);
function give(player, key) {
  if (!has(player, key)) player.setAttribute(OWNED_ATTRIBUTE, [...list(player), key]);
}

module.exports = { OWNED_ATTRIBUTE, list, has, give };
