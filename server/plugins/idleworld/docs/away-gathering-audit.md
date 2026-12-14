# Idle World away gathering audit

In the Idle World, pay while away for Fishing, Woodcutting, Mining, Hunter, Thieving and
Agility never uses a speed measured from live play. Live play only says **what** is being
done (the spot, tree, rock, trap, NPC, stall, chest, course or minigame object last used, or
the autopilot target). The speed always comes from fixed ticks an action and the skill's own
success chance by level and tool, with loot rolled from the skill's own tables.

- Per-skill formulas: `Fishing`, `Woodcutting`, `Mining`, `Pickpocket`, `Stalls`, `Traps`,
  `Agility` `awayRate` (reached through `GatherAway.IdleWorld.js`).
- Everything else: `GatherMethods.IdleWorld.js`, with its tables in
  `data/away-gathering.json` (`methods`, `catchTicks`, `birdhouse`, `aerial`, `motherlode`,
  `plunder`, `sepulchre`). Methods are recognised by the object, loc or NPC interaction hooks
  and remembered for the session.
- If none of these matches, `Idle.plugin.js` gives no away task for these skills and the badge
  says "<activity> doesn't continue while you're away". The XP/h ceilings in
  `AwaySpeeds.IdleWorld.js` still apply on top.

XP/h columns are computed by the test helper (`tests/helpers/away-gathering-targets.cjs`) for a
player with every level at 70 or 99, the best tools and plenty of supplies; "none" means the
level requirement is not met at 70. `tests/idle-away-gathering.test.cjs` reads every key below
and checks it resolves to a fixed rate.

## Counts

| Skill | Rows | Fixed methods | No fixed rate |
| --- | --- | --- | --- |
| Fishing | 31 | 3 | 0 |
| Woodcutting | 23 | 3 | 3 |
| Mining | 46 | 4 | 2 |
| Hunter | 52 | 25 | 4 |
| Thieving | 61 | 12 | 4 |
| Agility | 24 | 3 | 1 |

## Fishing (31)

### spot (28): Fishing.awayRate: the tool's roll interval, each fish's catch chart by level and tool bonus, bait a catch. Identified by the spot NPC and option (autopilot target, or the last click). Source: Fishing.plugin.js.

| Key | Method | XP/h at 70 | XP/h at 99 |
| --- | --- | --- | --- |
| `spot:FLY_FISHING_ROD` | Rod Fishing spot Lure (npc 394) | 48,660 | 60,237 |
| `spot:PIKE_ROD` | Rod Fishing spot Bait (npc 394) | 19,451 | 25,894 |
| `spot:FROG_SPAWN_NET` | Fishing spot Small Net (npc 1497) | 26,730 | 35,618 |
| `spot:CAVE_EEL_ROD` | Fishing spot Bait (npc 1497) | 39,288 | 51,768 |
| `spot:LOBSTER_POT` | Fishing spot Cage (npc 1510) | 25,583 | 35,258 |
| `spot:HARPOON` | Fishing spot Harpoon (npc 1510) | 26,825 | 35,630 |
| `spot:BIG_NET` | Fishing spot Net (npc 1511) | 23,079 | 31,430 |
| `spot:SHARK_HARPOON` | Fishing spot Harpoon (npc 1511) | none | 17,270 |
| `spot:NET` | Fishing spot Small Net (npc 1514) | 19,910 | 25,330 |
| `spot:FISHING_ROD` | Fishing spot Bait (npc 1514) | 22,296 | 27,312 |
| `spot:DARK_CRAB_POT` | Fishing spot Cage (npc 1535) | none | 25,467 |
| `spot:BARBARIAN_ROD` | Fishing spot Use-rod (npc 1542) | 57,999 | 69,558 |
| `spot:SWAMP_EEL_ROD` | Fishing spot Bait (npc 2653) | 19,110 | 25,838 |
| `spot:MONKFISH_NET` | Fishing spot Net (npc 4316) | 46,656 | 53,748 |
| `spot:KARAMBWANJI_NET` | Fishing spot Net (npc 4710) | 5,518 | 5,111 |
| `spot:KARAMBWAN_VESSEL` | Fishing spot Fish (npc 4712) | 34,538 | 48,281 |
| `spot:LAVA_EEL_ROD` | Fishing spot Bait (npc 4928) | 21,384 | 28,494 |
| `spot:SACRED_EEL_ROD` | Fishing spot Bait (npc 6488) | none | 31,280 |
| `spot:ANGLERFISH_ROD` | Rod Fishing spot Bait (npc 6825) | none | 21,132 |
| `spot:INFERNAL_EEL_ROD` | Rod Fishing spot Bait (npc 7676) | none | 43,862 |
| `spot:MINNOW_NET` | Fishing spot Small Net (npc 7730) | none | 46,628 |
| `spot:npc 10686 Small Net` | Fishing spot Small Net (npc 10686) | 18,542 | 21,584 |
| `spot:npc 10686 Big Net` | Fishing spot Big Net (npc 10686) | 24,938 | 29,616 |
| `spot:npc 10687 Small Net` | Fishing spot Small Net (npc 10687) | 18,542 | 21,584 |
| `spot:npc 10687 Big Net` | Fishing spot Big Net (npc 10687) | 24,938 | 29,616 |
| `spot:npc 10688 Small Net` | Fishing spot Small Net (npc 10688) | 18,542 | 21,584 |
| `spot:npc 10688 Big Net` | Fishing spot Big Net (npc 10688) | 24,938 | 29,616 |
| `spot:PARK_NET` | Fishing spot Cast (npc 13329) | 3,577 | 3,577 |

### Fixed methods (GatherMethods.IdleWorld.js, data/away-gathering.json)

