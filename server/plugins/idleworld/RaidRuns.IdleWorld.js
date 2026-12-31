"use strict";

/**
 * Raid runs (Idle World, custom; not OSRS). A raid made something one player can do in a sitting
 * and idle afterwards, driven by data/raid-runs.json so every raid uses the same rules:
 *
 * Active, a run: the Boss log's Teleport (or `::raidrun <key>`) asks for a tier (Entry, Normal,
 * Hard), then the raid's own content puts the player alone in the raid with `rooms` room bosses
 * drawn at random from its pool and then its final boss. After each room boss a boon is picked from
 * three; boons last until the run ends. Dying puts the player back at the room's start with the room
 * reset (the raid's content starts the room over: its monsters back, its encounter afresh) and the
 * run going on; leaving or logging out ends it. Beating the final boss opens the
 * raid's own chest, whose unique chance is fixed: 1 in `baseUniqueChance` times the tier's
 * `activeUniqueMultiplier`, said before it is rolled. A completed run is a completion of the raid
 * (its kill count, and so its gear lock and idling), and records the best tier and run time; the
 * time sets the raid's kill-time medal (Medals.IdleWorld.js, "idle-medals:run-timed").
 *
 * Away, one idle kill is one run (BossAway.IdleWorld.js's set bosses): the average of `rooms` pool
 * rooms and the final boss, each monster's fight from your gear and stats against the raid's own
 * solo scaling, plus a walk per room, at the medal's speed. Each run opens one chest at the best
 * tier's `idleUniqueMultiplier`, counts a completion and fills the collection log; it sets no medal
 * or tier.
 *
 * What a raid's content answers (the Chambers of Xeric: plugins/minigames/cox/RaidRun.ChambersOfXeric.js; the
 * Theatre of Blood: plugins/minigames/tob/RaidRun.TheatreOfBlood.js; the Tombs of Amascut:
 * plugins/minigames/toa/RaidRun.TombsOfAmascut.js):
 *   "raid-runs:start" { player, raid, tier, tierSettings, rooms: [{ key, name }], final, uniqueChance,
 *     chanceText } -> started, reason        builds the run and puts the player in it
 *     (`tierSettings` is the tier's entry as data/raid-runs.json has it: `hp`, `damage` and, optional,
 *     `mechanics`, the raid's own timing knobs, which only the raid's content reads; a raid that has
 *     none ignores it)
 *   "raid-runs:scale" { raid, npcId, player } -> scaled { hitpoints, stats, maxHit }   the raid's solo scaling
 *   "raid-runs:away-chest" { player, raid, runs, uniqueChance, points, loot: Map }   rolls `runs` chests into `loot`
 *   "raid-runs:away-count" { player, raid, amount } -> total   counts `amount` completions quietly (idle)
 * and tells this unit how the run goes:
 *   "raid-runs:room-entered" / "raid-runs:room-cleared" / "raid-runs:died" { player, raid, index }
 *     (index 0 to rooms - 1 the room bosses, `rooms` the final boss)
 *   "raid-runs:completed" { player, raid, ms }      "raid-runs:ended" { player, raid }
 *
 * Adding a raid: its entry in data/raid-runs.json (pool rooms, final boss, tiers, base chance), its
 * set in data/boss-supplies.json (`membersEvent` "raid-runs:members", `rollEvent` "raid-runs:roll",
 * `countEvent` "raid-runs:count", `walks` rooms + 1), its medal times in data/kill-medals.json, the
 * Boss log's `enter` in plugins/bossmastery/data/boss-mastery.json ({ "event": "raid-runs:setup-<key>" }),
 * and a unit in the raid's plugin answering the four events above and sending the five.
 */
const IdleWorld = require("./IdleWorld");
const DATA = require("./data/raid-runs.json");

const RECORDS_ATTRIBUTE = "raid-runs:records"; // { raid: { tier, ms } }: best tier completed, best run time
const COLOUR = "a35400";
const TICK_MS = 600;

let api;
let core;

/** player -> the run they are on: { raid, tier, tierSettings, rooms, final, boons: [ids], deathSaved, finished } */
const runs = new Map();

const raidOf = (name) => DATA.raids[name] ?? null;
const raidByKey = (key) => Object.entries(DATA.raids).find(([, raid]) => raid.key === String(key ?? "").toLowerCase()) ?? null;
const boonOf = (id) => DATA.boons.find((boon) => boon.id === id) ?? null;
const tierRank = (tier) => DATA.tierOrder.indexOf(tier);
const say = (player, text) => player.sendMessage(`<col=${COLOUR}>${text}</col>`);
/** A raid's name as chat says it: a Boss log name such as "Fractured Archive, The" as "The Fractured Archive". */
const shown = (name) => String(name).replace(/^(.*), The$/, "The $1");

