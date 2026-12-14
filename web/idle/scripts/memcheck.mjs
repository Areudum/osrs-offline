#!/usr/bin/env node
/**
 * Memory check for a built Idle World site, before a deploy. Builds nothing: point it at the
 * output of build-site.mjs (the app copy, --app, which carries the game cache).
 *
 *   node web/idle/scripts/memcheck.mjs <site dir> [--max-mb 1300] [--route all|walk|teleport]
 *                                       [--stops barrows,varrock] [--shots <dir>] [--chrome <path>]
 *                                       [--settle <seconds>] [--snapshots <dir>] [--alloc-profile]
 *
 * Serves the site on a local port, opens it in headless Chrome emulating an iPhone 14 Pro Max with
 * the iPhone app's user agent, logs in a fresh character and follows a route while sampling the
 * page's renderer process memory (RSS and, on Linux, its private part) four times a second:
 *   walk      the hub to the AFK zone and once around it, two tiles a step (running);
 *   teleport  the hub, Crafting Guild, Port Piscarilius, Kourend Castle, Varrock, the Grand
 *             Exchange, Barrows and its tunnels, back to the hub and to Barrows again, settling
 *             at each stop (--stops picks some of them, by name).
 * The player is moved inside the server (Player.moveTo, as a teleport does; infinite health, so the
 * route can't end in a death), through a hook the
 * page only installs when window.__IDLE_TEST_HOOKS__ is set (idle-host.js, runtime/worker.js).
 * At each stop it prints the peak and current memory, then collects garbage in every JavaScript
 * context (the page and its workers) and measures again: what is left is what the page holds.
 * Chrome lets garbage pile up until it needs room, so its peaks swing by a few hundred MB from
 * run to run; a phone under memory pressure collects it first. The check is on what is left:
 * it exits 1 when that (the private part on Linux, else RSS) passes --max-mb (default 1300) at
 * any stop. iOS closes the app's page at about 1.5 GB; Chrome's numbers are close to, not equal
 * to, the phone's, so keep a margin. --shots saves a screenshot per stop: look at them, the
 * world should be drawn at every stop.
 *
 * Needs Playwright with a Chromium (npm i -g playwright && npx playwright install chromium) or
 * --chrome pointing at a Chrome binary. Linux and macOS (reads `ps`).
 */
import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { createRequire } from "node:module";

const args = process.argv.slice(2);
const option = (name, fallback) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 && i + 1 < args.length ? args[i + 1] : fallback;
};
const siteArg = args.find((a, i) => !a.startsWith("--") && !args[i - 1]?.startsWith("--"));
if (!siteArg) {
  console.error("usage: memcheck.mjs <site dir> [--max-mb 1300] [--route all|walk|teleport] [--shots <dir>] [--chrome <path>] [--settle <s>]");
  process.exit(2);
}
const SITE = path.resolve(siteArg);
const MAX_MB = Number(option("max-mb", 1300));
const ROUTE = option("route", "all");
const SHOTS = option("shots", null);
const CHROME = option("chrome", process.env.CHROME ?? null);
const SETTLE_MS = Number(option("settle", 15)) * 1000;
if (!fs.existsSync(path.join(SITE, "index.html")) || !fs.existsSync(path.join(SITE, "idle", "files.json"))) {
  console.error(`${SITE} is not a built Idle World site (no index.html / idle/files.json)`);
  process.exit(2);
}
if (!fs.existsSync(path.join(SITE, "caches"))) {
  console.error(`${SITE} has no caches/: build it with build-site.mjs --app so the game cache is local`);
  process.exit(2);
}

async function loadPlaywright() {
  for (const from of [import.meta.url, path.join(process.cwd(), "x.js")]) {
    try { return createRequire(from)("playwright"); } catch {}
  }
  try { return await import("playwright"); } catch {}
  console.error("memcheck needs Playwright: npm i -g playwright && npx playwright install chromium (or NODE_PATH to it)");
  process.exit(2);
}

