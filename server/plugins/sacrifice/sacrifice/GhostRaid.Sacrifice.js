/**
 * Ghost Raid (custom, not OSRS; the rank 20 boon): once a day a ghost team clears a raid you've
 * unlocked, and you open its chest with the whole team's unique chance. Tapping it takes you to the
 * raid's loot room with four ghosts (GhostScene.Sacrifice.js). The chest is rolled as the trip
 * starts, by the raid's own reward code, and kept on the player until it's opened:
 * - Theatre of Blood: the monumental chest's roll for a deathless Normal raid (a unique 1 in 9.1).
 * - Tombs of Amascut: the burial chamber's roll at raid level 300 with a full team's points.
 * - Chambers of Xeric: the ancient chest's unique rolls on a five-man team's points, else its
 *   commons on one raider's points.
 *
 * A raid is unlocked when its completion count is above 0, or when the Boss trials answer
 * "boss-trial:status" { player, boss } with unlocked: true for it (as the Boss log shows it).
 */
const Favour = require("./Favour.Sacrifice");
const GhostScene = require("./GhostScene.Sacrifice");

const DAY_ATTRIBUTE = "sacrifice:ghost-raid-day"; // "YYYY-MM-DD" of the last Ghost Raid
const COX_TEAM_POINTS = 150_000;
const COX_OWN_POINTS = 30_000;
const TOA_TEAM_POINTS = 64_000;
const TOA_RAID_LEVEL = 300;

let api;
let core;
const today = () => new Date().toISOString().slice(0, 10);

const ready = (player) => Favour.has(player, "ghost-raid") && player.getAttribute(DAY_ATTRIBUTE) !== today();
const waiting = (player) => GhostScene.pendingOf(player) !== null;
const readyLine = (player) => (waiting(player) ? "Your Ghost Raid chest is waiting. Tap Start."
  : ready(player) ? "Ghost Raid ready! Tap Start." : "Done today. Ready again tomorrow.");

function unlocked(player, raid) {
  // The Boss trial's answer (plugins/idleworld/Trial.IdleWorld.js): what the Boss log shows.
  const trial = { player, boss: raid.name, unlocked: null };
  api.emitCustomEvent("boss-trial:status", trial);
  if (trial.unlocked === true) return true;
  const count = { player, category: raid.name, count: 0 };
  api.emitCustomEvent("collection-log:kill-count", count);
  return Number(count.count) > 0;
}

const raids = (player) => Favour.DATA.ghostRaids.filter((raid) => unlocked(player, raid));

function rollTheatre(player) {
  const Rewards = require("../../minigames/tob/Rewards.TheatreOfBlood");
  const raid = {
    players: [player], mode: "normal", size: 5, overallTicks: Number.MAX_SAFE_INTEGER,
    member: () => ({ deaths: 0, rooms: { ghosts: { damage: 1 } } }),
  };
  const result = Rewards.rollRaid(raid);
  return { loot: result.loot.get(player) ?? [], unique: result.uniqueId >= 0 ? result.uniqueId : null };
}

function rollTombs(player) {
  const Loot = require("../../minigames/toa/Loot.TombsOfAmascut");
  // The roll writes the Tombs' own chest and sarcophagus; what a real raid left there is put back after.
  const before = { loot: player.getAttribute(Loot.ATTR_LOOT), sealed: player.getAttribute(Loot.ATTR_SARCOPHAGUS) };
  Loot.setLoot(player, []);
  player.setAttribute(Loot.ATTR_SARCOPHAGUS, null);
  const raid = {
    players: [player], raidLevel: TOA_RAID_LEVEL, departedPoints: 0, totalDeaths: 1,
    lootPoints: () => TOA_TEAM_POINTS, settings: { isActive: () => false }, pathLevels: [],
  };
  const result = Loot.rollRaidLoot(raid);
  Loot.unsealUnique(player);
  const loot = Loot.lootOf(player).map((entry) => ({ id: entry.id, amount: entry.amount }));
  player.setAttribute(Loot.ATTR_LOOT, before.loot ?? null);
  player.setAttribute(Loot.ATTR_SARCOPHAGUS, before.sealed ?? null);
  return { loot, unique: result.uniqueWinner === player ? result.uniqueId : null };
}

