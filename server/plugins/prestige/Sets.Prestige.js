/**
 * The prestige sets window (custom, ::prestigesets, or Prestige sets in the prestige window): a
 * tab per set (data/prestige.json `sets`). The first row is your rank in each of the set's skills,
 * with the set's rank (its lowest skill) on the bar; then a row per tier with what it gives, green
 * once reached, otherwise how far the set is and which skill holds it back.
 */
const { createProgressWindow } = require("../interface/progressWindow");
const DATA = require("./data/prestige.json");
const Perks = require("./Perks.Prestige");

const GROUP_ID = 30062;
const SHORT = {
  ATTACK: "Atk", STRENGTH: "Str", DEFENCE: "Def", RANGED: "Rng", MAGIC: "Mag", HITPOINTS: "HP", PRAYER: "Pray",
  MINING: "Mine", WOODCUTTING: "WC", FISHING: "Fish", HUNTER: "Hunt", FARMING: "Farm",
};

let api;
let core;

const rankOf = (player, name) => Math.max(0, Math.floor(Number((player.getAttribute("prestige:ranks") ?? {})[core.Skill[name]?.getName?.()]) || 0));
const title = (name) => core.Skill[name]?.getName?.() ?? name;

function rows(player, tab) {
  const set = DATA.sets[tab];
  if (!set) return [];
  const rank = Perks.setRank(player, set);
  const lowest = set.skills.reduce((low, name) => (rankOf(player, name) < rankOf(player, low) ? name : low), set.skills[0]);
  const overview = {
    name: `${set.name}: rank ${rank}`,
    about: set.skills.map((name) => `${SHORT[name] ?? title(name)} ${rankOf(player, name)}`).join("  "),
    have: rank, need: 7, done: rank >= 7,
    barText: rank >= 7 ? "Every tier unlocked" : `Set rank ${rank} of 7  -  lowest: ${title(lowest)}`,
    rewards: [[set.icon, 1]],
  };
  const tiers = set.tiers.map((tier) => ({
    name: `Rank ${tier.rank}: ${tier.name}`,
    about: tier.text,
    have: Math.min(rank, tier.rank), need: tier.rank, done: rank >= tier.rank,
    barText: rank >= tier.rank ? "Unlocked" : `${rank} / ${tier.rank}  -  raise ${title(lowest)}`,
    rewards: [[tier.icon, 1]],
  }));
  return [overview, ...tiers];
}

const WINDOW = createProgressWindow(GROUP_ID, {
  title: "Prestige sets",
  tabs: DATA.sets.map((set) => set.name),
  footer: null,
  rows,
  summary: () => "Prestige every skill of a set to a rank to unlock its tier.",
});

function open({ player, tab }) {
  if (player?.isPlayer?.() !== true || player.isPlayerBot?.() === true) return true;
  WINDOW.open(player, Number.isInteger(tab) ? tab : null);
  return true;
}

function attach(pluginApi) {
  api = pluginApi;
  core = pluginApi.core;
  WINDOW.attach(pluginApi);
  pluginApi.registerCommand("prestigesets", open, undefined, "Open the prestige sets: bonuses for prestiging every skill of a set");
  pluginApi.onCustomEvent("prestige-sets:open", open);
}

module.exports = { attach, open, rows, GROUP_ID };
