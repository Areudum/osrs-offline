/**
 * The game server, running in a Web Worker. Loads the server pack (compiled server, plugins,
 * data, node_modules) and the cache pack, restores saves from IndexedDB, then starts
 * dist/Server.js exactly as `node dist/Server.js` would, on a mini Node runtime.
 */
const processModule = require("./process");
processModule.install(self);
self.Buffer = require("./buffer-fixes");

const vfs = require("./vfs");
const loader = require("./loader");
require("./builtins");
const net = require("./net");
const cachestore = require("./cachestore");
const { openPack, forgetPacks } = require("./packfile");

// Start-up timings (epoch ms, so the page can line them up with its own): the page logs them all
// once you're in the world (idle-host.js BootLog).
const bootMarks = [["worker start", performance.timeOrigin + performance.now()]];
const mark = (name) => bootMarks.push([name, performance.timeOrigin + performance.now()]);

const queued = [];
let started = false;
const post = (message) => self.postMessage(message);
const status = (stage, extra = {}) => post({ type: "status", stage, ...extra });
// The game asks the page for things only it can do (the backup window): IdleWorld.plugin.js.
self.__idleWorldHost = (action) => saveAll(false).then(() => post({ type: "host", action }));
// Saves now (IdleWorld.plugin.js, right after a login: the remembered-login token it swapped
// must reach storage, or a crash before the next save leaves the page holding a token the
// stored save doesn't know, and the next launch stops on the login screen).
self.__idleWorldFlush = () => saveAll(false);
// The "safe to leave" badge on the page: what keeps going while you're away (Idle.plugin.js).
// The check-in screen: what keeps going, saved by the page so it shows the moment the app opens.
self.__idleWorldCheckin = (checkin) => post({ type: "checkin", checkin: checkin ?? null });
/** The page's "Trip loot" button, on or off (Idle.plugin.js offerAgain). */
self.__idleWorldRecap = (on) => post({ type: "recap-button", on: on === true });
/** The perk web's page: what it shows (server/plugins/relics, Interface.Relics.js). */
self.__idleWorldPerks = (state) => post({ type: "perks", state });
self.__idleWorldStatus = (status) => post({ type: "idle-status", safe: status?.safe === true, activity: status?.activity ?? null, second: status?.second ?? null, note: status?.note ?? null });

// Logs to the page (the boot screen shows the tail) as well as the worker console.
for (const level of ["log", "info", "warn", "error", "debug"]) {
  const original = console[level].bind(console);
  console[level] = (...args) => {
    original(...args);
    try {
      const text = args.map((a) => (a instanceof Error ? a.stack ?? String(a) : typeof a === "string" ? a : safeJson(a))).join(" ");
      post({ type: "log", level, text: text.slice(0, 2000) });
    } catch {}
  };
}
function safeJson(v) { try { return JSON.stringify(v)?.slice(0, 500) ?? String(v); } catch { return String(v); } }

self.addEventListener("message", (event) => {
  const message = event.data;
  if (message?.type === "boot") { boot(message).catch(fail); return; }
  if (message?.type === "flush") { saveAll(message.suspend === true).then(() => post({ type: "flushed", id: message.id })); return; }
  if (message?.type === "ping") { post({ type: "pong" }); return; } // idle-host.js, Workers that stopped
  if (message?.type === "resume") { resumeAll(); return; }
  if (message?.type === "hub") { hubAll(); return; }
  if (message?.type === "recap") { recapAll(); return; }
  if (message?.type === "perks") { perksAll(message); return; }
  if (message?.type === "mem") { post({ type: "mem", id: message.id, sample: memSample() }); return; }
  if (!started) { queued.push(message); return; }
  net.handleMessage(message);
});

self.addEventListener("error", (e) => console.error("[worker] error", e.message, e.error?.stack ?? ""));
self.addEventListener("unhandledrejection", (e) => {
  console.error("[worker] unhandled rejection", e.reason?.stack ?? e.reason);
  processModule.processObject.emit("unhandledRejection", e.reason, e.promise);
  e.preventDefault();
});

