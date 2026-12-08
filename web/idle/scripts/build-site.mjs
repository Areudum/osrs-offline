#!/usr/bin/env node
/**
 * Assembles the Idle World site: the game client build, with the server worker and its packs
 * under idle/, a script that starts them before the client, and an offline service worker.
 *   node scripts/build-site.mjs <client build dir> <out dir> [--app]
 * --app: the iPhone app's copy (ios-idle/): the game cache (server/caches) ships inside the site
 * and both the world and the client read it from there, so nothing comes from rsps.app; no
 * service worker (the app serves its own files) and no GitHub Pages size check. The client build
 * for it: PUBLIC_URL= REACT_APP_CACHE_BASE_URL=/caches/ (see .github/workflows/ios-idle.yml).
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
const [clientBuild, outArg] = process.argv.slice(2).filter((arg) => !arg.startsWith("--"));
if (!clientBuild || !outArg) throw new Error("usage: build-site.mjs <client build> <out> [--app]");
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
const files = {
  worker: hashed(path.join(work, "server-worker.js")),
  server: hashed(path.join(work, "server.pack")),
  cache: hashed(path.join(work, "cache.pack")),
  host: hashed(path.join(HERE, "../host/idle-host.js")),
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
if (APP) {
  const caches = path.resolve(HERE, "../../../server/caches");
  const list = JSON.parse(fs.readFileSync(path.join(caches, "caches.json"), "utf8"));
  const name = list[0]?.name;
  if (!name || !fs.existsSync(path.join(caches, name, "main_file_cache.dat2"))) throw new Error(`no game cache in ${caches} (run yarn ensure-cache in server/)`);
  fs.mkdirSync(path.join(OUT, "caches", name), { recursive: true });
  fs.copyFileSync(path.join(caches, "caches.json"), path.join(OUT, "caches", "caches.json"));
  for (const file of fs.readdirSync(path.join(caches, name))) fs.copyFileSync(path.join(caches, name, file), path.join(OUT, "caches", name, file));
  appCache = `window.__IDLE_DAT2__=${JSON.stringify(`${publicPath}/caches/${name}/main_file_cache.dat2`)};window.__IDLE_APP__=true;`;
}
const inject = `<script>${portraitDefault}${appCache}window.__IDLE_FILES__=${JSON.stringify(files)};</script><script src="${publicPath}/idle/${files.host}"></script>`;
html = html.replace(/<head>/i, `<head>${inject}`);
// The client starts once the world is up (idle-host.js), so its loading and the server's boot,
// the two memory peaks, never stack: on an iPhone together they crash the page.
html = html.replace(/<script defer="defer" src="([^"]+)"><\/script>/g, '<script type="text/plain" data-idle-client="$1"></script>');
if (!html.includes("data-idle-client")) throw new Error("index.html: client script tag not found");
html = html.replace(/<title>[^<]*<\/title>/i, "<title>Idle World</title>");
html = html.replace(/(apple-mobile-web-app-title" content=")[^"]*/, "$1Idle World");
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
  name: "Idle World",
  short_name: "Idle World",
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

if (!APP) fs.writeFileSync(path.join(OUT, "service-worker.js"), fs.readFileSync(path.join(HERE, "../host/service-worker.js"), "utf8").replace("__VERSION__", version));
fs.writeFileSync(path.join(OUT, ".nojekyll"), "");

const size = (dir) => fs.readdirSync(dir, { withFileTypes: true }).reduce((n, e) => n + (e.isDirectory() ? size(path.join(dir, e.name)) : fs.statSync(path.join(dir, e.name)).size), 0);
const big = [];
const scan = (dir) => { for (const e of fs.readdirSync(dir, { withFileTypes: true })) { const p = path.join(dir, e.name); if (e.isDirectory()) scan(p); else if (fs.statSync(p).size > 95e6) big.push(p); } };
scan(OUT);
if (big.length && !APP) throw new Error(`files over GitHub Pages' 100 MB limit: ${big.join(", ")}`);
console.log(`site: ${OUT} (${(size(OUT) / 1e6).toFixed(0)} MB), version ${version}`);
