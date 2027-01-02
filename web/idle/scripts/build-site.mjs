#!/usr/bin/env node
/**
 * Assembles the Idle World site: the game client build, with the server worker and its packs
 * under idle/, a script that starts them before the client, and an offline service worker.
 *   node scripts/build-site.mjs <client build dir> <out dir> [--app]
 * --app: the iPhone app's copy (ios-idle/): the game cache (server/caches) ships inside the site
 * and both the world and the client read it from there, so nothing comes from rsps.app; no
 * service worker (the app serves its own files) and no GitHub Pages size check. The client build
 * for it: PUBLIC_URL= REACT_APP_CACHE_BASE_URL=/caches/ (see .github/workflows/ios-idle.yml).
 * The app's copy also gets app-manifest.json: every file but the cache, with its sha256, so the
 * app can update itself by downloading only the files that changed (ios-idle/App/Sources/SiteUpdater.swift).
 * --update (with --app): the same copy without the cache files, published on GitHub Pages under
 * app/ as the app's update source.
 * The client build: PUBLIC_URL=/osrs-offline REACT_APP_DEFAULT_WS_URL=ws://idle.world:43594 ...
 * (see .github/workflows/idle-world.yml).
 */
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const APP = process.argv.includes("--app");
const UPDATE = APP && process.argv.includes("--update");
// --neutral: a plain-looking site (the research-notes copy): "Research notes" tab and app name,
// a document icon, no game name on the loading screen or in the tab after login.
const NEUTRAL = process.argv.includes("--neutral");
const SITE_NAME = NEUTRAL ? "Research notes" : "Idle World";
const [clientBuild, outArg] = process.argv.slice(2).filter((arg) => !arg.startsWith("--"));
if (!clientBuild || !outArg) throw new Error("usage: build-site.mjs <client build> <out> [--app [--update]]");
const OUT = path.resolve(outArg);
fs.rmSync(OUT, { recursive: true, force: true });
fs.cpSync(path.resolve(clientBuild), OUT, { recursive: true, filter: (src) => !/[\\/]caches([\\/]|$)/.test(src) && !src.endsWith(".map") });

// Server worker and packs, content-hashed.
const work = path.join(OUT, ".idle-work");
fs.mkdirSync(work, { recursive: true });
execFileSync(process.execPath, [path.join(HERE, "pack.mjs"), work], { stdio: "inherit" });
execFileSync(process.execPath, [path.join(HERE, "build-worker.mjs"), work], { stdio: "inherit" });
const idleDir = path.join(OUT, "idle");
fs.mkdirSync(idleDir, { recursive: true });
const hashed = (file) => {
  const data = fs.readFileSync(file);
  const hash = crypto.createHash("sha256").update(data).digest("hex").slice(0, 12);
  const ext = path.extname(file);
  const name = `${path.basename(file, ext)}.${hash}${ext}`;
  fs.writeFileSync(path.join(idleDir, name), data);
  return name;
};
// The page's script: save sync (host/save-sync.js, window.IdleSaveSync) and the perk web with its
// data (perk-web-data.mjs) first, then the host that uses them.
const { perkWebScript } = await import("./perk-web-data.mjs");
fs.writeFileSync(path.join(work, "idle-host.js"), [perkWebScript(), ...["save-sync.js", "perk-web.js", "offline-copy.js", "world-watch.js", "idle-host.js"].map((name) => fs.readFileSync(path.join(HERE, "../host", name), "utf8"))].join("\n"));
const files = {
  worker: hashed(path.join(work, "server-worker.js")),
  server: hashed(path.join(work, "server.pack")),
  cache: hashed(path.join(work, "cache.pack")),
  host: hashed(path.join(work, "idle-host.js")),
};
fs.rmSync(work, { recursive: true, force: true });
fs.writeFileSync(path.join(idleDir, "files.json"), JSON.stringify(files, null, 2));
const version = crypto.createHash("sha256").update(JSON.stringify(files) + "page:portrait-default").digest("hex").slice(0, 12);