let storedPacks = []; // packfile.js files in use

function fail(error) {
  console.error("[worker] boot failed", error?.stack ?? error);
  // A damaged stored pack must not fail every start from now on.
  if (storedPacks.length) forgetPacks(storedPacks.splice(0));
  post({ type: "failed", error: String(error?.message ?? error) });
}

async function download(url, label, base, span) {
  const response = await fetch(url, { cache: "force-cache" });
  if (!response.ok) throw new Error(`${label}: HTTP ${response.status}`);
  const total = Number(response.headers.get("content-length")) || 0;
  if (!response.body || !total) return response.arrayBuffer();
  const reader = response.body.getReader();
  const out = new Uint8Array(total);
  let received = 0;
  let lastPost = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    if (received + value.length > out.length) { // content-length was compressed size
      const chunks = [out.subarray(0, received), value];
      received += value.length;
      for (;;) { const r = await reader.read(); if (r.done) break; chunks.push(r.value); received += r.value.length; }
      const all = new Uint8Array(received);
      let o = 0;
      for (const c of chunks) { all.set(c, o); o += c.length; }
      return all.buffer;
    }
    out.set(value, received);
    received += value.length;
    if (performance.now() - lastPost > 150) {
      lastPost = performance.now();
      status(`Downloading ${label}`, { progress: base + span * Math.min(1, received / total) });
    }
  }
  // The whole file (the usual case) without a second copy of it.
  return received === out.length ? out.buffer : out.buffer.slice(0, received);
}

async function boot({ serverUrl, cacheUrl, cacheDat2Url, env, pending, crashed, safeMode, testHooks, rangeReads }) {
  // scripts/memcheck.mjs sets window.__IDLE_TEST_HOOKS__ to reach the server's modules (moving the
  // player along its route); a normal page never does.
  if (testHooks === true) self.__idleWorldLoad = (p) => loader.Module._load(p, null, false);
  // The away task the page kept when the app was last put away: paid at login if the save that was
  // being written then never reached storage (Idle.plugin.js pendingTask).
  globalThis.__idleWorldPending = pending?.task ? pending : null;
  // The page restarted after iOS closed it (idle-host.js Crash): the server picks the run back up.
  globalThis.__idleWorldCrashed = crashed === true;
  globalThis.__idleWorldSafeMode = safeMode === true;
  status("Downloading the world", { progress: 0 });
  // The website keeps the two packs in files it reads as it goes (packfile.js), 62 MB less to hold;
  // the app reads its own copy (releasePacks). Where that can't be, they stay in memory.
  const load = async (url, label, base, span) =>
    (rangeReads === true ? null : await openPack(url, (part) => status(`Downloading ${label}`, { progress: base + span * part })))
    ?? download(url, label, base, span);
  // One after the other: a first visit then writes one file at a time.
  const serverPack = await load(serverUrl, "the world", 0, 0.5);
  const cachePack = await load(cacheUrl, "the map", 0.5, 0.3);
  storedPacks = [serverPack, cachePack].filter((pack) => !(pack instanceof ArrayBuffer));
  mark("packs read");
  status("Unpacking", { progress: 0.82 });
  vfs.mountPack(serverPack);
  cachestore.mountCachePack(cachePack, cacheDat2Url, cacheUrl);
  mark("packs mounted");
  const restored = await vfs.restorePersisted();
  mark("saves restored");
  console.info(`[worker] mounted ${vfs.files.size} files; restored ${restored} saved files; packs ${storedPacks.length === 2 ? "in storage" : "in memory"}`);
  if (safeMode === true) {
    moveSavesToHub();
    // Stored at once: a crash before the first save must not find the old spot in storage again.
    await vfs.flush();
    post({ type: "saved", at: hubSpot() });
  }

  loader.override("/srv/dist/game/cache/codec/rs/cache/store/FileStore.js", () => ({ FileStore: cachestore.FileStore }));

  Object.assign(processModule.processObject.env, {
    NODE_ENV: "production",
    POCKET_MODE: "1",
    IDLE_WORLD: "1",
    BROWSER_WORLD: "1",
    BOT_RUNTIME_EVENT_LOGGING: "0",
    BOT_RUNTIME_TELEMETRY_ENABLED: "0",
    BOT_TASK_PROFILER_ENABLED: "0",
    TASK_SLOW_WARN_ENABLED: "0",
    PROJECTILE_DEBUG: "0",
    MAGIC_CAST_DEBUG: "0",
    WEBSOCKET_PORT: "43594",
    ...env,
  });

  status("Loading the world", { progress: 0.85 });
  const { Server } = loader.Module._load("/srv/dist/Server.js", null, false);
  mark("server code loaded");
  // The game port listens before Server.main resolves; queued page messages wait for it.
  const ready = waitForGameServer();
  const main = Server.main(["1"]);
  main.catch(fail);
  // The iPhone app: once the world is up, the two packs (about 65 MB) leave memory; what is read
  // later (a map square, a dialogue) is read from the app's copy (vfs.js, cachestore.js).
  if (rangeReads === true) main.then(() => setTimeout(() => releasePacks(serverUrl), RELEASE_AFTER_MS), () => {});
  await ready;
  mark("world ready");
  started = true;
  for (const message of queued.splice(0)) net.handleMessage(message);
  status("Ready", { progress: 1, ready: true, timings: { marks: bootMarks, server: globalThis.__bootTimings ?? null } });
  console.info(`[worker] ready; heap ${Math.round((performance.memory?.usedJSHeapSize ?? 0) / 1e6)} MB`);
}

