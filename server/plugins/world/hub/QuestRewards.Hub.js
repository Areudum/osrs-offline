/**
 * Quest Broker extras (custom): the experience a bought quest would otherwise lose. Buying runs
 * the quest's own completion (its onReward), which pays most quests' XP; these are the ones whose
 * XP comes later in play (a choice in the final conversation, NPC training, lamps an NPC hands
 * over), with the OSRS Wiki's amounts and skills:
 *
 *   The Tourist Trap      4,650 XP x 2 picks: Agility, Fletching, Smithing, Thieving
 *   Legends' Quest        30,000 XP x 4 picks: the guild's 12 training skills
 *   Tai Bwo Wannai Trio   5,000 Cooking, 5,000 Fishing, 2,500 Attack, 2,500 Strength
 *   Desert Treasure II    3 ancient lamps (100,000 XP each, a combat skill or Prayer at 60+)
 *   A Kingdom Divided     2 antique lamps (10,000 XP each, a skill at 40+)
 *   His Faithful Servants the dusty lamp (20,000 Prayer XP)
 *   The Ides of Milk      the magic lamp (1,000 XP in a combat skill or Prayer)
 *   Demon Slayer          2 antique lamps (1,000 XP each, a combat skill or Prayer)
 *
 * Lamps are the quests' own items, so their own rub handlers and claim checks apply (A Kingdom
 * Divided's Lydia counts lamps owned, nothing is claimed twice). Picks open the xpreward window
 * one after another; picks left when it's closed are kept and offered again when the broker opens.
 * Monkey Madness I's training stays with Daero, who gives it after any completion.
 */
const RewardScope = require("../../idle/RewardScope.Idle");
const PICKS_ATTRIBUTE = "quest-broker:xp-picks";
const WAIT_TICKS = 100;

const LEGENDS_SKILLS = ["ATTACK", "DEFENCE", "STRENGTH", "HITPOINTS", "PRAYER", "MAGIC", "WOODCUTTING",
  "CRAFTING", "SMITHING", "HERBLORE", "AGILITY", "THIEVING"];

const REWARDS = {
  "The Tourist Trap": { picks: { xp: 4650, count: 2, skills: ["AGILITY", "FLETCHING", "SMITHING", "THIEVING"] } },
  "Legends' Quest": { picks: { xp: 30000, count: 4, skills: LEGENDS_SKILLS } },
  "Tai Bwo Wannai Trio": { fixed: [["COOKING", 5000], ["FISHING", 5000], ["ATTACK", 2500], ["STRENGTH", 2500]] },
  "Desert Treasure II - The Fallen Empire": { items: [[28409, 3, "ancient lamp"]] },
  "A Kingdom Divided": { items: [[25820, 2, "antique lamp"]] },
  "His Faithful Servants": { items: [[28132, 1, "dusty lamp"]] },
  "The Ides of Milk": { items: [[33117, 1, "magic lamp"]] },
  "Demon Slayer": { items: [[34749, 2, "antique lamp"]] },
};

let api;
let core;
const waiting = new Map(); // player -> ticks waited for the screen to clear

const fmt = (value) => value.toLocaleString("en-US");
const short = (value) => (value >= 1000 && value % 100 === 0 ? `${value / 1000}k` : fmt(value));
const skillOf = (key) => core.Skill[key];
const picksOf = (player) => {
  const list = player.getAttribute(PICKS_ATTRIBUTE);
  return Array.isArray(list) ? list.filter((pick) => pick && pick.left > 0) : [];
};

/** A short line for the card and the purchase message, or null when buying pays everything already. */
function describe(name, compact = false) {
  const reward = REWARDS[name];
  if (!reward) return null;
  if (compact) {
    if (reward.picks) return `${reward.picks.count}x${short(reward.picks.xp)} XP (pick skills)`;
    if (reward.fixed) return `${short(reward.fixed.reduce((sum, [, xp]) => sum + xp, 0))} XP`;
    const lamps = reward.items.reduce((sum, [, count]) => sum + count, 0);
    return `${lamps} XP lamp${lamps > 1 ? "s" : ""}`;
  }
  if (reward.picks) return `${reward.picks.count} x ${fmt(reward.picks.xp)} XP, skills of your choice`;
  if (reward.fixed) return reward.fixed.map(([key, xp]) => `${fmt(xp)} ${skillOf(key).getName()}`).join(", ") + " XP";
  return reward.items.map(([, count, label]) => `${count} ${label}${count > 1 ? "s" : ""}`).join(", ");
}