function rollChambers() {
  const Rewards = require("../../minigames/cox/Rewards.ChambersOfXeric");
  const uniques = Rewards.uniqueRolls(COX_TEAM_POINTS);
  if (uniques > 0) {
    const total = Rewards.UNIQUES.reduce((sum, entry) => sum + entry.weight[0], 0);
    let roll = Math.random() * total;
    const item = Rewards.UNIQUES.find((entry) => (roll -= entry.weight[0]) < 0) ?? Rewards.UNIQUES[0];
    return { loot: [{ id: item.id, amount: 1 }], unique: item.id };
  }
  return { loot: Rewards.commonLoot(COX_OWN_POINTS).map((drop) => ({ id: drop.noted ? core.ItemDefinition.forId(drop.id).getNoteId() : drop.id, amount: drop.amount })), unique: null };
}

const ROLLS = { tob: rollTheatre, toa: rollTombs, cox: rollChambers };

/** Rolls today's chest for an unlocked raid and starts the trip to it; the reason it can't, or null. */
function run(player, key) {
  if (waiting(player)) return GhostScene.begin(player);
  if (!ready(player)) return Favour.has(player, "ghost-raid") ? "The ghosts rest until tomorrow." : "You need the Ghost Raid boon.";
  const raid = raids(player).find((entry) => entry.key === key);
  if (!raid) return "You haven't unlocked that raid.";
  if (player.getArea?.() instanceof core.PrivateArea) return "The ghosts can't reach you in here.";
  const { loot, unique } = ROLLS[key](player);
  player.setAttribute(DAY_ATTRIBUTE, today());
  GhostScene.savePending(player, { raid: raid.key, name: raid.name, loot, unique: unique ?? null });
  api.emitCustomEvent("persistence:save", { player, reason: "ghost-raid" });
  return GhostScene.begin(player);
}

/** "sacrifice:ghost-raid" { player }: the waiting chest, or pick which unlocked raid the ghosts cleared. */
function choose({ player }) {
  if (GhostScene.active(player)) return player.sendMessage("You're already with the ghosts.");
  if (waiting(player)) {
    const why = GhostScene.begin(player);
    if (why) player.sendMessage(why);
    return;
  }
  if (!ready(player)) {
    player.sendMessage(Favour.has(player, "ghost-raid") ? "The ghosts rest until tomorrow." : "You need the Ghost Raid boon (altar rank 20).");
    return;
  }
  const open = raids(player);
  if (!open.length) {
    player.sendMessage("Clear a raid once (or win its Boss trial) and the ghosts can clear it for you.");
    return;
  }
  const options = [];
  for (const raid of open) options.push(raid.name, () => { const why = run(player, raid.key); if (why) player.sendMessage(why); });
  options.push("Not now.", () => {});
  api.sendMultiChatboxPrompt(player, "Which raid did the ghosts clear?", ...options);
}

/** "sacrifice:hub-status" { player, name, text, note, alert }: the hub menu says when a Ghost Raid is ready. */
function hubStatus(request) {
  const player = request?.player;
  if (!Favour.isReal(player)) return;
  if (waiting(player)) {
    request.name = "Ghost Raid chest";
    request.text = "Your Ghost Raid chest is still waiting. Open it.";
    request.note = "Open its chest";
    request.alert = true;
    request.event = "sacrifice:ghost-raid";
  } else if (Favour.has(player, "ghost-raid") && ready(player)) {
    request.name = "Ghost Raid ready";
    request.text = "A ghost team cleared a raid for you. Open its chest.";
    request.note = "Open its chest";
    request.alert = true;
    request.event = "sacrifice:ghost-raid";
  }
}

function attach(pluginApi) {
  api = pluginApi;
  core = pluginApi.core;
  pluginApi.persistAttribute(DAY_ATTRIBUTE, "");
  GhostScene.attach(pluginApi);
  pluginApi.onCustomEvent("sacrifice:ghost-raid", choose);
  pluginApi.onCustomEvent("sacrifice:hub-status", hubStatus);
}

module.exports = { attach, ready, readyLine, waiting, raids, run, _test: { rollTheatre, rollTombs, rollChambers } };