const RELEASE_AFTER_MS = 10_000;

function releasePacks(serverUrl) {
  const server = vfs.releasePack(serverUrl);
  const cache = cachestore.releaseCachePack();
  console.info(`[worker] packs read from the app's copy: server ${server}, cache ${cache}`);
}

/**
 * Safe mode (repeated crashes, idle-host.js Crash): every character starts at the hub. Done in the save
 * itself, before the server loads it, so the place that kept crashing is never loaded at all.
 */
function hubSpot() {
  const fs = require("./fs");
  try {
    const hub = JSON.parse(fs.readFileSync("/srv/plugins/world/data/edgeville-hub.json", "utf8"));
    const spot = hub.spawn ?? hub.anchor;
    return [spot.x, spot.y, spot.z ?? 0];
  } catch { return null; }
}

function moveSavesToHub() {
  const fs = require("./fs");
  try {
    const hub = JSON.parse(fs.readFileSync("/srv/plugins/world/data/edgeville-hub.json", "utf8"));
    const spot = hub.spawn ?? hub.anchor;
    const dir = "/srv/data/saves/characters";
    for (const name of fs.readdirSync(dir)) {
      if (!name.endsWith(".json")) continue;
      const file = `${dir}/${name}`;
      const save = JSON.parse(fs.readFileSync(file, "utf8"));
      if (!save || typeof save !== "object" || !save.position) continue;
      save.position = { x: spot.x, y: spot.y, z: spot.z ?? 0 };
      fs.writeFileSync(file, JSON.stringify(save));
    }
    console.info("[worker] safe mode: characters start at the hub");
  } catch (e) {
    console.warn("[worker] safe mode", e?.message);
  }
}

function waitForGameServer() {
  return new Promise((resolve) => {
    const check = () => (net.servers.some((s) => s._wss) ? resolve() : setTimeout(check, 100));
    check();
  });
}

/** Saves every player (the page asks when it goes to the background) and writes IndexedDB. */
function players() {
  try {
    const { World } = loader.Module._load("/srv/dist/game/World.js", null, false);
    return [...World.getPlayers()].filter((p) => p && p.isPlayerBot?.() !== true);
  } catch { return []; }
}