| Key | Method | Identified by | Fixed speed | XP/h at 70 | XP/h at 99 | Source |
| --- | --- | --- | --- | --- | --- | --- |
| `method:tempoross` | Tempoross | NPC /Spirit pool\|Ammunition crate\|^Fire$/ / /^(Harpoon\|Fill\|Douse)$/; object /^(Damaged )?(Mast\|Totem pole)$/ / /^(Tether\|Repair)$/ | 800 ticks an attempt | 56,250 | 75,000 | Wiki Tempoross: ~8 minutes a game, ~30k XP an hour at 35 to ~75k at 99 (reward permits not paid away) |
| `method:fishing-trawler` | Fishing Trawler | object /^(Leak\|Trawler net\|Bailing buckets)$/ / /./ | 1300 ticks an attempt | 30,000 | 43,846 | Wiki Fishing Trawler: ~13 minutes a voyage with the wait; XP by level (the catch is not paid away) |
| `method:drift-net` | drift net fishing | NPC Fish shoal / Chase; object /^Drift net/ / /./ | 8.6 ticks an attempt | 53,721 | 53,721 | DriftNets.Hunter.js experience(); Wiki Drift net fishing: ~700 fish an hour, a net every 10 fish (the fish themselves are not paid away) |

## Woodcutting (23)

### tree (20): Woodcutting.awayRate: 4 ticks a roll, the axe tier's cut chance by level. Identified by the tree's name (autopilot target, or the last Chop click). Source: Woodcutting.plugin.js.

| Key | Method | XP/h at 70 | XP/h at 99 |
| --- | --- | --- | --- |
| `tree:normal tree` | Tree/Dead tree/Evergreen tree/Dying tree/Jungle tree | 37,500 | 37,500 |
| `tree:achey tree` | Achey Tree | 37,500 | 37,500 |
| `tree:oak` | Oak tree | 56,250 | 56,250 |
| `tree:willow` | Willow tree | 58,931 | 74,355 |
| `tree:teak` | Teak tree | 75,205 | 95,127 |
| `tree:dramen` | Dramen tree | 0 | 0 |
| `tree:maple` | Maple tree | 43,359 | 55,078 |
| `tree:mahogany` | Mahogany tree | 56,396 | 69,580 |
| `tree:yew` | Yew tree | 38,965 | 49,219 |
| `tree:magic` | Magic tree | none | 33,691 |
| `tree:redwood` | Redwood tree | none | 69,023 |
| `tree:hollow` | Hollow tree | 43,989 | 49,307 |
| `tree:arctic pine` | Arctic pine tree | 17,344 | 22,031 |
| `tree:mature juniper` | Mature juniper tree | 52,500 | 52,500 |
| `tree:jatoba` | Jatoba tree | 39,891 | 50,672 |
| `tree:blisterwood` | Blisterwood tree | 66,352 | 83,273 |
| `tree:burnt tree` | Burnt tree | 37,500 | 37,500 |
| `tree:camphor` | Camphor tree | 60,539 | 75,674 |
| `tree:ironwood` | Ironwood tree | none | 83,057 |
| `tree:rosewood` | Rosewood tree | none | 88,403 |

### Fixed methods (GatherMethods.IdleWorld.js, data/away-gathering.json)

| Key | Method | Identified by | Fixed speed | XP/h at 70 | XP/h at 99 | Source |
| --- | --- | --- | --- | --- | --- | --- |
| `method:tai-bwo-light` | hacking light jungle | object Light Jungle / Hack | 6 ticks an attempt, chance by level, +3 ticks every 1 | 13,896 | 16,716 | tai-bwo-wannai-cleanup.json jungle (light 10, 32 XP, 48-180/256), hack every 6 ticks, 3-tick pause |
| `method:tai-bwo-medium` | hacking medium jungle | object Medium Jungle / Hack | 6 ticks an attempt, chance by level, +3 ticks every 1 | 21,307 | 26,315 | tai-bwo-wannai-cleanup.json jungle (medium 20, 55 XP, 32-160/256) |
| `method:tai-bwo-dense` | hacking dense jungle | object Dense Jungle / Hack | 6 ticks an attempt, chance by level, +3 ticks every 1 | 18,515 | 24,146 | tai-bwo-wannai-cleanup.json jungle (dense 35, 80 XP, 8-90/256) |

## Mining (46)

### rock (42): Mining.awayRate: pickaxe interval, the rock's success chart by level and pickaxe, its outcomes; rocks around you deplete for their OSRS respawn. Identified by the rock's name (autopilot target, or the last Mine click). Source: Mining.plugin.js.

