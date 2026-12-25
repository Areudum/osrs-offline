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

**Owned things.** `trading/Owned.Trading.js`: `has(player, key)`. Keys: `treasure_net`, `crab_pots`,
`harbour_seal`, `giant_oyster`, `endless_ranged_flask`, `sea_turtle`, `herb_burner`, `everburning_coal`,
`scarab_miners`, `forgemasters_contract`, `endless_melee_flask`, `fire_camel`, `rune_loom`,
`moonstone_lens`, `core_prism`, `potion_still`, `endless_magic_flask`, `frost_elk`, `endless_overload`.

## What the items do

| Item | Effect |
|---|---|
| Ranged / Melee / Magic overload (56110, 56130, 56150) | One vial, 30 minutes: the style's stats stay at the best boost a real potion gives (super combat, ranging, and for Magic the saturated heart), topped up as they drain |
| Endless flasks (56120, 56140, 56160), Endless overload (56170) | The same, never used up. The last is all three, made from the three flasks |
| Prayer overload (56151) | 30 minutes: slowly restores Prayer |
| Frostfire potion (56152) | Full dragonfire protection and poison/venom immunity: 30 minutes, or a whole away trip |
| Deepwater bait (56111) | Used while fishing: faster catches |
| Treasure net | Fishing sometimes brings up a crate of trade goods (Sea glass) |
| Herb burner (56131) | Turns herbs into Herblore XP |
| Everburning coal | Smelting uses half the coal |
| Moonstone lens | Faster Runecraft laps |
| Sun King's hourglass (56136) | Your next away trip counts as 4 hours longer |
| Core prism (56157) | 5 boss cores of a tier into 1 of the next |
| Forgemaster's contract | The forge costs 10% less GP |
| Ember, Tide steel, Frostglass (56134, 56114, 56153) | Forge tier III takes 5 of the item's style, IV takes 9, V takes 4 of each and a Forge heart (56172); the GP and cores stay |
| Tide enchantment (56117) | Every tenth hit strikes twice |
| Ember enchantment (56138) | Hits leave a burn that builds up |
| Frost enchantment (56158) | The first normal hit on each new enemy is a max hit, once an enemy |
| Twin-soul gem (56173) | Lets one item hold two enchantments |

Enchantments go on forged weapons of tier III and up, one each, at the forge.

## Numbers

All in `server/plugins/trading/data/trading.json`. A crate pays its Grand Exchange worth / 1,000 in coins,
times the kingdom's bonus; every crate sold lowers that good by 15% (to 40% at least) and 0.5 to 2 crates a
day recover, by rank. Prices are fixed when a caravan leaves. Bringing 1M GP of goods a day earns about
1,700 coins a day, 2M about 3,000 and 4M about 5,000; the first Friend comes after two to four weeks, all
three at Partner after about three months. Reselling goods go by the hundred: 100 are a crate, bought for
300 and sold for about 390 coins, moved by news that is known three days ahead.

Everything is settled from the clock (`Kingdoms.settle`), as the Farm manager is, so being away needs no
replay. Tests: `server/tests/idle-trading.test.cjs`.
