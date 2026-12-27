/**
 * Idle World save sync: one character shared between the iPhone app and the browser site, through
 * a private GitHub repo the player owns. Runs in the page (idle-host.js wires it up); the access key
 * stays in the page's own storage and is only ever sent to GitHub, in the Authorization header.
 * The world's worker never sees it, and it is never in the save, a backup file or the log.
 *
 * In the repo (the normal world's Deck/iPhone sync keeps saves/<name>.json; this world's live apart):
 *   idle-world/<name>.json         { format, game, username, device, deviceId, savedAt, totalLevel, totalXp, save }
 *                                  one commit per upload, so the history keeps every older save
 *   idle-world/<name>.active.json  the lease: { deviceId, deviceLabel, takenAt, heartbeat, state,
 *                                  handoverFrom?, handoverUntil? }: which device plays now
 *
 * One device plays at a time:
 * - Opening the game (before the world loads the character): the newest save comes in when this
 *   device's own save hasn't changed since the last sync, and this device takes the lease. When the
 *   other device holds it and is playing right now (it saved in the last few minutes), the lease
 *   asks it to hand over and this device waits up to HANDOVER_MS for that save.
 * - While playing, the lease is read every POLL_MS (the page calls tick()). Finding it taken, the
 *   device uploads its save if it was asked to hand over, then pauses (the page stops its world and
 *   shows "You're playing on <device> now"). Its own time away is never paid: the page only tells the
 *   world it's back (Idle.plugin.js resume) once the lease is still this device's.
 * - Away time is paid once, by the device that takes over, from the save's own task (its logoutAt).
 *   A pulled save drops this device's kept task (idle-host.js Checkin) since it belongs to the old save.
 * - Uploads: every UPLOAD_EVERY_MS while playing, when the page goes to the background (keepalive
 *   when the request fits KEEPALIVE_MAX) and on logout. A save that hasn't changed isn't uploaded.
 * - Both saves changed since the last sync (played on both without internet in between): nothing is
 *   overwritten; open() answers "conflict" and the page asks which to keep. The other stays in the
 *   repo's history.
 *
 * Plain script in the page (window.IdleSaveSync) and a CommonJS module for the tests.
 */
