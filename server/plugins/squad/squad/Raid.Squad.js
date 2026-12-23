/**
 * The whole squad's own raid: once a day when all three are level 90, twice at 99 (data/squad.json
 * `raidsPerDay`; the day is UTC's, as the Ghost Raid's). They clear a raid the player has completed, at
 * the hardest difficulty beaten, and its chest goes straight to the bank and the collection log: a
 * chest as a run you play yourself rolls it (RaidRuns.IdleWorld.js), not counted as a completion.
 */
const Roster = require("./Roster.Squad");
const Gear = require("./Gear.Squad");
const RaidRuns = require("../../idleworld/RaidRuns.IdleWorld");
const RewardScope = require("../../idle/RewardScope.Idle");

const { DATA } = Roster;

let api;
let core;
const bind = (pluginApi) => { api = pluginApi; core = pluginApi.core; };

const today = (now = Date.now()) => new Date(now).toISOString().slice(0, 10);

/** Raids a day at the squad's lowest level. */
function perDay(player) {
  const members = Roster.membersOf(player);
  if (members.length < DATA.companions.length) return 0;
  const low = Math.min(...members.map(Roster.levelOf));
  return Math.max(0, ...Object.entries(DATA.raidsPerDay).filter(([level]) => low >= Number(level)).map(([, count]) => count));
}
/**
 * How many are left today. A clock set back to an earlier day brings none: the last raid's day stands
 * until a later one.
 */
function left(player, now = Date.now()) {
  const { day, count } = Roster.stateOf(player).raid;
  return Math.max(0, perDay(player) - (day && today(now) <= day ? count : 0));
}

/** The raids they can clear: [{ raid, tier }], the difficulty the hardest the player has beaten. */
function raids(player) {
  return Object.keys(RaidRuns.DATA.raids)
    .map((raid) => ({ raid, tier: RaidRuns.recordOf(player, raid).tier ?? (Roster.isBeaten(player, raid) ? "Normal" : entryBeaten(player, raid) ? "Entry" : null) }))
    .filter(({ tier }) => tier !== null);
}
const entryBeaten = (player, raid) => DATA.raids.includes(`EM: ${raid}`) && Roster.isBeaten(player, `EM: ${raid}`);

/** Why there's no raid now, or null. */
function closed(player, now = Date.now()) {
  if (!perDay(player)) return `Opens when all three are level ${DATA.squadLevel}.`;
  if (!raids(player).length) return "Complete a raid yourself first.";
  if (!left(player, now)) return "Done today. Again tomorrow.";
  return null;
}

/** They clear it and bring the chest. Returns { why } or { loot: [[id, amount]] }. */
function run(player, raid, now = Date.now()) {
  const why = closed(player, now);
  if (why) return { why };
  const entry = raids(player).find((one) => one.raid === raid);
  if (!entry) return { why: "Complete that raid yourself first." };
  // A chest holds a handful of stacks: with room for those nothing of it is lost.
  if (core.Bank.freeSlots(player) < 8) return { why: "Your bank needs 8 free slots for the chest." };
  const state = Roster.stateOf(player);
  const day = today(now);
  state.raid = { day, count: (state.raid.day === day ? state.raid.count : 0) + 1 };
  const loot = new Map();
  const made = new Map();
  RewardScope.run(player, () => {
    Roster.ask("raid-runs:away-chest", {
      player, raid, runs: 1, uniqueChance: RaidRuns.uniqueChance(raid, entry.tier, false), points: RaidRuns.DATA.raids[raid].idlePoints, loot,
    });
    Roster.ask("idle:plain-loot", { player, loot, scale: 1, made, full: null });
  });
  const list = [...made].filter(([, amount]) => amount > 0);
  Roster.say(player, `Your squad cleared ${Roster.shown(raid)}${entry.tier === "Normal" ? "" : ` (${entry.tier})`}. In your bank: ${list.map(([id, amount]) => `${amount.toLocaleString("en-US")} ${Gear.itemName(id)}`).join(", ") || "nothing"}.`);
  api.emitCustomEvent("persistence:save", { player, reason: "squad-raid" });
  return { loot: list };
}

module.exports = { bind, perDay, left, raids, closed, run };
