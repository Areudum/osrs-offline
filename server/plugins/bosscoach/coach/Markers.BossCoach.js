"use strict";

/**
 * The tiles a player sees in a boss fight: the boss's fixed ones while one of its NPCs is near
 * (Data.BossCoach.js), and the live ones boss scripts announce (../Tiles.js). Sent to the web
 * client as plugin message "boss-markers", which draws them:
 *   { fixed: { stand, next, avoid } }        the whole fixed set ([] tiles = none), real-world tiles
 *   { show: [{ id, kind, ticks, tiles }] }   live markers, in the scene's own tiles
 *   { clear: [id, ...] }                     live markers that ended early
 * Colours always mean the same: green stand here, blue go here next, red stay off.
 *
 * Fixed tiles follow the "tiles" switch. Live ones follow the attack hints (Trial.IdleWorld.js), as
 * they're help the same way: a trial with them on is a Normal win. A lesson shows both.
 */
const Data = require("./Data.BossCoach");

const CHANNEL = "boss-markers";
const TILES_ATTRIBUTE = "boss-coach:tiles-off";
const NEAR = 26; // tiles to a boss for its markers to be on
const LOOK_EVERY = 2; // ticks between looks for a boss nearby

let api;
let core;
let tick = 0;
let nextId = 1;
const seen = new WeakMap(); // player -> { boss, index, sent (the fixed set's JSON) }
let live = []; // { id, key, kind, tiles, keys: Set("x,y,z"), endsAt, players, npc, hits }
const landed = []; // listeners: (player, marker, hit)
const reached = []; // listeners: (player, marker)
let lessonOf = () => null;

const isReal = (player) => player?.isPlayer?.() === true && player.isPlayerBot?.() !== true;
const tilesOn = (player) => player.getAttribute(TILES_ATTRIBUTE) !== true;
function hintsOn(player) {
  const request = { player, boss: "any", hints: true };
  api.emitCustomEvent("boss-trial:status", request);
  return request.hints !== false;
}
const liveOn = (player) => lessonOf(player) !== null || hintsOn(player);

function send(player, data) {
  player.getSession?.()?.sendClientPacket?.(core.encodePluginMessage(CHANNEL, data));
}

// ---------------------------------------------------------------- fixed tiles

/** The boss part the player is at: of the NPCs near, the closest one that has data. */
function partNear(player) {
  let best = null;
  const at = player.getLocation();
  const wanted = lessonOf(player)?.boss ?? null;
  for (const npc of player.getLocalNpcs?.() ?? []) {
    const entries = Data.PARTS_BY_NPC.get(npc.getId());
    if (!entries || npc.getHitpoints() <= 0) continue;
    const distance = npc.getLocation().getDistance(at);
    if (distance > NEAR || npc.getLocation().getZ() !== at.getZ()) continue;
    // The same NPC in two boss log entries (a raid and its harder mode): the lesson's own first.
    const entry = entries.find((each) => each.boss === wanted) ?? entries[0];
    const score = distance - (entry.boss === wanted ? 1000 : 0);
    if (!best || score < best.score) best = { ...entry, npc, score };
  }
  return best;
}

/** What to draw for a part: its fixed tiles, with a lesson step's own tiles as "go here". */
function fixedOf(player, here) {
  const fixed = here && (tilesOn(player) || lessonOf(player)) ? here.part.fixed ?? {} : {};
  const step = here ? lessonOf(player)?.tiles ?? [] : [];
  const lit = new Set(step.map(String));
  const without = (tiles) => (tiles ?? []).filter((tile) => !lit.has(String(tile)));
  return { stand: without(fixed.stand), next: [...without(fixed.next), ...step], avoid: without(fixed.avoid) };
}

/** Looks again who's near and sends the fixed tiles when they changed. */
function refresh(player) {
  const here = partNear(player);
  const fixed = fixedOf(player, here);
  const sent = JSON.stringify(fixed);
  const before = seen.get(player);
  seen.set(player, { boss: here?.boss ?? null, index: here?.index ?? -1, part: here?.part ?? null, npc: here?.npc ?? null, sent });
  if (sent !== (before?.sent ?? EMPTY)) send(player, { fixed });
  return here;
}
const EMPTY = JSON.stringify({ stand: [], next: [], avoid: [] });