/**
 * What the world holds now, for the page's memory log (idle-host.js MemLog): this worker's heap
 * where the browser tells it (not Safari), and counts that follow memory everywhere. Cheap: sizes
 * of collections the server keeps anyway.
 */
function memSample() {
  const out = {};
  const memory = performance.memory;
  if (memory?.usedJSHeapSize) out.heap = Math.round(memory.usedJSHeapSize / 1048576);
  out.files = vfs.files.size;
  try { out.cacheReads = cachestore.stats().remoteReads; } catch {}
  if (!started) return out;
  try {
    const load = (p) => loader.Module._load(p, null, false);
    const { World } = load("/srv/dist/game/World.js");
    const { RegionManager } = load("/srv/dist/game/collision/RegionManager.js");
    out.regions = RegionManager.regions?.size;
    out.npcs = World.getNpcs().sizeReturn();
    out.activeNpcs = World.getActiveNpcsForUpdate?.()?.length;
    out.players = World.getPlayers().sizeReturn();
    out.objects = World.objects?.length;
    out.items = World.items?.length;
    const player = players()[0];
    if (player) {
      const at = player.getLocation();
      out.at = [at.getX(), at.getY(), at.getZ()];
      const area = player.getArea?.();
      if (area) out.area = area.getName?.() || area.constructor?.name;
    }
  } catch (e) {
    out.error = String(e?.message ?? e).slice(0, 80);
  }
  return out;
}

/** Back from the background: the idle plugin pays out the time away to players still logged in. */
function resumeAll() {
  if (!started) return;
  for (const player of players()) {
    try { globalThis.__idleWorldHooks?.resume?.(player); } catch (e) { console.warn("[worker] resume", e?.message); }
  }
}

/** The page's hub button (three taps): HubEscape.IdleWorld.js takes the player to the hub at once. */
function hubAll() {
  if (!started) return;
  for (const player of players()) {
    try { globalThis.__idleWorldHub?.(player); } catch (e) { console.warn("[worker] hub", e?.message); }
  }
}

/** The page's "Trip loot" button: Welcome back again. */
function recapAll() {
  if (!started) return;
  for (const player of players()) {
    try { globalThis.__idleWorldHooks?.recap?.(player); } catch (e) { console.warn("[worker] recap", e?.message); }
  }
}

/** Something tapped on the perk web's page. */
function perksAll({ action, id }) {
  if (!started) return;
  for (const player of players()) {
    try { globalThis.__idleWorldHooks?.perks?.(player, { action, id }); } catch (e) { console.warn("[worker] perks", e?.message); }
  }
}

async function saveAll(suspending = false) {
  if (!started) return;
  // Going to the background: record what keeps running while the app is away (Idle.plugin.js).
  if (suspending) {
    for (const player of players()) {
      try { globalThis.__idleWorldHooks?.suspend?.(player); } catch (e) { console.warn("[worker] suspend", e?.message); }
    }
  } else {
    // Every save while in front: what you're doing now, so a crash pays it like closing the app would.
    for (const player of players()) {
      try { globalThis.__idleWorldHooks?.checkpoint?.(player); } catch (e) { console.warn("[worker] checkpoint", e?.message); }
    }
  }
  try {
    const load = (p) => loader.Module._load(p, null, false);
    const { World } = load("/srv/dist/game/World.js");
    const { Accounts } = load("/srv/dist/game/entity/impl/player/Accounts.js");
    const { GameConstants } = load("/srv/dist/game/GameConstants.js");
    World.savePlayers("background");
    Accounts.flush?.();
    await GameConstants.PLAYER_PERSISTENCE?.flush?.();
  } catch (e) {
    console.warn("[worker] saveAll", e?.message);
  }
  await vfs.flush();
  // Where the stored save puts the character: the page's crash memory (idle-host.js Crash).
  try {
    const at = players()[0]?.getLocation();
    if (at) post({ type: "saved", at: [at.getX(), at.getY(), at.getZ()] });
  } catch {}
}
