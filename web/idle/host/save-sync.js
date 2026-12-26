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