/** The part the player is at, from the last look: { boss, index, part, npc } or null. */
function hereOf(player) {
  const here = seen.get(player);
  return here?.boss ? here : null;
}

// ---------------------------------------------------------------- live tiles

function viewersOf({ players, npc }) {
  if (players) return [...(Array.isArray(players) || typeof players[Symbol.iterator] === "function" ? players : [players])].filter(isReal);
  return [...(npc?.getPlayersWithinDistance?.(32) ?? [])].filter(isReal);
}

function show({ kind, key, tiles, ticks, players, npc, hits = true }) {
  const viewers = viewersOf({ players, npc }).filter(liveOn);
  if (viewers.length === 0) return;
  const marker = { id: nextId++, key, kind, tiles, keys: new Set(tiles.map(String)), endsAt: tick + ticks, players: viewers, npc: npc ?? null, hits, done: new Set() };
  live.push(marker);
  for (const player of viewers) send(player, { show: [{ id: marker.id, kind, ticks, tiles }] });
}

function clear({ key, npc = null, players = null }) {
  const only = players ? new Set(viewersOf({ players })) : null;
  const gone = live.filter((marker) => (key === undefined || marker.key === key) && (!npc || marker.npc === npc));
  for (const marker of gone) {
    for (const player of marker.players) if (!only || only.has(player)) send(player, { clear: [marker.id] });
    if (only) marker.players = marker.players.filter((player) => !only.has(player));
  }
  const ended = new Set(gone.filter((marker) => !only || marker.players.length === 0));
  live = live.filter((marker) => !ended.has(marker));
}

const standsOn = (player, marker) => {
  const at = player.getLocation();
  return marker.keys.has(`${at.getX()},${at.getY()},${at.getZ()}`);
};

/** Each tick: who reached a safe or go tile, and who was on a danger as it landed. */
function process() {
  tick += 1;
  const ending = [];
  for (const marker of live) {
    if (marker.kind !== "danger") {
      for (const player of marker.players) {
        if (marker.done.has(player) || !standsOn(player, marker)) continue;
        marker.done.add(player);
        for (const listener of reached) listener(player, marker);
      }
    }
    if (marker.endsAt <= tick) ending.push(marker);
  }
  if (ending.length === 0) return;
  const gone = new Set(ending);
  live = live.filter((marker) => !gone.has(marker));
  for (const marker of ending) {
    if (marker.kind !== "danger" || !marker.hits) continue;
    for (const player of marker.players) if (player.isRegistered?.() !== false) for (const listener of landed) listener(player, marker, standsOn(player, marker));
  }
}

function playerTick({ player }) {
  if (!isReal(player) || tick % LOOK_EVERY !== 0) return;
  refresh(player);
}

/** "boss-coach:tiles" { player, on? } -> on: the fixed tiles' switch (left out: only asks). */
function tilesSwitch(request) {
  const player = request?.player;
  if (!player) return;
  if (typeof request.on === "boolean") {
    player.setAttribute(TILES_ATTRIBUTE, request.on ? undefined : true);
    refresh(player);
  }
  request.on = tilesOn(player);
}

function attach(pluginApi, { lesson }) {
  api = pluginApi;
  core = pluginApi.core;
  lessonOf = lesson;
  pluginApi.persistAttribute(TILES_ATTRIBUTE, false);
  pluginApi.onCustomEvent("boss-coach:tiles", tilesSwitch);
  pluginApi.onPlayerProcess(playerTick);
  pluginApi.onPlayerLogin(({ player }) => { seen.delete(player); });
  pluginApi.onPlayerLogout(({ player }) => { seen.delete(player); for (const marker of live) marker.players = marker.players.filter((each) => each !== player); });
  const ticker = new core.Task(1, "boss-coach-markers", false);
  ticker.execute = process;
  pluginApi.getTaskManager().submit(ticker);
  require("../Tiles").connect({ show, clear, core });
}

module.exports = {
  attach, show, clear, refresh, hereOf, tilesOn, onLanded: (listener) => landed.push(listener), onReached: (listener) => reached.push(listener),
  CHANNEL, TILES_ATTRIBUTE, _test: { process, live: () => live, partNear, fixedOf, seen },
};
