#!/usr/bin/env node
/**
 * Start-up times of built Idle World app sites (build-site.mjs --app), as an iPhone 14 Pro Max in
 * headless Chrome, served like the app's local server (scripts/memcheck.mjs has the same setup).
 *
 *   node web/idle/scripts/boottime.mjs <site dir> [<site dir> ...] [--runs 3] [--out results.json]
 *
 * Each run opens every site twice in a fresh browser profile: a cold start (empty storage, a new
 * character logged in from the URL) and a warm start (the same profile again: the save is there and
 * the client logs back in with its remembered login, as the app does). With more than one site the
 * runs take turns, so a busy machine slows each site alike. Prints, per site, the median of each
 * start-up mark (ms since the page started loading: the page's own, the world worker's and the
 * client's game states up to the first frame of the world; idle-host.js BootLog) and of each server
 * phase (server/.../util/BootTimings.ts), and the peak private memory of the page's renderer
 * (Linux). The same marks are in the app's log (idle-log.txt) as "[boot]" lines.
 *
 * Needs Playwright with a Chromium (as memcheck.mjs). Linux for the memory figures.
 */
import http from "node:http";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createRequire } from "node:module";

const args = process.argv.slice(2);
const option = (name, fallback) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 && i + 1 < args.length ? args[i + 1] : fallback;
};
const SITES = args.filter((a, i) => !a.startsWith("--") && !args[i - 1]?.startsWith("--")).map((a) => path.resolve(a));
const RUNS = Number(option("runs", 3));
const OUT = option("out", null);
if (!SITES.length) {
  console.error("usage: boottime.mjs <site dir> [<site dir> ...] [--runs 3] [--out results.json]");
  process.exit(2);
}
for (const site of SITES) {
  if (!fs.existsSync(path.join(site, "idle", "files.json")) || !fs.existsSync(path.join(site, "caches"))) {
    console.error(`${site} is not an app site (build-site.mjs <client build> <out> --app)`);
    process.exit(2);
  }
}

