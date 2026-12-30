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

## Forge coins that grow with the item's value (proposed, waiting for a yes)

Each tier's coins times the square root of (item value / 10M), at least 1 and at most 10. Materials stay as they
are. An item worth up to 10M costs what it does now; four times the value costs twice the coins.
