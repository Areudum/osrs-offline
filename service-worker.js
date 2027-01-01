// Idle World service worker: opens the game without internet, from the copy the page keeps
// (offline-copy.js: one whole version of the site, swapped only once the next one is complete).
//  - pages: network first, the kept page when that fails or takes too long (plane wifi).
//  - idle/* and static/* (hashed names): kept copy first.
//  - the rest of the site: network first, kept copy behind it.
// The game's art is stored by the client (Js5Persistence), not here.
const VERSION = "440b6c17af8d"; // a new version is a new file, so browsers pick it up
const ASSETS = "idle-assets";
const PAGE_WAIT_MS = 5000, FILE_WAIT_MS = 6000;
const scope = new URL(self.registration.scope);
const COPY = `idle-offline-${scope.pathname}-`; // two sites on one host share their storage
const INDEX = `${scope.pathname}index.html`;
/** Until when this page load counts as offline: no waiting for the network file by file. */
let offlineUntil = 0;

self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (event) => event.waitUntil((async () => {
  for (const key of await caches.keys()) if (key.startsWith("idle-shell-")) await caches.delete(key); // the old worker's
  await self.clients.claim();
})()));

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  event.waitUntil(self.clients.matchAll({ type: "window", includeUncontrolled: true }).then((windows) => {
    const open = windows.find((w) => w.url.startsWith(scope.href) && "focus" in w);
    return open ? open.focus() : self.clients.openWindow?.(scope.href);
  }));
});

/** A file of the kept copy. A copy without its index.html (stored last) isn't complete. */
async function kept(url) {
  for (const key of await caches.keys()) {
    if (!key.startsWith(COPY)) continue;
    const copy = await caches.open(key);
    if (await copy.match(INDEX)) return copy.match(url, { ignoreSearch: true });
  }
  return undefined;
}

/** The network's answer, or undefined when it fails, isn't right, or takes longer than `ms`. */
async function network(request, ms) {
  let timer;
  const late = new Promise((resolve) => { timer = setTimeout(resolve, ms); });
  try {
    const response = await Promise.race([fetch(request), late]);
    return response?.ok ? response : undefined;
  } catch {
    return undefined;
  } finally {
    clearTimeout(timer);
  }
}

async function page(request) {
  // The gear guide is a page of its own; every other address is the game.
  const guide = new URL(request.url).pathname.startsWith(`${scope.pathname}gear/`);
  const copy = await kept(guide ? `${scope.pathname}gear/index.html` : INDEX);
  if (!copy) return fetch(request);
  const response = await network(request, PAGE_WAIT_MS);
  offlineUntil = response ? 0 : Date.now() + 120_000;
  return response ?? copy;
}

async function hashed(request) {
  const assets = await caches.open(ASSETS);
  const hit = await assets.match(request, { ignoreSearch: true });
  if (hit) return hit;
  const response = await fetch(request);
  if (response.status === 200) assets.put(request, response.clone()).catch(() => {});
  return response;
}

async function other(request) {
  const copy = await kept(request.url);
  if (!copy) return fetch(request);
  if (Date.now() < offlineUntil) return copy;
  return await network(request, FILE_WAIT_MS) ?? copy;
}

self.addEventListener("fetch", (event) => {
  const { request } = event;
  if (request.method !== "GET" || request.headers.has("X-Idle-Store")) return;
  const url = new URL(request.url);
  if (url.origin !== scope.origin || !url.pathname.startsWith(scope.pathname)) return;
  const rel = url.pathname.slice(scope.pathname.length);
  if (request.mode === "navigate") event.respondWith(page(request));
  else if (rel === "idle/files.json" || rel === "idle/offline.json") return; // the network's, always
  else if (/^idle\/.*\.[0-9a-f]{8,}\./.test(rel) || rel.startsWith("static/")) event.respondWith(hashed(request));
  else event.respondWith(other(request));
});