| Key | Method | XP/h at 70 | XP/h at 99 |
| --- | --- | --- | --- |
| `rock:Clay rocks` | Clay rocks | 6,195 | 6,195 |
| `rock:Copper rocks` | Copper rocks | 15,345 | 15,345 |
| `rock:Tin rocks` | Tin rocks | 15,345 | 15,345 |
| `rock:Blurite rocks` | Blurite rocks | 2,342 | 2,342 |
| `rock:Iron rocks` | Iron rocks | 17,733 | 17,733 |
| `rock:Barronite rocks` | Barronite rocks | 3,794 | 4,008 |
| `rock:Calcified rocks` | Calcified rocks | 27,955 | 38,223 |
| `rock:Sandstone rocks` | Sandstone rocks | 20,290 | 21,883 |
| `rock:Granite rocks` | Granite rocks | 26,310 | 28,556 |
| `rock:Silver rocks` | Silver rocks | 2,287 | 2,316 |
| `rock:Coal rocks` | Coal rocks | 5,030 | 5,234 |
| `rock:Gold rocks` | Gold rocks | 3,453 | 3,557 |
| `rock:Gold vein` | Gold vein | 17,778 | 20,926 |
| `rock:Mithril rocks` | Mithril rocks | 2,188 | 2,242 |
| `rock:Adamantite rocks` | Adamantite rocks | 1,302 | 1,335 |
| `rock:Runite rocks` | Runite rocks | none | 606 |
| `rock:Soft clay rocks` | Soft clay rocks | 6,195 | 6,195 |
| `rock:Lead rocks` | Lead rocks | 18,443 | 18,921 |
| `rock:Lovakite rocks` | Lovakite rocks | 5,323 | 5,511 |
| `rock:Volcanic sulphur` | Volcanic sulphur | 4,568 | 4,635 |
| `rock:Ash pile` | Ash pile | 3,930 | 3,976 |
| `rock:Te salt rocks` | Te salt rocks | none | 4,785 |
| `rock:Efh salt rocks` | Efh salt rocks | none | 4,785 |
| `rock:Urt salt rocks` | Urt salt rocks | none | 4,785 |
| `rock:Basalt rocks` | Basalt rocks | none | 4,785 |
| `rock:Nickel rocks` | Nickel rocks | none | 13,299 |
| `rock:Rubium rocks` | Rubium rocks | 14,774 | 15,533 |
| `rock:Sunstone rocks` | Sunstone rocks | 11,399 | 11,662 |
| `rock:Infernal shale rocks` | Infernal shale rocks | none | 17,394 |
| `rock:Gem rocks` | Gem rocks | 3,510 | 3,577 |
| `rock:Amethyst crystals` | Amethyst crystals | none | 12,343 |
| `rock:Daeyalt rocks` | Daeyalt rocks | 5,676 | 5,676 |
| `rock:Tin ore vein` | Tin ore vein | 15,345 | 15,345 |
| `rock:Copper ore vein` | Copper ore vein | 15,345 | 15,345 |
| `rock:Clay ore vein` | Clay ore vein | 6,195 | 6,195 |
| `rock:Coal ore vein` | Coal ore vein | 5,030 | 5,234 |
| `rock:Iron ore vein` | Iron ore vein | 17,733 | 17,733 |
| `rock:Mithril ore vein` | Mithril ore vein | 2,188 | 2,242 |
| `rock:Adamant ore vein` | Adamant ore vein | 1,302 | 1,335 |
| `rock:Rune Essence` | Rune Essence | 10,588 | 10,588 |
| `rock:Rune essence` | Rune essence | 10,588 | 10,588 |
| `rock:Ancient essence crystals` | Ancient essence crystals | none | 28,495 |

### Fixed methods (GatherMethods.IdleWorld.js, data/away-gathering.json)

| Key | Method | Identified by | Fixed speed | XP/h at 70 | XP/h at 99 | Source |
| --- | --- | --- | --- | --- | --- | --- |
| `method:motherlode` | Motherlode Mine | object Ore vein / Mine | motherlode formula | 32,755 | 38,063 | Veins.MotherlodeMine.js PAY_DIRT_CHANCE, State.MotherlodeMine.js rollOre; Wiki Motherlode Mine |
| `method:shooting-star` | mining a shooting star | object Crashed Star / Mine | pickaxe interval an attempt, chance by level | 26,220 | 29,440 | Mining.ShootingStars.js (29-46% a swing, 32 XP); Wiki Crashed star |
| `method:dense-runestone` | chipping dense essence | object Dense runestone / Chip | 9 ticks an attempt, +27 ticks every 4 | 4,571 | 4,571 | DenseRunestone.Mining.js (9 ticks a block, 12 Mining + 8 Crafting XP, 25-29 tick respawn); Wiki Dense runestone |
| `method:volcanic-mine` | Volcanic Mine | loc /^fossil_volcano_(hotspot\|chamber_blocked\|large_rock)$/ / /./ | 1100 ticks an attempt | 60,000 | 90,000 | Wiki Volcanic Mine: a 10-minute game and its lobby; ~30k XP an hour at 50 to ~90k at 99 (points not paid away) |

## Hunter (52)

### trap (27): Traps.awayRate: a fixed attempt pace per trap kind (away-speeds.json), catch chance and trap count by level. Identified by the trap kind that caught most (autopilot or by hand). Source: Traps.Hunter.js, away-speeds.json.

