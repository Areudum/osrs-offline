"use strict";

/**
 * Where to stand in each of Zulrah's phases, for the boss coach's markers (Idle World, custom; see
 * plugins/bosscoach/Tiles.js). Only markers: nothing here changes the fight.
 *
 * Green is this phase's spot, blue the next one, shown a few ticks before green goes out. Every
 * spot is out of the phase's venom clouds, can attack Zulrah from 7 tiles or less, and is reached
 * before the clouds of the phase before close the way there: that's what `leave` is for. Zulrah can
 * attack every spot back, so none is a free safe spot: in a red phase it's never a tile the tail
 * can't reach, and has a second one (`dodge`) two tiles away to step to when the tail is aimed at it.
 */

const Tiles = require("../../bosscoach/Tiles");

const NORTH_EAST = [2274, 3077];
const NORTH_EAST_INNER = [2272, 3077];
/** Beside the east and west pillars. The tail never reaches these two (TAIL.safe), so not for a red phase. */
const EAST = [2273, 3072];
const WEST = [2263, 3072];
/** A little north of them, for the red form. */
const EAST_RED = [2273, 3073];
const EAST_RED_DODGE = [2273, 3075];
const WEST_RED = [2263, 3073];
const WEST_RED_DODGE = [2263, 3075];
const EAST_LOW = [2273, 3071];
const SOUTH_WEST = [2264, 3070];
/** From a tile further east, Zulrah in the middle can be attacked but can't attack back. */
const SOUTH_EAST = [2270, 3069];

const DIVE_TICKS = 3; // from a dive until Zulrah is up again
const LEAVE = 3; // green goes out this many ticks before the dive, after the phase's last attack
const HEADS_UP = 5; // blue comes up this many ticks before green goes out (0 where the way is still clouded)

const spot = (stand, options = {}) => ({ stand, dodge: null, leave: LEAVE, headsUp: HEADS_UP, ...options });

/** The opening and every rotation's closing phase (the same clouds in the same order). */
const START = spot(NORTH_EAST);

/** One spot for each phase of Rotations.ROTATIONS, in order. */
const SPOTS = [
  [
    spot(NORTH_EAST, { dodge: NORTH_EAST_INNER }),
    spot(NORTH_EAST_INNER),
    spot(SOUTH_WEST, { leave: 12 }),
    spot(WEST_RED, { dodge: WEST_RED_DODGE }),
    spot(WEST),
    spot(EAST_LOW),
    spot(EAST_LOW, { leave: 17 }),
    spot(SOUTH_WEST, { leave: 15 }),
    spot(NORTH_EAST, { dodge: NORTH_EAST_INNER }),
  ],
  [
    spot(NORTH_EAST, { dodge: NORTH_EAST_INNER }),
    spot(NORTH_EAST_INNER),
    spot(SOUTH_WEST),
    spot(SOUTH_WEST, { leave: 12 }),
    spot(WEST_RED, { dodge: WEST_RED_DODGE, leave: 1 }),
    spot([2270, 3070]),
    spot(SOUTH_WEST),
    spot(SOUTH_WEST, { leave: 15 }),
    spot(NORTH_EAST, { dodge: NORTH_EAST_INNER }),
  ],
  [
    spot(NORTH_EAST, { headsUp: 0 }),
    spot([2266, 3070], { dodge: [2266, 3068] }),
    spot([2265, 3070]),
    spot([2265, 3070]),
    spot([2271, 3070]),
    spot(WEST),
    spot(WEST, { leave: 1, headsUp: 0 }),
    spot(SOUTH_EAST),
    spot(SOUTH_EAST),
    spot(SOUTH_EAST),
  ],
  [
    spot(NORTH_EAST),
    spot(SOUTH_WEST, { leave: 6 }),
    spot(WEST, { headsUp: 0 }),
    spot(EAST_RED, { dodge: EAST_RED_DODGE }),
    spot(EAST),
    spot(EAST, { leave: 9 }),
    spot(SOUTH_WEST, { headsUp: 0 }),
    spot(SOUTH_EAST),
    spot(SOUTH_EAST),
    spot(NORTH_EAST),
    spot(NORTH_EAST),
  ],
];

