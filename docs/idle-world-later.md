# Idle World: ideas for later

Ideas to build at some point, not started. Move an item out when work on it begins.

## Reaper Slayer master (late game)

The idea: a reaper-like Slayer master who only gives boss tasks. Finished boss tasks pay tickets, and
the tickets buy unique rewards. The tasks are long and made for idling as much as for playing, "kill 100 General
Graardor" for example: the whole task done, live or away, pays the tickets.

Not the same as the weekly bounties and their chests in the hub, which reward bosses killed by hand. Those stay as
they are, next to this.

Already there to build on:

- Boss tasks exist as the "Boss" Slayer task, with its own boss list and kill counts
  (`server/plugins/skills/slayer/Tasks.Slayer.js`).
- Away Slayer chains can include boss tasks with the Endless Expedition perk (`docs/perk-web.md`).

To decide first:

- When the master opens (Slayer level, bosses beaten, total level).
- Tickets per task: a harder boss should pay more than an easy one with many kills.
- The unique rewards. They must be worth the grind and not sold anywhere else.
- Whether tasks only pick bosses the player has beaten, (away kills count toward the task).

## Skill weapons and masterworks

The owner's pick to keep for later: the two below combined. Nothing is built.

- **Skill weapons:** each skill hides one legendary weapon or armour piece that gets stronger with that skill's level, also on XP past 99. Examples: a Fishing harpoon that pins the boss so it misses its next attack, a Woodcutting greataxe that hits harder the longer the same fight lasts, a Runecrafting staff that sometimes casts for free and twice, Agility boots that now and then give an extra attack. Strong beside the best boss gear, not better than all of it.
- **Masterworks:** rare materials found while skilling (star metal, heartwood, abyssal silk) make gear that can't be bought or dropped; each piece needs materials of several skills.
- Turned down: relics that make free supplies every hour (they would print about 31M GP a day when all are found and upgraded, and a version with supplies that can't be sold was declined too).
