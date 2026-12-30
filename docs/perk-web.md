# Perk web (Idle World)

Task points give levels, each level is one perk point, and perk points unlock the 105 perks of a web with
eight sides: Ranged, Melee, Magic, Slayer, Fortune, Time away, Skilling and the small Combos side. It
replaced the relic tiers and only exists in the Idle World (`IDLE_WORLD=1`).

## Rules

- 205 levels, one point each. Level `n` takes `Common.pointsFor(n)` task points: 75 for the first, dearer each
  time, 65,000 for all of them. The talents' one-time credit counts as task points.
- A small perk costs 1, a medium 2, a large 4: together exactly 205. The Heart in the middle is free.
- One perk at a time: it must touch an owned one and what it `needs` must be owned. Combos only need their two
  perks.
- Strength comes with the grind: the rows of every side open at web level 35, 80 and 120 (attack speed I and II at
  35 and 80, III at 150), the eight large perks one after another from 160 to 195 (`level` in the data). By level 65, 15% of all task
  points, a character kills about 1.4 to 1.8 times as fast as without perks; with the whole web about 2.8 to 4.5 times.
- A web saved on an older layout is fitted once (`Common.LAYOUT`, `refit`): perks that still stand stay, the points
  of the others come back. Raise `LAYOUT` when perks move.
- A perk can be given back when no other one depends on it.
- A character from before the web starts with an empty one and every level its tasks are worth. Its old relics
  count until 25 ticks after its next login, so the trip it returns from is paid with them.

## Where things are

| What | Where |
|---|---|
| Sides, perks, links, positions, texts and every number | `server/plugins/relics/data/relics.json` |
| Levels, unlocking, giving back | `relics/Common.Relics.js` |
| Attack speed, damage, saving, extra hits (live, simulated and by formula) | `relics/Combat.Relics.js` |
| Food, potions, prayer | `relics/Away.Relics.js` |
| Skilling speed, materials saved, trips | `relics/Pace.Relics.js`, `Gathering.Relics.js` |
| Drops, pets, Second Look | `relics/Drops.Relics.js` |
| Slayer | `relics/League.Relics.js` |
| Long trips, caravans, farm, companion, Grand Exchange | `relics/World.Relics.js` |
| The page over the game and its unlock show | `web/idle/host/perk-web.js`, pictures in `perk-web.json` |
| The server's side of the page, and the plain list used without one | `relics/Interface.Relics.js` |

The page draws from the same `relics.json`: `web/idle/scripts/perk-web-data.mjs` puts it in the page's script at
build time and fails when a perk has no picture. The server sends the page its state
(`__idleWorldPerks`), the page sends taps back (`__idleWorldHooks.perks`), and the server checks every one.

A new effect needs its number in `effects`, its code live and away, and a line in `tests/idle-perk-web.test.cjs`.
"My power" on the page uses the `fx` estimates of `perk-web.json`, not the live maths.
