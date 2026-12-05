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
- `iphone-refresh.sh` - the weekly refresh (a free Apple ID's apps stop opening after 7 days) and
  updates: downloads the newest iPhone app to `~/Downloads/OSRSOffline.ipa` and opens iloader; then
  "Import IPA" that file. Run it once from Konsole to add **Refresh iPhone app** to the menu and desktop:
  `bash ~/osrs-offline/tsps/deck/iphone-refresh.sh`

Character saves live in `server/data/saves/` on the Deck. They are git-ignored, so updates never touch them;
the installer also keeps a backup in `~/osrs-offline/save-backups/`.

## Quick menu

Press **Tab** in game to open the hub menu (teleports, talents, achievements, forge, tasks,
boss mastery, inbox, shops...) from anywhere. In Steam Input, bind a spare button (a back grip
or the "..." button) to the keyboard key Tab.

## Same character on the Deck and the iPhone (save sync)

Your save travels through a private GitHub repo of your own (`server/plugins/persistence/SaveSync.plugin.js`).
Each device uploads your save when you log out (and every few minutes while you play) and brings in the
newer one when you log in. Every upload is a commit, so the repo's history keeps all older saves.

Once, on github.com (Safari on the iPhone works too):
1. **New repository** → name it e.g. `osrs-saves` → **Private** → Create.
2. Your picture → **Settings → Developer settings → Personal access tokens → Fine-grained tokens →
   Generate new token**: Repository access **Only select repositories** → `osrs-saves`;
   Permissions → Repository permissions → **Contents: Read and write**; expiry as long as you like.
   Copy the key.

On each device, logged in: hotkey bar **Settings** (or the toolbar's plugin list) → back → **Save sync** →
Repo `yourname/osrs-saves`, paste the Access key. The chat says whether it works; `::savesync` shows the
state, `::savesync off` stops it on that device. The key stays on the device (`server/data/saves/sync.json`,
git-ignored) and is never uploaded.

Set up the Deck first: your character goes up. Then on the iPhone, log in with the same name and set it up
there: you are asked which save to keep; pick the Steam Deck one, log in again, and it is your character.

Played on both without internet in between? At login you choose which save to keep (total level and when
each was saved); the other stays in the repo's history.
