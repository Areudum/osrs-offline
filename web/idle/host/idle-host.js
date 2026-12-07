/**
 * Runs before the game client. Starts the game server in a Web Worker and points the client's
 * socket and HTTP requests for the virtual host (idle.world) at it. Shows an OSRS-style loading
 * bar until the world is up, and saves to IndexedDB when the app goes to the background.
 */
(() => {
  const HOST = "idle.world";
  const base = new URL(".", document.currentScript?.src ?? location.href).href;
  const DAT2 = "https://rsps.app/play/caches/osrs-242_2026-11-03/main_file_cache.dat2";

  // ---- Loading bar ----------------------------------------------------------------------
  const overlay = document.createElement("div");
  overlay.id = "idle-boot";
  overlay.innerHTML = `
    <style>
      #idle-boot{position:fixed;inset:0;z-index:2147483647;background:#000;display:flex;flex-direction:column;
        align-items:center;justify-content:center;font:12px/1.3 "RuneScape Small","Verdana",sans-serif;color:#fff;
        padding:16px;padding-top:env(safe-area-inset-top);transition:opacity .4s}
      #idle-boot .bar{width:min(304px,86vw);height:34px;border:1px solid #8c1111;padding:2px;box-sizing:border-box;position:relative;margin-top:10px}
      #idle-boot .fill{height:100%;width:0;background:#8c1111;transition:width .2s}
      #idle-boot .text{position:absolute;inset:0;display:flex;align-items:center;justify-content:center;text-shadow:1px 1px #000}
      #idle-boot .title{color:#ff981f;font-size:15px;text-shadow:1px 1px #000}
      #idle-boot .tail{margin-top:14px;width:min(420px,92vw);max-height:30vh;overflow:hidden;color:#9f9f9f;font:10px/1.35 ui-monospace,monospace;white-space:pre-wrap;word-break:break-word;opacity:.75}
      #idle-boot .err{color:#ff4040;margin-top:12px;max-width:92vw;text-align:center;display:none}
      #idle-boot button{margin-top:12px;background:#3e3529;color:#ff981f;border:1px solid #000;padding:6px 14px;font:inherit;display:none}
    </style>
    <div class="title">Idle World</div>
    <div class="bar"><div class="fill"></div><div class="text">Loading - 0%</div></div>
    <div class="err"></div><button type="button">Try again</button>
    <div class="tail"></div>`;
  const mount = () => document.body ? document.body.appendChild(overlay) : requestAnimationFrame(mount);
  mount();
  const fill = overlay.querySelector(".fill");
  const label = overlay.querySelector(".text");
  const tail = overlay.querySelector(".tail");
  const err = overlay.querySelector(".err");
  const retry = overlay.querySelector("button");
  retry.onclick = () => location.reload();
  const lines = [];
  const setProgress = (p, stage) => {
    const pct = Math.max(0, Math.min(100, Math.round(p * 100)));
    fill.style.width = `${pct}%`;
    label.textContent = `${stage ?? "Loading"} - ${pct}%`;
  };
  const showTail = (text) => {
    lines.push(text.split("\n")[0].slice(0, 160));
    if (lines.length > 8) lines.shift();
    tail.textContent = lines.join("\n");
  };

  // ---- Game client: started once the world is up -----------------------------------------
  let clientStarted = false;
  const startClient = () => {
    if (clientStarted) return;
    clientStarted = true;
    for (const held of document.querySelectorAll("script[data-idle-client]")) {
      const script = document.createElement("script");
      script.src = held.dataset.idleClient;
      document.body.appendChild(script);
    }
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
          startClient();
          setTimeout(() => Backup.remind(), 20_000);
          setInterval(() => Backup.remind(), 30 * 60_000);
          overlay.style.opacity = "0";
          setTimeout(() => overlay.remove(), 450);
        }
        break;
      case "log":
        if (!ready) showTail(m.text);
        if (m.level === "error") console.error("[world]", m.text); else console.log("[world]", m.text);
        break;
      case "failed":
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
      case "host": if (m.action === "backup") Backup.open(); break;
      case "idle-status": Badge.show(m.safe, m.activity); break;
      case "http-response": {
        const pending = requests.get(m.id);
        requests.delete(m.id);
        pending?.(new Response(m.status === 204 || m.status === 304 ? null : m.body, { status: m.status, headers: m.headers }));
        break;
      }
    }
  };
  worker.onerror = (e) => { err.textContent = `World error: ${e.message}`; err.style.display = retry.style.display = "block"; };
  worker.postMessage({ type: "boot", serverUrl: `${base}${files.server}`, cacheUrl: `${base}${files.cache}`, cacheDat2Url: DAT2, env: {} });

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
  const flush = (suspend = false) => {
    const id = ++flushId;
    worker.postMessage({ type: "flush", id, suspend });
    return new Promise((resolve) => { flushed.set(id, resolve); setTimeout(resolve, 5000); });
  };
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "hidden") flush(true);
    else worker.postMessage({ type: "resume" });
  });
  window.addEventListener("pagehide", () => flush(true));
  setInterval(() => flush(false), 60_000);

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
        display:flex;align-items:center;gap:7px;max-width:min(92vw,360px);padding:5px 11px 5px 8px;border-radius:999px;
        background:rgba(18,24,18,.82);border:1px solid rgba(120,200,120,.55);color:#e6f5e6;
        font:600 12px/1.2 system-ui,-apple-system,sans-serif;letter-spacing:.01em;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;
        pointer-events:none;opacity:0;transition:opacity .35s,transform .35s;box-shadow:0 2px 8px rgba(0,0,0,.35)}
      #idle-badge.on{opacity:1;transform:translate(-50%,0)}
      #idle-badge .dot{flex:none;width:8px;height:8px;border-radius:50%;background:#5fd35f;box-shadow:0 0 0 0 rgba(95,211,95,.7);animation:idle-pulse 2.4s infinite}
      #idle-badge .what{font-weight:400;color:#bfe0bf;overflow:hidden;text-overflow:ellipsis}
      @keyframes idle-pulse{0%{box-shadow:0 0 0 0 rgba(95,211,95,.6)}70%{box-shadow:0 0 0 7px rgba(95,211,95,0)}100%{box-shadow:0 0 0 0 rgba(95,211,95,0)}}
      @media (max-width: 520px){#idle-badge{top:calc(env(safe-area-inset-top, 0px) + 2px);font-size:11px;padding:4px 10px 4px 7px}}
      @media (prefers-reduced-motion: reduce){#idle-badge,#idle-badge .dot{transition:none;animation:none}}`;
    document.head.appendChild(style);
    const el = document.createElement("div");
    el.id = "idle-badge";
    el.setAttribute("role", "status");
    el.innerHTML = '<span class="dot"></span><span>Safe to leave</span><span class="what"></span>';
    const mountBadge = () => document.body ? document.body.appendChild(el) : requestAnimationFrame(mountBadge);
    mountBadge();
    const what = el.querySelector(".what");
    return {
      show(safe, activity) {
        if (safe) what.textContent = activity ? `· keeps ${activity}` : "";
        el.classList.toggle("on", !!safe);
      },
    };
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
        #idle-backup{position:fixed;inset:0;z-index:2147483646;background:rgba(0,0,0,.6);display:none;align-items:center;justify-content:center;padding:16px}
        #idle-backup .panel{background:#3e3529;border:2px solid #000;box-shadow:inset 0 0 0 1px #5a5245;color:#ff981f;max-width:360px;width:100%;padding:14px;font:13px/1.4 "RuneScape Small",Verdana,sans-serif}
        #idle-backup h2{margin:0 0 6px;font-size:16px;text-align:center}
        #idle-backup p{margin:6px 0;color:#fff}
        #idle-backup .muted{color:#c8c0a8;font-size:12px}
        #idle-backup button{display:block;width:100%;margin-top:8px;background:#5a5245;color:#ff981f;border:1px solid #000;padding:10px;font:inherit;border-radius:3px}
        #idle-backup button.primary{background:#2f6b2f;color:#fff}
        #idle-backup .msg{color:#7fff7f;min-height:1em}
        #idle-backup .msg.bad{color:#ff6060}
      </style>
      <div class="panel">
        <h2>Back up save</h2>
        <p class="status"></p>
        <p class="muted">Your progress is stored in this browser on this phone. A backup file keeps it safe if Safari clears its data: save it to Files or iCloud Drive.</p>
        <button type="button" class="primary save">Save backup file</button>
        <button type="button" class="restore">Restore from a backup file</button>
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
    return { open, remind };
  })();

  window.__idleWorld = { worker, flush, badge: Badge, backup: () => Backup.open(), resume: () => worker.postMessage({ type: "resume" }) };
})();
