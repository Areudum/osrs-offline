# Idle World production away: audit of fixed paces

In the Idle World (`IdleWorld.active()`), pay while away for Cooking, Crafting, Smithing, Fletching,
Herblore, Firemaking, Prayer, Magic, Runecrafting and Construction never uses a speed measured from
live play. Live play only identifies **what** is being done: each XP drop's inventory change
(`Recipe.IdleWorld.js`) names the recipe, spell, altar or furniture, and the skill's own state adds
context where the inventory can't tell (`AwayProduction.contextOf`: a Forester's campfire, a Mahogany
Homes contract). The pace is fixed:

- ticks per action from the skill's own data or code (`AwayProduction.IdleWorld.js`), else the first
  matching rule in [`../data/away-production.json`](../data/away-production.json);
- plus a fixed trip per inventory of unstackable inputs (6 s per 28 by default; a rule may set its own
  trip and load, or `noTrip` when the pace already includes it);
- success chances by level where the skill code has them (Firemaking's light chance, Cooking's burn
  chance on a fire or range). XP per action is the XP the action gave (it follows the level).

An action none of these know **doesn't continue while you're away**: `taskFrom` returns no task for a
fixed-only skill (`AwaySpeeds.fixedOnly`), and the badge says "<Activity> doesn't continue while
you're away". **Farming** pays nothing away: its XP never starts a run (patches grow in real time;
only harvesting and planting live pay). The XP-an-hour ceilings (`away-speeds.json`) stay as a backstop.

Tested in `server/tests/idle-away-production.test.cjs` (one row per method below, plus spot checks).

## Cooking (10)

| Method | Identified by | Fixed pace | Source |
| --- | --- | --- | --- |
| Every food on a fire or range (meat, fish, bread, pies, pizzas, cakes, stews, karambwan, sinew, seaweed) | The autopilot's last cook (`Cookers.Cooking.js lastCook`) | 4 ticks a cook, burn chance by level, gauntlets, Hosidius range; 3.6 s restock per 28 | `Cookers.Cooking.js awayRate` via `GatherAway.IdleWorld.js` (unchanged) |
| Wine, Wine of Zamorak | Grapes / Zamorak's grapes used | 2 ticks a jug + bank trip | `Wine.Cooking.js` (rsprox) |
| Churning: cream, butter, cheese | Product in `data/cooking.json` churn | 10 / 19 / 26 ticks | `data/cooking.json` (rsprox) |
| Pizza toppings, potato fillings, chilli, chocolate bomb | Product name | 2 ticks | Wiki make-x pace |
| Leaping trout/salmon/sturgeon | Input name | 3 ticks | `LeapingFish.Cooking.js` |
| Sacred eel | Input name | 3 ticks | Wiki (estimate) |

Cooking made off a fire or range while the autopilot's last cook is something else (wine after
lobsters) is paid by its own recipe (`Recipe.supersedes`), not the stale food.

Not continuing: Gnome cooking (battas, crunchies, gnomebowls: several steps with the gnome oven) and
Gnome Restaurant deliveries; nettle tea (no XP worth training).

## Crafting (16)

| Method | Identified by | Fixed pace | Source |
| --- | --- | --- | --- |
| Gem cutting, amethyst | `Uncut *` / Amethyst used | 2 ticks | `Gems.Crafting.js` |
| Battlestaves | Battlestaff used | 2 ticks | `Battlestaves.Crafting.js` |
| Glassblowing | Molten glass used | 3 ticks | `Glassblowing.Crafting.js` |
| Light orbs | Empty light orb used | 3 ticks | `LightOrbs.Crafting.js` |
| Leather, hard leather, d'hide, snakeskin, yak-hide | `*leather` etc. used | 3 ticks | `Leather.Crafting.js` |
| Spinning wheel, loom (flax, wool, sinew, roots, hair, jute, willow branch) | Input name | 3 ticks | `Spinning.Crafting.js` |
| Gold and silver jewellery, silver items | Gold/Silver bar used | 3 ticks | `Jewellery.Crafting.js` |
| Pottery wheel | Soft clay used | 3 ticks | `Pottery.Crafting.js` |
| Pottery oven | `Unfired *` used | 7 ticks | `Pottery.Crafting.js` |
| Zenyte fusing | Zenyte shard used | 3 ticks | `WallOfFlame.Crafting.js` |
| Snelms | Snail shell used | 2 ticks | `data/crafting.json` |
| Limestone bricks | Limestone used | 2 ticks | `Limestone.Crafting.js` |
| Bird house kits | Clockwork in, bird house out | 3 ticks | estimate |
| Clockwork | Steel bar in, clockwork out | 3 ticks | estimate |
| Molten glass (Superglass Make) | see Magic | | |
| Tanning (Tan Leather) | see Magic | | |