| Key | Method | XP/h at 70 | XP/h at 99 |
| --- | --- | --- | --- |
| `trap:bird:Crimson swift` | Crimson swift (bird) | 34,000 | 42,500 |
| `trap:bird:Golden warbler` | Golden warbler (bird) | 47,000 | 58,750 |
| `trap:bird:Copper longtail` | Copper longtail (bird) | 61,200 | 76,500 |
| `trap:bird:Cerulean twitch` | Cerulean twitch (bird) | 64,500 | 80,625 |
| `trap:bird:Tropical wagtail` | Tropical wagtail (bird) | 95,200 | 119,000 |
| `trap:box:Ferret` | Ferret (box) | 115,000 | 143,750 |
| `trap:box:Chinchompa` | Chinchompa (box) | 147,163 | 248,000 |
| `trap:box:Carnivorous chinchompa` | Carnivorous chinchompa (box) | 143,630 | 297,545 |
| `trap:box:Black chinchompa` | Black chinchompa (box) | none | 353,686 |
| `trap:deadfall:Wild kebbit` | Wild kebbit (deadfall) | 34,133 | 34,133 |
| `trap:deadfall:Barb-tailed kebbit` | Barb-tailed kebbit (deadfall) | 44,800 | 44,800 |
| `trap:deadfall:Prickly kebbit` | Prickly kebbit (deadfall) | 40,971 | 49,067 |
| `trap:deadfall:Sabre-toothed kebbit` | Sabre-toothed kebbit (deadfall) | 53,333 | 53,333 |
| `trap:swamp:Swamp lizard` | Swamp lizard (swamp) | 101,333 | 126,667 |
| `trap:orange:Orange salamander` | Orange salamander (orange) | 121,893 | 186,667 |
| `trap:red:Red salamander` | Red salamander (red) | 120,995 | 211,820 |
| `trap:black:Black salamander` | Black salamander (black) | 124,382 | 221,445 |
| `trap:pit:Spined larupia` | Spined larupia (pit) | 91,500 | 150,000 |
| `trap:pit:Horned graahk` | Horned graahk (pit) | 114,360 | 200,000 |
| `trap:pit:Sabre-toothed kyatt` | Sabre-toothed kyatt (pit) | 133,250 | 250,000 |
| `trap:magic:Imp` | Imp (magic) | none | 375,000 |
| `trap:box:Embertailed jerboa` | Embertailed jerboa (box) | 101,620 | 171,250 |
| `trap:deadfall:Pyre fox` | Pyre fox (deadfall) | 59,200 | 59,200 |
| `trap:tecu:Tecu salamander` | Tecu salamander (tecu) | none | 238,650 |
| `trap:pit:Sunlight antelope` | Sunlight antelope (pit) | none | 316,667 |
| `trap:pit:Moonlight antelope` | Moonlight antelope (pit) | none | 375,000 |
| `trap:monkey:Maniacal monkey` | Maniacal monkey (monkey) | 134,563 | 223,438 |

### Fixed methods (GatherMethods.IdleWorld.js, data/away-gathering.json)

| Key | Method | Identified by | Fixed speed | XP/h at 70 | XP/h at 99 | Source |
| --- | --- | --- | --- | --- | --- | --- |
| `method:aerial` | aerial fishing | NPC Fishing spot / Catch; NPC Alry the Angler / Get bird | aerial formula | 28,196 | 59,912 | Aerial.Hunter.js fish(); Wiki Aerial fishing |
| `method:catching:impling baby` | impling baby | NPC /^(?!Fishing spot$)/ / Catch | catch formula | 5,400 | 5,400 | Data.Hunter.js implings/butterflies/falconry charts, Context.Hunter.js probability(); catchTicks above |
| `method:catching:impling young` | impling young | NPC /^(?!Fishing spot$)/ / Catch | catch formula | 6,000 | 6,000 | Data.Hunter.js implings/butterflies/falconry charts, Context.Hunter.js probability(); catchTicks above |
| `method:catching:impling gourmet` | impling gourmet | NPC /^(?!Fishing spot$)/ / Catch | catch formula | 6,382 | 6,600 | Data.Hunter.js implings/butterflies/falconry charts, Context.Hunter.js probability(); catchTicks above |
| `method:catching:impling earth` | impling earth | NPC /^(?!Fishing spot$)/ / Catch | catch formula | 5,369 | 6,000 | Data.Hunter.js implings/butterflies/falconry charts, Context.Hunter.js probability(); catchTicks above |
| `method:catching:impling essence` | impling essence | NPC /^(?!Fishing spot$)/ / Catch | catch formula | 5,283 | 6,480 | Data.Hunter.js implings/butterflies/falconry charts, Context.Hunter.js probability(); catchTicks above |
| `method:catching:impling eclectic` | impling eclectic | NPC /^(?!Fishing spot$)/ / Catch | catch formula | 4,442 | 5,867 | Data.Hunter.js implings/butterflies/falconry charts, Context.Hunter.js probability(); catchTicks above |
| `method:catching:impling nature` | impling nature | NPC /^(?!Fishing spot$)/ / Catch | catch formula | 3,020 | 4,058 | Data.Hunter.js implings/butterflies/falconry charts, Context.Hunter.js probability(); catchTicks above |
| `method:catching:impling magpie` | impling magpie | NPC /^(?!Fishing spot$)/ / Catch | catch formula | 2,308 | 3,122 | Data.Hunter.js implings/butterflies/falconry charts, Context.Hunter.js probability(); catchTicks above |
| `method:catching:impling ninja` | impling ninja | NPC /^(?!Fishing spot$)/ / Catch | catch formula | none | 2,023 | Data.Hunter.js implings/butterflies/falconry charts, Context.Hunter.js probability(); catchTicks above |
| `method:catching:impling dragon` | impling dragon | NPC /^(?!Fishing spot$)/ / Catch | catch formula | none | 663 | Data.Hunter.js implings/butterflies/falconry charts, Context.Hunter.js probability(); catchTicks above |
| `method:catching:impling crystal` | impling crystal | NPC /^(?!Fishing spot$)/ / Catch | catch formula | none | 8,008 | Data.Hunter.js implings/butterflies/falconry charts, Context.Hunter.js probability(); catchTicks above |
| `method:catching:impling lucky` | impling lucky | NPC /^(?!Fishing spot$)/ / Catch | catch formula | none | 329 | Data.Hunter.js implings/butterflies/falconry charts, Context.Hunter.js probability(); catchTicks above |
| `method:catching:Ruby harvest` | Ruby harvest | NPC /^(?!Fishing spot$)/ / Catch | catch formula | 10,164 | 12,000 | Data.Hunter.js implings/butterflies/falconry charts, Context.Hunter.js probability(); catchTicks above |
| `method:catching:Sapphire glacialis` | Sapphire glacialis | NPC /^(?!Fishing spot$)/ / Catch | catch formula | 14,399 | 17,000 | Data.Hunter.js implings/butterflies/falconry charts, Context.Hunter.js probability(); catchTicks above |
| `method:catching:Snowy knight` | Snowy knight | NPC /^(?!Fishing spot$)/ / Catch | catch formula | 18,634 | 22,000 | Data.Hunter.js implings/butterflies/falconry charts, Context.Hunter.js probability(); catchTicks above |
| `method:catching:Black warlock` | Black warlock | NPC /^(?!Fishing spot$)/ / Catch | catch formula | 22,869 | 27,000 | Data.Hunter.js implings/butterflies/falconry charts, Context.Hunter.js probability(); catchTicks above |
| `method:catching:Sunlight Moth` | Sunlight Moth | NPC /^(?!Fishing spot$)/ / Catch | catch formula | 31,339 | 37,000 | Data.Hunter.js implings/butterflies/falconry charts, Context.Hunter.js probability(); catchTicks above |
| `method:catching:Moonlight moth` | Moonlight moth | NPC /^(?!Fishing spot$)/ / Catch | catch formula | none | 42,000 | Data.Hunter.js implings/butterflies/falconry charts, Context.Hunter.js probability(); catchTicks above |
| `method:catching:falconry Spotted kebbit` | falconry Spotted kebbit | NPC /^(?!Fishing spot$)/ / Catch | catch formula | 36,889 | 41,600 | Data.Hunter.js implings/butterflies/falconry charts, Context.Hunter.js probability(); catchTicks above |
| `method:catching:falconry Dark kebbit` | falconry Dark kebbit | NPC /^(?!Fishing spot$)/ / Catch | catch formula | 37,646 | 52,351 | Data.Hunter.js implings/butterflies/falconry charts, Context.Hunter.js probability(); catchTicks above |
| `method:catching:falconry Dashing kebbit` | falconry Dashing kebbit | NPC /^(?!Fishing spot$)/ / Catch | catch formula | 36,426 | 50,872 | Data.Hunter.js implings/butterflies/falconry charts, Context.Hunter.js probability(); catchTicks above |
| `method:birdhouse` | bird house runs | object Space / Build; object /[Bb]ird ?house/ / /^(Interact\|Empty\|Reset\|Seeds)$/ | birdhouse formula | 2,771 | 5,434 | Birdhouses.Hunter.js (50-minute timer, loot()), Data.Hunter.js birdhouses; Wiki Bird house trapping |
| `method:herbiboar` | herbiboar | NPC Herbiboar / Harvest; object Tunnel / Attack | 210 ticks an attempt | none | 70,314 | Herbiboar.Hunter.js experience() plus 50 a trail step; Wiki Herbiboar: ~17 an hour (herbs not paid away) |
| `method:rumours` | hunter rumours | NPC /^(Huntmaster Gilman\|Guild Hunter)/ / Rumour | 860 ticks an attempt | 45,209 | 76,744 | Wiki Hunter Rumours: ~7 rumours an hour, the rumour's XP by tier (sacks not paid away) |

