"use strict";

/**
 * Away kills count in full (Idle World, custom). A monster or boss the away maths kills adds to
 * the same things a kill you make yourself does, all at once for the whole run:
 * - its kill count (the boss log, "combat-achievements:kill" with the run's kills as `amount`), so
 *   boss mastery's stars, cores and Hard/Elite unlocks follow ("combat-achievements:kill-added");
 * - the collection log: its pages' kill tallies ("collection-log:npc-kills") and a slot for every
 *   logged item the run's loot banked ("collection-log:obtain");
 * - "idle:kills" { player, npcId, name, monster, kills, total } once per monster, for any system
 *   that counts kills made away (tasks, relic points).
 * One event per monster however many kills, so a 3,000-kill night costs a few events, not 3,000.
 */
let api;
let core;

function bind(pluginApi) {
  api = pluginApi;
  core = pluginApi.core;
}

const npcName = (npcId) => core.NpcDefinition.forId(Number(npcId))?.getName?.() ?? null;

/**
 * The boss log monster an NPC's kills count for: its kill-count NPCs, or, for a boss whose plugin
 * counts its kills itself (Zulrah, Cerberus, Vet'ion: one death is one kill), the monster of its
 * own name. A chest or a wave (Barrows, raids) has no NPC of its name, so its NPCs never count.
 */
function monsterOf(player, name) {
  const ask = { npcName: name, monster: null };
  api.emitCustomEvent("combat-achievements:monster-for-npc", ask);
  if (ask.monster) return ask.monster;
  const named = { player, monster: name, total: null };
  api.emitCustomEvent("combat-achievements:count", named);
  return Number.isInteger(named.total) ? name : null;
}

/**
 * Credits `killed` ({ npcId: kills }) and the banked `loot` (Map itemId -> amount) to the player.
 * Returns [{ npcId, name, monster, kills, previous, total }], one per monster credited.
 */
function credit(player, killed, loot = new Map()) {
  const credited = [];
  for (const [id, amount] of Object.entries(killed ?? {})) {
    const kills = Math.floor(Number(amount));
    const name = kills > 0 ? npcName(id) : null;
    if (!name) continue;
    const monster = monsterOf(player, name);
    let previous = null;
    let total = null;
    if (monster) {
      const before = { player, monster, total: null };
      api.emitCustomEvent("combat-achievements:count", before);
      previous = Number(before.total) || 0;
      const request = { player, monster, amount: kills, idle: true, total: null };
      api.emitCustomEvent("combat-achievements:kill", request);
      total = Number.isFinite(request.total) ? request.total : previous + kills;
    }
    api.emitCustomEvent("collection-log:npc-kills", { player, npcName: name, amount: kills });
    const entry = { npcId: Number(id), name, monster, kills, previous, total };
    api.emitCustomEvent("idle:kills", { player, ...entry });
    credited.push(entry);
  }
  for (const [itemId, amount] of loot) {
    if (amount > 0) api.emitCustomEvent("collection-log:obtain", { player, itemId: Number(itemId), amount });
  }
  return credited;
}

/** The recap's lines for what was credited: each boss log count that went up. */
function lines(credited) {
  return (credited ?? [])
    .filter((entry) => entry.monster && entry.total !== null)
    .map((entry) => `${entry.monster} kill count: ${entry.total.toLocaleString("en-US")} (+${entry.kills.toLocaleString("en-US")})`);
}

module.exports = { bind, credit, lines, monsterOf };