Not continuing: gem sickles and buttons (no rule), Blast Furnace belt repairs (one-offs).

## Smithing (11)

| Method | Identified by | Fixed pace | Source |
| --- | --- | --- | --- |
| Blast Furnace gold / silver / iron | Ore in, 2+ bars out in one drop | 5,000 bars/h, trips included | Wiki, Blast Furnace |
| Blast Furnace bronze / steel | same | 4,800 bars/h | Wiki |
| Blast Furnace mithril / adamantite / runite | same | 3,300 / 2,900 / 2,300 bars/h | Wiki |
| Smelting each bar at a furnace | Ore/coal in, one bar out | 5 ticks + bank trip | `Smelting.Smithing.js` |
| Anvil items (all metals, dart tips, arrowtips, bolts, nails, platebodies…) | Bars in, an item out | 5 ticks + bank trip | `Anvil.Smithing.js` |
| Cannonballs | Cannonball out | 10 ticks | `Cannonballs.Smithing.js` |
| Ancient cannonballs (Ancient Furnace) | Ancient cannonball out | 5 ticks | `Cannonballs.Smithing.js` |
| Superheat Item | see Magic | | |

Not continuing: Giants' Foundry (bars go in at the crucible, XP comes at the hand-in: no rule; a
"bars in, nothing out" drop is explicitly not anvil work), dragon shields and godswords (one-offs).

## Fletching (all of `data/fletching.json`)

| Method | Identified by | Fixed pace | Source |
| --- | --- | --- | --- |
| Every recipe: logs to bows/shafts/stocks, stringing, arrows, darts, bolts, tipping, javelins, battlestaves… | Product | The recipe's ticks (fletching knife: one tick off) | `Shared.Fletching.js awayTicks` |

