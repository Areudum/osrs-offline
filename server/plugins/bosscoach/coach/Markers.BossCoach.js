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
 * A safe or go tile far away gets the game's own arrow too (over the tile and on the minimap):
 * a phone shows only a few tiles around you.
 *
 * Fixed tiles follow the "tiles" switch. Live ones follow the attack hints (Trial.IdleWorld.js), as
 * they're help the same way: a trial with them on is a Normal win. A lesson shows both.
 */
const Data = require("./Data.BossCoach");

const CHANNEL = "boss-markers";
const TILES_ATTRIBUTE = "boss-coach:tiles-off";
const NEAR = 26; // tiles to a boss for its markers to be on
const VIEW = 14; // tiles away an NPC starts to drop out of view
const ARROW_FROM = 4; // tiles away from the nearest safe or go tile before the arrow points at it
const LOOK_EVERY = 2; // ticks between looks for a boss nearby

let api;
let core;
let tick = 0;
let nextId = 1;
const seen = new WeakMap(); // player -> { boss, index, sent (the fixed set's JSON) }
let pointed = []; // players with an arrow up
let live = []; // { id, key, kind, tiles, keys: Set("x,y,z"), endsAt, players, npc, hits }
const arrows = new WeakMap(); // player -> the tile ("x,y,z") the arrow is on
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

function within(player, [minX, maxX, minY, maxY]) {
  const at = player.getLocation();
  return at.getX() >= minX && at.getX() <= maxX && at.getY() >= minY && at.getY() <= maxY;
}

/**
 * Where its fight is, for a boss that's near you before you're through its door. An instance of a `lair`
 * is always inside it; a raid's `room` has its barrier in the instance too.
 */
function inLair(player, { lair, room }) {
  if (room && !within(player, room)) return false;
  return !lair || Boolean(player.getPrivateArea?.()) || within(player, lair);
}

/** The boss part the player is at: of the NPCs near, the closest one that has data. */
function partNear(player) {
  let best = null;
  const at = player.getLocation();
  const wanted = lessonOf(player)?.boss ?? null;
  // The one you were at counts on past the edge of the view (the Bloat on the far side of its tank).
  const last = seen.get(player)?.npc;
  const near = new Set(player.getLocalNpcs?.() ?? []);
  const kept = last && !near.has(last) && last.isRegistered?.() && last.getPrivateArea?.() === player.getPrivateArea?.();
  if (kept && last.getLocation().getDistance(at) >= VIEW) near.add(last);
  for (const npc of near) {
    const entries = Data.PARTS_BY_NPC.get(npc.getId());
    if (!entries || npc.getHitpoints() <= 0) continue;
    const distance = npc.getLocation().getDistance(at);
    if (distance > NEAR || npc.getLocation().getZ() !== at.getZ()) continue;
    // The same NPC in two boss log entries (a raid and its harder mode): the lesson's own first.
    const entry = entries.find((each) => each.boss === wanted) ?? entries[0];
    if (!inLair(player, entry.part)) continue;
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

/** Whether this player sees a live marker with this key now. */
const showing = (player, key) => key !== undefined && live.some((marker) => marker.key === key && marker.players.includes(player));

/** The far tile to point the arrow at: where it's safe, or, standing safe already, where to go next. */
function farTile(player, mine) {
  const at = player.getLocation();
  const nearest = (kind) => {
    let best = null;
    for (const marker of mine) {
      if (marker.kind !== kind) continue;
      for (const tile of marker.tiles) {
        if (tile[2] !== at.getZ()) continue;
        const distance = Math.max(Math.abs(tile[0] - at.getX()), Math.abs(tile[1] - at.getY()));
        if (!best || distance < best.distance) best = { tile, distance };
      }
    }
    return best;
  };
  const safe = nearest("safe");
  const target = safe && safe.distance > 0 ? safe : nearest("go");
  return target && target.distance >= ARROW_FROM ? target.tile : null;
}

function pointArrows() {
  const byPlayer = new Map(pointed.map((player) => [player, []]));
  for (const marker of live) {
    if (marker.kind === "danger") continue;
    for (const player of marker.players) {
      if (!byPlayer.has(player)) byPlayer.set(player, []);
      byPlayer.get(player).push(marker);
    }
  }
  pointed = [];
  for (const [player, mine] of byPlayer) {
    if (player.isRegistered?.() === false) { arrows.delete(player); continue; }
    const tile = farTile(player, mine);
    const key = tile ? tile.join(",") : null;
    if (key !== (arrows.get(player) ?? null)) {
      const sender = player.getPacketSender();
      if (tile) sender.sendPositionalHint(new core.Location(tile[0], tile[1], tile[2]), 2, 0, tile[2]);
      else sender.clearHintArrow();
    }
    if (key) { arrows.set(player, key); pointed.push(player); } else arrows.delete(player);
  }
}

/** Each tick: who reached a safe or go tile, and who was on a danger as it landed. */
function process() {
  tick += 1;
  const ending = [];
  const left = [];
  for (const marker of live) {
    if (marker.kind !== "danger") {
      for (const player of marker.players) {
        if (marker.done.has(player) || !standsOn(player, marker)) continue;
        marker.done.add(player);
        for (const listener of reached) listener(player, marker);
      }
    }
    if (marker.endsAt <= tick) ending.push(marker);
    // What a boss left on the floor goes with it.
    else if (!marker.hits && marker.npc?.isRegistered?.() === false) left.push(marker);
  }
  for (const marker of left) for (const player of marker.players) send(player, { clear: [marker.id] });
  const gone = new Set([...ending, ...left]);
  if (gone.size > 0) live = live.filter((marker) => !gone.has(marker));
  pointArrows();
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
  pluginApi.onPlayerLogout(({ player }) => { seen.delete(player); arrows.delete(player); pointed = pointed.filter((each) => each !== player); for (const marker of live) marker.players = marker.players.filter((each) => each !== player); });
  const ticker = new core.Task(1, "boss-coach-markers", false);
  ticker.execute = process;
  pluginApi.getTaskManager().submit(ticker);
  require("../Tiles").connect({ show, clear, core });
}

module.exports = {
  attach, show, clear, showing, refresh, hereOf, tilesOn, onLanded: (listener) => landed.push(listener), onReached: (listener) => reached.push(listener),
  CHANNEL, TILES_ATTRIBUTE, _test: { process, live: () => live, partNear, fixedOf, seen },
};