(function (root, factory) {
  const api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  else root.IdleSaveSync = api;
})(typeof self !== "undefined" ? self : this, () => {
  const FOLDER = "idle-world";
  const FORMAT = 1;
  const TOKENS = "login:tokens"; // the device's remembered logins: never carried across
  const POLL_MS = 30_000;
  const UPLOAD_EVERY_MS = 2 * 60_000;
  const LIVE_MS = 3.5 * 60_000; // the other device counts as playing when it saved this recently
  const HANDOVER_MS = 75_000;
  const HANDOVER_GRACE_MS = 60_000; // clocks of two devices disagree a little
  const KEEPALIVE_MAX = 63 * 1024; // browsers refuse a keepalive body over 64 KB
  const TIMEOUT_MS = 15_000;
  const EXPIRY_WARN_MS = 7 * 86_400_000;
  const DEFAULT_REPO = "Areudum/osrs-saves";

  // ---- Helpers ----------------------------------------------------------------------------
  function utf8ToBase64(text) {
    const bytes = new TextEncoder().encode(text);
    let binary = "";
    for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
    return btoa(binary);
  }
  function base64ToUtf8(text) {
    const binary = atob(String(text).replace(/\s/g, ""));
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
    return new TextDecoder().decode(bytes);
  }
  /** cyrb53: a quick 53-bit hash, as hex. Only compares saves; nothing secret. */
  function hashText(text) {
    let h1 = 0xdeadbeef;
    let h2 = 0x41c6ce57;
    for (let i = 0; i < text.length; i += 1) {
      const ch = text.charCodeAt(i);
      h1 = Math.imul(h1 ^ ch, 2654435761);
      h2 = Math.imul(h2 ^ ch, 1597334677);
    }
    h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
    h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
    return (4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(16);
  }
  const withoutTokens = (save) => {
    const copy = { ...save, attributes: { ...(save?.attributes ?? {}) } };
    delete copy.attributes[TOKENS];
    return copy;
  };
  const hashSave = (save) => hashText(JSON.stringify(withoutTokens(save)));
  function summaryOf(save) {
    const levels = save?.skills?.maxLevel ?? [];
    const xp = save?.skills?.experience ?? [];
    return {
      totalLevel: levels.reduce((sum, level) => sum + (Number(level) || 0), 0),
      totalXp: xp.reduce((sum, value) => sum + (Number(value) || 0), 0),
    };
  }
  /** "owner/name" from what was pasted (a URL, .git), or null. */
  function normalizeRepo(raw) {
    const repo = String(raw ?? "").trim().replace(/^https?:\/\/github\.com\//i, "").replace(/\.git$/i, "").replace(/\/+$/, "");
    return /^[\w.-]+\/[\w.-]+$/.test(repo) ? repo : null;
  }
  const looksLikeKey = (token) => /^[\w-]{20,}$/.test(String(token ?? "").trim());
  const savePath = (key) => `${FOLDER}/${encodeURIComponent(key)}.json`;
  const leasePath = (key) => `${FOLDER}/${encodeURIComponent(key)}.active.json`;
  const offlineError = () => Object.assign(new Error("GitHub unreachable"), { offline: true });

  // ---- GitHub -----------------------------------------------------------------------------
  function explain(status, json) {
    if (status === 401) return "GitHub refused the access key (wrong or expired)";
    if (status === 403) return "the access key may not read or write that repo (it needs Contents: read and write)";
    if (status === 404) return "repo not found (check the name, and that the key can see it)";
    return `GitHub answered ${status}${json?.message ? `: ${json.message}` : ""}`;
  }

  /** The contents API of one repo. `fetch` is the page's (tests pass a fake GitHub). */
  function createGitHub({ repo, token, fetch, api = "https://api.github.com", onExpiry }) {
    const base = api.replace(/\/$/, "");
    async function request(method, path, body, { keepalive = false } = {}) {
      const headers = { Accept: "application/vnd.github+json", Authorization: `Bearer ${token}` };
      let payload;
      if (body !== undefined) {
        payload = JSON.stringify(body);
        headers["Content-Type"] = "application/json";
      }
      // A keepalive request outlives the page going away, but only with a body that fits.
      const kept = keepalive && payload !== undefined && new TextEncoder().encode(payload).length <= KEEPALIVE_MAX;
      const abort = typeof AbortController === "function" && !kept ? new AbortController() : null;
      const timer = abort ? setTimeout(() => abort.abort(), TIMEOUT_MS) : null;
      let response;
      try {
        response = await fetch(`${base}${path}`, { method, headers, body: payload, cache: "no-store", keepalive: kept, signal: abort?.signal });
      } catch {
        throw offlineError();
      } finally {
        if (timer) clearTimeout(timer);
      }
      let json = null;
      try { json = await response.json(); } catch { /* no body */ }
      // Fine-grained keys carry their expiry (where the browser lets the page read the header).
      const expires = response.headers?.get?.("github-authentication-token-expiration");
      if (expires) onExpiry?.(expires);
      return { status: response.status, json, kept };
    }
    const contents = (path) => `/repos/${repo}/contents/${path}`;
    const fail = (status, json) => Object.assign(new Error(explain(status, json)), { status });

    /** { sha, text } of a file, or null when there's none. */
    async function readFile(path) {
      const { status, json } = await request("GET", contents(path));
      if (status === 404) {
        // No file yet ("Not Found", or "This repository is empty.") or no repo: ask for the repo.
        const repoAnswer = await request("GET", `/repos/${repo}`);
        if (repoAnswer.status === 200) return null;
        throw fail(repoAnswer.status, repoAnswer.json);
      }
      if (status !== 200) throw fail(status, json);
      return { sha: json.sha, text: base64ToUtf8(json.content ?? "") };
    }
    /** Writes a file over the version `sha` (null: a new file). { sha } or { conflict: true }. */
    async function writeFile(path, text, sha, message, options = {}) {
      const body = { message, content: utf8ToBase64(text), ...(sha ? { sha } : {}) };
      const { status, json, kept } = await request("PUT", contents(path), body, options);
      if (status === 409 || status === 422) return { conflict: true };
      if (status !== 200 && status !== 201) throw fail(status, json);
      return { sha: json?.content?.sha, kept };
    }
    /** File names in a folder ([] when there's none). */
    async function list(path) {
      const { status, json } = await request("GET", contents(path));
      if (status === 404) return [];
      if (status !== 200) throw fail(status, json);
      return Array.isArray(json) ? json.filter((e) => e?.type === "file").map((e) => e.name) : [];
    }
    /** Checks the repo and that the key may write to it (GitHub says so in the repo's permissions). */
    async function check() {
      const { status, json } = await request("GET", `/repos/${repo}`);
      if (status !== 200) throw fail(status, json);
      if (json?.permissions && json.permissions.push !== true) throw fail(403, json);
      return { private: json?.private === true };
    }
    return { readFile, writeFile, list, check };
  }

  // ---- The sync ---------------------------------------------------------------------------
  /**
   * options:
   *   storage  { get(key), set(key, value), remove(key) }: JSON values kept on this device only
   *   local    { characters(): [{ key, mtimeMs }], read(key): { text, mtimeMs } | null, write(key, text) }
   *   fetch    the page's fetch
   *   device   { id?, label }: label "iPhone" / "Browser"
   *   flush(suspend)   the world saves now (suspend: as when the app goes away) and storage has it
   *   pause({ device, handedOver })  stop playing here: the world stops and the page says why
   *   imported(key)    a save from the other device replaced this one's
   *   onStatus(status) what the indicator and the Save sync window show
   *   now      clock (tests)
   */
  function createSaveSync(options) {
    const { storage, local, device = {}, now = () => Date.now() } = options;
    const CONFIG = "idle-world:sync-config";
    const STATE = "idle-world:sync-state";
    const STATUS = "idle-world:sync-status";
    const DEVICE = "idle-world:sync-device";
    const read = (key, fallback) => { try { return storage.get(key) ?? fallback; } catch { return fallback; } };
    const write = (key, value) => { try { storage.set(key, value); } catch { /* storage full or off */ } };

    let deviceId = device.id ?? read(DEVICE, null);
    if (!deviceId) {
      deviceId = `${Math.random().toString(36).slice(2, 10)}${now().toString(36)}`;
      write(DEVICE, deviceId);
    }
    const label = device.label ?? "Browser";
    let holding = false; // this page took the lease (and hasn't lost it)
    let leaseSha = null;
    let paused = false;
    let lastUpload = 0;
    let running = Promise.resolve();
    let github = null;

    const config = () => {
      const value = read(CONFIG, null);
      return value?.repo && value?.token ? value : null;
    };
    const state = () => read(STATE, {});
    const setState = (entry) => write(STATE, { ...state(), ...entry });
    const status = () => read(STATUS, {});
    function setStatus(entry) {
      const next = { ...status(), ...entry };
      write(STATUS, next);
      try { options.onStatus?.(describe(next)); } catch { /* the page's display */ }
    }
    function client() {
      const cfg = config();
      if (!cfg) return null;
      github ??= createGitHub({
        repo: cfg.repo, token: cfg.token, fetch: options.fetch, api: options.api,
        onExpiry: (expires) => { const at = Date.parse(String(expires).replace(" UTC", "Z").replace(" ", "T")); if (at > 0) setStatus({ expiresAt: at }); },
      });
      return github;
    }
    /** Serializes the sync's steps: an upload never runs beside a lease check. */
    const serial = (job) => {
      const next = running.then(() => job(), () => job());
      running = next.catch(() => {});
      return next;
    };

    /** The character this device syncs: the one synced before, else the newest here, else the repo's. */
    async function character(gh) {
      const known = state().character;
      if (known) return known;
      const here = (await local.characters()).sort((a, b) => (b.mtimeMs ?? 0) - (a.mtimeMs ?? 0));
      if (here.length) return here[0].key;
      if (!gh) return null;
      const names = (await gh.list(FOLDER)).filter((n) => n.endsWith(".json") && !n.endsWith(".active.json"));
      return names.length ? decodeURIComponent(names[0].slice(0, -5)) : null;
    }

    async function readRemote(gh, key) {
      const file = await gh.readFile(savePath(key));
      if (!file) return null;
      return { sha: file.sha, doc: JSON.parse(file.text) };
    }
    async function readLease(gh, key) {
      const file = await gh.readFile(leasePath(key));
      leaseSha = file?.sha ?? null;
      if (!file) return null;
      try { return JSON.parse(file.text); } catch { return null; }
    }
    async function readLocal(key) {
      const file = await local.read(key);
      if (!file?.text) return null;
      const save = JSON.parse(file.text);
      return { save, hash: hashSave(save), mtimeMs: file.mtimeMs ?? null };
    }
    /** Writes the lease; on a race (another device wrote it meanwhile) reads and tries once more. */
    async function writeLease(gh, key, lease, opts = {}) {
      const text = JSON.stringify(lease);
      const message = `${key}: ${lease.state === "away" ? `put away on ${label}` : `playing on ${label}`}`;
      let result = await gh.writeFile(leasePath(key), text, leaseSha, message, opts);
      if (result.conflict && opts.retry !== false) {
        const current = await readLease(gh, key);
        if (opts.onlyIfMine && current?.deviceId && current.deviceId !== deviceId) return { lost: current };
        result = await gh.writeFile(leasePath(key), text, leaseSha, message, opts);
      }
      if (result.conflict) return { conflict: true };
      leaseSha = result.sha ?? null;
      return result;
    }
    const myLease = (extra = {}) => ({ deviceId, deviceLabel: label, takenAt: now(), heartbeat: now(), state: "playing", ...extra });

    /** The other device is playing now: its lease says so and it saved (or took it) a moment ago. */
    function isLive(lease, remote) {
      if (!lease || lease.state !== "playing") return false;
      let seen = Number(lease.heartbeat) || Number(lease.takenAt) || 0;
      if (remote?.doc?.deviceId === lease.deviceId) seen = Math.max(seen, Number(remote.doc.savedAt) || 0);
      return now() - seen < LIVE_MS;
    }

    async function importRemote(key, remote) {
      const mine = await readLocal(key).catch(() => null);
      const save = { ...remote.doc.save, attributes: { ...(remote.doc.save?.attributes ?? {}) } };
      if (mine?.save?.attributes?.[TOKENS] !== undefined) save.attributes[TOKENS] = mine.save.attributes[TOKENS];
      else delete save.attributes[TOKENS];
      await local.write(key, JSON.stringify(save));
      setState({ character: key, sha: remote.sha, hash: hashSave(save), at: now(), abandonedHash: null, offlineChanges: false });
      try { await options.imported?.(key, remote.doc); } catch { /* the page's own bookkeeping */ }
    }

    async function upload(gh, key, mine, sha, opts = {}) {
      const doc = { format: FORMAT, game: "idle-world", username: mine.save?.username ?? key, device: label, deviceId, savedAt: now(), ...summaryOf(mine.save), save: mine.save };
      const result = await gh.writeFile(savePath(key), JSON.stringify(doc), sha, `${key}: saved on ${label}`, opts);
      if (result.conflict) return false;
      lastUpload = now();
      setState({ character: key, sha: result.sha, hash: mine.hash, at: now(), abandonedHash: null, offlineChanges: false });
      return true;
    }

    function failed(error, key) {
      if (error?.offline) {
        setStatus({ kind: "offline", message: "GitHub unreachable (offline?)", failedAt: now() });
        // Played here without a connection: what changed meanwhile is real progress, kept for a choice.
        if (key) readLocal(key).then((mine) => { if (mine && mine.hash !== state().hash) setState({ offlineChanges: true }); }).catch(() => {});
      } else {
        setStatus({ kind: "error", message: String(error?.message ?? error), failedAt: now() });
      }
    }
    const synced = () => setStatus({ kind: "ok", message: null, okAt: now() });

    /**
     * Before the world loads the character. Returns { result, ... }:
     *   "off" | "none" | "same" | "downloaded" | "uploaded" | "offline" | "error"
     *   "conflict" with { local, remote } summaries: call choose("local" | "remote") next.
     * `waiting(deviceLabel)` (optional) is called while the other device is asked to hand over; it
     * returns a promise that resolves when the player won't wait any longer.
     */
    async function open({ waiting } = {}) {
      const gh = client();
      if (!gh) return { result: "off" };
      let key = null;
      try {
        key = await character(gh);
        if (!key) return { result: "none" };
        let [remote, lease] = await Promise.all([readRemote(gh, key), readLease(gh, key)]);
        if (lease?.deviceId && lease.deviceId !== deviceId && isLive(lease, remote)) {
          remote = await handover(gh, key, lease, remote, waiting);
        }
        const outcome = await decide(gh, key, remote);
        if (outcome.result !== "conflict") await take(gh, key);
        synced();
        return outcome;
      } catch (error) {
        failed(error, key);
        return { result: error?.offline ? "offline" : "error", message: String(error?.message ?? error) };
      }
    }

    /** Asks the device that's playing to save and stop, and waits for that save (or the player). */
    async function handover(gh, key, lease, remote, waiting) {
      const until = now() + HANDOVER_MS;
      const asked = await writeLease(gh, key, myLease({ state: "opening", handoverFrom: lease.deviceId, handoverUntil: until }));
      if (asked.conflict) return remote;
      holding = true;
      let gaveUp = false;
      if (waiting) Promise.resolve(waiting(lease.deviceLabel ?? "the other device")).then(() => { gaveUp = true; }, () => {});
      const pause = options.sleep ?? ((ms) => new Promise((resolve) => setTimeout(resolve, ms)));
      while (!gaveUp && now() < until) {
        await pause(2500);
        const fresh = await readRemote(gh, key).catch(() => null);
        if (fresh && fresh.sha !== remote?.sha) return fresh;
      }
      return remote;
    }

    /** Local against remote, since the last sync: take, give, nothing, or ask. */
    async function decide(gh, key, remote) {
      const mine = await readLocal(key);
      const was = state();
      if (!remote && !mine) return { result: "none" };
      if (!remote) return (await upload(gh, key, mine, null)) ? { result: "uploaded" } : { result: "error", message: "the repo changed while uploading" };
      if (!mine) {
        await importRemote(key, remote);
        return { result: "downloaded", from: remote.doc.device };
      }
      if (hashSave(remote.doc.save) === mine.hash) {
        setState({ character: key, sha: remote.sha, hash: mine.hash, at: now(), abandonedHash: null, offlineChanges: false });
        return { result: "same" };
      }
      // Left behind when this device gave way (yieldTo): the repo's save is the one to play.
      const abandoned = mine.hash === was.abandonedHash;
      const localChanged = mine.hash !== was.hash && !abandoned;
      const remoteChanged = remote.sha !== was.sha;
      if ((!localChanged && remoteChanged) || abandoned) {
        await importRemote(key, remote);
        return { result: "downloaded", from: remote.doc.device };
      }
      if (localChanged && !remoteChanged) {
        if (await upload(gh, key, mine, remote.sha)) return { result: "uploaded" };
      }
      if (!localChanged && !remoteChanged) return { result: "same" };
      pending = { key, remote };
      return {
        result: "conflict",
        local: { device: label, ...summaryOf(mine.save), savedAt: mine.mtimeMs },
        remote: { device: remote.doc.device ?? "the other device", totalLevel: remote.doc.totalLevel, totalXp: remote.doc.totalXp, savedAt: remote.doc.savedAt },
      };
    }
    let pending = null;

    /** After a conflict: keep this device's save ("local") or the other's ("remote"). */
    async function choose(which) {
      const gh = client();
      if (!gh || !pending) return { result: "none" };
      const { key, remote } = pending;
      try {
        if (which === "remote") {
          await importRemote(key, remote);
        } else {
          const mine = await readLocal(key);
          // Over the other's version: it stays in the repo's history.
          if (!mine || !(await upload(gh, key, mine, remote.sha))) {
            return { result: "error", message: "the other save changed again: open the game again to choose" };
          }
        }
        pending = null;
        await take(gh, key);
        synced();
        return { result: which === "remote" ? "downloaded" : "uploaded" };
      } catch (error) {
        failed(error, key);
        return { result: error?.offline ? "offline" : "error", message: String(error?.message ?? error) };
      }
    }

    async function take(gh, key) {
      const result = await writeLease(gh, key, myLease());
      holding = !result.conflict;
    }

    /**
     * The lease isn't this device's any more: hand the save over when asked to, then stop. Whatever
     * changed here since the last upload is left behind (the other device has paid that time as time
     * away), unless it was played without a connection: then it's kept, and the next open asks.
     */
    async function yieldTo(gh, key, lease) {
      const asked = lease.handoverFrom === deviceId && now() < (Number(lease.handoverUntil) || 0) + HANDOVER_GRACE_MS;
      let handedOver = false;
      if (asked) {
        try {
          await options.flush?.(true);
          const mine = await readLocal(key);
          handedOver = !mine || mine.hash === state().hash || (await upload(gh, key, mine, state().sha));
        } catch (error) {
          failed(error, key);
        }
      }
      holding = false;
      paused = true;
      setStatus({ kind: "paused", message: `Playing on ${lease.deviceLabel ?? "another device"}` });
      try { await options.pause?.({ device: lease.deviceLabel ?? "another device", handedOver }); } catch { /* the page's display */ }
      try {
        const mine = await readLocal(key);
        if (mine && mine.hash !== state().hash && !state().offlineChanges) setState({ abandonedHash: mine.hash });
      } catch { /* nothing kept here */ }
      return "lost";
    }

    /**
     * The lease, checked: "mine" (still this device's, or taken now), "lost" (paused), "offline",
     * "conflict" (both saves changed: the next open asks), "off".
     */
    async function checkLease({ inFront = true } = {}) {
      const gh = client();
      if (!gh || paused) return paused ? "lost" : "off";
      let key = null;
      try {
        key = await character(gh);
        if (!key) return "off";
        const lease = await readLease(gh, key);
        if (lease?.deviceId && lease.deviceId !== deviceId) {
          if (holding) return await yieldTo(gh, key, lease);
          // Opened without a connection, so the lease was never this page's.
          const remote = await readRemote(gh, key);
          if (isLive(lease, remote)) return await yieldTo(gh, key, lease);
          if (remote && remote.sha !== state().sha) return conflictLater(remote);
        } else if (!holding) {
          const remote = await readRemote(gh, key);
          if (remote && remote.sha !== state().sha) {
            const mine = await readLocal(key);
            if (!mine || hashSave(remote.doc.save) !== mine.hash) return conflictLater(remote);
            setState({ character: key, sha: remote.sha, hash: mine.hash, at: now() });
          }
        }
        const want = inFront ? "playing" : "away";
        if (!holding || lease?.state !== want) {
          const result = await writeLease(gh, key, myLease({ state: want, ...(holding ? { takenAt: lease?.takenAt ?? now() } : {}) }), { onlyIfMine: holding });
          if (result.lost) return await yieldTo(gh, key, result.lost);
          holding = !result.conflict;
        }
        synced();
        return "mine";
      } catch (error) {
        failed(error, key);
        return error?.offline ? "offline" : "error";
      }
    }
    function conflictLater(remote) {
      setStatus({ kind: "conflict", message: `Your save here and the one from ${remote.doc?.device ?? "the other device"} both changed: restart the game to choose which to keep` });
      return "conflict";
    }

    /** Uploads this device's save when it changed. `suspend`: the app is going away. */
    async function push({ suspend = false, keepalive = false } = {}) {
      const gh = client();
      if (!gh || paused) return "off";
      let key = null;
      try {
        await options.flush?.(suspend);
        key = await character(gh);
        if (!key) return "none";
        const mine = await readLocal(key);
        if (!mine) return "none";
        const was = state();
        if (mine.hash === was.hash) { lastUpload = now(); return "unchanged"; }
        // Only while this device holds the lease (opened offline: once tick() has taken it).
        if (!holding) return "not-holding";
        if (await upload(gh, key, mine, was.sha ?? null, { keepalive })) {
          synced();
          return "uploaded";
        }
        // Someone else wrote the save: lost the lease, or both changed.
        const lease = await readLease(gh, key);
        if (lease?.deviceId && lease.deviceId !== deviceId) return await yieldTo(gh, key, lease);
        return conflictLater(await readRemote(gh, key) ?? { doc: {} });
      } catch (error) {
        failed(error, key);
        return error?.offline ? "offline" : "error";
      }
    }

    /** Going to the background (or closing): upload, then mark the lease as away (not playing). */
    async function hidden() {
      if (!config() || paused) return "off";
      return serial(async () => {
        const result = await push({ suspend: true, keepalive: true });
        if (holding && result !== "lost") {
          const gh = client();
          const key = state().character;
          if (gh && key) {
            try {
              const lease = myLease({ state: "away" });
              const written = await writeLease(gh, key, lease, { keepalive: true, retry: false });
              if (written.conflict) holding = false; // someone took it meanwhile: visible() finds out
            } catch (error) { failed(error, key); }
          }
        }
        return result;
      });
    }

    /** Back in front: whether the world may pay this device's time away (the lease is still its own). */
    async function visible() {
      if (!config()) return true;
      if (paused) return false;
      const result = await serial(() => checkLease({ inFront: true }));
      return result !== "lost";
    }

    /** Every POLL_MS from the page: the lease, then an upload when one is due. */
    async function tick({ visible: inFront = true } = {}) {
      if (!config() || paused) return paused ? "lost" : "off";
      return serial(async () => {
        const lease = await checkLease({ inFront });
        if (lease !== "mine" || !inFront) return lease;
        if (now() - lastUpload < UPLOAD_EVERY_MS) return lease;
        return push();
      });
    }

    /** Logged out: upload and leave the lease as away. */
    const loggedOut = () => hidden();

    /** Repo and key from the Save sync window (the key is kept on this device only). */
    function configure({ repo, token }) {
      const name = normalizeRepo(repo);
      if (!name) throw new Error("Write the repo as owner/name, for example myname/osrs-saves.");
      const key = String(token ?? "").trim();
      if (!looksLikeKey(key)) throw new Error("That access key looks incomplete. Copy it again from GitHub.");
      const before = config();
      write(CONFIG, { repo: name, token: key });
      github = null;
      if (before?.repo !== name) { write(STATE, {}); holding = false; leaseSha = null; }
      setStatus({ kind: "unknown", message: null, expiresAt: null });
    }
    /** Sync off on this device: the key is removed from it. */
    function forget() {
      try { storage.remove(CONFIG); storage.remove(STATE); storage.remove(STATUS); } catch { /* nothing kept */ }
      github = null;
      holding = false;
      paused = false;
      try { options.onStatus?.(describe({})); } catch { /* the page's display */ }
    }
    // ---- A new device: "Get my save" on the first screen ----
    /** The characters in the repo, newest first: [{ key, username, totalLevel, savedAt, device }]. Throws with what to tell the player. */
    async function saves() {
      const gh = client();
      if (!gh) return [];
      const names = (await gh.list(FOLDER)).filter((n) => n.endsWith(".json") && !n.endsWith(".active.json"));
      const found = await Promise.all(names.map(async (n) => {
        const key = decodeURIComponent(n.slice(0, -5));
        const remote = await readRemote(gh, key);
        if (!remote?.doc?.save) return null;
        const { username, totalLevel, savedAt, device: from } = remote.doc;
        return { key, username: username ?? key, totalLevel, savedAt, device: from };
      }));
      return found.filter(Boolean).sort((a, b) => (b.savedAt ?? 0) - (a.savedAt ?? 0));
    }
    /** Turns sync on with this repo and key and lists its characters; a repo or key that fails is not kept. */
    async function connect({ repo, token }) {
      configure({ repo, token });
      try {
        await client().check();
        return await saves();
      } catch (error) {
        forget();
        throw error;
      }
    }
    /** The character this device plays from now on: the next open() brings it in. */
    const pick = (key) => setState({ character: key });
    /**
     * Keeps this device signed in to the character it just got, as a login with its password would
     * (server LoginTokens.ts: the save keeps the SHA-256 of a random token, the device the token).
     * Returns { username, token } for the client, or null.
     */
    async function signIn(key) {
      const file = await local.read(key);
      const webCrypto = globalThis.crypto;
      if (!file?.text || !webCrypto?.subtle) return null;
      const save = JSON.parse(file.text);
      const token = btoa(String.fromCharCode(...webCrypto.getRandomValues(new Uint8Array(32)))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=/g, "");
      const digest = await webCrypto.subtle.digest("SHA-256", new TextEncoder().encode(token));
      const hash = [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
      const kept = Array.isArray(save.attributes?.[TOKENS]) ? save.attributes[TOKENS] : [];
      save.attributes = { ...(save.attributes ?? {}), [TOKENS]: [{ hash, lastUsed: now() }, ...kept].slice(0, 5) };
      await local.write(key, JSON.stringify(save));
      return { username: save.username ?? key, token };
    }

    /** The Save sync window's Test: the repo, the key's rights, and what's in it. */
    async function test() {
      const gh = client();
      if (!gh) return { ok: false, message: "Paste the repo and the access key first." };
      try {
        const repoInfo = await gh.check();
        const names = (await gh.list(FOLDER)).filter((n) => n.endsWith(".json") && !n.endsWith(".active.json"));
        synced();
        const saves = names.length ? `saves in it: ${names.map((n) => decodeURIComponent(n.slice(0, -5))).join(", ")}` : "no save in it yet (this device's goes up first)";
        return { ok: true, message: `Works${repoInfo.private ? "" : " (the repo is public: make it private)"}; ${saves}.` };
      } catch (error) {
        failed(error, null);
        return { ok: false, message: error?.offline ? "GitHub unreachable (offline?)" : String(error?.message ?? error) };
      }
    }

    /** What the indicator and the window show: { on, ok, line, warning }. */
    function describe(s = status()) {
      const on = !!config();
      if (!on) return { on, ok: true, line: "Save sync is off on this device." };
      const ago = (t) => {
        const minutes = Math.round((now() - t) / 60000);
        if (minutes < 2) return "just now";
        if (minutes < 120) return `${minutes} minutes ago`;
        const h = Math.round(minutes / 60);
        return h < 48 ? `${h} hours ago` : `${Math.round(h / 24)} days ago`;
      };
      let line;
      let ok = true;
      if (s.kind === "offline") { ok = false; line = `Not synced: offline / GitHub unreachable${s.okAt ? ` (last synced ${ago(s.okAt)})` : ""}.`; }
      else if (s.kind === "error") { ok = false; line = `Not synced: ${s.message}.`; }
      else if (s.kind === "conflict") { ok = false; line = `Not synced: ${s.message}.`; }
      else if (s.kind === "paused") line = `${s.message} now.`;
      else line = s.okAt ? `Last synced ${ago(s.okAt)}.` : "Not synced yet.";
      let warning = null;
      if (s.expiresAt && s.expiresAt - now() < EXPIRY_WARN_MS) {
        warning = s.expiresAt <= now()
          ? "Your access key has expired: make a new one on GitHub and paste it here."
          : `Your access key expires ${new Date(s.expiresAt).toISOString().slice(0, 10)}: make a new one on GitHub before then.`;
      }
      return { on, ok, line, warning, repo: config()?.repo ?? null, kind: s.kind ?? null };
    }

    return {
      open, choose, tick, hidden, visible, loggedOut, push: (o) => serial(() => push(o)), checkLease: (o) => serial(() => checkLease(o)),
      connect, saves, pick, signIn, character: () => state().character ?? null,
      configure, forget, test, describe: () => describe(), configured: () => !!config(),
      repo: () => config()?.repo ?? null,
      get paused() { return paused; }, get holding() { return holding; }, deviceId, label,
    };
  }

  return {
    createSaveSync, createGitHub, hashSave, hashText, summaryOf, normalizeRepo, utf8ToBase64, base64ToUtf8,
    FOLDER, POLL_MS, UPLOAD_EVERY_MS, LIVE_MS, HANDOVER_MS, KEEPALIVE_MAX, DEFAULT_REPO, savePath, leasePath,
  };
});

/**
 * Runs before the game client. Starts the game server in a Web Worker and points the client's
 * socket and HTTP requests for the virtual host (idle.world) at it. Shows an OSRS-style loading
 * bar until the world is up, and saves to IndexedDB when the app goes to the background.
 */
(() => {
  const HOST = "idle.world";
  const base = new URL(".", document.currentScript?.src ?? location.href).href;
  // The game cache's data file: the app ships its own (build-site.mjs --app); the website reads the public copy.
  const DAT2 = window.__IDLE_DAT2__
    ? new URL(window.__IDLE_DAT2__, location.href).href
    : `https://rsps.app/play/caches/${window.__IDLE_CACHE_NAME__ || "osrs-242_2026-11-03"}/main_file_cache.dat2`;

  // ---- The look of every box over the game --------------------------------------------------
  /**
   * The same colours as the game's own windows (server/plugins/interface/designKit.js): a dark
   * window with a thin light edge, orange titles, green for the one main button. `box` is the
   * window's selector; its headings, words, buttons and fields follow.
   */
  const FONT = '"RuneScape Small",Verdana,system-ui,sans-serif';
  const lookOf = (box) => `
      ${box}{background:#2b2620;border:3px solid #0d0b08;outline:1px solid #5b5141;box-shadow:0 10px 30px rgba(0,0,0,.6);color:#e8dfc8;
        width:100%;max-width:360px;max-height:100%;overflow:auto;padding:14px;box-sizing:border-box;font:13px/1.45 ${FONT}}
      ${box} h2{margin:0 0 10px;color:#ff981f;font-size:16px;line-height:1.25;text-align:center;text-shadow:1px 1px #000}
      ${box} p{margin:8px 0;color:#e8dfc8}
      ${box} p:empty{display:none}
      ${box} .muted{color:#b0a68e;font-size:12px}
      ${box} button{display:block;width:100%;min-height:44px;margin:8px 0 0;padding:8px 12px;background:#4b4029;border:1px solid #927a45;border-radius:0;
        color:#ffd98a;font:700 13px/1.3 ${FONT};text-shadow:1px 1px #000;cursor:pointer;-webkit-tap-highlight-color:transparent}
      ${box} button:hover{background:#584a2b}
      ${box} button:active{background:#332a19}
      ${box} button.primary{background:#2f5b28;border-color:#5ea04f;color:#dfffd6}
      ${box} button.primary:hover{background:#39702f}
      ${box} button:disabled{background:#29241c;border-color:#4a4235;color:#a79c84}
      ${box} button:focus-visible,${box} input:focus-visible,${box} summary:focus-visible{outline:2px solid #ffcf6b;outline-offset:1px}
      ${box} .msg{color:#58d158}
      ${box} .msg.bad{color:#ff6a5a}`;

  // ---- Loading bar ----------------------------------------------------------------------
  const overlay = document.createElement("div");
  overlay.id = "idle-boot";
  overlay.innerHTML = `
    <style>
      #idle-boot{position:fixed;inset:0;z-index:2147483647;background:radial-gradient(circle at 50% 38%,#26313a 0,#14150f 60%,#0b0a08 100%);
        display:flex;flex-direction:column;align-items:center;justify-content:center;font:13px/1.4 ${FONT};color:#e8dfc8;
        padding:calc(env(safe-area-inset-top, 0px) + 16px) 16px calc(env(safe-area-inset-bottom, 0px) + 16px);box-sizing:border-box;transition:opacity .4s}
      #idle-boot .title{color:#ff981f;font-size:22px;font-weight:700;line-height:1.3;text-shadow:1px 1px #000}
      #idle-boot .bar{flex:none;width:min(340px,100%);height:34px;border:1px solid #5b5141;background:#0f0d0a;padding:2px;box-sizing:border-box;position:relative;margin-top:12px}
      #idle-boot .fill{height:100%;width:0;background:#3f8f35;transition:width .2s}
      #idle-boot .text{position:absolute;inset:0;display:flex;align-items:center;justify-content:center;color:#fff;font-weight:700;text-shadow:1px 1px #000}
      #idle-boot .tail{margin-top:14px;width:min(420px,100%);max-height:16vh;overflow:hidden;color:#a79c84;font:10px/1.35 ui-monospace,monospace;white-space:pre-wrap;word-break:break-word;opacity:.6}
      #idle-boot > .note{display:none;margin-top:8px;max-width:340px;text-align:center;color:#ffe45c}
      #idle-boot > .err{color:#ff6a5a;margin-top:12px;max-width:100%;text-align:center;display:none}
      #idle-boot > button{display:none;min-width:160px;min-height:44px;margin-top:12px;background:#2f5b28;color:#dfffd6;border:1px solid #5ea04f;border-radius:0;padding:8px 14px;font:700 13px/1.3 ${FONT}}
${lookOf("#idle-boot .card")}
      #idle-boot .card{display:none;max-height:62vh;margin:0 0 18px}
      #idle-boot .card.on{display:block}
      #idle-boot .checkin h2{margin-bottom:2px}
      #idle-boot .checkin .away{margin:0 0 10px;text-align:center;color:#b0a68e}
      #idle-boot .checkin .rate{margin:0 0 8px;text-align:center}
      #idle-boot .checkin .rate b{color:#ffe45c}
      #idle-boot .checkin .row{display:flex;align-items:center;gap:8px;min-height:32px;margin-top:4px;padding:4px 10px;box-sizing:border-box;background:#1e1a15;border:1px solid #4a4235}
      #idle-boot .checkin .row .name{flex:1;overflow-wrap:break-word}
      #idle-boot .checkin .row .gain{color:#58d158;text-align:right;font-variant-numeric:tabular-nums}
      #idle-boot .checkin .row .level{color:#a79c84;min-width:56px;text-align:right;font-variant-numeric:tabular-nums}
      #idle-boot .checkin .row .level:empty{display:none}
      #idle-boot .checkin .row .used{color:#ff6a5a;font-variant-numeric:tabular-nums}
      #idle-boot .checkin .state{margin-top:10px;padding:8px 10px;border:1px solid #4a4235;background:#1e1a15;text-align:center}
      #idle-boot .checkin .state.going{background:#1f2a1a;border-color:#3f6d35;color:#58d158}
      #idle-boot .checkin .state.stopped{background:#332a19;border-color:#c4902c;color:#ffe45c}
      #idle-boot .sync{text-align:center}
      #idle-boot .sync label{display:block;margin-top:10px;color:#ffd98a;text-align:left}
      #idle-boot .sync input{display:block;width:100%;min-height:40px;box-sizing:border-box;margin-top:4px;padding:8px 10px;background:#0f0d0a;color:#fff;border:1px solid #5b5141;border-radius:0;font:16px ui-monospace,monospace}
    </style>
    <div class="card checkin"></div>
    <div class="card sync"></div>
    <div class="title">${window.__IDLE_NEUTRAL__ ? "Loading" : "Idle World"}</div>
    <div class="note"></div>
    <div class="bar"><div class="fill"></div><div class="text">Loading - 0%</div></div>
    <div class="err"></div><button type="button">Try again</button>
    <div class="tail"></div>`;
  const mount = () => document.body ? document.body.appendChild(overlay) : requestAnimationFrame(mount);
  mount();
  const fill = overlay.querySelector(".fill");
  const label = overlay.querySelector(".text");
  const tail = overlay.querySelector(".tail");
  const err = overlay.querySelector(".err");
  const retry = overlay.querySelector("#idle-boot > button");
  retry.onclick = () => location.reload();
  const lines = [];
  const setProgress = (p, stage) => {
    const pct = Math.max(0, Math.min(100, Math.round(p * 100)));
    fill.style.width = `${pct}%`;
    label.textContent = `${stage ?? "Loading"} - ${pct}%`;
  };
  // ---- The iPhone app's watchdog ----------------------------------------------------------
  /**
   * ios-idle (GameViewController) covers a page that ended or went black with its own loading
   * screen, and reloads it until the page says it draws: {type:"frame"} once the loading screen is
   * up and again at the client's first login-screen/world frame, then {type:"heartbeat"} every 3 s
   * while frames are being drawn. Heartbeats stopping while the app is in front reads as a frozen or
   * black page, and the app starts it again. A reload the app made carries `?crash=<why>&crashes=N`
   * (crashes it counted in the last 10 minutes), read by Crash below. Only inside the app: the
   * handler doesn't exist anywhere else (the website and the home screen app send nothing).
   */
  const AppWatch = (() => {
    const handler = window.webkit?.messageHandlers?.idle;
    const send = (message) => { try { handler?.postMessage(message); } catch {} };
    const query = new URLSearchParams(location.search);
    const reload = { reason: query.get("crash"), crashes: Number(query.get("crashes")) || 0 };
    if (query.has("crash") || query.has("crashes")) {
      // Off the address: a reload of the page itself (Try again, lost graphics) isn't the app's.
      query.delete("crash");
      query.delete("crashes");
      try { history.replaceState(history.state, "", `${location.pathname}${query.toString() ? `?${query}` : ""}${location.hash}`); } catch {}
    }
    if (!handler) return { reload, send };
    let ticks = 0;
    const tick = () => { ticks += 1; requestAnimationFrame(tick); };
    requestAnimationFrame(tick);
    // The loading screen is on screen: two animation frames after it's in the page.
    const bootDrawn = () => {
      if (!overlay.isConnected) return requestAnimationFrame(bootDrawn);
      requestAnimationFrame(() => requestAnimationFrame(() => send({ type: "frame", stage: "boot" })));
    };
    bootDrawn();
    let clientDrawn = false;
    let lastTicks = -1;
    setInterval(() => {
      if (document.visibilityState === "hidden") return;
      const client = window.__osrsClient;
      const state = client?.gameState;
      const frames = client?.renderer?.stats?.frameCount;
      if (!clientDrawn && (state === 10 || state === 30) && frames > 0) {
        clientDrawn = true;
        send({ type: "frame", stage: state === 30 ? "world" : "login" });
      }
      // No animation frame since the last beat: nothing is being drawn, so no heartbeat.
      if (ticks === lastTicks) return;
      lastTicks = ticks;
      send({ type: "heartbeat", state: state ?? null, frames: frames ?? null });
    }, 3000);
    return { reload, send };
  })();

  // ---- Crash recovery -------------------------------------------------------------------
  /**
   * The page marks itself running while it's in front, and clears the mark when it goes to the
   * background or closes. A mark still there at start means the last session ended without that:
   * iOS killed the page (its memory limit) and the app reloaded it. The iPhone app also says so
   * itself (AppWatch `?crash=`), for a page it found frozen or black, whose mark pagehide cleared.
   * The world saves every 10 s and right after teleports, so it picks up where you were. Safe mode
   * starts you at the hub instead, so a place that keeps crashing can't trap you:
   * - two crashes within 10 minutes (here, or as the app counted them), or
   * - a crash where the save put you at the last crash too (the save written right after a
   *   teleport would otherwise send you back to the spot every time), or
   * - a crash at a spot that already sent you to the hub in the last 12 hours.
   * The spot is where the last save put the character (the worker reports it with each save).
   */
  const RUNNING = "idle-world:running";
  const CRASHES = "idle-world:crashes"; // [{ t, at: [x, y, z] | null }]
  const SPOT = "idle-world:spot"; // [x, y, z]: where the last save put the character
  const AVOID = "idle-world:crash-spots"; // [{ t, at }]: spots that sent you to the hub
  /** Set by the lost-graphics reload: it goes through pagehide, which clears the running mark. */
  const FORCED = "idle-world:forced-reload";
  const SAFE_WINDOW_MS = 10 * 60_000;
  const SAME_SPOT_MS = 60 * 60_000;
  const AVOID_MS = 12 * 60 * 60_000;
  const NEAR_TILES = 64;
  const Crash = (() => {
    let crashed = false;
    let safeMode = false;
    let why = null;
    const read = (key, fallback) => { try { return JSON.parse(localStorage.getItem(key) || "null") ?? fallback; } catch { return fallback; } };
    const write = (key, value) => { try { localStorage.setItem(key, JSON.stringify(value)); } catch {} };
    const near = (a, b) => Array.isArray(a) && Array.isArray(b) && Math.max(Math.abs(a[0] - b[0]), Math.abs(a[1] - b[1])) <= NEAR_TILES;
    try {
      const now = Date.now();
      crashed = localStorage.getItem(RUNNING) === "1" || localStorage.getItem(FORCED) === "1" || !!AppWatch.reload.reason;
      localStorage.removeItem(FORCED);
      const spot = read(SPOT, null);
      // Older pages kept bare times.
      const list = read(CRASHES, []);
      const crashes = (Array.isArray(list) ? list : []).map((c) => (typeof c === "number" ? { t: c, at: null } : c)).filter((c) => c && now - c.t < SAME_SPOT_MS);
      const avoidList = read(AVOID, []);
      const avoid = (Array.isArray(avoidList) ? avoidList : []).filter((a) => a && now - a.t < AVOID_MS);
      if (crashed) {
        const previous = crashes[crashes.length - 1];
        crashes.push({ t: now, at: spot });
        const recent = crashes.filter((c) => now - c.t < SAFE_WINDOW_MS).length;
        if (recent >= 2) why = `${recent} crashes in ${SAFE_WINDOW_MS / 60_000} minutes`;
        else if (AppWatch.reload.crashes >= 2) why = `the app counted ${AppWatch.reload.crashes} crashes in 10 minutes`;
        else if (near(spot, previous?.at)) why = "the last crash was at the same spot";
        else if (avoid.some((a) => near(a.at, spot))) why = "this spot crashed the game before";
        safeMode = why != null;
        if (safeMode) for (const c of crashes) if (c.at && !avoid.some((a) => near(a.at, c.at))) avoid.push({ t: now, at: c.at });
        console.info(`[idle-crash] restarted after a crash${AppWatch.reload.reason ? ` (app: ${AppWatch.reload.reason}, ${AppWatch.reload.crashes} in 10 min)` : ""}; save at ${spot ? spot.join(",") : "unknown"}; ${safeMode ? `safe mode: ${why}` : `${recent} in ${SAFE_WINDOW_MS / 60_000} min, no safe mode`}`);
      }
      // Safe mode spends the streak: the next crash starts a new count instead of looping to the hub.
      write(CRASHES, safeMode ? [] : crashes);
      write(AVOID, avoid);
    } catch { /* no storage: nothing to recover */ }
    const mark = (on) => { try { if (on) localStorage.setItem(RUNNING, "1"); else localStorage.removeItem(RUNNING); } catch {} };
    mark(document.visibilityState !== "hidden");
    const forcedReload = () => { try { localStorage.setItem(FORCED, "1"); } catch {} };
    /** The worker saved: where the save puts the character now. */
    const saved = (at) => { if (Array.isArray(at) && at.length >= 2) write(SPOT, at); };
    // The app's own count starts again too.
    if (safeMode) AppWatch.send({ type: "safe-mode", why });
    return { crashed, safeMode, mark, forcedReload, saved };
  })();
  // Safe mode also draws less of the world for this run (client PerformancePolicy.ts).
  window.__IDLE_SAFE_MODE__ = Crash.safeMode;
  if (Crash.crashed) {
    const note = overlay.querySelector("#idle-boot > .note");
    note.textContent = Crash.safeMode
      ? "The game kept closing here, so you'll start at the hub. Your progress is saved."
      : "The game closed unexpectedly. Picking up where you left off.";
    note.style.display = "block";
  }
  const showTail = (text) => {
    lines.push(text.split("\n")[0].slice(0, 160));
    if (lines.length > 8) lines.shift();
    tail.textContent = lines.join("\n");
  };

  // ---- Check-in: what happened while you were away, before the world has loaded -----------
  /**
   * The moment the app opens, from the summary the game left when it was put away (Idle.plugin.js
   * checkinOf): time away, XP and levels, what was made and used, and whether the run is still going
   * or stopped (out of an input, the cap). An estimate: the world pays the exact amounts as you enter.
   * The card stays up, over the loading, until you're standing in the world.
   */
  const CHECKIN = "idle-world:checkin";
  const PENDING = "idle-world:pending-task"; // { username, task }: kept until a newer run replaces it
  const Checkin = (() => {
    const read = () => { try { return JSON.parse(localStorage.getItem(CHECKIN) || "null"); } catch { return null; } };
    const save = (checkin) => {
      try {
        if (checkin?.task) localStorage.setItem(PENDING, JSON.stringify({ username: checkin.username, task: checkin.task }));
        checkin ? localStorage.setItem(CHECKIN, JSON.stringify({ ...checkin, task: undefined })) : localStorage.removeItem(CHECKIN);
      } catch {}
    };
    /** The kept task for the worker's boot (never removed here: the game knows which it paid). */
    const pending = () => { try { return JSON.parse(localStorage.getItem(PENDING) || "null"); } catch { return null; } };
    /** In the world: the card has been seen (the next run, put away, writes a new one). */
    const seen = () => { try { localStorage.removeItem(CHECKIN); } catch {} };
    const xpForLevel = (() => {
      const table = [0, 0];
      let points = 0;
      for (let level = 1; level < 99; level += 1) {
        points += Math.floor(level + 300 * 2 ** (level / 7));
        table[level + 1] = Math.floor(points / 4);
      }
      return table;
    })();
    const levelOf = (xp) => { let level = 1; while (level < 99 && xp >= xpForLevel[level + 1]) level += 1; return level; };
    const duration = (ms) => {
      const minutes = Math.floor(ms / 60_000);
      if (minutes < 60) return `${minutes}m`;
      const h = Math.floor(minutes / 60);
      return h >= 24 && minutes % 60 === 0 ? `${h}h` : `${h}h ${minutes % 60}m`;
    };
    const number = (n) => Math.floor(n).toLocaleString("en-US");
    const escape = (text) => String(text).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
    let shown = false;

    function render(checkin) {
      if (!checkin || checkin.version !== 1 || !(checkin.logoutAt > 0)) return false;
      const away = Date.now() - checkin.logoutAt;
      if (!(away >= (checkin.minimumAwayMs ?? 60_000))) return false;
      const lasts = checkin.lastsMs ?? Infinity;
      // A turned Sun King's hourglass: hours on top of the time away, past the limit too.
      const bonus = away >= (checkin.bonusFromMs ?? 0) ? checkin.bonusMs ?? 0 : 0;
      const ran = Math.max(0, Math.min(Math.min(away, checkin.capMs ?? Infinity) + bonus, lasts));
      const hoursRan = ran / 3_600_000;
      const rows = [];
      for (const [skill, perHour] of Object.entries(checkin.xpPerHour ?? {})) {
        const gained = perHour * hoursRan;
        if (gained < 1) continue;
        const now = checkin.xpNow?.[skill] ?? 0;
        const from = levelOf(now);
        const to = levelOf(Math.min(200_000_000, now + gained));
        rows.push(`<div class="row"><span class="name">${escape(skill)}</span><span class="gain">+${number(gained)} xp</span><span class="level">${to > from ? `${from} → ${to}` : `lvl ${from}`}</span></div>`);
      }
      if (checkin.killsPerHour > 0) {
        rows.push(`<div class="row"><span class="name">Kills</span><span class="gain">+${number(checkin.killsPerHour * hoursRan)}</span><span class="level"></span></div>`);
      }
      // A boss run's kill-time medal speed (Medals.IdleWorld.js): "Vorkath at 80% idle speed (bronze)".
      if (checkin.speed) rows.push(`<div class="row"><span class="name">${escape(checkin.speed)}</span></div>`);
      // Gear switches from the inventory the fight uses (GearSwitch.IdleWorld.js): "Switch: Trident of the swamp for ...".
      for (const line of (checkin.switches ?? []).slice(0, 2)) rows.push(`<div class="row"><span class="name">${escape(line)}</span></div>`);
      // The player's dwarf multicannon at the fight (CannonAway.IdleWorld.js): "Cannon: 1,240 steel cannonballs/h, +18,400 Ranged XP/h".
      if (checkin.cannon) rows.push(`<div class="row"><span class="name">${escape(checkin.cannon)}</span></div>`);
      for (const item of checkin.items ?? []) {
        const amount = Math.abs(item.perHour) * hoursRan;
        const shownAmount = item.perHour < 0 ? Math.min(amount, item.have ?? amount) : amount;
        if (shownAmount < 1) continue;
        rows.push(item.perHour > 0
          ? `<div class="row"><span class="name">${escape(item.name)}</span><span class="gain">+${number(shownAmount)}</span><span class="level">to bank</span></div>`
          : `<div class="row"><span class="name">${escape(item.name)}</span><span class="used">−${number(shownAmount)}</span><span class="level">used</span></div>`);
      }
      const slayer = checkin.slayer;
      if (slayer?.left > 0) {
        // The Idle World chains Slayer tasks: the task running out moves on to the next one.
        const more = Math.max(0, (slayer.chain ?? 1) - 1);
        const done = checkin.killsPerHour * hoursRan >= slayer.left;
        const then = more > 0 ? `then up to ${more} more task${more === 1 ? "" : "s"}, then off task` : "then off task";
        rows.push(`<div class="row slayer"><span class="name">Slayer</span><span class="gain">${escape(slayer.task)}: ${done ? "done" : `${number(slayer.left)} left`}</span><span class="level"></span></div>`);
        if (done) rows.push(`<div class="row"><span class="name">Next</span><span class="gain">${escape(then[0].toUpperCase() + then.slice(1))}</span><span class="level"></span></div>`);
      }
      const xpPerHour = Object.values(checkin.xpPerHour ?? {}).reduce((sum, value) => sum + (Number(value) || 0), 0);
      const rate = xpPerHour >= 1 ? `<div class="rate">This activity gave <b>${number(xpPerHour)} XP</b> per hour</div>` : "";
      let state;
      if (lasts <= Math.min(away, checkin.capMs ?? Infinity) + bonus) {
        state = `<div class="state stopped">Stopped after ${duration(lasts)}: ${escape(checkin.stopReason ?? "it ran out")}</div>`;
      } else if (away >= (checkin.capMs ?? Infinity)) {
        state = `<div class="state stopped">Reached the ${duration(checkin.capMs)} limit: start it again to keep going</div>`;
      } else {
        const left = Math.min(lasts, checkin.capMs ?? Infinity) - away;
        state = `<div class="state going">Still going${Number.isFinite(left) ? ` · about ${duration(left)} left` : ""}</div>`;
      }
      const card = overlay.querySelector(".checkin");
      card.innerHTML = `<h2>Welcome back</h2><div class="away">Away ${duration(away)} · ${escape(checkin.activity ?? "training")}</div>${rate}${rows.join("") || '<div class="row"><span class="name">Nothing gained yet</span></div>'}${state}`;
      card.classList.add("on");
      return true;
    }

    /** A save from the other device replaced this one's: this device's card and kept task belong to the old save. */
    const drop = () => {
      try { localStorage.removeItem(CHECKIN); localStorage.removeItem(PENDING); } catch {}
      overlay.querySelector(".checkin").classList.remove("on");
      shown = false;
    };
    return {
      save,
      pending,
      seen,
      drop,
      /** Shows the card when there's something to show; true when it's up. */
      open() { shown = render(read()); return shown; },
      get shown() { return shown; },
    };
  })();
  Checkin.open();

  // ---- Start-up timings -------------------------------------------------------------------
  /**
   * When each start-up phase ended, in ms since the page started loading: the page, the world's
   * worker (its own marks and the server's phases, runtime/worker.js and BootTimings.ts) and the
   * client (its game states, polled), up to the first frame of the world. Logged as one line once
   * you're in the world, so the app's log (idle-log.txt) shows where a slow start went; also
   * window.__idleBootTimings for tests.
   */
  const BootLog = (() => {
    const marks = [];
    let server = null;
    let done = false;
    const mark = (name, at = performance.now()) => { if (!done) marks.push([name, Math.round(at)]); };
    const fromEpoch = (epoch) => epoch - performance.timeOrigin;
    mark("host start");
    const report = () => {
      if (done) return;
      done = true;
      const ms = (v) => `${Math.round(v)}ms`;
      const phases = server?.phases?.map((p) => `${p.name} ${ms(p.ms)}`).join(", ") ?? "";
      const plugins = server?.plugins?.slice(0, 8).map((p) => `${p.name} ${ms(p.ms)}`).join(", ") ?? "";
      window.__idleBootTimings = { marks: marks.slice(), server };
      console.info(`[boot] ${marks.map(([name, at]) => `${name} @${at}`).join(", ")}`);
      if (server) console.info(`[boot] server: ${phases}; slowest of ${server.pluginCount} plugins: ${plugins}`);
    };
    /** The client's game states up to the first frame of the world, polled while it starts. */
    const watchClient = () => {
      let state = null;
      let created = false;
      let initialised = false;
      const started = performance.now();
      const timer = setInterval(() => {
        const client = window.__osrsClient ?? window.osrsClient;
        if (window.osrsClient && !created) { created = true; mark("client created"); }
        if (window.__osrsClient && !initialised) { initialised = true; mark("client initialised"); }
        const now = client?.gameState;
        if (now !== undefined && now !== state) { state = now; mark(`client state ${now}`); }
        let ready = false;
        try { ready = now === 30 && client.renderer.mapManager.isSceneReady(client.renderer.stats.frameCount); } catch {}
        if (ready) mark("first world frame");
        if (ready || performance.now() - started > 180_000) { clearInterval(timer); report(); }
      }, 50);
    };
    return {
      mark,
      watchClient,
      /** The worker's marks (epoch ms) and the server's phases, sent with "Ready". */
      world(timings) {
        for (const [name, epoch] of timings?.marks ?? []) mark(`world: ${name}`, fromEpoch(epoch));
        server = timings?.server ?? null;
        marks.sort((a, b) => a[1] - b[1]);
      },
    };
  })();

  // ---- Game client: loads while the world starts --------------------------------------------
  /**
   * The client loads (its code, the game cache, the login screen) while the world's worker starts:
   * they don't wait on each other until the login, which the client holds until the world is up
   * (window.__idleWorldReady, OsrsClient tryAutoLogin; its socket and requests would wait in the
   * worker anyway). In safe mode (repeated crashes) the client starts only once the
   * world is up, as it always used to, so the two loading peaks of memory never stack.
   */
  let worldReady;
  window.__idleWorldReady = new Promise((resolve) => { worldReady = resolve; });
  let clientStarted = false;
  const startClient = () => {
    if (clientStarted) return;
    if (document.readyState === "loading") { document.addEventListener("DOMContentLoaded", startClient, { once: true }); return; }
    clientStarted = true;
    BootLog.mark("client started");
    BootLog.watchClient();
    for (const held of document.querySelectorAll("script[data-idle-client]")) {
      const script = document.createElement("script");
      script.src = held.dataset.idleClient;
      document.body.appendChild(script);
    }
  };

  const hideOverlay = () => {
    if (!overlay.isConnected) return;
    overlay.style.opacity = "0";
    setTimeout(() => overlay.remove(), 450);
  };
  /** With the check-in up: keep it over the client's loading until you're in the world. */
  const waitForWorld = () => {
    setProgress(1, "Entering the world");
    const started = Date.now();
    let onLogin = 0;
    const check = () => {
      const state = window.__osrsClient?.gameState;
      if (state === 30) { Checkin.seen(); return hideOverlay(); }
      // Left on the login screen (no account kept signed in): the card steps aside.
      onLogin = state === 10 ? onLogin || Date.now() : 0;
      if ((onLogin && Date.now() - onLogin > 1500) || Date.now() - started > 90_000) return hideOverlay();
      setTimeout(check, 250);
    };
    check();
  };

  // ---- Server worker --------------------------------------------------------------------
  let ready = false;
  const files = window.__IDLE_FILES__ ?? { worker: "server-worker.js", server: "server.pack", cache: "cache.pack" };
  const worker = new Worker(`${base}${files.worker}`);
  const sockets = new Map();
  const requests = new Map();
  let nextId = 1;
  worker.onmessage = (event) => {
    const m = event.data;
    switch (m.type) {
      case "status":
        if (!ready) setProgress(m.progress ?? 0, m.stage);
        if (m.ready) {
          ready = true;
          BootLog.world(m.timings);
          BootLog.mark("world ready");
          worldReady();
          // The iPhone app (ios-idle): this version of the game works (SiteUpdater keeps it).
          try { window.webkit?.messageHandlers?.idleApp?.postMessage("world-ready"); } catch {}
          startClient();
          setTimeout(() => Backup.remind(), 20_000);
          setInterval(() => Backup.remind(), 30 * 60_000);
          if (Checkin.shown) waitForWorld(); else hideOverlay();
        }
        break;
      case "log":
        if (!ready) showTail(m.text);
        if (m.level === "error") console.error("[world]", m.text); else console.log("[world]", m.text);
        break;
      case "failed":
        try { window.webkit?.messageHandlers?.idleApp?.postMessage("world-failed"); } catch {}
        err.textContent = `The world failed to start: ${m.error}`;
        err.style.display = retry.style.display = "block";
        break;
      case "exit":
        if (!ready) { err.textContent = "The world stopped while loading."; err.style.display = retry.style.display = "block"; }
        break;
      case "ws-open": sockets.get(m.id)?._open(); break;
      case "ws-data": sockets.get(m.id)?._data(m.data, m.text); break;
      case "ws-close": sockets.get(m.id)?._closed(m.code, m.reason); break;
      case "flushed": flushed.get(m.id)?.(); flushed.delete(m.id); break;
      case "saved": Crash.saved(m.at); break;
      case "host":
        if (m.action === "backup") Backup.open();
        else if (m.action === "savesync") SyncUI.open();
        else if (m.action === "logout") SyncUI.loggedOut();
        else if (m.action === "login") SyncUI.loggedIn();
        break;
      case "idle-status": Badge.show(m.safe, m.activity, m.second, m.note); break;
      case "recap-button": TripLoot.show(m.on); break;
      case "mem": MemLog.answered(m.id, m.sample); break;
      case "checkin": Checkin.save(m.checkin); break;
      case "http-response": {
        const pending = requests.get(m.id);
        requests.delete(m.id);
        pending?.(new Response(m.status === 204 || m.status === 304 ? null : m.body, { status: m.status, headers: m.headers }));
        break;
      }
    }
  };
  worker.onerror = (e) => { err.textContent = `World error: ${e.message}`; err.style.display = retry.style.display = "block"; };
  // The iPhone app hands over its copy of the save (window.__IDLE_APP_SAVE__, ios-idle/): it goes in
  // first when this storage has none. Backup is defined further down; this runs once the script has.
  const appSave = window.__IDLE_APP_SAVE__;
  delete window.__IDLE_APP_SAVE__;
  Promise.resolve()
    .then(() => (typeof appSave === "string" && appSave ? Backup.restoreIfEmpty(appSave) : false))
    .catch((e) => console.warn("[idle] app save restore failed", e))
    // Save sync (save-sync.js): the newest save comes in, and this device takes the lease, before the world loads it.
    .then(() => SyncUI.beforeBoot())
    .catch((e) => console.warn("[idle] save sync at start failed", e?.message ?? e))
    .then(() => BootLog.mark("world boot sent"))
    .then(() => worker.postMessage({ type: "boot", serverUrl: `${base}${files.server}`, cacheUrl: `${base}${files.cache}`, cacheDat2Url: DAT2, env: {}, pending: Checkin.pending(), crashed: Crash.crashed, safeMode: Crash.safeMode, testHooks: window.__IDLE_TEST_HOOKS__ === true, rangeReads: window.__IDLE_APP__ === true }))
    .then(() => { if (!Crash.safeMode) startClient(); });

  // ---- Memory log -----------------------------------------------------------------------
  /**
   * Every 10 s while in front, a small memory sample goes into a ring in localStorage: the page's
   * heap (where the browser tells it; not Safari), the world worker's heap and what the world holds
   * (map regions, NPCs, players, objects, ground items), what the client holds (map squares, NPCs,
   * players, cached definitions and models) and where the player is. localStorage outlives the page,
   * so when iOS closes it (its memory limit) or the graphics are lost and it reloads, the next start
   * writes the last samples to the log: console.info reaches the iPhone app's idle-log.txt
   * (GameViewController logScript), so the samples come with the log the player sends.
   */
  const MemLog = (() => {
    const KEY = "idle-world:memlog";
    const REASON = "idle-world:reload-reason";
    const KEEP = 30; // five minutes
    const REPORT = 8; // samples written to the log after a crash
    const EVERY_MS = 10_000;
    const mb = (bytes) => (bytes > 0 ? Math.round(bytes / 1048576) : undefined);
    let ring = [];
    try { ring = JSON.parse(localStorage.getItem(KEY) || "[]"); if (!Array.isArray(ring)) ring = []; } catch { ring = []; }
    const save = () => { try { localStorage.setItem(KEY, JSON.stringify(ring)); } catch {} };

    /** Sizes of the Map/Set fields of a few of the client's loaders: what its caches hold. */
    const cacheCount = (client) => {
      let total = 0;
      for (const name of ["modelLoader", "textureLoader", "objModelLoader", "locTypeLoader", "npcTypeLoader", "objTypeLoader", "seqTypeLoader", "seqFrameLoader", "spotAnimTypeLoader", "basTypeLoader", "idkTypeLoader"]) {
        const loader = client[name];
        if (!loader || typeof loader !== "object") continue;
        for (const key of Object.keys(loader)) {
          const value = loader[key];
          if (value instanceof Map || value instanceof Set) total += value.size;
        }
      }
      return total;
    };
    const clientSample = () => {
      const client = window.__osrsClient;
      if (!client) return undefined;
      const out = { state: client.gameState };
      try {
        const maps = client.renderer?.mapManager;
        if (maps?.mapSquares) { out.maps = maps.mapSquares.size; out.visible = maps.visibleMapCount; }
        out.npcs = client.npcEcs?.getActiveCount?.();
        out.players = client.playerEcs?.size?.();
        out.cached = cacheCount(client);
      } catch {}
      return out;
    };
    let askId = 0;
    const asked = new Map();
    /** The worker's part, or nothing after a second (a busy or stuck world still gets the page's part). */
    const askWorker = () => new Promise((resolve) => {
      const id = ++askId;
      asked.set(id, resolve);
      try { worker.postMessage({ type: "mem", id }); } catch { asked.delete(id); return resolve(undefined); }
      setTimeout(() => { if (asked.delete(id)) resolve(undefined); }, 1000);
    });
    const answered = (id, sample) => { const resolve = asked.get(id); asked.delete(id); resolve?.(sample); };

    const record = async () => {
      const memory = performance.memory;
      const sample = { t: Date.now(), page: mb(memory?.usedJSHeapSize), pageTotal: mb(memory?.totalJSHeapSize) };
      sample.world = await askWorker();
      sample.client = clientSample();
      ring.push(sample);
      if (ring.length > KEEP) ring.splice(0, ring.length - KEEP);
      save();
      return sample;
    };

    const clock = (t) => new Date(t).toTimeString().slice(0, 8);
    const part = (label, value) => (value == null ? "" : ` ${label} ${value}`);
    /** One log line per sample, e.g. "18:42:10 page 312/350 MB | world heap 210 MB regions 24 ...". */
    const line = (s) => {
      const w = s.world ?? {};
      const c = s.client ?? {};
      const page = s.page != null ? `page ${s.page}/${s.pageTotal ?? "?"} MB` : "page heap n/a";
      const world = s.world
        ? `world${part("heap", w.heap != null ? `${w.heap} MB` : null)}${part("regions", w.regions)}${part("npcs", w.npcs)}${w.activeNpcs != null ? ` (${w.activeNpcs} active)` : ""}${part("players", w.players)}${part("objects", w.objects)}${part("items", w.items)}${part("files", w.files)}`
        : "world no answer";
      const client = s.client
        ? `client${part("state", c.state)}${part("maps", c.maps != null ? `${c.maps}${c.visible != null ? `/${c.visible} shown` : ""}` : null)}${part("npcs", c.npcs)}${part("players", c.players)}${part("cached", c.cached)}`
        : "client not started";
      const where = w.at ? ` | at ${w.at.join(",")}${w.area ? ` ${w.area}` : ""}` : "";
      return `${clock(s.t)} ${page} | ${world} | ${client}${where}`;
    };

    /** At start after a crash or a graphics reload: the last samples before it, into the log. */
    const reportIfCrashed = () => {
      let reason = null;
      try { reason = localStorage.getItem(REASON); localStorage.removeItem(REASON); } catch {}
      // A graphics reload goes through pagehide, which clears the running mark: its stored reason counts too.
      if (!Crash.crashed && !reason) return;
      const last = ring.slice(-REPORT);
      const why = reason ?? "the page ended without closing (iOS memory limit, or the app was stopped)";
      console.info(`[idle-mem] restarted after: ${why}. ${last.length ? `Memory in the last ${Math.round((Date.now() - last[0].t) / 1000)} s before it (newest last):` : "No memory samples were kept."}`);
      for (const s of last) console.info(`[idle-mem] ${line(s)}`);
      // Written to the log: the next crash reports its own samples.
      ring = [];
      save();
    };

    const start = () => {
      setInterval(() => { if (document.visibilityState !== "hidden") record().catch(() => {}); }, EVERY_MS);
    };
    /** Before the page reloads itself (lost graphics): why, and a sample from right then. */
    const beforeReload = (why) => {
      try { localStorage.setItem(REASON, why); } catch {}
      return record().catch(() => {});
    };
    return { reportIfCrashed, start, record, answered, beforeReload, line, samples: () => ring.slice() };
  })();
  MemLog.reportIfCrashed();
  MemLog.start();

  // ---- WebSocket for idle.world ---------------------------------------------------------
  const NativeWebSocket = window.WebSocket;
  class WorldSocket extends EventTarget {
    constructor(url) {
      super();
      this.url = String(url);
      this.readyState = 0;
      this.binaryType = "blob";
      this.bufferedAmount = 0;
      this.protocol = "";
      this.extensions = "";
      this.onopen = this.onmessage = this.onclose = this.onerror = null;
      this.id = nextId++;
      sockets.set(this.id, this);
      worker.postMessage({ type: "ws-open", id: this.id, url: this.url, port: Number(new URL(this.url).port) || 43594 });
    }
    _emit(type, init) {
      const event = type === "message" ? new MessageEvent("message", init) : type === "close" ? new CloseEvent("close", init) : new Event(type);
      this[`on${type}`]?.(event);
      this.dispatchEvent(event);
    }
    _open() { this.readyState = 1; this._emit("open"); }
    _data(buffer, text) {
      if (this.readyState !== 1) return;
      const data = text ? new TextDecoder().decode(buffer) : this.binaryType === "arraybuffer" ? buffer : new Blob([buffer]);
      this._emit("message", { data });
    }
    _closed(code, reason) {
      if (this.readyState === 3) return;
      const wasOpen = this.readyState === 1;
      this.readyState = 3;
      sockets.delete(this.id);
      if (!wasOpen) this._emit("error");
      this._emit("close", { code: code ?? 1006, reason: reason ?? "", wasClean: code === 1000 });
    }
    send(data) {
      if (this.readyState !== 1) throw new DOMException("WebSocket is not open", "InvalidStateError");
      if (typeof data === "string") { worker.postMessage({ type: "ws-data", id: this.id, data, text: true }); return; }
      const bytes = data instanceof ArrayBuffer ? new Uint8Array(data.slice(0)) : new Uint8Array(data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength));
      worker.postMessage({ type: "ws-data", id: this.id, data: bytes.buffer }, [bytes.buffer]);
    }
    close(code = 1000, reason = "") {
      if (this.readyState >= 2) return;
      worker.postMessage({ type: "ws-close", id: this.id, code, reason });
      this.readyState = 2;
      setTimeout(() => this._closed(code, reason), 0);
    }
  }
  Object.assign(WorldSocket, { CONNECTING: 0, OPEN: 1, CLOSING: 2, CLOSED: 3 });
  const isWorld = (url) => { try { return new URL(String(url), location.href).hostname === HOST; } catch { return false; } };
  window.WebSocket = new Proxy(NativeWebSocket, {
    construct(target, args) { return isWorld(args[0]) ? new WorldSocket(args[0]) : new target(...args); },
  });

  // ---- fetch for idle.world -------------------------------------------------------------
  const nativeFetch = window.fetch.bind(window);
  window.fetch = async (input, init = {}) => {
    const url = typeof input === "string" || input instanceof URL ? String(input) : input.url;
    if (!isWorld(url)) return nativeFetch(input, init);
    const u = new URL(url, location.href);
    const method = init.method ?? (input instanceof Request ? input.method : "GET");
    const headers = Object.fromEntries(new Headers(init.headers ?? (input instanceof Request ? input.headers : undefined)));
    const body = init.body != null ? await new Response(init.body).arrayBuffer() : undefined;
    const id = nextId++;
    return new Promise((resolve) => {
      requests.set(id, resolve);
      worker.postMessage({ type: "http", id, method, url: u.pathname + u.search, headers, body, port: Number(u.port) || 43594 });
    });
  };

  // ---- Save when the app goes to the background ------------------------------------------
  let flushId = 0;
  const flushed = new Map();
  let worldStopped = false; // save sync gave the character to the other device (SyncUI pause)
  const flush = (suspend = false) => {
    if (worldStopped) return Promise.resolve();
    const id = ++flushId;
    worker.postMessage({ type: "flush", id, suspend });
    return new Promise((resolve) => { flushed.set(id, resolve); setTimeout(resolve, 5000); });
  };
  // With save sync on, going away also uploads the save, and coming back pays the time away only
  // while this device still holds the lease (SyncUI below): never when the other device took over.
  const goingAway = () => { Crash.mark(false); if (SyncUI.active()) SyncUI.hidden(); else flush(true); };
  const resume = () => SyncUI.visible().then((ok) => { if (ok) worker.postMessage({ type: "resume" }); });
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "hidden") goingAway();
    else if (!SyncUI.paused) { Crash.mark(true); resume(); }
  });
  window.addEventListener("pagehide", goingAway);
  // Every 10 s (a save is ~40 KB), and the world also saves right after a teleport: a crash loses
  // seconds, not the trip you just took (IdleWorld.plugin.js).
  setInterval(() => { if (!SyncUI.paused) flush(false); }, 10_000);

  // ---- Lost graphics ---------------------------------------------------------------------
  /**
   * iOS can take the game's WebGL picture away when the phone is short on graphics memory. The
   * game keeps running, but the screen stays black and never comes back by itself. Save and load
   * the page again: it counts as a crash, so the run carries on where it was, and a second one
   * within a few minutes starts in safe mode, which draws less of the world.
   */
  (() => {
    const contexts = [];
    const getContext = HTMLCanvasElement.prototype.getContext;
    HTMLCanvasElement.prototype.getContext = function (kind, ...rest) {
      const ctx = getContext.call(this, kind, ...rest);
      if (ctx && /webgl/.test(String(kind)) && !contexts.includes(ctx)) contexts.push(ctx);
      return ctx;
    };
    let reloading = false;
    const recover = (why) => {
      if (reloading || document.visibilityState === "hidden") return;
      reloading = true;
      console.log(`[world] graphics lost (${why}); saving and reloading`);
      // Counts as a crash on the next start (safe mode after two), whatever pagehide clears.
      Crash.forcedReload();
      MemLog.beforeReload(`graphics lost (${why})`).then(() => flush(false)).then(() => location.reload());
    };
    document.addEventListener("webglcontextlost", (e) => {
      if (!(e.target instanceof HTMLCanvasElement)) return;
      // Hidden pages may lose it on purpose and get it back: check again once shown.
      setTimeout(() => contexts.some((gl) => gl.isContextLost()) && recover("context lost"), 1500);
    }, true);
    // The event doesn't always fire when iOS ends the graphics process: look every few seconds.
    setInterval(() => { if (contexts.some((gl) => { try { return gl.isContextLost(); } catch { return false; } })) recover("context gone"); }, 3000);
    document.addEventListener("visibilitychange", () => {
      if (document.visibilityState === "visible") setTimeout(() => contexts.some((gl) => gl.isContextLost()) && recover("lost while away"), 2000);
    });
  })();

  // ---- "Safe to leave" badge -------------------------------------------------------------
  /**
   * A small pill at the top of the screen while what you're doing keeps going away from the app:
   * closing it, switching apps or logging out all keep it running (Idle.plugin.js decides).
   * It never takes clicks; tapping through it reaches the game.
   */
  const Badge = (() => {
    const style = document.createElement("style");
    style.textContent = `
      #idle-badge{position:fixed;left:50%;top:calc(env(safe-area-inset-top, 0px) + 6px);transform:translate(-50%,-6px);z-index:9000;
        display:flex;align-items:center;gap:7px;max-width:min(92vw,360px);padding:5px 11px 5px 9px;
        background:rgba(31,42,26,.92);border:1px solid #3f6d35;outline:2px solid rgba(13,11,8,.85);color:#dfffd6;
        font:700 12px/1.25 ${FONT};white-space:nowrap;overflow:hidden;text-overflow:ellipsis;
        pointer-events:none;opacity:0;transition:opacity .35s,transform .35s;box-shadow:0 2px 8px rgba(0,0,0,.35)}
      #idle-badge.on{opacity:1;transform:translate(-50%,0)}
      #idle-badge .dot{flex:none;width:8px;height:8px;border-radius:50%;background:#58d158;box-shadow:0 0 0 0 rgba(95,211,95,.7);animation:idle-pulse 2.4s infinite}
      #idle-badge .what{font-weight:400;color:#e8dfc8;overflow:hidden;text-overflow:ellipsis}
      #idle-badge .lines{display:flex;flex-direction:column;min-width:0}
      #idle-badge .main{display:flex;gap:4px;min-width:0}
      #idle-badge .second{display:none;font-weight:400;font-size:11px;color:#b0a68e;overflow:hidden;text-overflow:ellipsis}
      #idle-badge.two .second{display:block}
      #idle-badge.note{background:rgba(51,42,25,.94);border-color:#c4902c;color:#ffe45c}
      #idle-badge.note .dot{background:#c4902c;animation:none}
      @keyframes idle-pulse{0%{box-shadow:0 0 0 0 rgba(95,211,95,.6)}70%{box-shadow:0 0 0 7px rgba(95,211,95,0)}100%{box-shadow:0 0 0 0 rgba(95,211,95,0)}}
      @media (max-width: 520px){#idle-badge{top:calc(env(safe-area-inset-top, 0px) + 2px);font-size:11px;padding:4px 10px 4px 7px}}
      @media (prefers-reduced-motion: reduce){#idle-badge,#idle-badge .dot{transition:none;animation:none}}`;
    document.head.appendChild(style);
    const el = document.createElement("div");
    el.id = "idle-badge";
    el.setAttribute("role", "status");
    el.innerHTML = '<span class="dot"></span><span class="lines"><span class="main"><span>Safe to leave</span><span class="what"></span></span><span class="second"></span></span>';
    const mountBadge = () => document.body ? document.body.appendChild(el) : requestAnimationFrame(mountBadge);
    mountBadge();
    const label = el.querySelector(".main span");
    const what = el.querySelector(".what");
    const second = el.querySelector(".second");
    return {
      // `secondLine`: Second Self's line under it ("Second Self · Lobsters · 74/h · bait for 6 h").
      // `note`: not safe, and why ("Crafting runes doesn't continue while you're away").
      show(safe, activity, secondLine = null, note = null) {
        if (safe) {
          label.textContent = "Safe to leave";
          what.textContent = activity ? `· keeps ${activity}` : "";
          second.textContent = secondLine || "";
        } else if (note) {
          label.textContent = note;
          what.textContent = "";
          second.textContent = "";
        }
        el.classList.toggle("two", !!(safe && secondLine));
        el.classList.toggle("note", !safe && !!note);
        el.classList.toggle("on", !!safe || !!note);
      },
    };
  })();

  /**
   * "Trip loot", under the badge for a few minutes after Welcome back: opens it again (Idle.plugin.js
   * decides when; gone while a window is open).
   */
  const TripLoot = (() => {
    const style = document.createElement("style");
    style.textContent = `
      #trip-loot{position:fixed;left:50%;top:calc(env(safe-area-inset-top, 0px) + 44px);transform:translateX(-50%);z-index:9000;display:none;
        padding:9px 16px;background:rgba(51,42,25,.94);border:1px solid #c4902c;outline:2px solid rgba(13,11,8,.85);color:#ffe45c;
        font:700 13px/1.25 ${FONT};white-space:nowrap;cursor:pointer;touch-action:manipulation;-webkit-tap-highlight-color:transparent;box-shadow:0 2px 8px rgba(0,0,0,.35)}
      #trip-loot.on{display:block}`;
    document.head.appendChild(style);
    const el = document.createElement("button");
    el.id = "trip-loot";
    el.type = "button";
    el.textContent = "Trip loot";
    // The game listens for touches on the page: this one is the button's.
    for (const name of ["pointerdown", "mousedown", "touchstart", "pointerup", "mouseup", "touchend"]) el.addEventListener(name, (event) => event.stopPropagation());
    el.addEventListener("click", (event) => { event.stopPropagation(); show(false); worker.postMessage({ type: "recap" }); });
    const show = (on) => el.classList.toggle("on", !!on);
    const mount = () => document.body ? document.body.appendChild(el) : requestAnimationFrame(mount);
    mount();
    return { show };
  })();

  // ---- Keeping the save ------------------------------------------------------------------
  // Ask the browser not to clear this site's storage when space runs low.
  navigator.storage?.persist?.().then((granted) => console.log(`[idle] persistent storage: ${granted}`)).catch(() => {});

  /**
   * Backup files: every saved file (all characters, world edits) from IndexedDB in one JSON file the
   * player keeps in Files / iCloud Drive, and restored from it. Opened from the hub menu's
   * "Back up save" (or ::backup), and offered when the last backup is a few days old.
   */
  const Backup = (() => {
    const DB = "osrs-idle-world";
    const LAST = "idle-world:last-backup";
    const SNOOZE = "idle-world:backup-snoozed";
    const FORMAT = "idle-world-save";
    const REMIND_DAYS = 3;
    const idb = () => new Promise((resolve, reject) => {
      const request = indexedDB.open(DB, 1);
      request.onupgradeneeded = () => request.result.createObjectStore("files");
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    const done = (tx) => new Promise((resolve, reject) => { tx.oncomplete = resolve; tx.onerror = () => reject(tx.error); tx.onabort = () => reject(tx.error); });
    const toBase64 = (buffer) => {
      const bytes = new Uint8Array(buffer);
      let out = "";
      for (let i = 0; i < bytes.length; i += 0x8000) out += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
      return btoa(out);
    };
    const fromBase64 = (text) => Uint8Array.from(atob(text), (c) => c.charCodeAt(0)).buffer;
    const readAll = async () => {
      const db = await idb();
      const entries = [];
      await new Promise((resolve, reject) => {
        const request = db.transaction("files").objectStore("files").openCursor();
        request.onsuccess = () => {
          const cursor = request.result;
          if (!cursor) return resolve();
          const v = cursor.value;
          entries.push(v?.dir ? { path: cursor.key, dir: true } : { path: cursor.key, mtimeMs: v?.mtimeMs, data: toBase64(v.data) });
          cursor.continue();
        };
        request.onerror = () => reject(request.error);
      });
      db.close();
      return entries;
    };
    const days = (ms) => Math.floor((Date.now() - ms) / 86_400_000);
    const lastBackup = () => { try { return Number(localStorage.getItem(LAST)) || 0; } catch { return 0; } };
    const characters = (entries) => entries.filter((e) => !e.dir && /\/saves\//.test(e.path)).length;

    const box = document.createElement("div");
    box.id = "idle-backup";
    box.innerHTML = `
      <style>
        #idle-backup{position:fixed;inset:0;z-index:2147483646;background:rgba(0,0,0,.65);display:none;align-items:center;justify-content:center;box-sizing:border-box;padding:calc(env(safe-area-inset-top, 0px) + 12px) 12px calc(env(safe-area-inset-bottom, 0px) + 12px)}
${lookOf("#idle-backup .panel")}
        #idle-backup .status{margin:0 0 8px;padding:8px 10px;background:#1e1a15;border:1px solid #4a4235;text-align:center}
      </style>
      <div class="panel">
        <h2>Back up save</h2>
        <p class="status"></p>
        <p class="muted">Your save lives in this browser. A backup file keeps it safe if the browser clears its data. Put it in Files or iCloud Drive.</p>
        <button type="button" class="primary save">Save backup file</button>
        <button type="button" class="restore">Restore from a backup file</button>
        <button type="button" class="sync">Save sync (iPhone and browser)</button>
        <button type="button" class="close">Close</button>
        <p class="msg"></p>
        <input type="file" accept=".json,application/json" style="display:none">
      </div>`;
    const mountBox = () => document.body ? document.body.appendChild(box) : requestAnimationFrame(mountBox);
    mountBox();
    const $ = (sel) => box.querySelector(sel);
    const say = (text, bad = false) => { $(".msg").textContent = text; $(".msg").className = bad ? "msg bad" : "msg"; };
    const refresh = () => {
      const last = lastBackup();
      $(".status").textContent = last ? `Last backup: ${days(last) === 0 ? "today" : `${days(last)} day${days(last) === 1 ? "" : "s"} ago`}.` : "You have not made a backup yet.";
    };
    const open = () => { refresh(); say(""); box.style.display = "flex"; };
    const close = () => { box.style.display = "none"; };
    $(".close").onclick = close;
    $(".sync").onclick = () => { close(); SyncUI.open(); };
    box.addEventListener("click", (e) => { if (e.target === box) close(); });

    $(".save").onclick = async () => {
      try {
        say("Saving...");
        await flush(false);
        const entries = await readAll();
        if (!characters(entries)) { say("There is nothing saved yet to back up.", true); return; }
        const stamp = new Date().toISOString().slice(0, 16).replace(/[:T]/g, "-");
        const json = JSON.stringify({ format: FORMAT, version: 1, savedAt: new Date().toISOString(), files: entries });
        const file = new File([json], `idle-world-backup-${stamp}.json`, { type: "application/json" });
        let saved = false;
        if (navigator.canShare?.({ files: [file] })) {
          try { await navigator.share({ files: [file], title: "Idle World backup" }); saved = true; }
          catch (e) { if (e?.name === "AbortError") { say("Backup not saved.", true); return; } }
        }
        if (!saved) {
          const url = URL.createObjectURL(file);
          const a = Object.assign(document.createElement("a"), { href: url, download: file.name });
          document.body.appendChild(a); a.click(); a.remove();
          setTimeout(() => URL.revokeObjectURL(url), 60_000);
        }
        try { localStorage.setItem(LAST, String(Date.now())); localStorage.removeItem(SNOOZE); } catch {}
        refresh();
        say(`Backup made (${(json.length / 1024).toFixed(0)} KB). Keep the file somewhere safe.`);
      } catch (e) {
        say(`Backup failed: ${e?.message ?? e}`, true);
      }
    };

    $(".restore").onclick = () => $("input").click();
    $("input").onchange = async () => {
      const chosen = $("input").files?.[0];
      $("input").value = "";
      if (!chosen) return;
      try {
        const backup = JSON.parse(await chosen.text());
        if (backup?.format !== FORMAT || !Array.isArray(backup.files)) throw new Error("this is not an Idle World backup file");
        const when = backup.savedAt ? new Date(backup.savedAt).toLocaleString() : "an unknown date";
        if (!confirm(`Restore the backup from ${when}? Your current progress in this browser is replaced by it.`)) return;
        say("Restoring...");
        worker.terminate(); // nothing may save over the restored files
        const db = await idb();
        const tx = db.transaction("files", "readwrite");
        const store = tx.objectStore("files");
        store.clear();
        for (const e of backup.files) store.put(e.dir ? { dir: true } : { data: fromBase64(e.data), mtimeMs: e.mtimeMs ?? Date.now() }, e.path);
        await done(tx);
        db.close();
        try { localStorage.setItem(LAST, String(Date.parse(backup.savedAt) || Date.now())); } catch {}
        say("Restored. Restarting...");
        setTimeout(() => location.reload(), 600);
      } catch (e) {
        say(`Restore failed: ${e?.message ?? e}`, true);
      }
    };

    /** A few days without a backup (and something to lose): offer one, at most once a day. */
    const remind = async () => {
      try {
        const last = lastBackup();
        const snoozed = Number(localStorage.getItem(SNOOZE)) || 0;
        if ((last && days(last) < REMIND_DAYS) || days(snoozed) < 1) return;
        const entries = await readAll();
        if (!characters(entries)) return;
        if (!last) {
          // First backup: only once there has been a while of play to protect.
          const first = Number(localStorage.getItem("idle-world:first-seen")) || Date.now();
          localStorage.setItem("idle-world:first-seen", String(first));
          if (Date.now() - first < 30 * 60_000) return;
        }
        localStorage.setItem(SNOOZE, String(Date.now()));
        open();
      } catch {}
    };
    /** The whole save as a backup file's text (null with nothing saved): the iPhone app keeps it in Documents. */
    const exportJson = async () => {
      const entries = await readAll();
      if (!characters(entries)) return null;
      return JSON.stringify({ format: FORMAT, version: 1, savedAt: new Date().toISOString(), files: entries });
    };
    /**
     * Before the world boots: a backup's files go in when this browser storage holds no save (the
     * app reinstalled, or its web storage cleared), so the app's own copy brings the game back.
     */
    const restoreIfEmpty = async (json) => {
      if (characters(await readAll())) return false;
      const backup = JSON.parse(json);
      if (backup?.format !== FORMAT || !Array.isArray(backup.files)) return false;
      const db = await idb();
      const tx = db.transaction("files", "readwrite");
      const store = tx.objectStore("files");
      for (const e of backup.files) store.put(e.dir ? { dir: true } : { data: fromBase64(e.data), mtimeMs: e.mtimeMs ?? Date.now() }, e.path);
      await done(tx);
      db.close();
      console.log(`[idle] restored ${characters(backup.files)} save file(s) from the app's copy`);
      return true;
    };
    // The app keeps its own copy of the save (Documents), so no reminders there.
    return { open, remind: window.__IDLE_APP__ ? async () => {} : remind, exportJson, restoreIfEmpty };
  })();

  // ---- Save sync -------------------------------------------------------------------------
  /**
   * One character on the iPhone app and the browser, through the player's private GitHub repo
   * (save-sync.js has the rules). This part is the page's: the access key kept in this page's
   * localStorage (never in the saves, so never in a backup file or the app's copy, and never
   * logged), the saves read and written in IndexedDB while the world isn't running, the start-up
   * step (pull, handover wait, "which save do you keep?"), the "not synced" pill, the Save sync
   * window, and the pause when the other device takes over: the world stops here, and "Play here"
   * starts this page again, which pulls the other device's save.
   */
  const SyncUI = (() => {
    const Lib = window.IdleSaveSync;
    if (!Lib) {
      const off = async () => {};
      return { active: () => false, paused: false, beforeBoot: off, hidden: off, visible: async () => true, loggedOut: off, loggedIn: off, open: () => {} };
    }
    const DB = "osrs-idle-world";
    const DIR = "/srv/data/saves/characters/";
    const idb = () => new Promise((resolve, reject) => {
      const request = indexedDB.open(DB, 1);
      request.onupgradeneeded = () => request.result.createObjectStore("files");
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    const done = (tx) => new Promise((resolve, reject) => { tx.oncomplete = resolve; tx.onerror = () => reject(tx.error); tx.onabort = () => reject(tx.error); });
    let booted = false; // the world has read the saves: from here on only it writes them
    const local = {
      async characters() {
        const db = await idb();
        const out = [];
        await new Promise((resolve, reject) => {
          const request = db.transaction("files").objectStore("files").openCursor();
          request.onsuccess = () => {
            const cursor = request.result;
            if (!cursor) return resolve();
            const key = String(cursor.key);
            const name = key.startsWith(DIR) ? key.slice(DIR.length) : "";
            if (name.endsWith(".json") && !name.includes("/") && !cursor.value?.dir) out.push({ key: name.slice(0, -5), mtimeMs: cursor.value?.mtimeMs ?? 0 });
            cursor.continue();
          };
          request.onerror = () => reject(request.error);
        });
        db.close();
        return out;
      },
      async read(key) {
        const db = await idb();
        const value = await new Promise((resolve, reject) => {
          const request = db.transaction("files").objectStore("files").get(`${DIR}${key}.json`);
          request.onsuccess = () => resolve(request.result);
          request.onerror = () => reject(request.error);
        });
        db.close();
        if (!value?.data) return null;
        return { text: new TextDecoder().decode(value.data), mtimeMs: value.mtimeMs ?? null };
      },
      async write(key, text) {
        if (booted) throw new Error("the world is already running");
        const db = await idb();
        const tx = db.transaction("files", "readwrite");
        const store = tx.objectStore("files");
        // The folders too, as the world's file system stores them (runtime/vfs.js).
        for (const dir of ["/srv/data/saves", "/srv/data/saves/characters"]) store.put({ dir: true }, dir);
        store.put({ data: new TextEncoder().encode(text).buffer, mtimeMs: Date.now() }, `${DIR}${key}.json`);
        await done(tx);
        db.close();
      },
    };
    const storage = {
      get: (key) => { const text = localStorage.getItem(key); return text == null ? null : JSON.parse(text); },
      set: (key, value) => localStorage.setItem(key, JSON.stringify(value)),
      remove: (key) => localStorage.removeItem(key),
    };
    let paused = false;

    // The "not synced" pill: only while sync is on and something is wrong. Tapping it opens the window.
    const pill = document.createElement("button");
    pill.type = "button";
    pill.id = "idle-sync-pill";
    pill.textContent = "Not synced";
    const pillStyle = document.createElement("style");
    pillStyle.textContent = `
      #idle-sync-pill{position:fixed;left:calc(env(safe-area-inset-left, 0px) + 6px);top:calc(env(safe-area-inset-top, 0px) + 6px);z-index:9001;display:none;
        padding:6px 10px;background:rgba(51,42,25,.94);border:1px solid #c4902c;border-radius:0;color:#ffe45c;
        font:700 11px/1.25 ${FONT};cursor:pointer}
      #idle-sync-pill.on{display:block}
      #idle-sync-stop{position:fixed;inset:0;z-index:2147483645;background:rgba(0,0,0,.88);display:none;align-items:center;justify-content:center;padding:16px}
      #idle-sync-stop.on{display:flex}
${lookOf("#idle-sync-stop .panel")}${lookOf("#idle-sync .panel")}
      #idle-sync-stop .panel{text-align:center}
      #idle-sync{position:fixed;inset:0;z-index:2147483646;background:rgba(0,0,0,.65);display:none;align-items:center;justify-content:center;box-sizing:border-box;padding:calc(env(safe-area-inset-top, 0px) + 12px) 12px calc(env(safe-area-inset-bottom, 0px) + 12px)}
      #idle-sync.on{display:flex}
      #idle-sync label{display:block;margin-top:10px;color:#ffd98a}
      #idle-sync input{display:block;width:100%;min-height:40px;box-sizing:border-box;margin-top:4px;padding:8px 10px;background:#0f0d0a;color:#fff;border:1px solid #5b5141;border-radius:0;font:16px ui-monospace,monospace}
      #idle-sync .line{margin:0 0 8px;padding:8px 10px;background:#1f2a1a;border:1px solid #3f6d35;color:#dfffd6;text-align:center}
      #idle-sync .line.bad{background:#332a19;border-color:#c4902c;color:#ffe45c}
      #idle-sync .warn{color:#ffe45c;font-size:12px}
      #idle-sync details{margin:10px 0 2px}
      #idle-sync summary{color:#ffd98a;cursor:pointer;padding:6px 0}`;
    document.head.appendChild(pillStyle);

    const stop = document.createElement("div");
    stop.id = "idle-sync-stop";
    stop.innerHTML = `<div class="panel"><h2></h2><p class="muted"></p><button type="button" class="primary">Play here</button></div>`;
    stop.querySelector("button").onclick = () => { stop.querySelector("button").disabled = true; location.reload(); };

    const box = document.createElement("div");
    box.id = "idle-sync";
    box.innerHTML = `
      <div class="panel">
        <h2>Save sync</h2>
        <p class="line"></p>
        <p class="muted">One character on your iPhone and in the browser, kept in your own private GitHub repo. One device plays at a time.</p>
        <p class="warn"></p>
        <label>Repo (owner/name)<input class="repo" autocomplete="off" autocapitalize="off" spellcheck="false"></label>
        <label>Access key<input class="key" type="password" autocomplete="off" autocapitalize="off" spellcheck="false" placeholder="github_pat_..."></label>
        <details><summary>How do I get a key?</summary><p class="muted">On GitHub: Settings, Developer settings, Personal access tokens. Make a fine-grained key for that repo only, with Contents: Read and write.</p></details>
        <p class="muted">The key stays on this device: not in your save, not in backups.</p>
        <button type="button" class="primary test">Save and test</button>
        <button type="button" class="now">Sync now</button>
        <button type="button" class="choose">Choose which save to keep (restarts)</button>
        <button type="button" class="off">Turn off on this device</button>
        <button type="button" class="close">Close</button>
        <p class="msg"></p>
      </div>`;
    const mount = () => {
      if (!document.body) return requestAnimationFrame(mount);
      document.body.appendChild(pill);
      document.body.appendChild(stop);
      document.body.appendChild(box);
    };
    mount();
    const $ = (sel) => box.querySelector(sel);
    const say = (text, bad = false) => { $(".msg").textContent = text; $(".msg").className = bad ? "msg bad" : "msg"; };

    const show = (status) => {
      pill.classList.toggle("on", !!status?.on && !status.ok && !paused);
      if (!box.classList.contains("on")) return;
      $(".line").textContent = status.line;
      $(".line").className = status.ok ? "line" : "line bad";
      $(".warn").textContent = status.warning ?? "";
      $(".now").style.display = status.on && !paused ? "block" : "none";
      $(".off").style.display = status.on ? "block" : "none";
      $(".choose").style.display = status.kind === "conflict" ? "block" : "none";
    };

    /** What the other device calls this one ("You're playing on Windows PC now"). */
    const deviceName = () => {
      const agent = navigator.userAgent;
      if (window.__IDLE_APP__ || /iPhone|iPod/.test(agent)) return "iPhone";
      // An iPad says it's a Mac, but with a touch screen.
      if (/iPad/.test(agent) || (/Macintosh/.test(agent) && navigator.maxTouchPoints > 1)) return "iPad";
      if (/Android/.test(agent)) return "Android";
      if (/Windows/.test(agent)) return "Windows PC";
      if (/Macintosh/.test(agent)) return "Mac";
      return /Linux/.test(agent) ? "Linux PC" : "Browser";
    };

    const sync = Lib.createSaveSync({
      storage,
      local,
      fetch: (...args) => nativeFetch(...args),
      device: { label: deviceName() },
      flush: (suspend) => (ready && !paused ? flush(suspend) : Promise.resolve()),
      imported: () => Checkin.drop(),
      onStatus: show,
      async pause({ device, handedOver }) {
        paused = true;
        worldStopped = true;
        Crash.mark(false);
        // The world stops here: nothing more is saved, and its time away is never paid on this device.
        try { worker.terminate(); } catch {}
        pill.classList.remove("on");
        box.classList.remove("on");
        stop.querySelector("h2").textContent = `You're playing on ${device} now`;
        stop.querySelector(".muted").textContent = handedOver
          ? "Your progress here went to it first. Play here to bring the character back."
          : "The game stopped here so the two don't play the same character at once. Play here to bring the character back.";
        stop.classList.add("on");
        console.info(`[idle-sync] paused: playing on ${device} now`);
      },
    });

    // ---- Start-up: before the world loads the character ----
    const card = overlay.querySelector(".sync");
    const ask = (html, buttons) => new Promise((resolve) => {
      card.innerHTML = html;
      for (const [label, value, primary] of buttons) {
        const button = document.createElement("button");
        button.type = "button";
        button.textContent = label;
        if (primary) button.className = "primary";
        button.onclick = () => resolve(value);
        card.appendChild(button);
      }
      card.classList.add("on");
    });
    const escape = (text) => String(text ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
    const when = (t) => (t ? new Date(t).toLocaleString([], { dateStyle: "medium", timeStyle: "short" }) : "unknown time");
    /**
     * A device with no character yet: start a new one, or get the one played elsewhere. Only the
     * repo and key are asked: the save comes in and the device stays signed in to it, so the game
     * opens straight on that character. "new" | "got" | "none" (this device has a character).
     */
    async function firstScreen() {
      if (new URLSearchParams(location.search).get("username")) return "none"; // signing in by link
      if ((await local.characters()).length) return "none";
      let saves = null;
      if (sync.configured()) {
        // Connected before, closed before a save was picked.
        if (sync.character()) return "none";
        try { saves = await sync.saves(); } catch { return "none"; }
        if (!saves.length) return "none";
      }
      label.textContent = "Waiting for you";
      for (;;) {
        if (!saves) {
          const first = await ask("<h2>Welcome</h2><p>Do you already play on another device?</p>", [["Get my save", "get", true], ["Start a new character", "new"]]);
          if (first === "new") { card.classList.remove("on"); return "new"; }
          saves = await askKey();
          if (!saves) continue;
        }
        let key = saves[0].key;
        if (saves.length > 1) {
          key = await ask("<h2>Which character?</h2>", [
            ...saves.map((s, i) => [`${s.username}: total level ${s.totalLevel}, saved ${when(s.savedAt)}`, s.key, i === 0]),
            ["Back", ""],
          ]);
          if (!key) { sync.forget(); saves = null; continue; }
        }
        if (await bringIn(saves.find((s) => s.key === key))) return "got";
      }
    }
    /** The repo and key, until they work: the characters found, or null (Back). */
    function askKey() {
      return new Promise((resolve) => {
        card.innerHTML = `
          <h2>Get my save</h2>
          <form>
            <label>Repo (owner/name)<input class="repo" autocomplete="off" autocapitalize="off" autocorrect="off" spellcheck="false"></label>
            <label>Access key<input class="key" type="password" autocomplete="off" autocapitalize="off" autocorrect="off" spellcheck="false" placeholder="github_pat_..."></label>
            <p class="muted">The same repo and key as in Save sync on your other device. The key stays on this device.</p>
            <p class="msg"></p>
            <button type="submit" class="primary">Get my save</button>
            <button type="button" class="back">Back</button>
          </form>`;
        card.classList.add("on");
        const field = (sel) => card.querySelector(sel);
        const tell = (text, bad) => { field(".msg").textContent = text; field(".msg").className = bad ? "msg bad" : "msg"; };
        field(".repo").value = Lib.DEFAULT_REPO;
        field(".back").onclick = () => resolve(null);
        field("form").onsubmit = async (event) => {
          event.preventDefault();
          const buttons = card.querySelectorAll("button");
          for (const button of buttons) button.disabled = true;
          tell("Looking for your save...", false);
          try {
            const saves = await sync.connect({ repo: field(".repo").value, token: field(".key").value });
            if (saves.length) return resolve(saves);
            sync.forget();
            tell("That works, but there's no save in the repo yet. Open the game on your other device and use Sync now there first.", true);
          } catch (error) {
            const why = error?.offline ? "Can't reach GitHub. Check your internet and try again." : String(error?.message ?? error);
            tell(why.charAt(0).toUpperCase() + why.slice(1), true);
          }
          for (const button of buttons) button.disabled = false;
        };
      });
    }
    /** The chosen save onto this device, signed in to. Tries again until it's here; false: back to the start. */
    async function bringIn(save) {
      sync.pick(save.key);
      for (;;) {
        card.innerHTML = `<h2>Getting ${escape(save.username)}</h2><p>Total level ${escape(save.totalLevel)}, saved ${escape(when(save.savedAt))}</p>`;
        card.classList.add("on");
        const opened = await sync.open({ waiting: (device) => ask(`<h2>Taking over from ${escape(device)}</h2><p>Asking ${escape(device)} to save and stop (up to a minute)...</p>`, [["Play now without waiting", "now"]]) });
        console.info(`[idle-sync] first screen: ${opened.result}`);
        if (opened.result === "downloaded") {
          window.__IDLE_SIGN_IN__ = await sync.signIn(save.key).catch(() => null);
          card.classList.remove("on");
          return true;
        }
        const next = await ask(`<h2>Your save didn't arrive</h2><p>${escape(opened.result === "offline" ? "Can't reach GitHub. Check your internet." : opened.message ?? "Try again in a moment.")}</p>`, [["Try again", "again", true], ["Back", "back"]]);
        if (next === "back") { sync.forget(); return false; }
      }
    }

    async function beforeBoot() {
      const first = await firstScreen();
      if (first === "got") { booted = true; return; }
      if (!sync.configured()) return;
      setProgress(0, "Checking your save sync");
      // A slow connection: after a few seconds the player may start with this device's save.
      let offline = null;
      const giveUp = new Promise((resolve) => { offline = setTimeout(() => ask("<h2>Save sync</h2><p>GitHub is slow to answer.</p>", [["Play with this device's save", "skip"]]).then(resolve), 8000); });
      const opened = await Promise.race([
        sync.open({ waiting: (device) => (clearTimeout(offline), ask(`<h2>Taking over from ${escape(device)}</h2><p>Asking ${escape(device)} to save and stop (up to a minute)...</p>`, [["Play now without waiting", "now"]])) }),
        giveUp.then(() => ({ result: "skipped" })),
      ]);
      clearTimeout(offline);
      card.classList.remove("on");
      if (opened.result === "conflict") {
        const keep = await ask(
          `<h2>Which save do you keep?</h2><p>Your save here and the one from ${escape(opened.remote.device)} both changed since the last sync. The other one stays in your repo's history.</p>`,
          [
            [`This ${opened.local.device}: total level ${opened.local.totalLevel}, saved ${when(opened.local.savedAt)}`, "local", false],
            [`${opened.remote.device}: total level ${opened.remote.totalLevel}, saved ${when(opened.remote.savedAt)}`, "remote", false],
          ],
        );
        card.innerHTML = "<p>Saving your choice...</p>";
        const chosen = await sync.choose(keep);
        card.classList.remove("on");
        console.info(`[idle-sync] at start: kept the ${keep === "local" ? "save here" : "other save"} (${chosen.result})`);
      } else {
        console.info(`[idle-sync] at start: ${opened.result}${opened.from ? ` from ${opened.from}` : ""}`);
      }
      booted = true;
    }

    // ---- While playing ----
    let lastHidden = 0;
    const hidden = () => {
      if (paused || Date.now() - lastHidden < 3000) return; // visibilitychange then pagehide
      lastHidden = Date.now();
      sync.hidden().catch(() => {});
    };
    const visible = async () => {
      if (paused) return false;
      if (!sync.configured()) return true;
      try { return await sync.visible(); } catch { return true; }
    };
    setInterval(() => {
      if (!ready || paused || !sync.configured()) return;
      sync.tick({ visible: document.visibilityState !== "hidden" }).catch(() => {});
    }, Lib.POLL_MS);
    // The world's logout (IdleWorld.plugin.js): upload and leave the lease as away; a login takes it back.
    const loggedOut = () => { if (!paused && sync.configured()) sync.loggedOut().catch(() => {}); };
    const loggedIn = () => { if (!paused && sync.configured()) sync.checkLease({ inFront: true }).catch(() => {}); };

    // ---- The window ----
    const open = () => {
      $(".repo").value = sync.repo() ?? Lib.DEFAULT_REPO;
      $(".key").value = "";
      $(".key").placeholder = sync.configured() ? "kept on this device (paste a new one to replace it)" : "github_pat_...";
      say("");
      box.classList.add("on");
      show(sync.describe());
    };
    const close = () => box.classList.remove("on");
    $(".close").onclick = close;
    box.addEventListener("click", (e) => { if (e.target === box) close(); });
    /** The repo and key from the window, or the RuneLite Save sync panel (client SaveSyncPlugin). */
    const configure = (repo, token) => {
      const key = String(token ?? "").trim();
      const kept = !key && sync.configured() ? undefined : key;
      if (kept === undefined) {
        // A new repo with the key already kept here.
        const current = JSON.parse(localStorage.getItem("idle-world:sync-config") || "null");
        sync.configure({ repo, token: current?.token });
      } else {
        sync.configure({ repo, token: key });
      }
    };
    $(".test").onclick = async () => {
      try {
        configure($(".repo").value, $(".key").value);
        $(".key").value = "";
        $(".key").placeholder = "kept on this device (paste a new one to replace it)";
      } catch (e) {
        say(e?.message ?? String(e), true);
        return;
      }
      say("Testing...");
      const result = await sync.test();
      say(result.message, !result.ok);
      // The first device with no save in the repo uploads its character now.
      if (result.ok && ready && !paused) sync.tick({ visible: true }).then(() => show(sync.describe())).catch(() => {});
    };
    $(".now").onclick = async () => {
      say("Syncing...");
      const lease = await sync.tick({ visible: true });
      const pushed = lease === "mine" ? await sync.push() : lease;
      const words = { uploaded: "Uploaded.", unchanged: "Up to date.", mine: "Up to date.", offline: "GitHub unreachable (offline?).", conflict: "Both saves changed: choose which to keep.", lost: "Playing on the other device now." };
      say(words[pushed] ?? String(pushed), !["uploaded", "unchanged", "mine"].includes(pushed));
    };
    $(".choose").onclick = async () => { say("Restarting..."); await flush(false); location.reload(); };
    $(".off").onclick = () => {
      if (!confirm("Turn save sync off on this device? The access key is removed from it; your saves stay where they are.")) return;
      sync.forget();
      say("Save sync is off on this device.");
      show(sync.describe());
    };
    show(sync.describe());

    return {
      active: () => sync.configured(),
      get paused() { return paused; },
      beforeBoot, hidden, visible, loggedOut, loggedIn, open,
      configure: (repo, token) => { configure(repo, token); return sync.test(); },
    };
  })();

  window.__idleWorld = {
    worker, flush, badge: Badge, memlog: MemLog,
    // The phone hotkey bar's Hub button (three taps): HubEscape.IdleWorld.js, through the worker.
    hubNow: () => worker.postMessage({ type: "hub" }),
    // The iPhone app, going to the background (the page's own visibilitychange suspends the run): save,
    // then take the whole save as text for its Documents copy.
    exportSave: async () => { await flush(false); return Backup.exportJson(); }, checkin: Checkin, backup: () => Backup.open(), resume,
    // The Save sync window, and the RuneLite Save sync panel's repo and key (client SaveSyncPlugin).
    saveSync: { open: () => SyncUI.open(), configure: (repo, token) => SyncUI.configure(repo, token) } };
})();