function clock(ms) {
  const seconds = Math.round(ms / 1000);
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
}

/** 1 in N, rounded to one decimal where it isn't whole. */
const oneIn = (chance) => `1 in ${Number.isInteger(chance) ? chance : chance.toFixed(1).replace(/\.0$/, "")}`;

/** A run's unique chance (1 in N) at a tier, active or away. */
function uniqueChance(name, tier, away = false) {
  const raid = raidOf(name);
  if (!raid) return null;
  const factor = (away ? DATA.idleUniqueMultiplier : DATA.activeUniqueMultiplier)[tier] ?? 1;
  return Math.round((raid.baseUniqueChance / factor) * 10) / 10;
}

function records(player) {
  return { ...(player.getAttribute(RECORDS_ATTRIBUTE) ?? {}) };
}

/** The player's best tier completed and best run time for a raid: { tier, ms } (either may be null). */
function recordOf(player, name) {
  const entry = records(player)[name] ?? {};
  return { tier: entry.tier ?? null, ms: Number(entry.ms) > 0 ? Number(entry.ms) : null };
}

/** The tier an away run's chest goes by: the best completed, else Normal (unlocked by a full raid). */
const idleTierOf = (player, name) => recordOf(player, name).tier ?? "Normal";

function ask(name, request) {
  api.emitCustomEvent(name, request);
  return request;
}

const runOf = (player) => runs.get(player) ?? null;
const activeRun = (player) => {
  const run = player?.isPlayer?.() === true ? runOf(player) : null;
  return run && !run.finished ? run : null;
};
const boonsOf = (player, effect) => (activeRun(player)?.boons ?? []).map(boonOf).filter((boon) => boon && (!effect || boon.effect === effect));

// ---------------------------------------------------------------- starting a run

/** The tier choice, then the run. */
function setup(player, name) {
  if (!IdleWorld.active() || !raidOf(name)) return;
  if (runOf(player)) {
    player.sendMessage("You are already on a raid run.");
    return;
  }
  const pick = (tier) => () => start(player, name, tier);
  const option = (tier) => `${tier} (purple ${oneIn(uniqueChance(name, tier))})`;
  api.sendMultiChatboxPrompt(player, `${shown(name)} run: pick a tier`,
    option("Entry"), pick("Entry"), option("Normal"), pick("Normal"), option("Hard"), pick("Hard"), "Not now.", () => {});
}

/** `count` distinct entries of the list, at random. */
function draw(list, count, random = Math.random) {
  const left = [...list];
  const out = [];
  while (out.length < count && left.length) out.push(left.splice(Math.floor(random() * left.length), 1)[0]);
  return out;
}

/** Starts a run at a tier; returns the run, or null (and says why). */
function start(player, name, tier, random = Math.random) {
  const raid = raidOf(name);
  if (!IdleWorld.active() || !raid || !raid.tiers[tier] || runOf(player)) return null;
  const { lock } = ask("boss-quest:lock", { player, boss: name, lock: null });
  if (lock) {
    player.sendMessage(`${shown(name)} needs ${lock.quest}. Buy it at the Quest Broker in the hub.`);
    return null;
  }
  const rooms = draw(raid.pool, raid.rooms, random).map((room) => ({ key: room.key, name: room.name }));
  const chance = uniqueChance(name, tier);
  const request = {
    player, raid: name, tier, tierSettings: raid.tiers[tier], rooms, final: { key: raid.final.key, name: raid.final.name },
    uniqueChance: chance, chanceText: `Purple chance: ${oneIn(chance)} (${tier} run).`, started: false, reason: null,
  };
  const run = { raid: name, tier, tierSettings: raid.tiers[tier], rooms, final: request.final, boons: [], deathSaved: false, finished: false, offered: new Set() };
  runs.set(player, run);
  ask("raid-runs:start", request);
  if (!request.started) {
    runs.delete(player);
    player.sendMessage(request.reason ?? `A run of ${shown(name)} can't start here.`);
    return null;
  }
  say(player, `${shown(name)} run (${tier}): ${rooms.map((room) => room.name).join(", ")}, then ${raid.final.the === false ? "" : "the "}${request.final.name}. ${request.chanceText}`);
  return run;
}

// ---------------------------------------------------------------- how a run goes

const roomName = (run, index) => (index >= run.rooms.length ? run.final.name : run.rooms[index]?.name ?? "the raid");

