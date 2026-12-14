/**
 * A fake GitHub contents API for the save sync tests (web/idle/host/save-sync.js): files with shas,
 * a write over a stale sha refused (409), a write without one over an existing file refused (422),
 * the key checked. `fetch` is what the sync is given; `offline = true` makes every request fail as
 * a dropped connection does. No real GitHub and no real key: the key is a made-up string.
 */
const crypto = require("node:crypto");

const FAKE_KEY = "github_pat_FAKE_TEST_KEY_0123456789abcdef";

function createFakeGitHub({ repo = "someone/osrs-saves", key = FAKE_KEY } = {}) {
  const files = new Map(); // path -> { sha, content (base64) }
  const requests = [];
  const gh = {
    files, requests, offline: false, key, repo,
    /** The decoded JSON of a file, or null. */
    json(path) {
      const file = files.get(path);
      return file ? JSON.parse(Buffer.from(file.content, "base64").toString("utf8")) : null;
    },
    commits: 0,
    async fetch(url, init = {}) {
      const u = new URL(url);
      const method = init.method ?? "GET";
      requests.push({ method, path: u.pathname, keepalive: init.keepalive === true, auth: init.headers?.Authorization, size: init.body?.length ?? 0 });
      if (gh.offline) throw new TypeError("Failed to fetch");
      const answer = (status, body) => ({ status, headers: { get: (name) => (name === "github-authentication-token-expiration" ? gh.expiry ?? null : null) }, json: async () => body });
      if (init.headers?.Authorization !== `Bearer ${key}`) return answer(401, { message: "Bad credentials" });
      if (u.pathname === `/repos/${repo}`) return answer(200, { private: true, permissions: { push: true } });
      const prefix = `/repos/${repo}/contents/`;
      if (!u.pathname.startsWith(prefix)) return answer(404, { message: "Not Found" });
      const path = decodeURIComponent(u.pathname.slice(prefix.length));
      if (method === "GET") {
        const file = files.get(path);
        if (file) return answer(200, { type: "file", sha: file.sha, content: file.content, encoding: "base64" });
        const inside = [...files.keys()].filter((p) => p.startsWith(`${path}/`));
        if (inside.length) return answer(200, inside.map((p) => ({ type: "file", name: p.slice(path.length + 1) })));
        return answer(404, { message: "Not Found" });
      }
      if (method === "PUT") {
        const body = JSON.parse(init.body);
        const existing = files.get(path);
        if (existing && body.sha !== existing.sha) return answer(existing && body.sha ? 409 : 422, { message: "sha mismatch" });
        if (!existing && body.sha) return answer(422, { message: "no such file" });
        const sha = crypto.createHash("sha1").update(`${path}:${body.content}:${gh.commits}`).digest("hex");
        gh.commits += 1;
        files.set(path, { sha, content: body.content });
        return answer(existing ? 200 : 201, { content: { sha } });
      }
      return answer(405, { message: "no" });
    },
  };
  return gh;
}

/** One device's storage: localStorage-like JSON and the saved characters (as the page reads them from IndexedDB). */
function createDevice({ label, github, clock, saves = {}, api = "https://api.github.com" }) {
  const { createSaveSync } = require("../host/save-sync");
  const kept = new Map();
  const characters = new Map(Object.entries(saves).map(([k, save]) => [k, { text: JSON.stringify(save), mtimeMs: clock.now() }]));
  const device = {
    label, kept, characters, flushes: [], pauses: [], imports: [],
    storage: { get: (k) => (kept.has(k) ? JSON.parse(kept.get(k)) : null), set: (k, v) => kept.set(k, JSON.stringify(v)), remove: (k) => kept.delete(k) },
    local: {
      characters: async () => [...characters.entries()].map(([key, f]) => ({ key, mtimeMs: f.mtimeMs })),
      read: async (key) => characters.get(key) ?? null,
      write: async (key, text) => { characters.set(key, { text, mtimeMs: clock.now() }); },
    },
    save(key) { const f = characters.get(key); return f ? JSON.parse(f.text) : null; },
    setSave(key, save) { characters.set(key, { text: JSON.stringify(save), mtimeMs: clock.now() }); },
    /** The page reloading: a new sync over the same storage. */
    start(extra = {}) {
      device.sync = createSaveSync({
        storage: device.storage, local: device.local, fetch: github.fetch, api, device: { label }, now: clock.now,
        sleep: async (ms) => { clock.advance(ms); await (extra.onSleep?.() ?? null); },
        flush: async (suspend) => { device.flushes.push(suspend); await extra.onFlush?.(suspend); },
        pause: async (info) => { device.pauses.push(info); },
        imported: async (key, doc) => { device.imports.push({ key, from: doc.device }); await extra.onImported?.(key); },
        onStatus: (s) => { device.status = s; },
      });
      return device.sync;
    },
  };
  return device;
}

function createClock(start = Date.UTC(2026, 11, 14, 12)) {
  let t = start;
  return { now: () => t, advance: (ms) => { t += ms; }, set: (v) => { t = v; } };
}

module.exports = { createFakeGitHub, createDevice, createClock, FAKE_KEY };