// ---- Static server: GET/HEAD with Range, like the app's local server ------------------------
const TYPES = { html: "text/html; charset=utf-8", js: "text/javascript; charset=utf-8", css: "text/css", json: "application/json", wasm: "application/wasm", png: "image/png", svg: "image/svg+xml", woff2: "font/woff2" };
function serve(root) {
  const server = http.createServer((req, res) => {
    let p = decodeURIComponent(req.url.split("?")[0]);
    if (p.includes("..")) { res.writeHead(404); return res.end(); }
    if (p.endsWith("/")) p += "index.html";
    let file = path.join(root, p);
    if (!fs.existsSync(file) || fs.statSync(file).isDirectory()) {
      if (path.extname(p)) { res.writeHead(404); return res.end("Not found"); }
      file = path.join(root, "index.html");
    }
    const size = fs.statSync(file).size;
    let start = 0, end = size - 1, status = 200;
    const headers = { "Content-Type": TYPES[path.extname(file).slice(1)] || "application/octet-stream", "Accept-Ranges": "bytes" };
    const m = /^bytes=(\d*)-(\d*)$/.exec(req.headers.range || "");
    if (m) {
      if (m[1] === "") start = Math.max(0, size - Number(m[2]));
      else { start = Number(m[1]); if (m[2]) end = Math.min(size - 1, Number(m[2])); }
      status = 206;
      headers["Content-Range"] = `bytes ${start}-${end}/${size}`;
    }
    headers["Content-Length"] = end - start + 1;
    res.writeHead(status, headers);
    if (req.method === "HEAD") return res.end();
    fs.createReadStream(file, { start, end }).pipe(res);
  });
  return new Promise((resolve) => server.listen(0, "127.0.0.1", () => resolve(server)));
}

// ---- Renderer memory: RSS of the browser's renderer processes -----------------------------
function rendererMb(browserPid) {
  let out;
  try { out = execFileSync("ps", ["-A", "-o", "pid=,ppid=,rss=,args="], { encoding: "utf8", maxBuffer: 16 << 20 }); } catch { return { renderer: 0, gpu: 0 }; }
  const procs = out.split("\n").filter(Boolean).map((line) => {
    const [pid, ppid, rss, ...rest] = line.trim().split(/\s+/);
    return { pid: Number(pid), ppid: Number(ppid), rss: Number(rss), args: rest.join(" ") };
  });
  const children = new Map();
  for (const p of procs) (children.get(p.ppid) ?? children.set(p.ppid, []).get(p.ppid)).push(p);
  const mine = [];
  const walk = (pid) => { for (const c of children.get(pid) ?? []) { mine.push(c); walk(c.pid); } };
  walk(browserPid);
  const sum = (type) => Math.round(mine.filter((p) => p.args.includes(`--type=${type}`)).reduce((s, p) => s + p.rss, 0) / 1024);
  // Linux: the anonymous part (heaps, buffers), without the browser's own code and fonts that
  // RSS also counts; closer to what iOS charges the page.
  const anon = (pid) => { try { return Number(/RssAnon:\s+(\d+)/.exec(fs.readFileSync(`/proc/${pid}/status`, "utf8"))?.[1] ?? 0); } catch { return 0; } };
  const priv = Math.round(mine.filter((p) => p.args.includes("--type=renderer")).reduce((s, p) => s + anon(p.pid), 0) / 1024);
  return { renderer: sum("renderer"), gpu: sum("gpu-process"), priv };
}

const TELEPORTS = [
  ["craft-guild", 2904, 3294],
  ["piscarilius", 1807, 3626],
  ["kourend-castle", 1640, 3680],
  ["varrock", 3212, 3428],
  ["grand-exchange", 3165, 3485],
  ["barrows", 3565, 3315],
  ["barrows-tunnels", 3551, 9695],
  ["hub-again", 4383, 5019],
  ["barrows-again", 3565, 3315],
];
// The hub (4383, 5019) to the AFK zone and around its pen.
const WALK = [[4383, 5019], [4441, 5023], [4455, 5045], [4385, 5045], [4385, 4995], [4455, 4995], [4441, 5023], [4383, 5019]];

