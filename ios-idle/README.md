# Idle World iPhone app

The browser Idle World (`web/idle`) as an iPhone app, sent to TestFlight. It's the same game as
https://areudum.github.io/osrs-offline/, with these differences:

- **Everything is inside the app**, the game cache included. Nothing is downloaded, and it works
  in airplane mode from the first launch.
- **Safari's engine with its full speed**: a WKWebView, not the jitless Node of `ios/`.
- **The page stays signed in** and comes straight back if iOS closes it for memory.
- **Game updates without reinstalling** (`App/Sources/SiteUpdater.swift`): with internet, the app
  checks for a newer game and downloads only the changed files (usually 30–40 MB; the 250 MB cache
  stays). It's used from the next start, or at once with "Restart now" in the note it shows.
- **A copy of your save** goes to Documents each time the app goes to the background. It shows in
  Files (On My iPhone > Idle World) and is in your iPhone backups. If the app's storage is ever
  empty, it restores from that copy.

- **A log** in Files (On My iPhone > Idle World > `idle-log.txt`): app events, the loading
  screen's stages and the game's errors. Send it along with a problem.

## How it works

- `App/Sources/LocalServer.swift` serves the site from the app bundle (`Resources/site`) on
  `http://127.0.0.1:48765`, with byte ranges for the 250 MB cache file. The fixed port keeps the
  page's storage (the world's save) the same on every launch.
- `App/Sources/GameViewController.swift` shows the page, saves when you leave the app, and opens
  outside links in Safari. It also brings the game back after a crash, never leaving a black
  screen: its own loading screen (`RecoveryOverlay.swift`) covers the page until the page reports
  drawing (`webkit.messageHandlers.idle`: `frame`, then a `heartbeat` every 3 s, from
  `web/idle/host/idle-host.js` AppWatch). It reloads when the page ends, draws nothing within
  25 s, or stops its heartbeat for 15 s while in front, and checks the page when you come back to
  the app. Each try waits longer and later ones start a new web view; after four, a "Tap to restart
  the game" button. Reloads after a crash carry `?crash=<why>&crashes=N` so the page's safe mode
  (start at the hub) engages after repeated crashes. Every step is written to `idle-log.txt`.
- The site comes from `node web/idle/scripts/build-site.mjs client/build ios-idle/build/site --app`.
  `--app` adds the cache and points the world at it, and leaves out the service worker.
- `App/Sources/SiteUpdater.swift` fetches `https://areudum.github.io/osrs-offline/app/app-manifest.json`.
  Every file but the cache is listed with its sha256. The changed files go to a version folder in
  Application Support, which LocalServer serves in place of the app's own copies. A version is on
  trial until its world has started once: after two failed starts, the app goes back to its own copy.
  A new app build drops downloaded versions, and an update made for another game cache is skipped.
- Publishing a game update: build the app's client, then
  `node web/idle/scripts/build-site.mjs client/build <dir> --app --update`, and put `<dir>` on
  GitHub Pages under `app/`, next to the browser version.
- `Tests/ServerTest` runs LocalServer on the build Mac before every build (big files whole, two
  at once, byte ranges, page fallback, 404s).
- `project.yml` is the XcodeGen spec. The workflow
  [`.github/workflows/ios-idle.yml`](../.github/workflows/ios-idle.yml) builds everything.

## Sideloading (no developer account)

Every build is also published unsigned for SideStore. Add this source in SideStore (Sources > +)
and install Idle World:

    https://github.com/Areudum/osrs-offline/releases/download/idle-source/apps.json

Or download `IdleWorld.ipa` from the newest `idle-ios-1.0.N` release and install it with iloader.
With a free Apple ID the app needs a refresh in SideStore every 7 days; the save is kept.

## Setting up TestFlight (once)

1. **Apple Developer Program**: enrol and wait for it to be active.
2. **App ID**: developer.apple.com > Certificates, IDs & Profiles > Identifiers > + > App IDs > App.
   Bundle ID (Explicit): `app.osrsoffline.idleworld`. No capabilities needed.
   (Using another ID? Set it as the repository variable `IDLE_BUNDLE_ID`.)
3. **The app in App Store Connect**: appstoreconnect.apple.com > Apps > + > New App. Platform iOS,
   name "Idle World" (any free name works), the bundle ID from step 2, SKU anything.
4. **API key**: App Store Connect > Users and Access > Integrations > App Store Connect API >
   Team Keys > +. Access **Admin** (needed so the build can create its signing certificate).
   Download the `.p8` (only possible once). Note the Key ID and the Issuer ID above the list.
5. **Team ID**: developer.apple.com > Account > Membership details.
6. **Repository secrets** (GitHub > Settings > Secrets and variables > Actions > New repository secret):
   - `ASC_KEY_ID`: the Key ID
   - `ASC_ISSUER_ID`: the Issuer ID
   - `ASC_KEY_P8`: the whole contents of the `.p8` file, including the BEGIN/END lines
   - `APPLE_TEAM_ID`: the Team ID
7. **Build**: the workflow runs on each push to `claude/idle-world` that changes `ios-idle/`
   (raising `MARKETING_VERSION` in `project.yml` is enough). Its Run workflow button only appears
   once the workflow file is also on `main`.
8. **Testers**: App Store Connect > the app > TestFlight > Internal Testing > + group, add yourself.
   Install TestFlight on the iPhone; the build appears there once Apple has processed it.

Internal TestFlight builds need no review and last 90 days; run the workflow again for a fresh one.
