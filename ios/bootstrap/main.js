/**
 * The iPhone app's Node entry point (run by nodejs-mobile: Node 18, no JIT). It starts the game
 * the way `yarn start:prod` does on the Deck, from files inside the app:
 *
 *   <app>/nodejs-project/main.js         this file
 *   <app>/nodejs-project/game/server     server dist, plugins, data, caches, node_modules (read-only)
 *   <app>/nodejs-project/game/client     the client build and its static server (read-only)
 *   <Documents>/server                   the server's working folder: links into the app, plus
 *                                        data/saves, the only real folder (saves live here)
 *   <Documents>/logs/server.log          this launch's log (server-previous.log is the last one)
 *
 * The app bundle is read-only and its path changes with every install, so the links are made
 * again on each launch. Node runs with --preserve-symlinks so the server's __dirname-relative
 * paths (data/saves/...) resolve inside <Documents>/server, not in the app.
 *
 * Ports, all on 127.0.0.1: 3000 the client, 43594 the game, 3001 this file's status page, which
 * the app opens first: it shows the boot log, then goes to the client once the game port answers.
 * POST /save saves every player (the app calls it when it goes to the background).
 *
 * Env from the app: OSRS_DOCUMENTS (the app's Documents folder). Run on a computer to try it:
 *   OSRS_DOCUMENTS=/tmp/pocket node --jitless --preserve-symlinks --preserve-symlinks-main main.js
 */
const fs = require("fs");
const http = require("http");
const net = require("net");
const path = require("path");
const { pathToFileURL } = require("url");

const GAME = path.join(__dirname, "game");
// Its real path: on iOS /var is a link to /private/var, and Node (run with --preserve-symlinks)
// loads a module twice when it is reached by both spellings, so plugins got a second, never
// initialised copy of the server's modules (CachePipeline: "has not been initialized").
const DOCUMENTS = realPath(path.resolve(process.env.OSRS_DOCUMENTS || path.join(__dirname, "documents")));
function realPath(folder) {
  try { fs.mkdirSync(folder, { recursive: true }); return fs.realpathSync(folder); } catch { return folder; }
}
const WORK = path.join(DOCUMENTS, "server");
const LOGS = path.join(DOCUMENTS, "logs");
const PORTS = { client: 3000, game: 43594, status: 3001 };

const state = { stage: "Starting", ready: false, error: null, started: Date.now(), lines: [] };

// ---- Log: to <Documents>/logs/server.log and a short in-memory tail for the status page. ----
fs.mkdirSync(LOGS, { recursive: true });
const LOG_FILE = path.join(LOGS, "server.log");
try { fs.renameSync(LOG_FILE, path.join(LOGS, "server-previous.log")); } catch {}
const logStream = fs.createWriteStream(LOG_FILE, { flags: "a" });
const tail = (text) => {
  for (const line of String(text).split("\n")) if (line.trim()) state.lines.push(line.slice(0, 300));
  if (state.lines.length > 60) state.lines.splice(0, state.lines.length - 60);
};
for (const name of ["log", "info", "warn", "error", "debug"]) {
  const original = console[name].bind(console);
  console[name] = (...args) => {
    const text = args.map((arg) => (arg instanceof Error ? arg.stack : typeof arg === "string" ? arg : safeInspect(arg))).join(" ");
    logStream.write(`${new Date().toISOString().slice(11, 23)} ${name === "log" ? "" : name + " "}${text}\n`);
    tail(text);
    original(...args);
  };
}
function safeInspect(value) {
  try { return require("util").inspect(value, { depth: 3 }); } catch { return String(value); }
}
process.on("uncaughtException", (error) => { console.error("[pocket] uncaught", error); state.error ??= String(error?.message ?? error); });
process.on("unhandledRejection", (error) => console.error("[pocket] unhandled rejection", error));

// ---- Working folder: links into the app bundle, real data/saves. ----
function link(target, at) {
  try {
    const stat = fs.lstatSync(at);
    if (!stat.isSymbolicLink()) return; // a real file or folder (saves): keep
    if (fs.readlinkSync(at) === target) return;
    fs.unlinkSync(at);
  } catch {}
  fs.symlinkSync(target, at);
}
function linkEntries(fromDir, toDir, keep) {
  fs.mkdirSync(toDir, { recursive: true });
  const names = new Set(fs.readdirSync(fromDir));
  for (const name of names) if (!keep.has(name)) link(path.join(fromDir, name), path.join(toDir, name));
  // Links to things a newer version no longer ships.
  for (const name of fs.readdirSync(toDir)) {
    const at = path.join(toDir, name);
    if (!names.has(name) && fs.lstatSync(at).isSymbolicLink()) fs.unlinkSync(at);
  }
}
function prepareWorkFolder() {
  const server = path.join(GAME, "server");
  linkEntries(server, WORK, new Set(["data"]));
  linkEntries(path.join(server, "data"), path.join(WORK, "data"), new Set(["saves"]));
  fs.mkdirSync(path.join(WORK, "data", "saves"), { recursive: true });
}

