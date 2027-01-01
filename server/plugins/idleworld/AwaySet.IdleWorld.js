"use strict";

/**
 * A boss whose idle kill is a whole set of fights (Idle World only, custom): what its own plugin
 * gives BossAway.IdleWorld.js's set maths, hooked up in one place. `attach(api, { boss, event, members,
 * roll, count })`, with `<event>-members`, `-roll` and `-count` named in data/boss-supplies.json:
 *   members() -> [{ name, npcId, settings, weight?, estimateFor? }]
 *   roll(player, sets, add(itemId, amount))   what `sets` kills drop, notes as the plain item
 *   count(player, amount) -> total            the kills counted quietly, as idle kills
 * `note`: a line for the Boss log. "boss-log:idle" teleports there and starts the away run at once, as raids do.
 */
const IdleWorld = require("./IdleWorld");

function attach(api, { boss, event, members, roll, count, note }) {
  const plain = (id) => {
    const definition = api.core.ItemDefinition.forId(id);
    return definition?.isNoted?.() ? definition.getNoteId() : id;
  };
  const mine = (request) => request && (request.boss === undefined || request.boss === null || request.boss === boss);
  api.onCustomEvent(`${event}-members`, (request) => { if (mine(request)) request.members = members(); });
  api.onCustomEvent(`${event}-roll`, (request) => {
    const sets = Math.floor(Number(request?.sets) || 0);
    if (!mine(request) || !request.player || !(request.loot instanceof Map) || sets <= 0) return;
    roll(request.player, sets, (id, amount) => {
      if (!(id > 0) || !(amount > 0)) return;
      const item = plain(id);
      request.loot.set(item, (request.loot.get(item) ?? 0) + amount);
    });
  });
  api.onCustomEvent(`${event}-count`, (request) => {
    const amount = Math.floor(Number(request?.amount) || 0);
    if (!mine(request) || !request.player || amount <= 0) return;
    request.total = count(request.player, amount);
    api.emitCustomEvent("combat-achievements:kill", { player: request.player, monster: boss, amount, count: request.total, idle: true });
  });
  api.onCustomEvent("boss-log:idle", (request) => {
    const { player } = request ?? {};
    if (!IdleWorld.active() || !player || request.boss !== boss) return;
    const set = require("./BossAway.IdleWorld").setOf(boss);
    if (!set) return;
    request.handled = true;
    api.emitCustomEvent("teleports:to-boss", { player, boss: require("../bossmastery/mastery/Data.BossMastery").teleportName(boss), found: false });
    api.emitCustomEvent("idle:start-boss", { player, npcId: set.npcId, boss });
  });
  if (note) api.onCustomEvent("boss-log:details", (request) => {
    if (IdleWorld.active() && request?.boss === boss && request.unlocked) request.idling?.push(note);
  });
}

module.exports = { attach };
