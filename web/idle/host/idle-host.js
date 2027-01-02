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
  let worldLoading = false; // its files are in, and it starts or runs
  let worldFailed = false; // said so itself: the "Try again" button is up
  const files = window.__IDLE_FILES__ ?? { worker: "server-worker.js", server: "server.pack", cache: "cache.pack" };
  const worker = new Worker(`${base}${files.worker}`);
  const sockets = new Map();
  const requests = new Map();
  let nextId = 1;
  let watch = null; // below: Workers that stopped
  worker.onmessage = (event) => {
    const m = event.data;
    watch?.heard("world");
    switch (m.type) {
      case "status":
        if (!ready) setProgress(m.progress ?? 0, m.stage);
        if (m.progress >= 0.85) worldLoading = true;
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
        worldFailed = true;
        err.textContent = `The world failed to start: ${m.error}`;
        err.style.display = retry.style.display = "block";
        break;
      case "exit":
        if (!ready) { err.textContent = "The world stopped while loading."; err.style.display = retry.style.display = "block"; }
        worldFailed = true;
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
      case "perks": perks().show(m.state); break;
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

  // ---- Workers that stopped ---------------------------------------------------------------
  /**
   * A world that stopped answering, or a map builder that did (world-watch.js): load the page again,
   * as for lost graphics. The world is asked for its save first, in case it is only stuck in part.
   */
  (() => {
    const KEY = "idle-world:watch-reloads";
    const mapBuilder = () => window.__osrsClient?.workerPool?.workers?.[0];
    watch = IdleWorldWatch.createWatch({
      visible: () => document.visibilityState !== "hidden",
      // Not while the world downloads: a slow connection is silent too.
      watched: () => [...(worldLoading && !worldStopped && !worldFailed ? ["world"] : []), ...(ready && mapBuilder() ? ["map builder"] : [])],
      ping: (name) => {
        if (name === "world") { worker.postMessage({ type: "ping" }); return; }
        // Any call it knows: -1 is no build, so nothing is cancelled.
        mapBuilder().init.then((w) => w.cancelLoad(-1)).then(() => watch.heard(name), () => {});
      },
      dead: (name) => {
        console.error(`[idle-watch] no answer from the ${name}; saving and reloading`);
        Crash.forcedReload();
        MemLog.beforeReload(`no answer from the ${name}`).then(() => flush(false)).then(() => location.reload());
      },
      reloads: {
        read: () => { try { const list = JSON.parse(localStorage.getItem(KEY) || "[]"); return Array.isArray(list) ? list : []; } catch { return []; } },
        write: (times) => { try { localStorage.setItem(KEY, JSON.stringify(times)); } catch {} },
      },
    });
    setInterval(watch.tick, IdleWorldWatch.TICK_MS);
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

  // The whole game on this device, to open it without internet (offline-copy.js).
  window.IdleOfflineCopy?.(new URL("..", base).pathname);

  /** The perk web (perk-web.js), built the first time it opens. */
  let perkWeb = null;
  const perks = () => (perkWeb ??= window.IdlePerkWeb(window.IdlePerkWebData, (action, id) => worker.postMessage({ type: "perks", action, id })));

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
