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

## How it reaches the game

`build` writes `server/data/models/artisan` and `server/plugins/artisan/data/artisan-items.json`; don't edit
those. The Artisan plugin hands the rows to the item loader, which checks them and sends the models to the
client. The client draws the icon from the bag model.

An item has no source until a shop, drop table or activity gives it out. `::item <id>` gives one for testing.
