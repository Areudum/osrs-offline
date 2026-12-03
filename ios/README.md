# iPhone app

The whole game in one app: the server runs inside the app on
[nodejs-mobile](https://github.com/nodejs-mobile/nodejs-mobile) (Node 18 without a JIT, as iOS
requires), the client runs in a full-screen web view, and both talk over 127.0.0.1. No internet
needed to play. It is not on the App Store; install it with [SideStore](https://sidestore.io).

## Install (once)

1. Install SideStore on the iPhone with iloader, from the Steam Deck: `deck/iphone-setup.sh` (see deck/README.md), or any computer via sidestore.io.
2. In SideStore: **Sources > +**, add
   `https://github.com/Areudum/osrs-offline/releases/download/ios-source/apps.json`
3. Open the source, install **OSRS Offline**. The first launch takes about a minute (the
   loading screen shows the server's log), then the login screen appears.

A free Apple ID's apps last 7 days: open SideStore once a week with internet to refresh it.
New builds show as updates in SideStore; saves are kept.

## Saves and logs

In the Files app: **On My iPhone > OSRS Offline**.
- `server/data/saves/characters/<name>.json`: your character (copy it anywhere for a backup)
- `logs/server.log`: this launch's server log (`server-previous.log`: the one before)

Saves are written when you log out, every few minutes while playing, and when the app goes to
the background. The other files in `server/` are links into the app and are made again each launch.

## Same character as the Steam Deck

Save sync through a private GitHub repo: see "Same character on the Deck and the iPhone" in
[deck/README.md](../deck/README.md). Set it up in game under Settings → Save sync. It needs internet
(Wi-Fi or mobile data) only to sync; you can play offline and it catches up next time.

## How it is built

[`.github/workflows/ios-app.yml`](../.github/workflows/ios-app.yml) on a GitHub macOS runner, daily
when main changed, on changes under `ios/`, or by hand:

1. Builds the server (`yarn build`), fetches the game cache, builds the client for `/`.
2. [`scripts/assemble-game.sh`](scripts/assemble-game.sh) packs them into `build/nodejs-project`
   with [`bootstrap/main.js`](bootstrap/main.js), the app's Node entry point.
3. [`scripts/fetch-nodejs-mobile.sh`](scripts/fetch-nodejs-mobile.sh) fetches NodeMobile.xcframework;
   `xcodegen` makes the Xcode project from [`project.yml`](project.yml); `xcodebuild` builds it
   unsigned (SideStore signs it with your Apple ID), and it is zipped into an `.ipa`.
4. Publishes the `.ipa` as release `ios-1.0.<run>`, updates the SideStore source (release
   `ios-source`, `apps.json`) and uploads the run's log to release `ios-build-log`.

The app (`App/Sources`): `NodeRunner` starts Node on its own thread with
`--preserve-symlinks`; `GameViewController` shows the boot page (port 3001), which moves on to the
client (port 3000) when the game port (43594) answers; on going to the background it asks
`POST /save` to save every player.

The server runs in pocket mode (`data/definitions/world.pocket.json`): fewer resident regions,
no player bots, JSON saves (Node 18 has no `node:sqlite`).

## Try the phone setup on a computer

```bash
cd server && yarn build && cd .. && (cd client && CI=false PUBLIC_URL=/ yarn build)
```

```bash
ios/scripts/assemble-game.sh /tmp/pocket-app
```

```bash
cd /tmp/pocket-app && OSRS_DOCUMENTS=/tmp/pocket-docs node --jitless --preserve-symlinks --preserve-symlinks-main main.js
```

Then open http://127.0.0.1:3001/. Use Node 18 to match the phone exactly.
