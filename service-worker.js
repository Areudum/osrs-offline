// Idle World service worker: the app opens offline after the first visit.
//  - idle/* files are content-hashed: cache first, kept until a new version replaces them.
//  - static/* (hashed client bundles): cache first.
//  - pages: network first, cached copy when offline.
// The OSRS cache itself is stored by the client (IndexedDB), not here.
const VERSION = "74b3ff2f5cf7";
const SHELL = `idle-shell-${VERSION}`;
const ASSETS = "idle-assets";
const scope = new URL(self.registration.scope);

self.addEventListener("install", (event) => {
  self.skipWaiting();
  event.waitUntil(caches.open(SHELL).then((c) => c.addAll([scope.pathname, `${scope.pathname}index.html`])).catch(() => {}));
});

self.addEventListener("activate", (event) => {
  event.waitUntil((async () => {
    for (const key of await caches.keys()) if (key.startsWith("idle-shell-") && key !== SHELL) await caches.delete(key);
    // Drop hashed files no longer named by this version's file list.
    try {
      const files = await (await fetch(`${scope.pathname}idle/files.json`, { cache: "no-store" })).json();
      const keep = new Set(Object.values(files).map((f) => new URL(`idle/${f}`, scope).href));
      const assets = await caches.open(ASSETS);
      for (const request of await assets.keys()) {
        if (request.url.includes("/idle/") && !keep.has(request.url)) await assets.delete(request);
      }
    } catch {}
    await self.clients.claim();
  })());
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  event.waitUntil(self.clients.matchAll({ type: "window", includeUncontrolled: true }).then((windows) => {
    const open = windows.find((w) => w.url.startsWith(scope.href) && "focus" in w);
    return open ? open.focus() : self.clients.openWindow?.(scope.href);
  }));
});

async function cacheFirst(request) {
  const assets = await caches.open(ASSETS);
  const hit = await assets.match(request, { ignoreSearch: true });
  if (hit) return hit;
  const response = await fetch(request);
  if (response.ok && response.status === 200) assets.put(request, response.clone()).catch(() => {});
  return response;
}

self.addEventListener("fetch", (event) => {
  const request = event.request;
  if (request.method !== "GET") return;
  const url = new URL(request.url);
  if (url.origin !== scope.origin || !url.pathname.startsWith(scope.pathname)) return;
  const rel = url.pathname.slice(scope.pathname.length);
  if (request.mode === "navigate") {
    event.respondWith(fetch(request).then((response) => {
      const copy = response.clone();
      caches.open(SHELL).then((c) => c.put(`${scope.pathname}index.html`, copy)).catch(() => {});
      return response;
    }).catch(async () => (await caches.match(`${scope.pathname}index.html`)) ?? Response.error()));
    return;
  }
  if (rel === "idle/files.json") return; // always fresh (network; the page falls back itself)
  if ((rel.startsWith("idle/") && /\.[0-9a-f]{8,}\./.test(rel)) || rel.startsWith("static/")) {
    event.respondWith(cacheFirst(request));
    return;
  }
  // Everything else under the site (images, fonts, json data): network, falling back to cache.
  event.respondWith(fetch(request).then((response) => {
    if (response.ok && response.status === 200) caches.open(ASSETS).then((c) => c.put(request, response.clone())).catch(() => {});
    return response;
  }).catch(async () => (await caches.match(request, { ignoreSearch: true })) ?? Response.error()));
});