## Thieving (61)

### pickpocket (27): Pickpocket.awayRate: 2 ticks a success, 2 + the stun on a failure, the target's chance and loot table. Identified by the NPC pickpocketed (autopilot target, or the last click). Source: Pickpocket.Thieving.js.

| Key | Method | XP/h at 70 | XP/h at 99 |
| --- | --- | --- | --- |
| `pickpocket:Man` | Man/Woman/Citizen/Tourist | 13,231 | 17,879 |
| `pickpocket:Farmer` | Farmer | 20,919 | 32,406 |
| `pickpocket:H.A.M. Member` | H.A.M. Member | 29,774 | 48,732 |
| `pickpocket:Digsite workman` | Digsite workman | 12,283 | 23,243 |
| `pickpocket:Desert Phoenix` | Desert Phoenix | none | none |
| `pickpocket:Warrior` | Warrior/Al Kharid warrior | 30,709 | 58,108 |
| `pickpocket:Rogue` | Rogue | 38,647 | 81,575 |
| `pickpocket:Cave goblin` | Cave goblin | 42,353 | 89,397 |
| `pickpocket:Master Farmer` | Master Farmer/Martin the Master Gardener | 48,731 | 96,102 |
| `pickpocket:Guard` | Guard | 45,133 | 104,595 |
| `pickpocket:Agnar` | Agnar/Borrokar/Freidir/Inga | 62,685 | 145,270 |
| `pickpocket:Wealthy citizen` | Wealthy citizen | 60,464 | 114,971 |
| `pickpocket:Bandit` | Bandit | 76,572 | 177,453 |
| `pickpocket:Knight of Ardougne` | Knight of Ardougne | 81,297 | 188,405 |
| `pickpocket:Knight of Varlamore` | Knight of Varlamore | 81,297 | 188,405 |
| `pickpocket:Pirate` | Pirate | 69,435 | 160,915 |
| `pickpocket:Bandit` | Bandit | 76,572 | 177,453 |
| `pickpocket:Bandit` | Bandit | 76,572 | 177,453 |
    at Object.pickpocketTarget [as handler] (/home/user/osrs-offline/.claude/worktrees/agent-acbeb9ca418f520b6/server/plugins/skills/thieving/Blackjacking.Thieving.js:167:19)
    at PluginManager.executeHook (/home/user/osrs-offline/.claude/worktrees/agent-acbeb9ca418f520b6/server/dist/plugins/PluginManager.js:107:22)
    at PluginManager.emitCustomEvent (/home/user/osrs-offline/.claude/worktrees/agent-acbeb9ca418f520b6/server/dist/plugins/PluginManager.js:686:27)
    at Object.emitCustomEvent (/home/user/osrs-offline/.claude/worktrees/agent-acbeb9ca418f520b6/server/dist/plugins/PluginManager.js:3855:68)
    at Object.awayRate (/home/user/osrs-offline/.claude/worktrees/agent-acbeb9ca418f520b6/server/plugins/skills/thieving/Pickpocket.Thieving.js:652:13)
    at skillRoll (/home/user/osrs-offline/.claude/worktrees/agent-acbeb9ca418f520b6/server/plugins/idleworld/GatherAway.IdleWorld.js:83:88)
    at perRoll (/home/user/osrs-offline/.claude/worktrees/agent-acbeb9ca418f520b6/server/plugins/idleworld/GatherAway.IdleWorld.js:77:10)
    at Object.perHour (/home/user/osrs-offline/.claude/worktrees/agent-acbeb9ca418f520b6/server/plugins/idleworld/GatherAway.IdleWorld.js:189:16)
    at Object.rateOf (/home/user/osrs-offline/.claude/worktrees/agent-acbeb9ca418f520b6/server/tests/helpers/away-gathering-targets.cjs:134:21)
    at /tmp/claude-0/-home-user-osrs-offline/eba59709-4bd7-5353-be0b-a64264c95d98/scratchpad/gen/doc.cjs:50:89
    at Object.pickpocketTarget [as handler] (/home/user/osrs-offline/.claude/worktrees/agent-acbeb9ca418f520b6/server/plugins/skills/thieving/Blackjacking.Thieving.js:167:19)
    at PluginManager.executeHook (/home/user/osrs-offline/.claude/worktrees/agent-acbeb9ca418f520b6/server/dist/plugins/PluginManager.js:107:22)
    at PluginManager.emitCustomEvent (/home/user/osrs-offline/.claude/worktrees/agent-acbeb9ca418f520b6/server/dist/plugins/PluginManager.js:686:27)
    at Object.emitCustomEvent (/home/user/osrs-offline/.claude/worktrees/agent-acbeb9ca418f520b6/server/dist/plugins/PluginManager.js:3855:68)
    at Object.awayRate (/home/user/osrs-offline/.claude/worktrees/agent-acbeb9ca418f520b6/server/plugins/skills/thieving/Pickpocket.Thieving.js:652:13)
    at skillRoll (/home/user/osrs-offline/.claude/worktrees/agent-acbeb9ca418f520b6/server/plugins/idleworld/GatherAway.IdleWorld.js:83:88)
    at perRoll (/home/user/osrs-offline/.claude/worktrees/agent-acbeb9ca418f520b6/server/plugins/idleworld/GatherAway.IdleWorld.js:77:10)
    at Object.perHour (/home/user/osrs-offline/.claude/worktrees/agent-acbeb9ca418f520b6/server/plugins/idleworld/GatherAway.IdleWorld.js:189:16)
    at Object.rateOf (/home/user/osrs-offline/.claude/worktrees/agent-acbeb9ca418f520b6/server/tests/helpers/away-gathering-targets.cjs:134:21)
    at /tmp/claude-0/-home-user-osrs-offline/eba59709-4bd7-5353-be0b-a64264c95d98/scratchpad/gen/doc.cjs:50:117
