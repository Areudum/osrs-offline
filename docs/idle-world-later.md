# Idle World: ideas for later

Ideas to build at some point, not started. Move an item out when work on it begins.

## Reaper Slayer master (late game)

The idea: a reaper-like Slayer master who only gives boss tasks. Finished boss tasks pay tickets, and
the tickets buy unique rewards.

Already there to build on:

- Boss tasks exist as the "Boss" Slayer task, with its own boss list and kill counts
  (`server/plugins/skills/slayer/Tasks.Slayer.js`).
- Away Slayer chains can include boss tasks with the Endless Expedition perk (`docs/perk-web.md`).

To decide first:

- When the master opens (Slayer level, bosses beaten, total level).
- Tickets per task: a harder boss should pay more than an easy one with many kills.
- The unique rewards. They must be worth the grind and not sold anywhere else.
- Whether tasks only pick bosses the player has beaten, and how they count while away.