Not continuing: kindling at Wintertodt (paid as Firemaking, the run's main skill).

## Herblore (all of `data/herblore.json`)

| Method | Identified by | Fixed pace | Source |
| --- | --- | --- | --- |
| Potions, unfinished potions, barbarian mixes, divine/stamina/anti-venom/extended, poisons, balms | Product | The recipe's ticks (1-3) | `data/herblore.json` |
| Cleaning herbs | `Grimy *` used | 1 tick | `Cleaning.Herblore.js` |
| Crushing (pestle and mortar) | `* dust` / `Crushed *` out | 3 ticks | `Grinding.Herblore.js` |

Not continuing: tars (not in the server), Mastering Mixology (XP at the hand-in).

## Firemaking (4)

| Method | Identified by | Fixed pace | Source |
| --- | --- | --- | --- |
| A line of fires, every log (coloured, bows too) | Logs used | 4 ticks / light chance at your level | `Logs.Firemaking.js` |
| Forester's campfire tending | Logs used, session mode `tend` | 9 ticks | `Logs.Firemaking.js` |
| Wintertodt with kindling | Bruma kindling used | 10 ticks (chop, fletch, feed) | Wiki ~200-300k XP/h (estimate) |
| Wintertodt with roots | Bruma root used | 7 ticks | Wiki (estimate) |

Not continuing: Barbarian pyres.

## Prayer (6)

| Method | Identified by | Fixed pace | Source |
| --- | --- | --- | --- |
| Burying every bone | Bone used, XP at burying XP | 2 ticks a bone | `Prayer.plugin.js` |
| Gilded altar, chaos altar, other bone altars | Bone used, XP over 1.5x burying | 4 ticks a bone | `data/bone-altars.json` |
| Ectofuntus | Bucket of slime used | 13 ticks a bone (grind, slime, trips) | Wiki ~450 bones/h |
| Scattering ashes | `* ashes` used | 2 ticks | `Prayer.plugin.js` |
| Demonic / Sinister Offering | Wrath rune used | 5 ticks a cast | Wiki |
| Libation bowl (blessed bone shards) | Shards used | 8 ticks per 100 (4 sacrifice + 4 preparing) | `data/ralos-rise.json`, Wiki |

Not continuing: ensouled heads (they're kills: a fight), Barbarian pyres.

## Magic (18; combat spells excluded)

| Method | Identified by | Fixed pace | Source |
| --- | --- | --- | --- |
| High Level Alchemy | Nature rune in, coins out | 5 ticks (1,200/h) | Wiki |
| Low Level Alchemy | same, ≤40 XP | 3 ticks | `MagicOnItemPacketListener` |
| Superheat Item | Nature rune in, bar out | 3 ticks | `Superheat.Smithing.js` |
| Bones to Bananas/Peaches | Nature rune in, banana/peach out | 3 ticks | Wiki |
| Enchanting bolts | `* bolts (e)` out | 3 ticks | `Cast.BoltEnchanting.js` |
| Enchanting jewellery | Cosmic rune used | 7 ticks | `Spells.EnchantJewellery.js` |
| Charge orbs | Unpowered orb used | 3 ticks + 75 s obelisk trip per 26 | `ChargeOrbs.CraftingSpells.js`, Wiki |
| Spin Flax | Astral + flax | 5 ticks | `Lunar.CraftingSpells.js` |
| Tan Leather | Astral + hide | 3 ticks | `Lunar.CraftingSpells.js` |
| Superglass Make | Astral + bucket of sand | 3 ticks | Wiki |
| String Jewellery | Astral + `* amulet (u)` | 3 ticks | `LunarSpells.ts` |
| Bake Pie | Astral + uncooked pie | 3 ticks | `LunarSpells.ts` |
| Plank Make | Astral + logs, plank out | 6 ticks | `LunarSpells.ts` |
| Humidify | Astral in, filled vessel out | 3 ticks | Wiki |
| NPC Contact | Astral + cosmic, nothing out | 7 ticks | `LunarSpells.ts` |
| Teleport tablets at a lectern | Soft clay used | 4 ticks | `Lectern.Construction.js` |
| Teleport casting | Law rune, nothing out | 5 ticks | Wiki |
| Demonic/Sinister Offering | paid as Prayer | | |

Not continuing: Magic Training Arena, Telekinetic Grab, Reanimation (kills), any other spell.

## Runecrafting (laps; essence per lap = 26 + the pouches carried)

| Method | Identified by | Fixed pace | Source |
| --- | --- | --- | --- |
| Air / Fire | Essence in, the rune out | 40 s lap | Wiki training routes |
| Water / Earth | same | 45 s | Wiki |
| Mind / Body | same | 50 s | Wiki |
| Astral | same | 60 s | Wiki |
| Nature / Wrath | same | 80 s | Wiki |
| Cosmic / Chaos / Death / Sunfire / Aether | same | 90 s | Wiki |
| Law | same | 100 s | Wiki |
| Blood (true altar) / Soul | same | 120 / 150 s | Wiki |
| Combination runes (lava, mud, steam, smoke, mist, dust) | Combination rune out | 50 s | Wiki |
| Ourania (ZMI) | 3+ kinds of rune from one essence load (averaged over laps) | 60 s | Wiki |
| Through the Abyss | Same rune as the direct route | that rune's lap (the drop can't tell the route) | |
| Guardians of the Rift | Guardian essence used | 4 ticks an essence (mining included) | Wiki ~50-60k XP/h |
| Arceuus blood/soul (dark essence fragments) | Fragments used | 2.4 ticks a fragment (mining, chiselling included) | Wiki ~40k XP/h |
| Daeyalt / rune essence | `* essence` at any altar | the altar's lap | |

Not continuing: tiaras (no essence used).

## Construction (3)

| Method | Identified by | Fixed pace | Source |
| --- | --- | --- | --- |
| Every furniture via the build menu (tables, larders, doors, benches…) | Materials used, nothing made | 5 ticks build + remove, a demon butler's 26 planks every 6 s | Wiki: mahogany tables ~700k XP/h, oak larders ~360k |
| Flatpacks at a workbench | Planks in, a flatpack out | 8 ticks | `Workbench.Construction.js` |
| Mahogany Homes | A contract held outside your house | 20 ticks a job, 20 s restock per 26 planks | Wiki ~200-300k XP/h at Expert (estimate) |

Planks (butler, sawmill) give no XP: their time is in the furniture's trip.

## Farming

No away XP in the Idle World: Farming XP never starts a run, so there is nothing measured to pay.
Crops grow on real time anyway; harvesting and planting pay when done live.
