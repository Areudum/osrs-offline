/**
 * Keeps the whole game on the device, so it opens without internet (the browser site; the iPhone
 * app has its own files). Once you're in the world: the site's files first (idle/offline.json names
 * them all), then the game's art the client hasn't fetched yet (window.__idleStoreArt, phones).
 *
 * A version is kept in its own cache, `idle-offline-<site path>-<version>`, with index.html stored last: the
 * service worker opens a copy only once it has that, and the older copy goes after it. A download
 * cut short goes on where it stopped at the next start.
 */
window.IdleOfflineCopy = function idleOfflineCopy(root) {
  // Named by the site's path: two sites on one host share their storage.
  const COPY = `idle-offline-${root}-`, ASSETS = "idle-assets";
  const RETRY_MS = 60_000, START_MS = 15_000;
  const HASHED = /^(idle\/.*\.[0-9a-f]{8,}\.|static\/)/;
  if (window.__IDLE_APP__ || !("serviceWorker" in navigator) || !("caches" in window)) return;

  // Right away: the client's own registration waits for the page's load event, long gone by then.
  navigator.serviceWorker.register(`${root}service-worker.js?v=5`).then((r) => r.update()).catch((e) => console.warn("[offline] no service worker", e?.message ?? e));

  let pill = null, hidden = false;
  const say = (text) => {
    if (hidden) return;
    if (!pill) {
      pill = document.createElement("button");
      pill.id = "idle-offline";
      pill.type = "button";
      pill.style.cssText = "position:fixed;left:50%;top:calc(env(safe-area-inset-top, 0px) + 80px);transform:translateX(-50%);z-index:8999;padding:6px 12px;border:1px solid #5b5141;background:#2b2620;color:#e8dfc8;font:14px sans-serif;white-space:nowrap";
      for (const name of ["pointerdown", "mousedown", "touchstart", "pointerup", "mouseup", "touchend"]) pill.addEventListener(name, (event) => event.stopPropagation());
      pill.addEventListener("click", () => { hidden = true; pill.remove(); });
      document.body.appendChild(pill);
    }
    pill.textContent = text;
  };
  const get = async (file, cache) => {
    const response = await fetch(`${root}${file}`, { cache, headers: { "X-Idle-Store": "1" } }).catch((error) => { throw new Error(`${file}: ${error?.message ?? error}`); });
    if (response.status !== 200) throw new Error(`${file}: ${response.status}`);
    return response;
  };

  /** Stores this version's files; true when something had to be downloaded. */
  async function storeSite(progress) {
    const { version, files } = await (await get("idle/offline.json", "no-store")).json();
    const copy = await caches.open(COPY + version), assets = await caches.open(ASSETS);
    if (await copy.match(`${root}index.html`)) return false;
    // The page and the list can be two versions apart for some minutes after an update.
    const index = await (await get("index.html", "reload")).text();
    if (!index.includes(`"${version}"`)) throw new Error("the site is being updated");
    const total = files.reduce((sum, [, size]) => sum + size, 0);
    let done = 0;
    for (const [file, size] of files) {
      const into = HASHED.test(file) ? assets : copy;
      if (!(await into.match(`${root}${file}`))) await into.put(`${root}${file}`, await get(file, into === assets ? "default" : "reload"));
      progress((done += size) / total);
    }
    const headers = { "Content-Type": "text/html; charset=utf-8" };
    await copy.put(root, new Response(index, { headers }));
    await copy.put(`${root}index.html`, new Response(index, { headers }));
    for (const key of await caches.keys()) if (key.startsWith(COPY) && key !== COPY + version) await caches.delete(key);
    const keep = new Set(files.map(([file]) => new URL(`${root}${file}`, location.href).href));
    for (const request of await assets.keys()) if (request.url.startsWith(new URL(root, location.href).href) && !keep.has(request.url)) await assets.delete(request);
    return true;
  }

  async function store() {
    const art = window.__idleStoreArt;
    // The site is about a quarter of it all; a computer's client keeps the art its own way.
    const share = art ? 0.25 : 1;
    const show = (part) => say(`Saving for offline play: ${Math.floor(part * 100)}%`);
    const site = await storeSite((part) => show(part * share));
    const more = art ? await art((part) => show(share + part * (1 - share))) : false;
    if (site || more) {
      say("Ready to play without internet");
      setTimeout(() => pill?.remove(), 8000);
    }
    console.log("[offline] the whole game is on this device");
  }

  const attempt = () => store().catch((error) => {
    console.warn("[offline] not complete yet:", error?.message ?? error);
    pill?.remove();
    pill = null;
    setTimeout(attempt, RETRY_MS);
  });
  // Not during loading: that is a phone's memory peak.
  const wait = setInterval(() => {
    if (window.__osrsClient?.gameState !== 30) return;
    clearInterval(wait);
    setTimeout(attempt, START_MS);
  }, 1000);
};