| `pickpocket:Menaphite Thug` | Menaphite Thug | 63,462 | 97,165 |
| `pickpocket:Watchman` | Watchman | 55,502 | 97,165 |
| `pickpocket:Paladin` | Paladin | 64,964 | 105,894 |
| `pickpocket:Gnome` | Gnome/Gnome woman/Gnome child | none | 114,257 |
| `pickpocket:Hero` | Hero | none | 115,397 |
| `pickpocket:Caninelle Draynar` | Caninelle Draynar/Carnivus Belamorta/Diphylla Bechstein/Draconis Sanguine | none | 143,529 |
| `pickpocket:Arvel` | Arvel/Goreu/Kelyn/Mawrth | none | 112,270 |
| `pickpocket:Anaire` | Anaire/Aranwe/Aredhel/Caranthir | none | 112,270 |
| `pickpocket:TzHaar-Hur` | TzHaar-Hur | none | 123,834 |

### stall (22): Stalls.awayRate: a theft every 2 ticks, the stall's chance and table, waiting out its restock. Identified by the stall's name (autopilot target, or the last click). Source: Stalls.Thieving.js.

| Key | Method | XP/h at 70 | XP/h at 99 |
| --- | --- | --- | --- |
| `stall:Bakery stall` | Bakery stall | 16,000 | 16,000 |
| `stall:Silk stall` | Silk stall | 14,400 | 14,400 |
| `stall:Tea stall` | Tea stall | 16,000 | 16,000 |
| `stall:Fur stall` | Fur stall | 19,286 | 19,286 |
| `stall:Gem stall` | Gem stall | none | 24,000 |
| `stall:Seed Stall` | Seed Stall | 10,000 | 10,000 |
| `stall:Silver stall` | Silver stall | 36,176 | 36,176 |
| `stall:Spice stall` | Spice stall | 46,000 | 46,000 |
| `stall:Market stall` | Market stall | 16,200 | 16,200 |
| `stall:Fruit Stall` | Fruit Stall | 28,500 | 28,500 |
| `stall:Fish stall` | Fish stall | 18,000 | 18,000 |
| `stall:Veg stall` | Veg stall | 15,000 | 15,000 |
| `stall:Crossbow stall` | Crossbow stall | 31,200 | 31,200 |
| `stall:Crafting stall` | Crafting stall | 12,000 | 12,000 |
| `stall:Food Stall` | Food Stall | 12,000 | 12,000 |
| `stall:Crafting Stall` | Crafting Stall | 12,000 | 12,000 |
| `stall:General Stall` | General Stall | 15,000 | 15,000 |
| `stall:Magic Stall` | Magic Stall | 34,132 | 36,416 |
| `stall:Scimitar Stall` | Scimitar Stall | 35,175 | 36,177 |
| `stall:Baker's stall` | Baker's stall | 16,000 | 16,000 |
| `stall:Baker's Stall` | Baker's Stall | 16,000 | 16,000 |
| `stall:Gem Stall` | Gem Stall | none | 24,000 |

