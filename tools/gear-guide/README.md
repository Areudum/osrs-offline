# Gear guide data

The gear guide is a window in the Idle World (`server/plugins/gearguide`) and a web page (`web/idle/gear`, `gear/` on the site). Both read what is generated here:

1. `build-loadouts.cjs` works out the best set per boss, style, level and budget with the game's own fight maths (`rules.json`: budgets, items that aren't sold, outfits). About 25 s a boss; `--boss "A,B" --out file.json --show`, and `--part 1/4` to split it. "General" is the gear by level. Results go in `sets/sets.json` (boss -> style -> level -> [low, mid, high]).
2. `notes/*.json`: tips, prayers, inventories and special attacks per boss, hand-written from the live Wiki, items by name. `extras.json`: the Slayer and Specials tabs, tank and Prayer sets.
3. `build-upgrades.cjs` works out the Upgrades tab from those sets: the pieces worth trying, and the way from the cheap set to the best (`upgrades.json`).
4. `export.cjs` joins them into `server/plugins/gearguide/data/boss-guide.json` and `web/idle/gear/data.js`, and draws the page's pictures (`pictures.ts`). It lists item names it doesn't know.

Run `yarn build` in `server/` first. Afterwards: `node --test tests/idle-gear-guide.test.cjs`.

When an item is ruled out later (`rules.json`, `never` or out of `reach`): `build-loadouts.cjs --redo sets/<file>.json [--part i/n]` prints a `REDO` line for each set that had it, to put back in that file; then steps 3 and on.
Full raids (`setsAs`) use the sets of the short raid; `fights` are the monsters for a boss that can't be idled.