function roomEntered({ player, raid, index }) {
  const run = activeRun(player);
  if (!run || run.raid !== raid) return;
  say(player, `Room ${index + 1}/${run.rooms.length + 1}: ${roomName(run, index)}`);
  for (const boon of boonsOf(player, "room-restore")) restore(player, boon.share);
}

function restore(player, share) {
  const { Skill } = core;
  const skills = player.getSkillManager();
  player.heal?.(Math.ceil(skills.getMaxLevel(Skill.HITPOINTS) * share));
  const prayer = skills.getMaxLevel(Skill.PRAYER);
  skills.setCurrentLevel(Skill.PRAYER, Math.min(prayer, skills.getCurrentLevel(Skill.PRAYER) + Math.ceil(prayer * share)), true);
}

function roomCleared({ player, raid, index }) {
  const run = activeRun(player);
  if (!run || run.raid !== raid || index >= run.rooms.length) return;
  if (boonsOf(player, "special-refill").length) {
    player.setSpecialPercentage?.(100);
    core.CombatSpecial?.updateBar?.(player);
  }
  offerBoons(player, run, index);
}

/** Three boons the run doesn't have yet, one to keep. */
function offerBoons(player, run, index, random = Math.random) {
  if (run.offered.has(index)) return [];
  run.offered.add(index);
  const choices = draw(DATA.boons.filter((boon) => !run.boons.includes(boon.id)), DATA.boonChoices, random);
  if (!choices.length) return [];
  run.choices = choices.map((boon) => boon.id);
  const args = choices.flatMap((boon) => [`${boon.name}: ${boon.text}`, () => takeBoon(player, boon.id)]);
  api.sendMultiChatboxPrompt(player, `${roomName(run, index)} cleared: pick a boon`, ...args);
  return choices;
}

/** Keeps one of the boons on offer. */
function takeBoon(player, id) {
  const run = activeRun(player);
  const boon = boonOf(id);
  if (!run || !boon || run.boons.includes(id) || !(run.choices ?? []).includes(id)) return false;
  run.boons.push(id);
  run.choices = null;
  say(player, `Boon: ${boon.name} (${boon.text}), until the run ends.`);
  return true;
}

function died({ player, raid, index }) {
  const run = activeRun(player);
  if (!run || run.raid !== raid) return;
  say(player, `You wake at the start of ${roomName(run, index)}'s room, and it resets. Your run goes on.`);
}

function completed({ player, raid, ms }) {
  const run = activeRun(player);
  if (!run || run.raid !== raid) return;
  run.finished = true;
  const saved = records(player);
  const before = recordOf(player, raid);
  const tier = before.tier && tierRank(before.tier) >= tierRank(run.tier) ? before.tier : run.tier;
  // A run with the companion (plugins/companion) counts, but not as a best time.
  const helped = ask("companion:helping", { player, boss: raid, start: false, helping: false }).helping;
  const best = helped || (before.ms && before.ms <= ms) ? before.ms : ms;
  saved[raid] = { tier, ms: best };
  player.setAttribute(RECORDS_ATTRIBUTE, saved);
  say(player, `${shown(raid)} run complete (${run.tier}) in ${clock(ms)}.${best === ms && before.ms ? " A new best time!" : ""}${tier !== before.tier ? ` Best tier: ${tier}.` : ""}`);
  api.emitCustomEvent("idle-medals:run-timed", { player, boss: raid, ms });
}

function ended({ player, raid }) {
  const run = runOf(player);
  if (!run || run.raid !== raid) return;
  runs.delete(player);
  if (!run.finished) say(player, `Your run of ${shown(raid)} has ended.`);
}

// ---------------------------------------------------------------- the tier and the boons in combat

/** The monsters' hits on you: the tier's damage, Reckless Pact and Granite Hide. */
function damageTaken({ player, hit }) {
  const run = activeRun(player);
  if (!run || !hit || hit.getAttacker?.()?.isNpc?.() !== true) return;
  const total = hit.getTotalDamage?.() ?? 0;
  if (total <= 0) return;
  const factor = (Number(run.tierSettings.damage) || 1) * boonsOf(player, "damage").reduce((product, boon) => product * (1 + boon.taken), 1);
  if (factor !== 1) hit.setTotalDamage(Math.max(0, Math.round(total * factor)));
}