const { chromium, devices } = await loadPlaywright();
const server = await serve(SITE);
const port = server.address().port;
const device = devices["iPhone 14 Pro Max"];
// launchServer: its process id leads to the renderer processes measured.
const browserServer = await chromium.launchServer({
  ...(CHROME ? { executablePath: CHROME } : {}),
  args: ["--headless=new", "--enable-precise-memory-info"],
});
const browserPid = browserServer.process()?.pid;
const browser = await chromium.connect(browserServer.wsEndpoint());
if (!browserPid) { console.error("no browser process id"); process.exit(2); }
const context = await browser.newContext({
  ...device,
  userAgent: device.userAgent.replace("Mobile/15E148", "Mobile/15E148 OSRSOfflineApp/1.0 IdleWorldApp/1.0"),
});
await context.addInitScript(() => { window.__IDLE_TEST_HOOKS__ = true; });
const page = await context.newPage();
// Every isolate (the page, the world's worker, the client's workers), to collect garbage at a
// stop: what is left is what the page really holds; the rest V8 frees when it needs to.
const cdp = await context.newCDPSession(page);
const isolates = [];
const isolateUrls = new Map();
let cdpId = 1;
const cdpReplies = new Map();
cdp.on("Target.attachedToTarget", ({ sessionId, targetInfo }) => { if (targetInfo.type === "worker") { isolates.push(sessionId); isolateUrls.set(sessionId, targetInfo.url); } });
cdp.on("Target.detachedFromTarget", ({ sessionId }) => { const i = isolates.indexOf(sessionId); if (i >= 0) isolates.splice(i, 1); });
const snapshotChunks = new Map(); // sessionId -> chunks of the heap snapshot being taken
cdp.on("Target.receivedMessageFromTarget", ({ sessionId, message }) => {
  const m = JSON.parse(message);
  if (m.method === "HeapProfiler.addHeapSnapshotChunk") snapshotChunks.get(sessionId)?.push(m.params.chunk);
  else if (m.id) cdpReplies.set(m.id, m.result ?? true);
});
// --snapshots <dir>: a heap snapshot of the page and of every worker after the garbage is collected
// at each stop (<stop>-<context>.heapsnapshot, for Chrome DevTools' Memory tab). Big and slow.
const SNAPSHOTS = option("snapshots", null);
// --eval <expression>: evaluated in the page at each stop and printed (a quick probe).
const EVAL = option("eval", null);
// --stops a,b: only these teleport stops (by name, as TELEPORTS has them).
const STOPS = option("stops", null)?.split(",");
const SNAPSHOT_STOPS = option("snapshot-stops", null)?.split(","); // only these stops
const SNAPSHOT_CONTEXTS = option("snapshot-contexts", null) ? new RegExp(option("snapshot-contexts")) : null; // "page", "world", a worker's name
const takeSnapshots = async (stop) => {
  fs.mkdirSync(SNAPSHOTS, { recursive: true });
  // The workers first: a snapshot of the page takes a while, and a worker may be mid-build.
  const order = [...isolates].sort((a, b) => (contextName(a) === "world") - (contextName(b) === "world"));
  for (const sessionId of order) {
    if (SNAPSHOT_CONTEXTS && !SNAPSHOT_CONTEXTS.test(contextName(sessionId))) continue;
    snapshotChunks.set(sessionId, []);
    const id = cdpId++;
    await cdp.send("Target.sendMessageToTarget", { sessionId, message: JSON.stringify({ id, method: "HeapProfiler.takeHeapSnapshot", params: { reportProgress: false } }) }).catch(() => {});
    for (let i = 0; i < 2400 && !cdpReplies.has(id); i++) await new Promise((r) => setTimeout(r, 50));
    cdpReplies.delete(id);
    fs.writeFileSync(path.join(SNAPSHOTS, `${stop}-${contextName(sessionId)}-${sessionId.slice(0, 6)}.heapsnapshot`), snapshotChunks.get(sessionId).join(""));
    snapshotChunks.delete(sessionId);
  }
  if (SNAPSHOT_CONTEXTS && !SNAPSHOT_CONTEXTS.test("page")) return;
  const pageChunks = [];
  const onChunk = ({ chunk }) => pageChunks.push(chunk);
  cdp.on("HeapProfiler.addHeapSnapshotChunk", onChunk);
  await cdp.send("HeapProfiler.takeHeapSnapshot", { reportProgress: false }).catch(() => {});
  cdp.off("HeapProfiler.addHeapSnapshotChunk", onChunk);
  fs.writeFileSync(path.join(SNAPSHOTS, `${stop}-page.heapsnapshot`), pageChunks.join(""));
};
const askIsolate = async (sessionId, method, params = {}) => {
  const id = cdpId++;
  await cdp.send("Target.sendMessageToTarget", { sessionId, message: JSON.stringify({ id, method, params }) }).catch(() => {});
  for (let i = 0; i < 100 && !cdpReplies.has(id); i++) await new Promise((r) => setTimeout(r, 50));
  const reply = cdpReplies.get(id);
  cdpReplies.delete(id);
  return reply;
};
// Every worker (the world's first, then the client's: the map worker, RenderDataWorker, among
// them): each one's JavaScript heap and array buffers, in MB.
const mapWorkerMb = async () => {
  const out = [];
  for (const sessionId of isolates) {
    const usage = await askIsolate(sessionId, "Runtime.getHeapUsage");
    if (!usage || usage === true) continue;
    if (/server-worker/.test(isolateUrls.get(sessionId) ?? "")) {
      out.unshift(`world ${Math.round(usage.usedSize / 1048576)}+${Math.round((usage.backingStorageSize ?? 0) / 1048576)}`);
      continue;
    }
    const stats = await askIsolate(sessionId, "Runtime.evaluate", { expression: "JSON.stringify(self.__renderWorkerStats?.() ?? null)", returnByValue: true });
    const cache = stats?.result?.value && stats.result.value !== "null" ? ` (cache ${stats.result.value})` : "";
    out.push(`${cache ? "render" : `worker ${contextName(sessionId)}`} ${Math.round(usage.usedSize / 1048576)}+${Math.round((usage.backingStorageSize ?? 0) / 1048576)}${cache}`);
  }
  return out.length ? out.join(",") : "?";
};
await cdp.send("Target.setAutoAttach", { autoAttach: true, waitForDebuggerOnStart: false, flatten: false });
const collectGarbage = async () => {
  await cdp.send("HeapProfiler.collectGarbage").catch(() => {});
  for (const sessionId of isolates) {
    const id = cdpId++;
    await cdp.send("Target.sendMessageToTarget", { sessionId, message: JSON.stringify({ id, method: "HeapProfiler.collectGarbage" }) }).catch(() => {});
    for (let i = 0; i < 100 && !cdpReplies.has(id); i++) await new Promise((r) => setTimeout(r, 50));
    cdpReplies.delete(id);
  }
  await new Promise((r) => setTimeout(r, 2000));
};
const errors = [];
page.on("pageerror", (e) => errors.push(e.message));

