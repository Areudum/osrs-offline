"use strict";

/**
 * Gear lock badges (custom, Idle World only: IDLE_WORLD=1). A boss's gear can't be worn until the
 * player has killed that boss once; the gear-lock plugin emits "gear-locks:sync" with every item
 * still locked for a player whenever that set may change (login, each unlock). This forwards the
 * whole set to the player's web client, which draws a padlock on those items' icons and adds
 * "Locked: defeat <boss>" to their examine. The last set is resent at login, so a reconnecting
 * client gets it back. Nothing is sent outside the Idle World.
 *
 * Plugin message "gear-locks": { reset, bosses: { "<boss>": [itemId, ...] } }. A set too large for
 * one message goes in several, the first with reset: true; the client adds the rest to it.
 */
const IdleWorld = require("../idleworld/IdleWorld");

const CHANNEL = "gear-locks";
const SYNC_EVENT = "gear-locks:sync";
// Under the plugin-message cap (16 KB) with room for the envelope.
const MAX_CHUNK_BYTES = 12_000;

let core = null;
const lastSync = new WeakMap();

function init(api) {
  core = api.core;
}

/** { boss: [itemId...] } from [{ itemId, boss }], skipping malformed rows and repeats. */
function groupByBoss(locked) {
  const bosses = {};
  const seen = new Set();
  for (const row of Array.isArray(locked) ? locked : []) {
    const itemId = Number(row?.itemId);
    if (!Number.isInteger(itemId) || itemId < 0 || seen.has(itemId)) continue;
    seen.add(itemId);
    const boss = typeof row.boss === "string" && row.boss ? row.boss : "the boss";
    (bosses[boss] ??= []).push(itemId);
  }
  return bosses;
}

/** The messages for one sync: the first resets the client's set, the rest add to it. */
function syncMessages(locked) {
  const messages = [];
  let chunk = {};
  let size = 0;
  const flush = () => {
    messages.push({ reset: messages.length === 0, bosses: chunk });
    chunk = {};
    size = 0;
  };
  for (const [boss, ids] of Object.entries(groupByBoss(locked))) {
    const keySize = JSON.stringify(boss).length + 4;
    for (const itemId of ids) {
      const idSize = String(itemId).length + 1;
      if (size + idSize + (chunk[boss] ? 0 : keySize) > MAX_CHUNK_BYTES) flush();
      if (!chunk[boss]) {
        chunk[boss] = [];
        size += keySize;
      }
      chunk[boss].push(itemId);
      size += idSize;
    }
  }
  if (size > 0 || messages.length === 0) flush();
  return messages;
}

function send(player, messages) {
  const session = player?.getSession?.();
  if (!session) return;
  for (const data of messages) session.sendClientPacket(core.encodePluginMessage(CHANNEL, data));
}

function forwardLocks({ player, locked }) {
  if (!IdleWorld.active() || !player) return;
  const messages = syncMessages(locked);
  lastSync.set(player, messages);
  send(player, messages);
}

function resendOnLogin({ player }) {
  if (!IdleWorld.active()) return;
  const messages = lastSync.get(player);
  if (messages) send(player, messages);
}

module.exports = {
  name: "GearLockBadges",
  description: "Idle World only: sends each player's locked boss gear to their client, which draws a padlock on those items and names the boss to defeat in their examine.",
  syncMessages,
  register(api) {
    init(api);
    api.onCustomEvent(SYNC_EVENT, forwardLocks);
    api.onPlayerLogin(resendOnLogin);
  },
};