const same = (a, b) => a[0] === b[0] && a[1] === b[1];

/** The spot of the cursor's phase, `ahead` phases on (a rotation's last is followed by the closing one). */
const spotAt = (cursor, ahead = 0) => SPOTS[cursor.rotation][cursor.index + ahead] ?? START;

function show(fight, kind, key, tile, until) {
  const ticks = until - fight.ticks;
  if (ticks > 0) Tiles[kind]({ npc: fight.zulrah, players: [fight.player], key, tiles: [tile], ticks });
}

/** Green on `tile`: until it's time to leave, or until Zulrah is up again if the next spot is the same. */
function stand(fight, tile) {
  const { spots } = fight;
  spots.at = tile;
  show(fight, "safe", "spot", tile, same(tile, spots.next.stand) ? spots.upAgainAt : spots.leaveAt);
}

/** A phase begins: Zulrah is up at tick `risesAt` and dives again at `divesAt`, up 3 ticks later. */
function begin(fight, phase, risesAt, divesAt) {
  if (!Tiles.active()) return;
  const now = spotAt(fight.cursor);
  const leaveAt = divesAt - now.leave;
  // Not while the tail is still coming down.
  const headsUp = phase.steps[phase.steps.length - 1][0] === "melee" ? 0 : now.headsUp;
  fight.spots = { now, next: spotAt(fight.cursor, 1), at: now.stand, risesAt, leaveAt, nextAt: Math.max(risesAt, leaveAt - headsUp), upAgainAt: divesAt + DIVE_TICKS };
}

/** Every tick of the fight, after Zulrah's turn. */
function tick(fight) {
  const { spots } = fight;
  if (!spots) return;
  if (fight.ticks === spots.risesAt) stand(fight, spots.now.stand);
  if (fight.ticks === spots.nextAt && !same(spots.at, spots.next.stand)) show(fight, "go", "next-spot", spots.next.stand, spots.upAgainAt);
}

/** The tail is aimed at `tiles`, and comes down in `ticks`: green moves to the spot it doesn't hit. */
function tail(fight, tiles, ticks) {
  const { spots, zulrah: npc, player } = fight;
  Tiles.danger({ npc, players: [player], key: "tail", tiles, ticks });
  const hit = (tile) => tiles.some((each) => same(each, tile));
  const other = spots?.now.dodge && [spots.now.stand, spots.now.dodge].find((tile) => !hit(tile));
  if (!other || !hit(spots.at)) return;
  Tiles.clear({ key: "spot", npc });
  stand(fight, other);
}

const cloudTiles = (fight, centre) => Tiles.walkable(Tiles.square(centre), fight.area);

/** A barrage's cloud on its way to `centre`. */
function cloud(fight, centre, ticks) {
  Tiles.danger({ npc: fight.zulrah, players: [fight.player], key: "cloud", tiles: cloudTiles(fight, centre), ticks });
}

/** A cloud that landed on `centre`, for `ticks`: Zulrah dives and comes back, so it isn't tied to its body. */
function landed(fight, centre, ticks) {
  Tiles.stays({ players: [fight.player], tiles: cloudTiles(fight, centre), ticks });
}

/** The fight is over. */
function clear(fight) {
  for (const { centre } of fight.hazards?.clouds ?? []) Tiles.gone({ tiles: cloudTiles(fight, centre) });
  fight.spots = null;
  if (fight.zulrah) for (const key of ["spot", "next-spot", "tail", "cloud"]) Tiles.clear({ key, npc: fight.zulrah });
}

module.exports = { SPOTS, START, spotAt, begin, tick, tail, cloud, landed, clear };