// Each context's JavaScript heap (used) + array buffers at its highest since the last stop, to tell
// which one a peak comes from: polled every half second.
const contextPeaks = new Map();
let polling = false;
const contextName = (sessionId) => {
  const url = isolateUrls.get(sessionId) ?? "";
  return /server-worker/.test(url) ? "world" : url.split("/").pop().split(".")[0] || "worker";
};
// --alloc-profile: what each context allocated on the way to each stop (collected or not), by
// function, from V8's sampling heap profiler: the top sites by MB, to find what makes a peak.
const ALLOC_PROFILE = args.includes("--alloc-profile");
const samplingParams = { samplingInterval: 65536, includeObjectsCollectedByMajorGC: true, includeObjectsCollectedByMinorGC: true };
const startAllocProfile = async () => {
  if (!ALLOC_PROFILE) return;
  await cdp.send("HeapProfiler.startSampling", samplingParams).catch(() => {});
  for (const sessionId of [...isolates]) await askIsolate(sessionId, "HeapProfiler.startSampling", samplingParams);
};
const summarizeProfile = (profile) => {
  const sites = new Map();
  const walk = (node, stack) => {
    const f = node.callFrame;
    const here = `${f.functionName || "(anonymous)"} ${f.url.split("/").pop().split("?")[0]}:${f.lineNumber + 1}:${f.columnNumber + 1}`;
    const self = (node.selfSize ?? 0);
    if (self) {
      // The site and its two callers, which tell a generic allocator's users apart.
      const key = [here, ...stack.slice(-2).reverse()].join(" < ");
      sites.set(key, (sites.get(key) ?? 0) + self);
    }
    for (const child of node.children ?? []) walk(child, [...stack, here]);
  };
  walk(profile.head, []);
  const total = [...sites.values()].reduce((a, b) => a + b, 0);
  return { total, top: [...sites].sort((a, b) => b[1] - a[1]).slice(0, 12) };
};
const stopAllocProfile = async () => {
  if (!ALLOC_PROFILE) return;
  const print = (name, profile) => {
    if (!profile?.head) return;
    const { total, top } = summarizeProfile(profile);
    console.log(`${"".padEnd(16)} allocated in ${name}: ${Math.round(total / 1048576)} MB`);
    for (const [site, bytes] of top) console.log(`${"".padEnd(20)}${String(Math.round(bytes / 1048576)).padStart(5)} MB  ${site}`);
  };
  const main = await cdp.send("HeapProfiler.stopSampling").catch(() => null);
  print("page", main?.profile);
  for (const sessionId of [...isolates]) {
    const reply = await askIsolate(sessionId, "HeapProfiler.stopSampling");
    print(contextName(sessionId), reply?.profile);
  }
};
const pollContexts = setInterval(async () => {
  if (polling) return;
  polling = true;
  try {
    // The highest heap+buffers, with its split, kept as [total, heap, buffers].
    const note = (name, usage) => {
      const heap = Math.round(usage.usedSize / 1048576), buffers = Math.round((usage.backingStorageSize ?? 0) / 1048576);
      if (heap + buffers > (contextPeaks.get(name)?.[0] ?? -1)) contextPeaks.set(name, [heap + buffers, heap, buffers]);
    };
    const main = await cdp.send("Runtime.getHeapUsage").catch(() => null);
    if (main) note("page", main);
    for (const sessionId of [...isolates]) {
      const usage = await askIsolate(sessionId, "Runtime.getHeapUsage");
      if (usage && usage !== true) note(contextName(sessionId), usage);
    }
  } finally {
    polling = false;
  }
}, 500);
let peak = 0, stopPeak = 0, gpuPeak = 0, privPeak = 0, stopPriv = 0, livePeak = 0, failed = false;
const sampler = setInterval(() => {
  const { renderer, gpu, priv } = rendererMb(browserPid);
  peak = Math.max(peak, renderer);
  stopPeak = Math.max(stopPeak, renderer);
  privPeak = Math.max(privPeak, priv);
  stopPriv = Math.max(stopPriv, priv);
  gpuPeak = Math.max(gpuPeak, gpu);
}, 250);
const rows = [];
const report = async (stop) => {
  const now = rendererMb(browserPid);
  const heaps = await page.evaluate(() => Math.round((performance.memory?.usedJSHeapSize ?? 0) / 1048576)).catch(() => -1);
  if (SNAPSHOTS && (!SNAPSHOT_STOPS || SNAPSHOT_STOPS.includes(stop))) await takeSnapshots(stop);
  await collectGarbage();
  const live = rendererMb(browserPid);
  const mapWorker = await mapWorkerMb();
  const pageUsage = await cdp.send("Runtime.getHeapUsage").catch(() => null);
  const pageBuffers = pageUsage ? Math.round((pageUsage.backingStorageSize ?? 0) / 1048576) : "?";
  const pageCache = await page.evaluate(() => {
    const store = (window.osrsClient ?? window.__osrsClient)?.cacheSystem?.getStore?.();
    return store?.dat2 ? JSON.stringify({ dat2Mb: Math.round(store.dat2.allocatedBytes / 1048576), loose: store.looseChunkStats?.() }) : null;
  }).catch(() => null);
  if (EVAL) console.log(`${"".padEnd(16)} ${await page.evaluate(EVAL).catch((e) => e.message)}`);
  livePeak = Math.max(livePeak, live.priv || live.renderer);
  rows.push({ stop, peak: stopPeak, now: now.renderer, live: live.renderer, gpu: now.gpu, mainHeap: heaps, mapWorker });
  const priv = now.priv ? `  private peak ${String(stopPriv).padStart(5)} now ${String(now.priv).padStart(5)} after gc ${String(live.priv).padStart(5)}` : "";
  console.log(`${stop.padEnd(16)} peak ${String(stopPeak).padStart(5)} MB  now ${String(now.renderer).padStart(5)} after gc ${String(live.renderer).padStart(5)}${priv}  gpu ${String(now.gpu).padStart(4)}  page heap ${heaps} MB, buffers after gc ${pageBuffers} MB${pageCache ? ` (cache ${pageCache})` : ""}  workers heap+buffers ${mapWorker} MB`);
  console.log(`${"".padEnd(16)} highest heap+buffers since the last stop: ${[...contextPeaks].map(([n, [mb, heap, buffers]]) => `${n} ${mb} (${heap}+${buffers})`).join(", ")} MB`);
  contextPeaks.clear();
  stopPeak = 0;
  stopPriv = 0;
  if (SHOTS) {
    fs.mkdirSync(SHOTS, { recursive: true });
    await page.screenshot({ path: path.join(SHOTS, `${rows.length.toString().padStart(2, "0")}-${stop}.png`), scale: "css" }).catch(() => {});
  }
};
const serverWorker = () => page.workers().find((w) => w.url().includes("server-worker"));
const moveTo = async (x, y) => {
  const r = await serverWorker()?.evaluate(([x, y]) => {
    const load = self.__idleWorldLoad;
    if (!load) return "no test hook (the site predates memcheck)";
    const { World } = load("/srv/dist/game/World.js");
    const { Location } = load("/srv/dist/game/model/Location.js");
    let moved = 0;
    World.players.forEach((p) => {
      if (!p) return;
      // A fresh level-3 character: the route must not end in a death and a trip back to the hub.
      p.setAttribute("admin:infinite-health", true);
      p.moveTo(new Location(x, y, 0));
      moved++;
    });
    return moved ? "ok" : "no player";
  }, [x, y]).catch((e) => e.message);
  if (r !== "ok") throw new Error(`moving the player failed: ${r ?? "no server worker"}`);
};

