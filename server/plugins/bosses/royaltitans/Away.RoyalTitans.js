"use strict";

/**
 * Idling the Royal Titans (Idle World only, custom: not OSRS). One idle kill is the pair: Branda's and
 * Eldric's 600 hitpoints each, then one corpse looted, as a claim does (Corpse.RoyalTitans.js): each
 * kill picks one of the two at random, so both tables come up.
 */
const Shared = require("./Shared.RoyalTitans");
const Corpse = require("./Corpse.RoyalTitans");
const AwaySet = require("../../idleworld/AwaySet.IdleWorld");

const BOSS = "Royal Titans";

function attach(api) {
  AwaySet.attach(api, {
    boss: BOSS,
    event: "royal-titans:away",
    members: () => [
      { name: Shared.BRANDA_NAME, npcId: Shared.BRANDA_ID, settings: { protect: "melee" } },
      { name: Shared.ELDRIC_NAME, npcId: Shared.ELDRIC_ID, settings: { protect: "melee" } },
    ],
    roll(player, sets, add) {
      for (let i = 0; i < sets; i++) {
        const id = Math.random() < 0.5 ? Shared.BRANDA_ID : Shared.ELDRIC_ID;
        for (const { itemId, amount } of Corpse.awayLoot(player, id)) add(itemId, amount);
      }
    },
    count(player, amount) {
      const total = (Number(player.getAttribute(Shared.KILLS_ATTRIBUTE)) || 0) + amount;
      player.setAttribute(Shared.KILLS_ATTRIBUTE, total);
      player.getPacketSender().sendConfig(Shared.TOTAL_KILLS_VARP, total);
      api.emitCustomEvent("collection-log:count", { player, category: BOSS, amount });
      return total;
    },
  });
}

module.exports = { attach };
