# Boss coach (Idle World, custom)

Tile markers in every boss fight and a short lesson for each boss.

- **Fixed tiles** show while you're at the boss, and go when you leave. They're always allowed.
- **Live tiles** light up just before an attack lands, or show where it's safe. They count as help,
  like the attack hints, so a Hard or Master trial win needs them off.
- **Learn this boss** (Boss log) is a practice fight of 3 to 5 steps, one attack at a time.

Green: stand here. Blue: go here next. Red: stay off. Nothing else has a colour.

## Adding a boss

1. **Read its script** (`plugins/bosses/<boss>`, `plugins/minigames/<raid>`). The lesson follows what
   our fight does, not what a guide says. Where they differ, our fight wins.
2. **Live tiles.** Where the script picks the tiles of an attack you dodge by moving, call
   `Tiles.danger({ npc, players, key, tiles, ticks })` with the same tiles and the ticks until its
   damage check. Somewhere safe or a next spot: `Tiles.safe` and `Tiles.go`. An attack that can end
   early: `Tiles.clear({ key, npc })`. Nothing else in the script changes: same damage, same timing.
   Mark only what you can act on: not an attack a prayer blocks, and not half the room for no reason.
   A hazard that stays on the floor and can be seen already needs no marker beyond its landing.
3. **Prayer hints.** They come from `onCombatHitPrepare` by themselves. A boss whose attacks queue
   their damage without a `PendingHit` needs `api.emitCustomEvent("boss-trial:attack-style",
   { player, npc, style })` as the attack starts ("melee", "ranged", "magic"), and only if prayer helps.
4. **Data** in `data/<group>.json`, as described in `coach/Data.BossCoach.js`. Fixed tiles are
   real-world tiles, also for a boss fought in an instance. Keep them few: a fixed tile is there
   because standing on it is right for most of the fight (a safe spot, a flinch spot, the corner to
   start in). Many bosses need none. RuneLite's packs (`client/public/tilepacks`) are a source, but
   take the easiest way to do the boss alone, drop tricks that need exact timing, and never leave a
   tile you wouldn't know what to do with.
5. **Steps**: 3 to 5, in the order the fight brings them, each with one goal the game can check. The
   line is 2 to 6 plain words that say what to do ("Step off the red tiles"), the sentence says how
   to tell it's coming. No jargon ("tick", "flinch", "DPS", "AoE"), no numbers you don't need.
6. `node --test tests/idle-boss-coach.test.cjs` checks the data: the lines fit, the tiles can be stood
   on, and every `dodge` and `reach` has a script that marks it.

## Starts, parts and pools

- `data/starts.json`: the line on the way to a fight ("Poke Vorkath to wake him"). A pair is [outside, inside].
- A boss's `"bring"` is said once as its lesson starts; a step's `"needs"` ("shadow spell") passes it over when
  you can't do it with what you have on you (`NEEDS` in `coach/Lesson.BossCoach.js`).
- A boss with several parts (a raid, the Moons, Barrows) is learned one part at a time; finished parts are
  saved per player (`boss-coach:parts`) until the whole boss is learned.
- `Tiles.stays` marks what an attack leaves on the floor until it's gone (`Tiles.gone`, its `ticks`, or its boss).
