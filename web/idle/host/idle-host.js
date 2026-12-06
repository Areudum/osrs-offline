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
  const flush = (suspend = false) => worker.postMessage({ type: "flush", id: ++flushId, suspend });
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "hidden") flush(true);
    else worker.postMessage({ type: "resume" });
  });
  window.addEventListener("pagehide", () => flush(true));
  setInterval(() => flush(false), 60_000);

  window.__idleWorld = { worker, flush, resume: () => worker.postMessage({ type: "resume" }) };
})();