/** Your hits: Reckless Pact, Final Verdict. */
function damageDealt(event) {
  const player = event.attacker;
  if (!activeRun(player) || event.target?.isNpc?.() !== true || !event.damage) return;
  let factor = boonsOf(player, "damage").reduce((product, boon) => product * (1 + boon.dealt), 1);
  const target = event.target;
  const max = target.getMaxHitpoints?.() ?? 0;
  for (const boon of boonsOf(player, "execute")) if (max > 0 && target.getHitpoints() < max * boon.below) factor *= 1 + boon.bonus;
  if (factor !== 1) event.damage.setDamage(Math.max(0, Math.floor(event.damage.getDamage() * factor)));
}

/** Keen Eye: your attack rolls. */
function attackRoll(request) {
  const player = request.attacker;
  if (!activeRun(player) || request.target?.isNpc?.() !== true) return;
  for (const boon of boonsOf(player, "accuracy")) request.attackRoll *= boon.factor;
}

/** After a hit is queued: Crimson Thirst heals, Echoing Blow may strike again. */
function dealt({ player, target, hit }) {
  if (!activeRun(player) || !hit || target?.isNpc?.() !== true) return;
  const damage = hit.getTotalDamage?.() ?? 0;
  if (damage <= 0) return;
  for (const boon of boonsOf(player, "lifesteal")) if (damage >= boon.minHit) player.heal?.(boon.heal);
  for (const boon of boonsOf(player, "echo")) {
    if (Math.random() >= boon.chance || target.getHitpoints() <= 0) continue;
    const splat = new core.HitDamage(damage, core.HitMask.RED);
    splat.setSource?.(player);
    target.getCombat().getHitQueue().addPendingDamage([splat]);
  }
}

/** Still Devotion: prayer drains slower. */
function prayerDrain(entity, drain) {
  if (entity?.isPlayer?.() !== true) return drain;
  return boonsOf(entity, "prayer-drain").reduce((value, boon) => value * boon.factor, drain);
}

/** Ember of Defiance: the first death of the run is survived at 1 HP. */
function cheatDeath(event) {
  const run = activeRun(event.player);
  if (!run || run.deathSaved || !boonsOf(event.player, "cheat-death").length) return;
  run.deathSaved = true;
  event.preventDeath = true;
  event.player.setHitpoints(1);
  say(event.player, "Ember of Defiance: you cling on at 1 HP.");
}

// ---------------------------------------------------------------- idling a raid

/** "raid-runs:members" (BossAway's set members): the pool's monsters at their share, then the final boss's. */
function members(request) {
  const raid = raidOf(request?.boss);
  if (!raid) return;
  const share = raid.rooms / raid.pool.length;
  const member = (npc, weight) => ({
    name: npc.label, npcId: npc.id, weight,
    settings: { protect: npc.protect, ...(npc.unavoidableShare != null ? { unavoidableShare: npc.unavoidableShare } : {}) },
    estimateFor: (player) => estimateFor(request.boss, npc, player),
  });
  request.members = [
    ...raid.pool.flatMap((room) => room.npcs.map((npc) => member(npc, npc.count * share))),
    ...raid.final.npcs.map((npc) => member(npc, npc.count)),
  ];
}

/** The stats a raid monster really has against you on your own (the raid's solo scaling). */
function estimateFor(name, npc, player) {
  const { scaled } = ask("raid-runs:scale", { raid: name, npcId: npc.id, player, scaled: null });
  if (!scaled) return null;
  return {
    hitpoints: scaled.hitpoints,
    prepare: (dummy) => dummy.setCombatOverride?.({ stats: scaled.stats, maxHit: scaled.maxHit || npc.maxHit || undefined }),
  };
}

/** "raid-runs:roll": `sets` away runs' chests, at the best tier's unique chance. */
function roll(request) {
  const { player, boss, sets, loot } = request ?? {};
  if (!player || !raidOf(boss)) return;
  const chance = uniqueChance(boss, idleTierOf(player, boss), true);
  ask("raid-runs:away-chest", { player, raid: boss, runs: sets, uniqueChance: chance, points: raidOf(boss).idlePoints, loot });
}

/** "raid-runs:count": `amount` away runs counted as completions. */
function count(request) {
  const { player, boss, amount } = request ?? {};
  if (!player || !raidOf(boss)) return;
  request.total = ask("raid-runs:away-count", { player, raid: boss, amount, total: null }).total;
}

// ---------------------------------------------------------------- the Boss log

/**
 * "boss-log:details" { player, boss, status, idling, unlocked }: a raid's best run and the purple
 * chance, on one line to fit a phone: an away run's once it can be idled, else a run's by tier
 * (Teleport's tier choice says each again).
 */