try {
  const t0 = Date.now();
  await page.goto(`http://127.0.0.1:${port}/?username=memcheck&password=memcheck123`);
  let state = -1;
  for (let i = 0; i < 240 && state !== 30; i++) {
    await page.waitForTimeout(1000);
    state = await page.evaluate(() => (window.osrsClient ?? window.__osrsClient)?.gameState).catch(() => -1);
  }
  if (state !== 30) throw new Error(`never reached the world (game state ${state})`);
  console.log(`in the world after ${Math.round((Date.now() - t0) / 1000)} s`);
  await page.waitForTimeout(SETTLE_MS);
  await report("hub");
  if (ROUTE === "all" || ROUTE === "walk") {
    await moveTo(...WALK[0]);
    for (let i = 1; i < WALK.length; i++) {
      const [ax, ay] = WALK[i - 1], [bx, by] = WALK[i];
      const steps = Math.ceil(Math.max(Math.abs(bx - ax), Math.abs(by - ay)) / 2);
      for (let k = 1; k <= steps; k++) {
        await moveTo(Math.round(ax + ((bx - ax) * k) / steps), Math.round(ay + ((by - ay) * k) / steps));
        await page.waitForTimeout(1200);
      }
    }
    await report("afk-zone-walk");
  }
  if (ROUTE === "all" || ROUTE === "teleport") {
    for (const [name, x, y] of TELEPORTS.filter(([stop]) => !STOPS || STOPS.includes(stop))) {
      await startAllocProfile();
      await moveTo(x, y);
      await page.waitForTimeout(SETTLE_MS);
      await stopAllocProfile();
      await report(name);
    }
  }
} catch (e) {
  console.error(`memcheck: ${e.message}`);
  failed = true;
} finally {
  clearInterval(sampler);
  clearInterval(pollContexts);
  await browser.close().catch(() => {});
  await browserServer.close().catch(() => {});
  server.close();
}
if (errors.length) console.log(`page errors (${errors.length}): ${errors.slice(0, 3).join(" | ")}`);
console.log(`peak renderer ${peak} MB${privPeak ? `, private ${privPeak} MB` : ""}, peak gpu process ${gpuPeak} MB`);
console.log(`held after collecting garbage: up to ${livePeak} MB (limit ${MAX_MB} MB)`);
if (failed) process.exit(2);
if (livePeak > MAX_MB) {
  console.log("FAIL: the page used more memory than the limit");
  process.exit(1);
}
console.log("OK");