// ---- Status page (the app's first screen) and the save hook. ----
const STATUS_PAGE = `<!doctype html><html><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">
<style>html,body{margin:0;height:100%;background:#14110d;color:#e8dcc0;font:14px -apple-system,system-ui,sans-serif}
main{padding:max(24px,env(safe-area-inset-top)) max(24px,env(safe-area-inset-right)) 24px max(24px,env(safe-area-inset-left));display:flex;flex-direction:column;height:100%;box-sizing:border-box}
h1{font-size:22px;margin:0 0 4px;color:#ff981f}#stage{margin:0 0 12px;color:#c8b68e}
#bar{height:6px;background:#2a241b;border-radius:3px;overflow:hidden;margin-bottom:14px}#bar i{display:block;height:100%;width:30%;background:#ff981f;animation:m 1.4s ease-in-out infinite}
@keyframes m{0%{margin-left:-30%}100%{margin-left:100%}}
pre{flex:1;overflow:auto;margin:0;padding:10px;background:#0c0a07;border-radius:6px;font:11px ui-monospace,Menlo,monospace;color:#9d917a;white-space:pre-wrap}
.err{color:#ff6b5b}</style></head><body><main><h1>OSRS Offline</h1><p id="stage">Starting...</p><div id="bar"><i></i></div><pre id="log"></pre></main>
<script>
async function poll(){try{const r=await fetch('/status',{cache:'no-store'});const s=await r.json();
document.getElementById('stage').textContent=s.error?('Error: '+s.error):(s.stage+'  ('+Math.round(s.seconds)+'s)');
document.getElementById('stage').className=s.error?'err':'';const log=document.getElementById('log');log.textContent=s.lines.join('\\n');log.scrollTop=log.scrollHeight;
if(s.ready){location.replace('http://127.0.0.1:${PORTS.client}/');return}}catch(e){}setTimeout(poll,700)}poll();
</script></body></html>`;

let saving = null;
async function saveAll(reason) {
  const dist = path.join(WORK, "dist");
  const { World } = require(path.join(dist, "game", "World.js"));
  const { Accounts } = require(path.join(dist, "game", "entity", "impl", "player", "Accounts.js"));
  const { GameConstants } = require(path.join(dist, "game", "GameConstants.js"));
  const saved = World.savePlayers(reason);
  Accounts.flush?.();
  await GameConstants.PLAYER_PERSISTENCE?.flush?.();
  return saved;
}

function startStatusServer() {
  const server = http.createServer((req, res) => {
    const send = (code, type, body) => {
      res.writeHead(code, { "Content-Type": type, "Cache-Control": "no-store", "Access-Control-Allow-Origin": "*" });
      res.end(body);
    };
    if (req.url === "/status") {
      return send(200, "application/json", JSON.stringify({ ...state, seconds: (Date.now() - state.started) / 1000 }));
    }
    if (req.url === "/log" && req.method === "POST") {
      // The client's errors and connection steps (client/common/pocketLog.ts), into server.log.
      let body = "";
      req.setEncoding("utf8");
      req.on("data", (chunk) => { if (body.length < 4000) body += chunk; });
      req.on("end", () => { console.info(`[client] ${body.slice(0, 4000)}`); send(204, "text/plain", ""); });
      return;
    }
    if (req.url === "/save" && req.method === "POST") {
      if (!state.ready) return send(409, "application/json", '{"ok":false,"why":"not running yet"}');
      saving ??= saveAll("background").finally(() => { saving = null; });
      return saving.then(
        (saved) => send(200, "application/json", JSON.stringify({ ok: true, saved })),
        (error) => { console.error("[pocket] save failed", error); send(500, "application/json", JSON.stringify({ ok: false, why: String(error?.message ?? error) })); }
      );
    }
    send(200, "text/html; charset=utf-8", STATUS_PAGE);
  });
  // The app keeps retrying this page until it answers: retry a busy port rather than give up.
  let tries = 0;
  server.on("error", (error) => {
    if (error?.code === "EADDRINUSE" && ++tries <= 30) setTimeout(() => server.listen(PORTS.status, "127.0.0.1"), 1000);
    else console.error("[pocket] status page could not start", error);
  });
  server.listen(PORTS.status, "127.0.0.1");
}

function waitForGamePort() {
  const probe = () => {
    const socket = net.connect(PORTS.game, "127.0.0.1");
    socket.once("connect", () => {
      socket.destroy();
      state.stage = "Ready";
      state.ready = true;
      console.info(`[pocket] game ready after ${Math.round((Date.now() - state.started) / 1000)}s`);
    });
    socket.once("error", () => { socket.destroy(); setTimeout(probe, 500); });
  };
  probe();
}

async function main() {
  startStatusServer();
  console.info(`[pocket] node ${process.version}, documents ${DOCUMENTS}`);

  state.stage = "Preparing files";
  prepareWorkFolder();
  process.chdir(WORK);

  // The Deck's production settings, plus pocket mode (data/definitions/world.pocket.json).
  Object.assign(process.env, {
    NODE_ENV: "production",
    POCKET_MODE: "1",
    BOT_RUNTIME_EVENT_LOGGING: "0",
    BOT_RUNTIME_TELEMETRY_ENABLED: "0",
    BOT_TASK_PROFILER_ENABLED: "0",
    TASK_SLOW_WARN_ENABLED: "0",
    PROJECTILE_DEBUG: "0",
    MAGIC_CAST_DEBUG: "0",
    WEBSOCKET_PORT: String(PORTS.game),
  });

  state.stage = "Starting the client";
  process.env.PORT = String(PORTS.client);
  process.env.HOST = "127.0.0.1";
  process.env.CACHE_DIR = path.join(GAME, "server", "caches");
  await import(pathToFileURL(path.join(GAME, "client", "scripts", "serve-build.mjs")).href);

  state.stage = "Loading the world (about a minute)";
  waitForGamePort();
  // Server.js starts itself only when run as the main script.
  const { Server } = require(path.join(WORK, "dist", "Server.js"));
  await Server.main(["1"]);
}

main().catch((error) => {
  state.error = String(error?.message ?? error);
  console.error("[pocket] failed to start", error);
});