async function loadPlaywright() {
  for (const from of [import.meta.url, path.join(process.cwd(), "x.js")]) {
    try { return createRequire(from)("playwright"); } catch {}
  }
  try { return await import("playwright"); } catch {}
  console.error("boottime needs Playwright: npm i -g playwright && npx playwright install chromium (or NODE_PATH to it)");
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

/** Private memory (RssAnon, MB) of the renderers of the browser running on `profile` (Linux). */
function rendererPrivateMb(profile) {
  let kb = 0;
  let pids;
  try { pids = fs.readdirSync("/proc").filter((name) => /^\d+$/.test(name)); } catch { return 0; }
  const status = (pid) => fs.readFileSync(`/proc/${pid}/status`, "utf8");
  const cmdline = (pid) => fs.readFileSync(`/proc/${pid}/cmdline`, "utf8");
  for (const pid of pids) {
    try {
      if (!cmdline(pid).includes("--type=renderer")) continue;
      // Renderers don't name the profile; the browser above them (or its zygote's parent) does.
      let up = Number(/PPid:\s+(\d+)/.exec(status(pid))[1]);
      let ours = false;
      for (let depth = 0; depth < 3 && up > 1 && !ours; depth++) {
        ours = cmdline(up).includes(profile);
        up = Number(/PPid:\s+(\d+)/.exec(status(up))[1]);
      }
      if (ours) kb += Number(/RssAnon:\s+(\d+)/.exec(status(pid))?.[1] ?? 0);
    } catch {}
  }
  return Math.round(kb / 1024);
}

const { chromium, devices } = await loadPlaywright();
const device = devices["iPhone 14 Pro Max"];

async function launch(port, profile, label, query) {
  const context = await chromium.launchPersistentContext(profile, {
    ...device,
    headless: true,
    args: ["--headless=new"],
    userAgent: device.userAgent.replace("Mobile/15E148", "Mobile/15E148 OSRSOfflineApp/1.0 IdleWorldApp/1.0"),
  });
  try {
    const page = context.pages()[0] ?? (await context.newPage());
    const lines = [];
    page.on("console", (m) => { const text = m.text(); if (/^\[world\] \[(boot|login)\]/.test(text)) lines.push(text); });
    const t0 = Date.now();
    let peakMb = 0;
    const sampler = setInterval(() => { peakMb = Math.max(peakMb, rendererPrivateMb(profile)); }, 250);
    let timings = null;
    try {
      await page.goto(`http://127.0.0.1:${port}/${query}`);
      for (let i = 0; i < 480 && !timings; i++) {
        await page.waitForTimeout(500);
        timings = await page.evaluate(() => window.__idleBootTimings ?? null).catch(() => null);
      }
    } finally {
      clearInterval(sampler);
    }
    if (!timings) throw new Error(`${label}: no start-up timings after ${Math.round((Date.now() - t0) / 1000)} s`);
    timings.peakMb = peakMb;
    const entered = timings.marks.some(([name]) => name === "first world frame");
    console.log(`${label}: ${entered ? "in the world" : "NOT in the world"}; ${timings.marks.map(([n, at]) => `${n} @${at}`).join(", ")}; peak ${peakMb} MB`);
    for (const line of lines) if (/\[login\]|entered the world/.test(line)) console.log(`${label}: ${line.slice(0, 240)}`);
    // The world saves every 10 s: the warm start after this one is a returning player's.
    await page.waitForTimeout(12_000);
    await page.close({ runBeforeUnload: true }).catch(() => {});
    await new Promise((resolve) => setTimeout(resolve, 1500));
    return timings;
  } finally {
    await context.close().catch(() => {});
  }
}

const servers = await Promise.all(SITES.map((site) => serve(site)));
const results = SITES.map(() => ({ cold: [], warm: [] }));
try {
  for (let run = 1; run <= RUNS; run++) {
    for (let k = 0; k < SITES.length; k++) {
      const port = servers[k].address().port;
      const profile = fs.mkdtempSync(path.join(os.tmpdir(), "idle-boottime-"));
      const name = `${path.basename(SITES[k])} run ${run}`;
      try {
        results[k].cold.push(await launch(port, profile, `${name} cold`, "?username=boottime&password=boottime123"));
        results[k].warm.push(await launch(port, profile, `${name} warm`, ""));
      } finally {
        fs.rmSync(profile, { recursive: true, force: true });
      }
    }
  }
} finally {
  for (const server of servers) server.close();
}

const median = (values) => {
  const v = values.filter((x) => Number.isFinite(x)).sort((a, b) => a - b);
  return v.length ? Math.round(v[Math.floor(v.length / 2)]) : "-";
};
const column = (value) => String(value).padStart(8);
for (let k = 0; k < SITES.length; k++) {
  const { cold, warm } = results[k];
  const all = [...cold, ...warm];
  const mark = (t, name) => t.marks.find(([n]) => n === name)?.[1];
  const phase = (t, name) => t.server?.phases?.find((p) => p.name === name)?.ms;
  const marks = [...new Set(all.flatMap((t) => t.marks.map(([n]) => n)))];
  const phases = [...new Set(all.flatMap((t) => t.server?.phases?.map((p) => p.name) ?? []))];
  console.log(`\n${SITES[k]} (median of ${RUNS})`);
  console.log(`${"mark, ms since the page started".padEnd(36)}${column("cold")}${column("warm")}`);
  for (const n of marks) console.log(`${n.padEnd(36)}${column(median(cold.map((t) => mark(t, n))))}${column(median(warm.map((t) => mark(t, n))))}`);
  console.log(`${"peak renderer private memory, MB".padEnd(36)}${column(median(cold.map((t) => t.peakMb)))}${column(median(warm.map((t) => t.peakMb)))}`);
  console.log(`${"server phase, ms".padEnd(36)}${column("cold")}${column("warm")}`);
  for (const n of phases) console.log(`${n.padEnd(36)}${column(median(cold.map((t) => phase(t, n))))}${column(median(warm.map((t) => phase(t, n))))}`);
}
if (OUT) fs.writeFileSync(OUT, JSON.stringify({ sites: SITES, results }, null, 2));