// index.html: the host script runs before the client bundle (which is deferred).
const indexPath = path.join(OUT, "index.html");
let html = fs.readFileSync(indexPath, "utf8");
const publicPath = (html.match(/href="([^"]*)\/favicon\//)?.[1] ?? "").replace(/\/$/, "");
// Portrait Mode on by default (an idle game is held upright); a choice made in Settings is kept.
const portraitDefault = `try{if(localStorage.getItem("rl.config.runelite.portraitmode")===null)localStorage.setItem("rl.config.runelite.portraitmode","true")}catch(e){}`;
// The app: the game cache inside the site, read by the world (idle-host.js __IDLE_DAT2__) and the client.
let appCache = "";
let cacheName = null;
// The in-page server's cache: the client and the world must load the same one (the cache host's
// newest can be a later revision, which the server refuses at login).
const SERVER_CACHE_INFO = JSON.parse(fs.readFileSync(path.resolve(HERE, "../../../server/caches/caches.json"), "utf8"))[0];
const SERVER_CACHE = SERVER_CACHE_INFO?.name;
if (!SERVER_CACHE) throw new Error("server/caches/caches.json names no cache (run yarn ensure-cache in server/)");
if (APP) {
  const caches = path.resolve(HERE, "../../../server/caches");
  const name = SERVER_CACHE;
  if (!name || !fs.existsSync(path.join(caches, name, "main_file_cache.dat2"))) throw new Error(`no game cache in ${caches} (run yarn ensure-cache in server/)`);
  cacheName = name;
  if (!UPDATE) {
    fs.mkdirSync(path.join(OUT, "caches", name), { recursive: true });
    fs.copyFileSync(path.join(caches, "caches.json"), path.join(OUT, "caches", "caches.json"));
    for (const file of fs.readdirSync(path.join(caches, name))) fs.copyFileSync(path.join(caches, name, file), path.join(OUT, "caches", name, file));
  }
  appCache = `window.__IDLE_DAT2__=${JSON.stringify(`${publicPath}/caches/${name}/main_file_cache.dat2`)};window.__IDLE_APP__=true;`;
}
const inject = `<script>${portraitDefault}window.__IDLE_CACHE_NAME__=${JSON.stringify(SERVER_CACHE)};window.__IDLE_CACHE_INFO__=${JSON.stringify(SERVER_CACHE_INFO)};${appCache}${NEUTRAL ? "window.__IDLE_NEUTRAL__=true;" : ""}window.__IDLE_FILES__=${JSON.stringify(files)};</script><script src="${publicPath}/idle/${files.host}"></script>`;
html = html.replace(/<head>/i, `<head>${inject}`);
// The host script starts the client (idle-host.js startClient): next to the world's boot, or once
// the world is up in safe mode, where the two memory peaks must not stack.
html = html.replace(/<script defer="defer" src="([^"]+)"><\/script>/g, '<script type="text/plain" data-idle-client="$1"></script>');
if (!html.includes("data-idle-client")) throw new Error("index.html: client script tag not found");
html = html.replace(/<title>[^<]*<\/title>/i, `<title>${SITE_NAME}</title>`);
html = html.replace(/(apple-mobile-web-app-title" content=")[^"]*/, `$1${SITE_NAME}`);
html = html.replace(/<meta name="viewport"[^>]*>/i, '<meta name="viewport" content="width=device-width, initial-scale=1, maximum-scale=1, user-scalable=no, viewport-fit=cover" />');
fs.writeFileSync(indexPath, html);
fs.writeFileSync(path.join(OUT, "404.html"), html);

// One world, the one in this page.
fs.writeFileSync(path.join(OUT, "servers.json"), JSON.stringify([{ name: "Idle World", address: "idle.world:43594", secure: false, maxPlayers: 1 }], null, 2));

// Home-screen app manifest.
const manifestPath = path.join(OUT, "favicon", "site.webmanifest");
let manifest = {};
try { manifest = JSON.parse(fs.readFileSync(manifestPath, "utf8")); } catch {}
Object.assign(manifest, {
  name: SITE_NAME,
  short_name: SITE_NAME,
  start_url: `${publicPath}/`,
  scope: `${publicPath}/`,
  display: "standalone",
  orientation: "any",
  background_color: "#000000",
  theme_color: "#000000",
});
manifest.icons = (manifest.icons ?? []).map((icon) => ({ ...icon, src: icon.src.startsWith("/") || icon.src.startsWith("http") ? icon.src : `${publicPath}/favicon/${icon.src}` }));
fs.mkdirSync(path.dirname(manifestPath), { recursive: true });
fs.writeFileSync(manifestPath, JSON.stringify(manifest, null, 2));

// The neutral site's icons: a plain document (web/idle/neutral-icons), over the game's.
if (NEUTRAL) {
  const icons = path.join(HERE, "../neutral-icons");
  for (const file of fs.readdirSync(icons)) fs.copyFileSync(path.join(icons, file), path.join(OUT, "favicon", file));
}

// The gear guide's own page (gear/), for a browser without a save.
if (!APP && !NEUTRAL) fs.cpSync(path.join(HERE, "../gear"), path.join(OUT, "gear"), { recursive: true });

if (!APP) fs.writeFileSync(path.join(OUT, "service-worker.js"), fs.readFileSync(path.join(HERE, "../host/service-worker.js"), "utf8").replace("__VERSION__", version));
fs.writeFileSync(path.join(OUT, ".nojekyll"), "");

// What the page keeps for offline play (host/offline-copy.js): every file it needs with its size,
// and a version of them all, which the page names too (__IDLE_SITE__) so the two are known to match.
if (!APP) {
  const skip = /^(index\.html|404\.html|service-worker\.js|robots\.txt|asset-manifest\.json|\..*|idle\/files\.json|browser-host\/.*|favicon\/.*)$/;
  const list = fs.readdirSync(OUT, { recursive: true, withFileTypes: true }).filter((entry) => entry.isFile())
    .map((entry) => path.relative(OUT, path.join(entry.parentPath ?? entry.path, entry.name)).split(path.sep).join("/"))
    .filter((file) => !skip.test(file)).sort();
  const hash = crypto.createHash("sha256").update(html);
  for (const file of list) hash.update(file).update(fs.readFileSync(path.join(OUT, file)));
  const site = hash.digest("hex").slice(0, 12);
  fs.writeFileSync(path.join(idleDir, "offline.json"), JSON.stringify({ version: site, files: list.map((file) => [file, fs.statSync(path.join(OUT, file)).size]) }));
  html = html.replace(/<head>/i, `<head><script>window.__IDLE_SITE__="${site}";</script>`);
  for (const file of ["index.html", "404.html"]) fs.writeFileSync(path.join(OUT, file), html);
}

// The app's update manifest: the files an update can replace (all but the cache, which only a new
// app build brings: an update for another cache is skipped). Version: a hash of the whole list.
if (APP) {
  const entries = {};
  const walk = (dir) => {
    for (const e of fs.readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
      const full = path.join(dir, e.name);
      const rel = path.relative(OUT, full).split(path.sep).join("/");
      if (e.isDirectory()) { if (rel !== "caches") walk(full); continue; }
      if (rel === "app-manifest.json") continue;
      const data = fs.readFileSync(full);
      entries[rel] = { sha256: crypto.createHash("sha256").update(data).digest("hex"), size: data.length };
    }
  };
  walk(OUT);
  const appVersion = crypto.createHash("sha256").update(JSON.stringify(entries)).digest("hex").slice(0, 12);
  // minShell: the oldest app build (SiteUpdater.shellVersion) this site works with.
  fs.writeFileSync(path.join(OUT, "app-manifest.json"), JSON.stringify({ format: 1, version: appVersion, cache: cacheName, minShell: 1, builtAt: new Date().toISOString(), files: entries }));
  console.log(`app manifest: ${Object.keys(entries).length} files, version ${appVersion}`);
}

const size = (dir) => fs.readdirSync(dir, { withFileTypes: true }).reduce((n, e) => n + (e.isDirectory() ? size(path.join(dir, e.name)) : fs.statSync(path.join(dir, e.name)).size), 0);
const big = [];
const scan = (dir) => { for (const e of fs.readdirSync(dir, { withFileTypes: true })) { const p = path.join(dir, e.name); if (e.isDirectory()) scan(p); else if (fs.statSync(p).size > 95e6) big.push(p); } };
scan(OUT);
if (big.length && !APP) throw new Error(`files over GitHub Pages' 100 MB limit: ${big.join(", ")}`);
console.log(`site: ${OUT} (${(size(OUT) / 1e6).toFixed(0)} MB), version ${version}`);
