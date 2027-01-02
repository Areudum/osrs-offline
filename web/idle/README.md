# Idle World web build

The game server runs in a worker of the page (`runtime/`), next to the client; `host/` starts
both. `scripts/build-site.mjs` assembles a site from a client build (see its header).

## Save sync (iPhone app and browser)

One character on both, through the player's private GitHub repo (`host/save-sync.js`, wired up in
`host/idle-host.js` SyncUI; the built site has both in one script). Set up once per device in the
Save sync window (Backup window, or `::savesync`): repo (default `Areudum/osrs-saves`) and a
fine-grained access key with Contents: read and write on that repo only. The key stays in that
page's localStorage: not in the saves (so not in backup files or the app's Documents copy), not in
the worker, never logged. Files in the repo: `idle-world/<name>.json` (one commit per upload; the
history keeps every older save) and `idle-world/<name>.active.json`, the lease saying which device
plays now.

- A device with no character yet starts on a first screen: **Get my save** or **Start a new
  character** (skipped with `?username=` in the address). Get my save asks only for the repo and
  key, lists the characters when there are several, brings the save in and keeps the device signed
  in to it (`signIn`: a login token, as after a login with the password), so the game opens on that
  character. A key or repo that fails isn't kept, and a save that doesn't arrive never turns into a
  new character.
- Devices are named for what they are (iPhone, iPad, Android, Windows PC, Mac, Linux PC).
- Opening the game pulls the newest save before the world loads the character, when this device's
  hasn't changed since the last sync, and takes the lease. If the other device is playing right now,
  it is asked to hand over (it uploads, then stops) and this one waits up to 75 s for that save.
- While playing, the lease is read every 30 s and the save uploaded every 2 minutes if it changed;
  also when the page goes to the background (keepalive when the request fits 64 KB) and on logout.
- A device that finds the lease taken stops its world and shows "You're playing on <device> now";
  Play here reloads the page, which pulls the other save and takes the lease back. Coming back to
  the front, the world is told to pay the time away only while this device still holds the lease:
  the device that took over pays it, from the save's own task (`Idle.plugin.js`, `alreadyPaid`).
- Both changed since the last sync (played on both without internet): the loading screen asks
  which to keep (total level and save time of each); the other stays in the repo's history.
- Offline the game plays as always; the "Not synced" pill (top left) says sync isn't working.

Tests: `node --test web/idle/tests/save-sync.test.cjs` (against a fake GitHub,
`tests/fake-github.cjs`) and `server/tests/idle-save-sync.test.cjs` (time away paid once across two
devices).

## Memory check before a deploy

iOS closes the app's page at about 1.5 GB. Before deploying the iPhone app, run the memory check
against the app's site:

```sh
node web/idle/scripts/build-site.mjs client/build /tmp/idle-site --app
node web/idle/scripts/memcheck.mjs /tmp/idle-site --shots /tmp/idle-shots
```

It needs a client build made for the app (`PUBLIC_URL= REACT_APP_CACHE_BASE_URL=/caches/`, see
`.github/workflows/ios-idle.yml`) and Playwright with Chromium (`--chrome <path>` picks another
Chrome). It emulates an iPhone 14 Pro Max, logs in, walks the hub to the AFK zone and back, then
teleports through Crafting Guild, Port Piscarilius, Kourend castle, Varrock, the Grand Exchange,
Barrows and its tunnels, the hub and Barrows again (`--stops barrows` runs only some of them). At
each stop it prints the peak and current memory, then collects garbage and prints what the page
still holds (its heap and array buffers), each worker's JavaScript heap + array buffers in MB (the
world's first; the map worker also reports the cache chunks it holds against its budget and the
build buffers it freed), and each context's highest heap + buffers since the previous stop, to
tell which one a peak came from. It fails (exit 1) when what is held passes `--max-mb` (default
1300) at any stop. Chrome's peaks move by a few hundred MB between runs (it collects garbage late),
so they are for reference. Look at the screenshots too: each stop should show the world drawn
around the player. A run takes about twenty minutes. To find what makes a peak, `--alloc-profile`
prints each context's top allocation sites per stop, and `--snapshots <dir>` writes heap snapshots.

## Start-up times

Every start writes its timings to the app's log (`idle-log.txt`) once you're in the world: one
`[boot]` line with when each phase ended (the page, the world's worker, the client's game states,
the first frame of the world), one with the server's phases and its slowest plugins
(`server/.../util/BootTimings.ts`), and one with how long entering the world took. To compare sites
(say, before and after a change), cold and warm starts, median of three:

```sh
node web/idle/scripts/boottime.mjs /tmp/site-before /tmp/site-after --runs 3
```

What makes the start what it is:

- The client loads next to the world (`idle-host.js` startClient) and logs in once the world is up
  (`window.__idleWorldReady`); in safe mode it waits for the world first, as both loading at once
  peak in memory together.
- The server decodes each cache type once while it starts (`TypeLoader` holdDuringStartup): plugins
  scan every item and loc, and the LRU bound made each scan decode them all again.
- The cache pack's bzip2 containers are stored as gzip (`scripts/bzip2-as-gzip.mjs`), decompressed
  once at build time instead of at every start.
