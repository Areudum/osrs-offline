# Steam Deck (OSRS Offline)

Custom offline single-player setup: 15x XP, simulated Grand Exchange, Edgeville hub
(`server/plugins/world/EdgevilleHub.plugin.js`, layout in `server/plugins/world/data/edgeville-hub.json`),
settings in `server/data/definitions/world.local.json`.

- `install.sh` - one-time install (or switch an older install to this repo). In Desktop Mode, Konsole:
  `curl -fsSL https://raw.githubusercontent.com/Areudum/osrs-offline/main/deck/install.sh | bash`
- `play.sh` - what Steam launches. Pulls updates from this repo when online, rebuilds only when
  engine code changed, starts the server and opens the game full-screen.
- `iphone-setup.sh` - one-time setup for the iPhone app (`ios/README.md`): installs the iPhone
  connection service if needed and opens iloader to put SideStore on the phone. In Desktop Mode, Konsole:
  `curl -fsSL https://raw.githubusercontent.com/Areudum/osrs-offline/main/deck/iphone-setup.sh | bash`

Character saves live in `server/data/saves/` on the Deck. They are git-ignored, so updates never touch them;
the installer also keeps a backup in `~/osrs-offline/save-backups/`.

## Quick menu

Press **Tab** in game to open the hub menu (teleports, talents, achievements, forge, tasks,
boss mastery, inbox, shops...) from anywhere. In Steam Input, bind a spare button (a back grip
or the "..." button) to the keyboard key Tab.
