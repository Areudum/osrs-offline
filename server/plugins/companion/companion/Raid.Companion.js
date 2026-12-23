/**
 * The daily raid together: once a day from level 90, twice at 99 (data/companion.json
 * `raidsPerDay`; the day is UTC's, as the Ghost Raid's). You two clear a raid the player has completed, at
 * the hardest difficulty beaten, and its chest goes straight to the bank and the collection log: a
 * chest as a run you play yourself rolls it (RaidRuns.IdleWorld.js), not counted as a completion.
 */
const State = require("./State.Companion");
const Gear = require("./Gear.Companion");
const RaidRuns = require("../../idleworld/RaidRuns.IdleWorld");
const RewardScope = require("../../idle/RewardScope.Idle");

const { DATA } = State;

let api;
let core;
const bind = (pluginApi) => { api = pluginApi; core = pluginApi.core; };

const today = (now = Date.now()) => new Date(now).toISOString().slice(0, 10);

/** Raids a day at the companion's level. */
function perDay(player) {
  const companion = State.companionOf(player);
  const level = companion ? State.levelOf(companion) : 0;
  return Math.max(0, ...Object.entries(DATA.raidsPerDay).filter(([from]) => level >= Number(from)).map(([, count]) => count));
}
/**
 * How many are left today. A clock set back to an earlier day brings none: the last raid's day stands
 * until a later one.
 */
function left(player, now = Date.now()) {
  const { day, count } = State.stateOf(player).raid;
  return Math.max(0, perDay(player) - (day && today(now) <= day ? count : 0));
}

/** The raids open: [{ raid, tier }], the difficulty the hardest the player has beaten. */
function raids(player) {
  return Object.keys(RaidRuns.DATA.raids)
    .map((raid) => ({ raid, tier: RaidRuns.recordOf(player, raid).tier ?? (State.isBeaten(player, raid) ? "Normal" : entryBeaten(player, raid) ? "Entry" : null) }))
    .filter(({ tier }) => tier !== null);
}
const entryBeaten = (player, raid) => DATA.raids.includes(`EM: ${raid}`) && State.isBeaten(player, `EM: ${raid}`);

/** Why there's no raid now, or null. */
function closed(player, now = Date.now()) {
  if (!perDay(player)) return `Opens at level ${DATA.abilities.raid}.`;
  if (!raids(player).length) return "Complete a raid yourself first.";
  if (!left(player, now)) return "Done today. Again tomorrow.";
  return null;
}

/** You two clear it and bring the chest. Returns { why } or { loot: [[id, amount]] }. */
function run(player, raid, now = Date.now()) {
  const why = closed(player, now);
  if (why) return { why };
  const entry = raids(player).find((one) => one.raid === raid);
  if (!entry) return { why: "Complete that raid yourself first." };
  // A chest holds a handful of stacks: with room for those nothing of it is lost.
  if (core.Bank.freeSlots(player) < 8) return { why: "Your bank needs 8 free slots for the chest." };
  const state = State.stateOf(player);
  const day = today(now);
  state.raid = { day, count: (state.raid.day === day ? state.raid.count : 0) + 1 };
  const loot = new Map();
  const made = new Map();
  RewardScope.run(player, () => {
    State.ask("raid-runs:away-chest", {
      player, raid, runs: 1, uniqueChance: RaidRuns.uniqueChance(raid, entry.tier, false), points: RaidRuns.DATA.raids[raid].idlePoints, loot,
    });
    State.ask("idle:plain-loot", { player, loot, scale: 1, made, full: null });
  });
  const list = [...made].filter(([, amount]) => amount > 0);
  State.say(player, `You and ${State.companionOf(player).name} cleared ${State.shown(raid)}${entry.tier === "Normal" ? "" : ` (${entry.tier})`}. In your bank: ${list.map(([id, amount]) => `${amount.toLocaleString("en-US")} ${Gear.itemName(id)}`).join(", ") || "nothing"}.`);
  api.emitCustomEvent("persistence:save", { player, reason: "companion-raid" });
  return { loot: list };
}

module.exports = { bind, perDay, left, raids, closed, run };