- `world.idle.json` switches off what a world of one player never uses: bots, the PvP games that need
  them, other worlds' modes and developer tools. A plugin switched off by its file name is not even
  loaded.

## What keeps the memory down

- The app's world worker drops its two packs (server sources and the game cache) 10 s after the
  world is up; later reads (a map square, dialogue data) are range reads of the app's own copy
  (`runtime/rangeread.js`, `vfs.releasePack`, `cachestore.releaseCachePack`).
- The website's world never holds them: it writes each pack once to the browser's private file
  system (OPFS, `runtime/packfile.js`) and reads it from there. Where the browser has no such files,
  or there is no room, the packs stay in memory as before (`[worker] packs stay in memory`).
- What only the start reads is let go of after it: the cache's names (`CacheDefinitions.releaseNames`),
  files read as text (`vfs.text`), and the few files kept unpacked (after 30 s).
- The cache's reference tables are flat typed arrays (`ReferenceTable.ts`, client and server), and
  database rows are decoded when asked for (`loadLazyDbRows`).
- The gzip and bzip2 decompressors are WebAssembly, whose memory only grows: one that grew large is
  replaced by a new one (`WasmRenewal.ts`).
- Server sources are packed without spacing and comments (`scripts/pack.mjs`); set
  `IDLE_PACK_SOURCE=1` to keep them as written, for stack traces with the original line numbers.
- In pocket mode the world frees map squares no player is near, and world tasks (Brimhaven
  blades, Vale Totems ents, farming patches, mining respawns...) wait until a player comes back
  instead of loading those squares again (`RegionManager.isActiveAt`, `isFreedAt`).
- On phones the page drops its copy of the map index after the map worker gets its own, and the
  map worker gets only the indexes it reads (`RenderDataWorkerPool.workerCopy`).
- On phones the map worker keeps only the cache chunks of the place the player is at: models,
  animations and map squares beyond 24 chunks (about 24 MB) go once nothing has read them for 8 s,
  without waiting for the next download, and a later read fetches them again
  (`SparseMemoryStore.trimLooseChunks`). A chunk whose background save to the browser's storage is
  still pending stays until it is saved (`Js5Persistence.isSaving`), and a save never stores
  sectors the store has let go of. memcheck prints the map worker's heap, buffers and chunks. The
  page's own store has the same budget (`OsrsClient.initCache`); without it, it kept every chunk it
  had ever read (70 MB and growing).
- A map-square build frees the buffers it grows through (packed vertices, the vertex dedupe table)
  the moment it is done with them, by detaching them (`ArrayBuffer.transfer(0)`, `BuildBuffers.ts`),
  and the page frees a square's geometry once it is on the GPU (`render/map.ts` loadMap). Left to
  the collector, a teleport to Barrows piled up about 600 MB of such garbage in the map worker.
- A square's indices are collected in a typed array (`IndexList`), and the far copy of its scenery
  draws the near copy's vertices and indices wherever they are the same (`SceneBuffer.farBuffer`).
- On phones a cache chunk nothing read for two minutes goes even within the budget, but for the last
  four, and so does the scenery packed for the last rebuilt square after 30 s (`SceneChunkCache`).
- Normal merging (`ModelData.mergeNormals`) and far-scenery simplification hash vertices into typed
  arrays and numbers, not Maps of arrays and strings: about 1 GB less garbage per teleport.

## When a worker stops

The page asks the world and the map builder for a sign of life every 5 s. One that gives none for
60 s in front (`host/world-watch.js`) gets the page saved and loaded again, as lost graphics do:
it counts as a crash, so the run carries on, and a second one within 10 minutes starts at the hub.
After three such reloads in 10 minutes it stops trying. The last save is at most about 10 s old.

## Memory log after a crash

Every 10 s while the game is in front, the page keeps a memory sample in a small ring in
localStorage (`idle-world:memlog`, the last 30): the page's heap and the world worker's where the
browser reports it (Chrome's page only; Safari doesn't), what the world holds (map regions, NPCs and the active
ones, players, objects, ground items, files), what the client holds (map squares loaded and shown,
NPCs, players, cached definitions and models) and where the player is (`idle-host.js` MemLog,
`runtime/worker.js` memSample). When the page starts again after iOS closed it or after the
graphics were lost, it writes the last 8 samples to the console as `[idle-mem]` lines, which the
iPhone app copies into `idle-log.txt` (Files: On My iPhone > Idle World), e.g.

    page info [idle-mem] restarted after: the page ended without closing (iOS memory limit, or the app was stopped). Memory in the last 55 s before it (newest last):
    page info [idle-mem] 20:07:10 page 268/316 MB | world regions 2952 npcs 748 (361 active) players 1 objects 2764 items 2663 files 7817 | client state 30 maps 3/2 shown npcs 15 players 1 cached 321 | at 3212,3428,0

On the phone the heap reads `page heap n/a` (Safari has no `performance.memory`); the counts are
what to compare. A graphics reload starts with `restarted after: graphics lost (...)`.

`window.__idleWorld.memlog.samples()` shows the ring in a running page.
