/**
 * Ghost Raid (custom, not OSRS; the rank 20 boon): once a day a ghost team clears a raid you've
 * unlocked, and you open its chest with the whole team's unique chance. The chest is rolled by the
 * raid's own reward code:
 * - Theatre of Blood: the monumental chest's roll for a deathless Normal raid (a unique 1 in 9.1).
 * - Tombs of Amascut: the burial chamber's roll at raid level 300 with a full team's points.
 * - Chambers of Xeric: the ancient chest's unique rolls on a five-man team's points, else its
 *   commons on one raider's points.
 * The loot goes to the bank (the collection log counts it) and a purple chest is announced.
 *
 * A raid is unlocked when its completion count is above 0, or when a plugin answers
 * "boss-trial:unlocked" { player, boss, unlocked } for it (the Boss trials).
 */
const Favour = require("./Favour.Sacrifice");

const DAY_ATTRIBUTE = "sacrifice:ghost-raid-day"; // "YYYY-MM-DD" of the last Ghost Raid
const COX_TEAM_POINTS = 150_000;
const COX_OWN_POINTS = 30_000;
const TOA_TEAM_POINTS = 64_000;
const TOA_RAID_LEVEL = 300;

let api;
let core;
const today = () => new Date().toISOString().slice(0, 10);

const ready = (player) => Favour.has(player, "ghost-raid") && player.getAttribute(DAY_ATTRIBUTE) !== today();
const readyLine = (player) => (ready(player) ? "Ghost Raid ready! Tap Start." : "Done today. Ready again tomorrow.");

function unlocked(player, raid) {
  const trial = { player, boss: raid.name, unlocked: null };
  api.emitCustomEvent("boss-trial:unlocked", trial);
  if (trial.unlocked !== null) return trial.unlocked === true;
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
  const before = Loot.lootOf(player);
  const raid = {
    players: [player], raidLevel: TOA_RAID_LEVEL, departedPoints: 0, totalDeaths: 1,
    lootPoints: () => TOA_TEAM_POINTS, settings: { isActive: () => false }, pathLevels: [],
  };
  const result = Loot.rollRaidLoot(raid);
  Loot.unsealUnique(player);
  const loot = Loot.lootOf(player);
  // The roll writes the Tombs' own chest; the ghosts' loot is taken back out of it (what was there stays).
  Loot.setLoot(player, before);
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

/** Opens the raid's chest for the player; the reason it can't, or null. */
function run(player, key) {
  if (!ready(player)) return Favour.has(player, "ghost-raid") ? "The ghosts rest until tomorrow." : "You need the Ghost Raid boon.";
  const raid = raids(player).find((entry) => entry.key === key);
  if (!raid) return "You haven't unlocked that raid.";
  const { loot, unique } = ROLLS[key](player);
  player.setAttribute(DAY_ATTRIBUTE, today());
  const drops = loot.filter((entry) => entry.id >= 0 && entry.amount > 0).map((entry) => ({ itemId: entry.id, amount: entry.amount }));
  api.emitCustomEvent("npc-drops:roll", { player, drops });
  for (const drop of drops) player.getBank(core.Bank.getTabForItem(player, drop.itemId)).add(new core.Item(drop.itemId, drop.amount), true);
  const names = drops.map((drop) => `${drop.amount > 1 ? `${Favour.fmt(drop.amount)} x ` : ""}${Favour.nameOf(drop.itemId)}`);
  player.sendMessage(`<col=b8c8ff>The ghosts of your ${raid.name} team fade away. Your chest held: ${names.join(", ") || "nothing"} (sent to your bank).</col>`);
  if (unique !== null) player.sendMessage(`<col=ef20ff>Your chest glows purple: ${Favour.nameOf(unique)}!</col>`);
  api.emitCustomEvent("sacrifice:ghost-raid-done", { player, raid: raid.key, drops, unique });
  return null;
}

/** "sacrifice:ghost-raid" { player }: pick which unlocked raid the ghosts cleared. */
function choose({ player }) {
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

/** "sacrifice:hub-status" { player, name, text }: the hub menu says when a Ghost Raid is ready. */
function hubStatus(request) {
  const player = request?.player;
  if (!Favour.isReal(player) || !Favour.has(player, "ghost-raid")) return;
  if (ready(player)) {
    request.name = "Ghost Raid ready";
    request.text = "A ghost team cleared a raid for you. Open its chest.";
    request.event = "sacrifice:ghost-raid";
  }
}

function attach(pluginApi) {
  api = pluginApi;
  core = pluginApi.core;
  pluginApi.persistAttribute(DAY_ATTRIBUTE, "");
  pluginApi.onCustomEvent("sacrifice:ghost-raid", choose);
  pluginApi.onCustomEvent("sacrifice:hub-status", hubStatus);
}

module.exports = { attach, ready, readyLine, raids, run, _test: { rollTheatre, rollTombs, rollChambers } };
