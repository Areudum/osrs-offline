# Item workshop

Makes original items: their shape is written in code, so nothing comes from an OSRS model and no other
program is needed. One description gives the bag model, the worn model for both bodies, the icon and the
item's stats.

    yarn workshop preview tidewarden out.png   # a picture: worn from three sides, in an attack, icons
    yarn workshop build                        # every set into the game's data; restart the server after

## An item

Each file in `tools/workshop/items` is a set: a list of items.

| Field | What it is |
|---|---|
| `key`, `id`, `name`, `examine` | `id` from 56000 up, never reused |
| `make` | a function that returns the shape, built from `tools/workshop/shapes.mjs` |
| `like` | a real item worn in the same place. The new shape borrows how it moves with the body and its attack or block animations, never its looks. Leave it out for something that can't be worn |
| `base` | for something that can't be worn: a plain item whose behaviour it starts from |
| `label` | one body part for the whole shape: 50 is the right hand, 28 the left |
| `actions` | the right-click option for something you can't wear, such as `["Drink"]` |
| `icon` | the angle it's drawn at (2048 to a turn); `flat` lays a blade on its side. The zoom is worked out |
| `stats` | `bonuses` (14, in the game's order), `requirements`, `value`, `stackable`, `tradeable` (off unless set: the Grand Exchange sells what can be traded) |

Space is the game's own: y points down, the player faces -z, and stands about 200 tall. Useful places on the
male body: head y -205 to -168, shoulders y -160, belt y -112, right hand at x -29, y -97.

## Icons that fit OSRS

An icon is about 32 pixels. Real items have 15 to 200 faces, one clear outline, two or three quiet colours and
smooth shading; patterns, small gems and bands turn to noise. See every trade good at its real size, under real items:

    node client/node_modules/tsx/dist/cli.mjs tools/workshop/trade/compare.ts out.png

## How it reaches the game

`build` writes `server/data/models/artisan` and `server/plugins/artisan/data/artisan-items.json`; don't edit
those. The Artisan plugin hands the rows to the item loader, which checks them and sends the models to the
client. The client draws the icon from the bag model.

An item has no source until a shop, drop table or activity gives it out. `::item <id>` gives one for testing.

## Scenery

    yarn workshop scenery                      # the caravan yard's models, locs and animations

Shapes are in `tools/workshop/scenery/` (one file per part of the yard); `index.mjs` lists every
piece with its size in tiles, name and options, `motions.mjs` what moves. The build writes
`server/data/models/caravanyard/`, `server/plugins/caravanyard/data/scenery.json` and `motions.json`:
never edit those by hand. Where a piece stands is hand-written in the plugin's `data/layout.json`,
the ground in `data/ground.json` (a map in letters) and the people in `data/people.json`.
Ids follow the order of the list and nothing saves them, so a piece may be added anywhere.

## How forged gear looks

Forged gear turns into the metal of a trading kingdom: ember (melee), tide steel (ranged) or
frostglass (magic). The rule for the five tiers is `server/plugins/forge/forge/Look.Forge.js`: change a
colour there and every item follows, no build needed.

`node client/node_modules/tsx/dist/cli.mjs tools/workshop/workshop.ts forge` sorts the colours of each item
in `forge.json` into body and trim (`plugins/forge/data/forge-looks.json`) and writes our own models
(`data/models/forge`): tier V weapons, which have small flames or crystals, and items that had only one
colour. Run it after adding an item to `forge.json`. When an item's trim comes out wrong, name its trim
colours or edge in `HAND` in `tools/workshop/forge/looks.ts`.

The Fire cape's lava is a moving texture, which recolours can't reach. Its tiers use copies of that texture in
other colours: `client/custom/items/TintedTextures.ts`.

## Judging icons

`node client/node_modules/tsx/dist/cli.mjs --tsconfig client/tsconfig.json tools/workshop/icons.ts out.png <set> 2353,1511,1712`
draws a set with the game's own icon code under real items. Judge icons on that picture: `preview` and
`trade/compare.ts` shade more smoothly than the game does.
