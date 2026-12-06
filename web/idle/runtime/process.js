/** A Node-like `process`, timers that support unref(), and setImmediate for the worker. */
const EventEmitter = require("events");

const start = performance.now();
const processObject = new EventEmitter();
Object.assign(processObject, {
  title: "browser-world",
  version: "v22.16.0",
  versions: { node: "22.16.0", v8: "12.4", uv: "1.0", modules: "127" },
  arch: "wasm",
  platform: "linux",
  release: { name: "node" },
  pid: 1,
  ppid: 0,
  argv: ["node", "/srv/dist/Server.js"],
  execArgv: [],
  execPath: "/usr/bin/node",
  env: { NODE_ENV: "production" },
  exitCode: undefined,
  config: { variables: {} },
  features: {},
  stdout: { write: (s) => { console.log(String(s).replace(/\n$/, "")); return true; }, isTTY: false, columns: 120, on() {}, once() {}, fd: 1 },
  stderr: { write: (s) => { console.warn(String(s).replace(/\n$/, "")); return true; }, isTTY: false, columns: 120, on() {}, once() {}, fd: 2 },
  stdin: { on() {}, once() {}, resume() {}, pause() {}, setRawMode() {}, isTTY: false, fd: 0 },
  cwd: () => "/srv",
  chdir: () => {},
  umask: () => 0o22,
  getuid: () => 0,
  getgid: () => 0,
  geteuid: () => 0,
  uptime: () => (performance.now() - start) / 1000,
  hrtime: Object.assign((previous) => {
    const now = performance.now();
    const seconds = Math.floor(now / 1000);
    const nanos = Math.floor((now % 1000) * 1e6);
    if (!previous) return [seconds, nanos];
    let s = seconds - previous[0];
    let n = nanos - previous[1];
    if (n < 0) { s -= 1; n += 1e9; }
    return [s, n];
  }, { bigint: () => BigInt(Math.floor(performance.now() * 1e6)) }),
  memoryUsage: Object.assign(() => {
    const used = performance.memory?.usedJSHeapSize ?? 0;
    return { rss: used, heapTotal: performance.memory?.totalJSHeapSize ?? used, heapUsed: used, external: 0, arrayBuffers: 0 };
  }, { rss: () => performance.memory?.usedJSHeapSize ?? 0 }),
  cpuUsage: () => ({ user: Math.floor(performance.now() * 1000), system: 0 }),
  resourceUsage: () => ({ maxRSS: 0 }),
  nextTick: (fn, ...args) => queueMicrotask(() => fn(...args)),
  emitWarning: (warning) => console.warn("[warning]", warning?.message ?? warning),
  exit: (code) => {
    console.error(`[process] exit(${code ?? 0}) requested`);
    processObject.emit("exit", code ?? 0);
    self.postMessage({ type: "exit", code: code ?? 0 });
  },
  kill: () => true,
  abort: () => { throw new Error("process.abort()"); },
  binding: () => ({}),
  report: { getReport: () => ({ header: {} }) },
  allowedNodeEnvironmentFlags: new Set(),
  getActiveResourcesInfo: () => [],
  setUncaughtExceptionCaptureCallback: () => {},
  hasUncaughtExceptionCaptureCallback: () => false,
});

// Timers: Node returns objects with unref()/ref()/refresh(); code calls them all the time.
class Timeout {
  constructor(id, kind, fn, delay, args) { this._id = id; this._kind = kind; this._fn = fn; this._delay = delay; this._args = args; }
  unref() { return this; }
  ref() { return this; }
  hasRef() { return true; }
  refresh() {
    if (this._kind === "timeout") { nativeClearTimeout(this._id); this._id = nativeSetTimeout(this._fn, this._delay, ...this._args); }
    return this;
  }
  close() { clear(this); return this; }
  [Symbol.toPrimitive]() { return this._id; }
}
const nativeSetTimeout = self.setTimeout.bind(self);
const nativeClearTimeout = self.clearTimeout.bind(self);
const nativeSetInterval = self.setInterval.bind(self);
const nativeClearInterval = self.clearInterval.bind(self);
const byId = new Map();

function setTimeoutNode(fn, delay = 0, ...args) {
  let timer;
  const run = () => { byId.delete(timer._id); fn(...args); };
  timer = new Timeout(nativeSetTimeout(run, delay, ...args), "timeout", run, delay, []);
  byId.set(timer._id, timer);
  return timer;
}
function setIntervalNode(fn, delay = 0, ...args) {
  const timer = new Timeout(nativeSetInterval(fn, delay, ...args), "interval", fn, delay, args);
  byId.set(timer._id, timer);
  return timer;
}
function clear(timer) {
  if (timer == null) return;
  const id = typeof timer === "object" ? timer._id : Number(timer);
  const known = byId.get(id);
  byId.delete(id);
  if (known?._kind === "interval") nativeClearInterval(id);
  else if (known?._kind === "immediate") immediates.delete(id);
  else { nativeClearTimeout(id); nativeClearInterval(id); }
}

// setImmediate on a MessageChannel: runs after I/O like Node's, without setTimeout's 4ms clamp.
const immediates = new Map();
let nextImmediate = 1;
const channel = new MessageChannel();
channel.port1.onmessage = (event) => {
  const id = event.data;
  const entry = immediates.get(id);
  if (!entry) return;
  immediates.delete(id);
  byId.delete(id);
  entry.fn(...entry.args);
};
function setImmediateNode(fn, ...args) {
  const id = -(nextImmediate++);
  immediates.set(id, { fn, args });
  const timer = new Timeout(id, "immediate", fn, 0, args);
  byId.set(id, timer);
  channel.port2.postMessage(id);
  return timer;
}

function install(globalObject) {
  globalObject.process = processObject;
  globalObject.global = globalObject;
  globalObject.setTimeout = setTimeoutNode;
  globalObject.setInterval = setIntervalNode;
  globalObject.clearTimeout = clear;
  globalObject.clearInterval = clear;
  globalObject.setImmediate = setImmediateNode;
  globalObject.clearImmediate = clear;
}

module.exports = { processObject, install, setTimeoutNode, setIntervalNode, setImmediateNode, clear };
