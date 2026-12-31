/**
 * Bosses locked behind their quest (Idle World only): a boss OSRS keeps behind a quest
 * (data/boss-quests.json) can't be teleported to, attacked or tried in a trial until that quest is
 * complete (bought at the Quest Broker). A boss the player has already killed for real stays open.
 *
 *   "boss-quest:lock" { player, boss | teleport } -> lock: { quest } or null. `boss` is a Boss log
 *   name; `teleport` a destination of the teleport list ({ kc, name }).
 */
const IdleWorld = require("../../idleworld/IdleWorld");
const Data = require("./Data.BossMastery");
const { bosses: BOSSES, teleports: PLACES } = require("../data/boss-quests.json");

/** Boss log names by their teleport's kill count (a raid's modes share one). */
const BY_TELEPORT = new Map();
for (const boss of Object.keys(BOSSES)) {
  const name = Data.teleportName(boss);
  BY_TELEPORT.set(name, [...(BY_TELEPORT.get(name) ?? []), boss]);
}

let api;
const ask = (name, request) => {
  api.emitCustomEvent(name, request);
  return request;
};

/** Whether the player has killed the boss for real (Trial.IdleWorld.js; a trial's win doesn't count). */
const killedOne = (player, boss) => ask("boss-trial:status", { player, boss, unlocked: false }).unlocked === true;
/** One mode of a raid beaten opens its others. */
const killed = (player, boss) => (BY_TELEPORT.get(Data.teleportName(boss)) ?? [boss]).some((name) => killedOne(player, name));

/** The quest still missing: only one the game has, so it can be bought. */
const missing = (player, quest) => ask("quest:is-complete", { player, name: quest, complete: null }).complete === false;

/** The quest that locks a Boss log boss for this player: { quest }, or null. */
function lockOf(player, boss) {
  const entry = BOSSES[boss];
  if (!entry || !IdleWorld.active() || player?.isPlayer?.() !== true) return null;
  return missing(player, entry.quest) && !killed(player, boss) ? { quest: entry.quest } : null;
}

/** The same for a teleport destination: open once any boss there is. */
function teleportLock(player, { kc = null, name = null }) {
  if (!IdleWorld.active() || player?.isPlayer?.() !== true) return null;
  const place = kc ? null : PLACES[name];
  if (place) return missing(player, place.quest) && !place.bosses.some((boss) => Number(player.getAttribute("combat-achievements:kills")?.[boss]) > 0) ? { quest: place.quest } : null;
  const locks = (BY_TELEPORT.get(kc) ?? []).map((boss) => lockOf(player, boss));
  return locks.length && locks.every(Boolean) ? locks[0] : null;
}

const say = (player, quest) => player.sendMessage(`<col=a35400>You need ${quest} for this boss.</col> Buy it at the Quest Broker in the hub.`);

/** A raid's way in (an Enter option by its teleport's landing) is shut too: its fights are never cut short halfway. */
const ENTRANCE_TILES = 20;
function enterRaid(event) {
  const { player, option, location } = event;
  if (!IdleWorld.active() || event.handled || player?.isPlayer?.() !== true || !/^enter/i.test(option ?? "") || !location) return;
  const near = entrances().find(({ tile }) => (tile[2] ?? 0) === location.z
    && Math.max(Math.abs(tile[0] - location.x), Math.abs(tile[1] - location.y)) <= ENTRANCE_TILES);
  const lock = near ? teleportLock(player, { kc: near.kc }) : null;
  if (!lock) return;
  event.handled = true;
  say(player, lock.quest);
}
let raidDoors = null;
function entrances() {
  if (raidDoors) return raidDoors;
  const raids = new Set(Object.keys(BOSSES).filter(entered).map(Data.teleportName));
  raidDoors = require("../../interface/data/teleports.json").destinations.filter((entry) => raids.has(entry.kc) && Array.isArray(entry.tile));
  return raidDoors;
}
/** Raids and the Gauntlet: many fights behind one door, so the door is what's locked. */
const entered = (boss) => Data.isRaid(boss) || / Hunllef$/.test(boss);

/** Attacking a locked boss, unless the player is in the quest that fights it. */
function canAttack(event) {
  const { attacker: player, target } = event;
  if (!IdleWorld.active() || player?.isPlayer?.() !== true || player.isPlayerBot?.() === true || target?.isNpc?.() !== true) return;
  const boss = ask("boss-mastery:against-npc", { player, npcName: target.getCurrentDefinition?.()?.getName?.() ?? target.getDefinition?.()?.getName?.() ?? null, boss: null }).boss;
  const lock = boss && !entered(boss) ? lockOf(player, boss) : null;
  if (!lock) return;
  if (BOSSES[boss].inQuest && ask("quest:is-started", { player, name: lock.quest, started: null }).started === true) return;
  event.allow = false;
  event.message = `This boss needs ${lock.quest}. Buy it at the Quest Broker in the hub.`;
}

/** A Slayer master doesn't give a boss that is still locked as a boss task. */
function taskAvailable(request) {
  if (!IdleWorld.active() || !request?.player || !request.bossId || request.available === false) return;
  for (const boss of Object.keys(BOSSES)) {
    const { npcId } = ask("teleports:boss-npc", { boss: Data.teleportName(boss), npcId: null });
    if (!Number.isInteger(npcId) || !request.counts(npcId, api.core.CacheDefinitions.getNpc(npcId)?.name ?? boss)) continue;
    if (lockOf(request.player, boss)) request.available = false;
    return;
  }
}

function attach(pluginApi) {
  api = pluginApi;
  pluginApi.onCustomEvent("boss-quest:lock", (request) => {
    if (request?.player) request.lock = request.teleport ? teleportLock(request.player, request.teleport) : lockOf(request.player, request.boss);
  });
  pluginApi.onCanAttack(canAttack);
  pluginApi.onBeforeObjectInteraction(enterRaid);
  pluginApi.onCustomEvent("slayer:task-available", taskAvailable);
}

module.exports = { attach, lockOf, teleportLock, BOSSES, PLACES, _test: { enterRaid } };