function details({ player, boss, status, unlocked }) {
  const raid = raidOf(boss);
  if (!raid || !player) return;
  const record = recordOf(player, boss);
  const best = record.tier ? `${record.tier}${record.ms ? ` ${clock(record.ms)}` : ""}` : "none";
  const tier = idleTierOf(player, boss);
  const chance = unlocked === false
    ? `Purple ${DATA.tierOrder.map((entry) => oneIn(uniqueChance(boss, entry)).replace("1 in ", "1/")).join(", ")}`
    : `Idle purple chance: ${oneIn(uniqueChance(boss, tier, true))} (${tier})`;
  status.push(`Best run: ${best}. ${chance}`);
}

/**
 * "boss-log:idle" { player, boss } -> handled: a raid idles from the safe spot by its entrance, no
 * autopilot needed. The teleport goes there and the away run starts at once.
 */
function idle(request) {
  const { player, boss } = request ?? {};
  if (!IdleWorld.active() || !player || !raidOf(boss)) return;
  const set = require("./BossAway.IdleWorld").setOf(boss);
  if (!set) return;
  request.handled = true;
  // The teleport list may name the raid otherwise ("The Fractured Archive" for "Fractured Archive, The").
  ask("teleports:to-boss", { player, boss: require("../bossmastery/mastery/Data.BossMastery").teleportName(boss), found: false });
  api.emitCustomEvent("idle:start-boss", { player, npcId: set.npcId, boss });
}

// ---------------------------------------------------------------- commands

/** ::raidrun <raid key> [tier]: a run, as the Boss log's Teleport starts one (testing). */
function raidRunCommand({ player, parts }) {
  const found = raidByKey(parts?.[1]);
  if (!found) {
    player.sendMessage(`Use ::raidrun <${Object.values(DATA.raids).map((raid) => raid.key).join("|")}> [entry|normal|hard].`);
    return true;
  }
  const tier = DATA.tierOrder.find((entry) => entry.toLowerCase() === String(parts?.[2] ?? "").toLowerCase());
  if (tier) start(player, found[0], tier);
  else setup(player, found[0]);
  return true;
}

/** ::boons: the run's boons. */
function boonsCommand({ player }) {
  const run = activeRun(player);
  if (!run) {
    player.sendMessage("You are not on a raid run.");
    return true;
  }
  const boons = run.boons.map(boonOf).filter(Boolean);
  player.sendMessage(`${shown(run.raid)} run (${run.tier}): ${boons.length ? boons.map((boon) => `${boon.name} (${boon.text})`).join("; ") : "no boons yet"}.`);
  return true;
}

function attach(pluginApi) {
  api = pluginApi;
  core = pluginApi.core;
  pluginApi.persistAttribute(RECORDS_ATTRIBUTE, {});
  // One colon to an event name (PluginManager drops any other).
  for (const [name, raid] of Object.entries(DATA.raids)) pluginApi.onCustomEvent(`raid-runs:setup-${raid.key}`, ({ player }) => setup(player, name));
  pluginApi.onCustomEvent("raid-runs:room-entered", roomEntered);
  pluginApi.onCustomEvent("raid-runs:room-cleared", roomCleared);
  pluginApi.onCustomEvent("raid-runs:died", died);
  pluginApi.onCustomEvent("raid-runs:completed", completed);
  pluginApi.onCustomEvent("raid-runs:ended", ended);
  pluginApi.onCustomEvent("raid-runs:members", members);
  pluginApi.onCustomEvent("raid-runs:roll", roll);
  pluginApi.onCustomEvent("raid-runs:count", count);
  pluginApi.onCustomEvent("boss-log:details", details);
  pluginApi.onCustomEvent("boss-log:idle", idle);
  pluginApi.onCustomEvent("combat:attack-roll", attackRoll);
  pluginApi.onPlayerHitModify(damageTaken);
  pluginApi.onCombatHitDamage(damageDealt);
  pluginApi.onPlayerDealtDamage(dealt);
  pluginApi.onPlayerBeforeDeath(cheatDeath);
  pluginApi.registerPrayerDrainRateModifier(prayerDrain);
  pluginApi.registerCommand("raidrun", raidRunCommand, pluginApi.core.PlayerRights.DEVELOPER, "Start a raid run (Idle World): ::raidrun <cox|tob> [entry|normal|hard]");
  pluginApi.registerCommand("boons", boonsCommand, undefined, "The boons of your raid run (Idle World)");
}

module.exports = {
  attach, start, setup, uniqueChance, recordOf, runOf, offerBoons, takeBoon, DATA, RECORDS_ATTRIBUTE,
  _test: { runs, boonsCommand, raidRunCommand, damageTaken, damageDealt, attackRoll, dealt, prayerDrain, cheatDeath, members, details, idle, draw, idleTierOf },
};
