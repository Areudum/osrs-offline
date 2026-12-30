# Trading with the kingdoms (Idle World)

Three kingdoms you can't visit trade with you by caravan, each with its own coin. Everything here is
custom, only runs when `IdleWorld.active()`, and works offline.

| Kingdom | key | Style | Coin | Trip | Pays | Wants |
|---|---|---|---|---|---|---|
| Tidewarden (sea) | `tide` | Ranged | Pearls 56100 | 6 h | normal | ore, bars, logs, planks |
| Desert forge kingdom | `sun` | Melee | Cinders 56101 | 12 h | +25% | fish, food, herbs, potions |
| Frozen mage kingdom | `moon` | Magic | Moonmarks 56102 | 24 h | +50% | hides, runes, gems, jewellery |

Goods worth about 1,000 GP bring in 1 coin. Items are in `tools/workshop/items/trade-goods.mjs`.

## Who does what

- `server/plugins/trading`: caravans, favour, shops, machines, reselling, the smuggler, the windows.
- `server/plugins/caravanyard`: the place in the hub, its scenery and people.
- `server/plugins/tradegoods`: what the bought items do.

**Yard to trading.** A click in the yard emits the custom event `trading:open` with
`{ player, view, index? }`. Views: `caravans` (`index` 0-2, the one clicked), `tide`, `sun`, `moon`,
`smuggler`, `news`, `machines`.

**Trading to yard.** `require("../caravanyard/Yard.CaravanYard").show(state)` whenever something changes:
`{ caravans: [{ tier: 1-5, home: true, loaded: false } | null, x3], machines: ["crab_pots", ...], animals: ["sea_turtle", ...] }`.
A caravan that is travelling (`home: false`) leaves its bay empty; a machine or animal shows once it's owned.
`LANDINGS` in the same file has the tile to teleport to for `caravans`, `tide`, `sun`, `moon`, `smuggler` and `machines`.

**Owned things.** `trading/Owned.Trading.js`: `has(player, key)`. Keys: `treasure_net`, `crab_pots`,
`harbour_seal`, `giant_oyster`, `endless_ranged_flask`, `sea_turtle`, `herb_burner`, `everburning_coal`,
`scarab_miners`, `forgemasters_contract`, `endless_melee_flask`, `fire_camel`, `rune_loom`,
`moonstone_lens`, `core_prism`, `potion_still`, `endless_magic_flask`, `frost_elk`, `endless_overload`.

## What the items do

| Item | Effect |
|---|---|
| Ranged / Melee / Magic overload (56110, 56130, 56150) | One vial, 30 minutes: the style's stats stay at the best boost a real potion gives (super combat, ranging, and for Magic the saturated heart), topped up every 15 seconds. The autopilot and away trips open them from the bag or bank before ordinary potions (about 2 an hour of fighting). A trip that runs out fights on without |
| Endless flasks (56120, 56140, 56160), Endless overload (56170) | The same, never used up. The last is all three, made from the three flasks |
| Prayer overload (56151) | 30 minutes: 1 Prayer point every 6 seconds, 300 in all (a prayer potion(4) gives 124 at level 99). Away it pays for the prayer before potions do |
| Frostfire potion (56152) | Full dragonfire protection and poison/venom immunity: 30 minutes, or a whole away trip at a boss that needs antifire or anti-venom |
| Deepwater bait (56111) | Taken from the bag or bank while you fish: casts 25% faster, one per 30 minutes of fishing |
| Treasure net | Fishing brings up 10 Sea glass about every 75 minutes: about 80 in 10 hours |
| Herb burner (56131) | Burns the herbs you pick from bag and bank for 30% of the XP of the first potion each makes |
| Everburning coal | Smelting uses half the coal: furnace, Superheat Item, Blast Furnace, and away |
| Moonstone lens | Runecraft laps away are 20% faster. Live, crafting runes refills your run energy |
| Sun King's hourglass (56136) | Your next away trip of 30 minutes or more counts as 4 hours longer, on top of the 24-hour limit, as far as your supplies last |
| Core prism (56157) | 5 boss cores of a tier into 1 of the next |
| Forgemaster's contract | The forge costs 10% less GP |
| Ember, Tide steel, Frostglass (56134, 56114, 56153) | Forge tier III takes 5 of the item's style, IV takes 9, V takes 4 of each and a Forge heart (56172); the cores stay, the GP grows with the item's worth (`valuePricing` in plugins/forge/data/forge.json) |
| Tide enchantment (56117) | Every tenth hit strikes twice |
| Ember enchantment (56138) | Every hit on an enemy adds 3% burn damage, up to 9% |
| Frost enchantment (56158) | The first normal hit on each new enemy is a max hit, once an enemy |
| Twin-soul gem (56173) | Lets one item hold two enchantments |