### Fixed methods (GatherMethods.IdleWorld.js, data/away-gathering.json)

| Key | Method | Identified by | Fixed speed | XP/h at 70 | XP/h at 99 | Source |
| --- | --- | --- | --- | --- | --- | --- |
| `method:pyramid-plunder` | Pyramid Plunder | loc /^ntk_(urn\|golden_chest\|tomb_door\|speartrap\|sarcophagus)/ / /./ | plunder formula | 103,706 | 293,882 | PyramidPlunder Common.chanceOf/rollUrnArtefact/rollChestArtefact, pyramid-plunder.json rooms; Wiki Pyramid Plunder |
| `method:dark-chest` | opening the Dark Chest | object Dark Chest / Open | 4 ticks an attempt, chance by level | 450,000 | 450,000 | DarkChest.Thieving.js (28, 1,500 XP, a dark key each, rollLoot) |
| `method:soul-chest` | picklocking the Isle of Souls chest | loc sw_dungeon_thieving_chest_closed / Picklock | 4 ticks an attempt, chance by level | 112,500 | 158,203 | SoulChest.Thieving.js (28, 150 XP, 2-tick open, rollLoot); Wiki Chest (Isle of Souls) |
| `method:dorgesh-rich` | picklocking Dorgesh-Kaan rich chests | loc dorgesh_rich_chest_closed / Pick-lock | 4 ticks an attempt, chance by level, +245 ticks every 1 | none | 15,663 | DorgeshKaanChests.Thieving.js (78, 650 XP, refills 499 ticks, two chests worked in turn) |
| `method:dorgesh-average` | picklocking Dorgesh-Kaan chests | loc dorgesh_average_chest_closed / Pick-lock | 4 ticks an attempt, chance by level, +70 ticks every 1 | 16,216 | 16,216 | DorgeshKaanChests.Thieving.js (52, 200 XP, refills 149 ticks, two chests worked in turn) |
| `method:aldarin-chest` | picklocking Aldarin villa chests | loc aldarin_thieving_chest / Picklock | 5 ticks an attempt, chance by level | 123,571 | 165,000 | PicklockChests.Thieving.js KINDS aldarin (36, 200 XP, 55->151/256 from 36 to 99, rollLoot) |
| `method:rusty-chest` | picklocking rusty chests | loc rusty_pirate_thieving_chest_dognose, rusty_pirate_thieving_chest_vatrachos / Picklock | 5 ticks an attempt, chance by level | 56,339 | 76,359 | PicklockChests.Thieving.js KINDS rusty |
| `method:tarnished-chest` | picklocking tarnished chests | loc tarnished_pirate_thieving_chest_crown_jewel, tarnished_pirate_thieving_chest_shimmering_atoll / Picklock | 5 ticks an attempt, chance by level | 76,920 | 103,934 | PicklockChests.Thieving.js KINDS tarnished |
| `method:reinforced-chest` | picklocking reinforced chests | loc reinforced_pirate_thieving_chest_ynysdail, reinforced_pirate_thieving_chest_brittle / Picklock | 5 ticks an attempt, chance by level | none | 154,840 | PicklockChests.Thieving.js KINDS reinforced |
| `method:stone-chest` | picklocking Lizardman Temple stone chests | loc molch_temple_chest_theiving / Picklock | 5 ticks an attempt, chance by level | 154,688 | 236,250 | PicklockChests.Thieving.js KINDS stone (64, 280 XP) |
| `method:rogues-den-safe` | cracking Rogues' Den safes | object Wall safe / Crack | 6 ticks an attempt, chance by level | 37,874 | 44,023 | rogues-den.json lobbySafe (50, 70 XP, 0.332-0.629, 4-tick retry, 25% trap for 2-6), its drops |
| `method:rogues-den-maze` | Rogues' Den | NPC Brian O'Richard / /./; loc /^roguesden_(?!walldecor_safe)/ / /./ | 300 ticks an attempt | 16,800 | 23,760 | rogues-den.json xp.perLevel (12 x Thieving a run); Wiki Rogues' Den: a clean run ~5 minutes (rogue equipment not paid away) |

## Agility (24)

### course (21): Agility.awayRate: the course's OSRS lap time (away-speeds.json), falls by level, XP by level. Identified by the course's first obstacle (autopilot target, or the last obstacle clicked). Source: Agility.plugin.js, away-speeds.json.

