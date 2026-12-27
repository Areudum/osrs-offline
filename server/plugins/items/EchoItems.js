"use strict";

/**
 * Shared by the Demonic Pacts echo items (Wiki: Demonic Pacts League/Echo bosses and echo
 * equipment). Some of them were echo items in earlier leagues too, with other effects (the Devil's
 * element and the crystal blessing in Raging Echoes): the effects in these plugins are the Demonic
 * Pacts versions, so they apply to a Demonic Pacts character only.
 */

const IdleWorld = require("../idleworld/IdleWorld");

/** The Demonic Pacts league type (data/leagues.json, cache enum 2670). */
const DEMONIC_PACTS = 6;

/**
 * Whether the echo items work for `player`: a Demonic Pacts league character (LeagueMode's
 * `league:profile`), or anyone in the Idle World, where the Echo Gate's bosses drop them (custom).
 */
function inDemonicPacts(api, player) {
  if (!player?.isPlayer?.()) return false;
  if (IdleWorld.active()) return true;
  const query = { player, league: null };
  api.emitCustomEvent("league:profile", query);
  return Number(query.league) === DEMONIC_PACTS;
}

/** Whether `itemId` is `base` or a forged copy of it (plugins/forge: ItemAliases). */
const isForm = (core, itemId, base) => Number(itemId) === base || (itemId > 0 && core.ItemAliases?.baseOf?.(itemId) === base);

/**
 * The Idle World's own numbers for the echo items (custom: plugins/echogate/data/echo-gear.json
 * `effects`), where they are end-game gear for good; `fallback`, the league's, everywhere else.
 */
function tuned(name, fallback) {
  return IdleWorld.active() ? require("../echogate/data/echo-gear.json").effects[name] ?? fallback : fallback;
}

module.exports = { DEMONIC_PACTS, inDemonicPacts, isForm, tuned };
