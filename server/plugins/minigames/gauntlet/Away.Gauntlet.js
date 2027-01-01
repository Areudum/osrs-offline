"use strict";

/**
 * Idling the Crystalline and the Corrupted Hunllef (Idle World only, custom: not OSRS). One idle kill is
 * a whole run: the preparation (`respawnSeconds` in idleworld/data/boss-supplies.json), the Hunllef,
 * then the reward chest. Nothing of yours goes in, as in the real thing: it is fought at your levels in
 * the crystal gear made inside (`outfits`), with the food and potions made there, so a run costs nothing
 * and your companion stays outside (`inside`).
 *
 * The Hunllef protects against the style that keeps hitting it, so a run makes two perfected weapons
 * and swaps: half its hitpoints go to each of your two best styles by level.
 */
const Shared = require("./Shared.Gauntlet");
const Items = require("./Items.Gauntlet");
const Weapons = require("./Weapons.Gauntlet");
const Rewards = require("./Rewards.Gauntlet");
const { IDS, HITPOINTS } = require("./Hunllef.Gauntlet");
const Run = require("./RunState.Gauntlet");
const AwaySet = require("../../idleworld/AwaySet.IdleWorld");

const BOSSES = { regular: "Crystalline Hunllef", corrupted: "Corrupted Hunllef" };
const WEAPON = { melee: "halberd", ranged: "bow", magic: "staff" };
/** The armour a run has time for next to two perfected weapons. */
const ARMOUR_TIER = 1;
const PERFECTED = 2;

/** The styles by your levels, best first. */
function stylesOf(player) {
  const { Skill } = Shared.core();
  const level = (skill) => player.getSkillManager().getMaxLevel(skill);
  const levels = { ranged: level(Skill.RANGED), magic: level(Skill.MAGIC), melee: (level(Skill.ATTACK) + level(Skill.STRENGTH)) / 2 };
  return Object.keys(levels).sort((a, b) => levels[b] - levels[a]);
}

/** What is worn inside for a style: every slot, yours left at the door. */
function outfit(mode, style) {
  const { Equipment: E, Item } = Shared.core();
  const gear = Items.MODES[mode];
  const slots = new Map(Array.from({ length: 14 }, (_, slot) => [slot, null]));
  slots.set(E.HEAD_SLOT, new Item(gear.helm[ARMOUR_TIER], 1));
  slots.set(E.BODY_SLOT, new Item(gear.body[ARMOUR_TIER], 1));
  slots.set(E.LEG_SLOT, new Item(gear.legs[ARMOUR_TIER], 1));
  slots.set(E.WEAPON_SLOT, new Item(gear[WEAPON[style]][PERFECTED], 1));
  return { slots: [...slots], spell: style === "magic" ? Weapons.spellFor : null };
}

const members = (mode) => [0, 1].map((rank) => ({
  name: BOSSES[mode], npcId: IDS[mode].melee, settings: { protect: ["ranged", "magic"] },
  estimateFor: (player) => ({ hitpoints: HITPOINTS[mode] / 2, outfits: [outfit(mode, stylesOf(player)[rank])] }),
}));

function roll(mode, player, sets, add) {
  let cape = Rewards.ownsItem(player, Rewards.ID.GAUNTLET_CAPE);
  const boost = Rewards.dropBoost(player, mode);
  for (let i = 0; i < sets; i++) {
    for (const { id, amount } of Rewards.rollReward({ mode, kind: "completed" }, cape, Math.random, boost)) add(id, amount);
    cape = true;
  }
}

module.exports = function registerAwayGauntlet(api) {
  for (const mode of Object.keys(BOSSES)) {
    AwaySet.attach(api, {
      boss: BOSSES[mode], event: `gauntlet:away-${mode}`, members: () => members(mode),
      roll: (player, sets, add) => roll(mode, player, sets, add),
      count: (player, amount) => Run.addCompletions(player, mode, amount),
      note: "Gear, food and potions are made inside: only your levels count.",
    });
  }
};