| Key | Method | XP/h at 70 | XP/h at 99 |
| --- | --- | --- | --- |
| `course:afk-zone` | AFK zone training track | 50,114 | 65,143 |
| `course:gnome` | Gnome Stronghold Agility | 9,945 | 9,945 |
| `course:shayzien-basic` | Shayzien Basic Agility Course | 10,047 | 10,047 |
| `course:draynor` | Draynor Village Rooftop | 10,000 | 10,000 |
| `course:alkharid` | Al Kharid Rooftop | 12,112 | 12,112 |
| `course:varrock` | Varrock Rooftop | 14,711 | 14,711 |
| `course:pyramid` | Agility Pyramid | 26,370 | 30,723 |
| `course:barbarian` | Barbarian Outpost | 17,246 | 17,246 |
| `course:canifis` | Canifis Rooftop | 19,726 | 19,726 |
| `course:shayzien-advanced` | Shayzien Advanced Agility Course | 28,623 | 28,623 |
| `course:ape-atoll` | Ape Atoll Agility | 43,184 | 52,200 |
| `course:falador` | Falador Rooftop | 36,247 | 36,247 |
| `course:wyrm-basic` | Colossal Wyrm Agility Course (Basic) | 30,939 | 30,939 |
| `course:wilderness` | Wilderness Agility | 39,266 | 48,471 |
| `course:seers` | Seers' Village Rooftop | 42,549 | 46,849 |
| `course:werewolf` | Werewolf Agility | 55,845 | 65,700 |
| `course:wyrm-advanced` | Colossal Wyrm Agility Course (Advanced) | 37,680 | 37,680 |
| `course:pollnivneach` | Pollnivneach Rooftop | 52,871 | 52,871 |
| `course:prifddinas` | Prifddinas Agility Course | none | 65,165 |
| `course:rellekka` | Rellekka Rooftop | none | 55,059 |
| `course:ardougne` | Ardougne Rooftop | none | 70,184 |

### Fixed methods (GatherMethods.IdleWorld.js, data/away-gathering.json)

| Key | Method | Identified by | Fixed speed | XP/h at 70 | XP/h at 99 | Source |
| --- | --- | --- | --- | --- | --- | --- |
| `method:sepulchre` | Hallowed Sepulchre | loc /^hallowed_/ / /./ | sepulchre formula | 41,667 | 92,612 | hallowed-sepulchre.json floors/loot/thieving; Wiki Hallowed Sepulchre |
| `method:brimhaven-arena` | the Brimhaven Agility Arena | object Ticket Dispenser / Tag; loc /^agilityarena_/ / /./ | 80 ticks an attempt | 20,250 | 24,750 | Shared.BrimhavenAgilityArena.js (30 XP a tag a 10 levels, capped 300; obstacles ~60 a tag); Wiki: the dispenser moves every 60 s, a tag ~48 s |
| `method:werewolf-skullball` | Werewolf Skullball | NPC Skullball / /./ | 400 ticks an attempt | 11,250 | 11,250 | WerewolfSkullball.plugin.js (750 XP under par); Wiki Werewolf Skullball: ~4 minutes a game |

## Notes on special methods

- **Motherlode Mine**: pay-dirt rolls at the vein's chance by level and pickaxe, 2-tick swings;
  a load of 26 then a hopper and sack trip, ore rolled by `State.MotherlodeMine.rollOre`,
  nuggets included. Ore and nuggets are banked.
- **Implings, butterflies, falconry**: a fixed catch cycle per creature (`catchTicks`), the
  Hunter chart chance; impling jars used and looted from the impling tables.
- **Birdhouses**: the best house the player can build, 4 houses every 5,300 ticks
  (a 50 min run plus the walk); logs and seeds as bait, nests and feathers from the plugin's
  loot (clockwork not consumed).
- **Pyramid Plunder**: 500 ticks a run; doors then urns of the two best rooms by level,
  chance and artefacts from the plugin's `chanceOf`/`roll*Artefact`.
- **Hallowed Sepulchre**: the highest floor the level allows, fixed floor ticks and XP from
  `hallowed-sepulchre.json`, coffin loot and marks.
- **Blackjacking and wealthy citizens**: the pickpocket formula on the knocked-out Bandit or
  Menaphite Thug and on the citizen target.
- **Dark Chest, Isle of Souls, Dorgesh-Kaan, picklock chests, Lizardman stone chest**: 4 ticks a
  try, the plugin's chance, plus the refill wait where the chest refills; keys used as bait.
- **Rogues' Den**: safes with the plugin's crack chance; the maze at a fixed run time.
- **Wilderness**: away tasks are never given in the Wilderness, so the Wilderness course,
  Wilderness chests, dark crabs and the Resource Area only pay off when the player leaves
  outside it.

Not implemented in the server, so not listed: ivy, Sulliuscep, blast mining, the Penguin
Agility course.

## No fixed rate

These need input that a fixed rate cannot stand in for (combat, a boss, a random event, a
shared resource) or are not training in the skill; they pay nothing while away.

| Key | Method | Reason |
| --- | --- | --- |
| `pickpocket:Desert Phoenix` | Desert Phoenix feather | A single feather can be owned, so there is no repeatable loop. |
| `none:forestry` | Forestry events | Random group events with other players. |
| `none:ent` | Ent trunks | Needs an Ent killed in combat first. |
| `none:zalcano` | Zalcano | A boss fight. |
| `none:house-robbery` | House robbery | Follows a random owner's movements; no fixed loop. |
| `none:dungeon-hunter` | Bats and moss lizards | Hunted by hand in a dungeon with no fixed cycle in the plugin. |
| `none:crabs` | Crab and broav tracking | Tracking quests and pets, not a repeatable catch. |
| `none:rabbits` | Rabbits with a ferret | No repeatable catch loop in the plugin. |
| `none:kebbit-tracking` | Kebbit tracking | Trails randomised by the plugin, no fixed lap. |
| `none:locked-doors` | H.A.M. hideout, Ardougne castle and other locked doors | Passage, not a loop of XP. |
| `none:wilderness-rogue-chest` | Wilderness rogues' castle chests | In the Wilderness, where no away task is given. |
| `none:saltpetre` | Saltpetre | Gives no Mining XP in the server. |
| `none:minigame-resources` | Trouble Brewing, Chambers of Xeric and Gauntlet resources | Gathered inside combat minigames. |
| `none:shortcuts` | Agility shortcuts | Travel, not a training loop. |