function giveItem(player, id, count) {
  const inventory = player.getInventory();
  const item = new core.Item(id, count);
  if (inventory.canHold?.(item) ?? inventory.getFreeSlots() >= count) return inventory.add(item);
  const bank = player.getBank?.(core.Bank.getTabForItem(player, id));
  if (bank) return bank.add(item);
  inventory.forceAdd(player, item);
}

/** After a successful purchase: pays the quest's extra XP. Returns the line for the message, or null. */
function grant(player, name) {
  const reward = REWARDS[name];
  if (!reward) return null;
  return RewardScope.run(player, () => grantNow(player, name, reward));
}

function grantNow(player, name, reward) {
  if (reward.fixed) {
    for (const [key, xp] of reward.fixed) player.getSkillManager().addExperience(skillOf(key), xp, true);
  }
  if (reward.items) for (const [id, count] of reward.items) giveItem(player, id, count);
  if (reward.picks) {
    player.setAttribute(PICKS_ATTRIBUTE, [...picksOf(player), { quest: name, xp: reward.picks.xp, skills: reward.picks.skills, left: reward.picks.count }]);
    waiting.set(player, 0);
  }
  return describe(name);
}

/** Opens the skill choice for the first pick left. True when one opened. */
function openPick(player) {
  const [pick] = picksOf(player);
  if (!pick) return false;
  const skills = pick.skills.map(skillOf).filter(Boolean);
  api.emitCustomEvent("xpreward:open", {
    player, skills,
    title: `${pick.quest}: ${fmt(pick.xp)} XP (${pick.left} left)`,
    onConfirm: (skill, statName) => {
      const list = picksOf(player);
      const head = list[0];
      if (!head || head.quest !== pick.quest || !skills.includes(skill)) return null;
      const manager = player.getSkillManager();
      const before = manager.getExperience(skill);
      manager.addExperience(skill, head.xp, true);
      if (manager.getExperience(skill) === before) return null;
      head.left--;
      player.setAttribute(PICKS_ATTRIBUTE, list.filter((entry) => entry.left > 0));
      const remaining = picksOf(player).reduce((sum, entry) => sum + entry.left, 0);
      if (remaining > 0) waiting.set(player, 0);
      return `You have been awarded ${fmt(head.xp)} ${statName} experience!` + (remaining > 0 ? ` (${remaining} more to choose)` : "");
    },
  });
  return true;
}

/** Each tick for a player with picks queued: the next window opens once the reward box is dismissed. */
function process({ player }) {
  const ticks = waiting.get(player);
  if (ticks === undefined) return;
  if (!picksOf(player).length || ticks > WAIT_TICKS) return waiting.delete(player);
  const busy = player.getInterfaceId?.() > 0 || player.getDialogueManager?.()?.isActive?.();
  if (busy) return waiting.set(player, ticks + 1);
  waiting.delete(player);
  openPick(player);
}

function pending(player) {
  return picksOf(player).reduce((sum, pick) => sum + pick.left, 0);
}

function attach(pluginApi) {
  api = pluginApi;
  core = pluginApi.core;
  pluginApi.persistAttribute(PICKS_ATTRIBUTE, []);
  pluginApi.onPlayerProcess(process);
  pluginApi.onPlayerLogin(({ player }) => {
    const left = pending(player);
    if (left > 0) player.sendMessage(`<col=ff981f>You have ${left} quest XP reward${left > 1 ? "s" : ""} to choose: open the Quest Broker.</col>`);
  });
  pluginApi.onPlayerLogout(({ player }) => waiting.delete(player));
}

module.exports = { attach, grant, describe, openPick, pending, REWARDS, PICKS_ATTRIBUTE, _test: { process, waiting } };