Enchantments go on forged weapons of tier III and up, one each, at the forge (the Enchant tab).

**How an enchantment is kept.** On the item itself, in its `meta`, the way a blowpipe keeps its darts:
`trade-goods:enchantments` is the list of kinds and `trade-goods:slots` is 2 with a gem. Bags, the bank,
the ground, graves and saves already carry `meta` and never stack two items whose `meta` differs. Code
that moves an item must move the `Item` (or `clone()` it), never build a new one from its id. Shops and
alchemy refuse an enchanted item. `Enchantments.TradeGoods.js` has the maths, the live hits and the rules;
`data/trade-goods.json` has every number.

**The forge.** An item's style material follows its skill: Attack, Strength, Defence, Slayer, Mining and
Woodcutting take Ember, Ranged and Fishing take Tide steel, Magic takes Frostglass.

## Road finds, grand orders and starter goods

- **Road** (`Road.Trading.js`, `road` in the data): each trip passes five places, the third being the kingdom. A full caravan finds something on 20% (Tidewarden), 35% (desert) or 55% (mages) of its trips, a part-full one that much less. What and where is settled when it leaves, and it comes home with the caravan: trade goods (52%), overload vials (30%), a forge material (10%), a treasure of 5M or 10M (4%), or a curio (4%).
- **Curios** (56190-56195): six, on the road only, each once; they aren't items in the bank but work for good (`curios`) and show under Yard.
- **Grand orders** (`Orders.Trading.js`): four for each kingdom, from the rank of their place in the list, then a standing one every 7 days. A crate of a wanted good pays full price, doesn't lower it, and counts when it arrives. The order pays half its worth again, forge material, and a perk for good. **Fill for me** puts its crates in first. The data counts crates; the window says items ("2,000 / 6,000", "3 crates of 2,000") and what is loaded, on the road or in the bank.
- **Starter goods** (rank 0): Fisher's tale, Smith's notes and Apprentice's scroll (50 XP a level, 10 a week each), Camel feed (the next caravan is back a quarter sooner), Lucky star (the next caravan surely finds something), and Deepwater bait.
- **Tasks:** `general` tasks of the group `trading` (`plugins/tasks/data/tasks.json`), checked on `trading:progress`; they ask `trading:done { player, goal, count, answer }`.
- **Collection log:** the page Caravan Trading under Other, added with `Data.CollectionLog.addPage` (the client gets it with content data at login). Its slots pay relic points from `collection.custom` in tasks.json.
- **Balance:** simulated over six months, orders and finds raise the coins a day by 5 to 15%: about 2,000, 3,600 and 6,300 at 1M, 2M and 4M GP of goods a day.

## Loading

Tapping a good fills a crate with it. "-" on the good, a tap on the crate or **Empty all** takes it out again; nothing
leaves the bank before **Send**. A good's card shows what one crate pays, "for" how many items, and what the bank has.
A caravan at home on Repeat waits five minutes after each change, and Repeat off counts at once. How full a caravan is,
for road finds, goes by what's in the crates, not by how many hold something.

## Numbers

All in `server/plugins/trading/data/trading.json`. A crate pays its Grand Exchange worth / 1,000 in coins,
times the kingdom's bonus; every crate sold lowers that good by 15% (to 40% at least) and 0.5 to 2 crates a
day recover, by rank. Prices are fixed when a caravan leaves. Bringing 1M GP of goods a day earns about
1,700 coins a day, 2M about 3,000 and 4M about 5,000; the first Friend comes after two to four weeks, all
three at Partner after about three months. Reselling goods go by the hundred: 100 are a crate, bought for
300 and sold for 600 on normal news, 900 when a kingdom runs low, 1,200 at a festival and 270 when it has
plenty. The news is known three days ahead, and "Fill for me" never sells them for less than they cost.

Everything is settled from the clock (`Kingdoms.settle`), as the Farm manager is, so being away needs no
replay. Tests: `server/tests/idle-trading.test.cjs`.
