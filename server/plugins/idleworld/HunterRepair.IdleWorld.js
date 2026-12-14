"use strict";

/**
 * One-time repair of a Hunter away payout that ran away (a near-zero measured trap speed paid
 * about 44M XP in half an hour). At the first login after this update, Hunter above level 95 goes
 * back to level 84, and the red chinchompas that XP paid for come out of the bank and inventory.
 */

const IdleWorld = require("./IdleWorld");

const DONE_ATTRIBUTE = "idle:hunter-repair-2026-12";
const RESET_XP = 2_951_373; // level 84
const ABOVE_XP = 8_771_558; // level 95: only a run-away payout gets here this fast
const RED_CHINCHOMPA_XP = 265;

let core;

const isRealPlayer = (player) => player?.isPlayer?.() === true && player.isPlayerBot?.() !== true;

/** Takes up to `amount` of `ids` from the player's inventory and banks; returns how many. */
function take(player, ids, amount) {
  let left = amount;
  for (const container of [player.getInventory(), ...(player.getBanks?.() ?? [])]) {
    if (!container || left <= 0) continue;
    let changed = false;
    for (const id of ids) {
      const have = container.getAmount?.(id) ?? 0;
      const removed = Math.min(have, left);
      if (removed <= 0) continue;
      container.delete(id, removed);
      left -= removed;
      changed = true;
    }
    if (changed) container.refreshItems?.();
  }
  return amount - left;
}

function repair({ player }) {
  if (!IdleWorld.active() || !isRealPlayer(player) || player.getAttribute(DONE_ATTRIBUTE) === true) return;
  player.setAttribute(DONE_ATTRIBUTE, true);
  const skill = core.Skill.HUNTER;
  const skills = player.getSkillManager();
  const xp = skills.getExperience(skill);
  if (xp <= ABOVE_XP) return;
  const extra = xp - RESET_XP;
  const level = core.SkillManager.getLevelForExperience(RESET_XP);
  skills.setExperience(skill, RESET_XP).setMaxLevel(skill, level).setCurrentLevels(skill, level);
  const red = core.ItemIdentifiers.RED_CHINCHOMPA_2 ?? 10034;
  const noted = core.ItemDefinition.forId(red)?.getNoteId?.() ?? -1;
  const removed = take(player, [red, noted].filter((id) => id > 0), Math.floor(extra / RED_CHINCHOMPA_XP));
  player.sendMessage(`<col=ff981f>A Hunter payout went wrong and paid far too much. Hunter is back to level ${level}`
    + `${removed ? `, and ${removed.toLocaleString()} red chinchompas it paid for were taken back` : ""}.</col>`);
}

module.exports = {
  attach(api, coreRef) {
    core = coreRef;
    api.onPlayerLogin(repair);
  },
  _test: { repair, DONE_ATTRIBUTE, RESET_XP },
};
