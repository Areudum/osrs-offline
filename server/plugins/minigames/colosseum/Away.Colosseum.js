"use strict";

/**
 * Idling the Fortis Colosseum (Idle World only, custom: not OSRS). One idle kill is a whole run: every
 * enemy of the eleven waves and Sol Heredit, with no modifiers, each in your best gear for it, then the
 * loot of all twelve waves (Loot.Colosseum.js). A spare Dizana's quiver is traded to Minimus for his
 * 4,000 sunfire splinters, so the bank doesn't fill with them.
 */
const Shared = require("./Shared.Colosseum");
const Waves = require("./Waves.Colosseum");
const Loot = require("./Loot.Colosseum");
const Sol = require("./SolHeredit.Colosseum");
const AwaySet = require("../../idleworld/AwaySet.IdleWorld");

const SPARE_QUIVER_SPLINTERS = 4000;
const NO_MODIFIERS = new Map();

/** Every enemy of a run once, `weight` how many of it a run fights; Sol Heredit last. */
function members() {
  const counts = new Map();
  for (let wave = 1; wave < Shared.FINAL_WAVE; wave++) {
    for (const id of [...Waves.startingNpcs(wave, NO_MODIFIERS), ...Waves.reinforcements(wave, NO_MODIFIERS)]) counts.set(id, (counts.get(id) ?? 0) + 1);
  }
  const name = (id) => Shared.core().NpcDefinition.forId(id).getName();
  const sol = Waves.ids().sol;
  return [
    // Sol's id leads: a run goes by its first member's.
    { name: name(sol), npcId: sol, settings: { protect: "none" } },
    ...[...counts].map(([id, weight]) => ({ name: name(id), npcId: id, weight, settings: {} })),
  ];
}

function ownsQuiver(player) {
  const isQuiver = (item) => /Dizana's (quiver|max cape)/i.test(item?.getDefinition?.()?.getName?.() ?? "");
  return [player.getInventory(), player.getEquipment(), ...(player.getBanks?.() ?? [])].some((container) => (container?.getItems?.() ?? []).some(isQuiver));
}

function roll(player, sets, add) {
  let quiver = ownsQuiver(player);
  for (let i = 0; i < sets; i++) {
    for (let wave = 1; wave <= Shared.FINAL_WAVE; wave++) {
      const items = Loot.roll(wave, player);
      Loot.received(player, items);
      for (const { id, amount } of items) {
        if (id !== Loot.DIZANAS_QUIVER) add(id, amount);
        else if (quiver) add(Loot.SUNFIRE_SPLINTERS, SPARE_QUIVER_SPLINTERS);
        else { add(id, amount); quiver = true; }
      }
    }
    if (Loot.rollsPet()) add(Loot.SMOL_HEREDIT, 1);
  }
}

function count(player, amount) {
  const total = (Number(player.getAttribute(Sol.ATTR.KILLS)) || 0) + amount;
  player.setAttribute(Sol.ATTR.KILLS, total);
  return total;
}

module.exports = function registerAwayColosseum(api) {
  AwaySet.attach(api, { boss: "Fortis Colosseum", event: "colosseum:away", members, roll, count });
};
