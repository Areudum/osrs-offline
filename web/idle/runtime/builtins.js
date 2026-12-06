/**
 * Node's built-in modules for the server in the browser worker. Most are npm browser versions;
 * the network ones (ws, http) are a bridge to the page, which carries the game client's socket
 * and HTTP requests over postMessage (runtime/net.js).
 */
const { defineBuiltin, Module } = require("./loader");
const { processObject, setTimeoutNode, setIntervalNode, setImmediateNode, clear } = require("./process");
const net = require("./net");

const pathModule = require("path-browserify");
pathModule.posix = pathModule;
pathModule.win32 = pathModule;

defineBuiltin("fs", () => require("./fs"));
defineBuiltin("fs/promises", () => require("./fs").promises);
defineBuiltin("path", () => pathModule);
defineBuiltin("path/posix", () => pathModule);
defineBuiltin("process", () => processObject);
defineBuiltin("buffer", () => require("buffer"));
defineBuiltin("events", () => {
  const events = require("events");
  events.EventEmitter ??= events;
  events.defaultMaxListeners ??= 10;
  events.setMaxListeners ??= () => {};
  events.getEventListeners ??= (emitter, name) => emitter.listeners?.(name) ?? [];
  events.on ??= () => { throw new Error("events.on is not available"); };
  return events;
});
defineBuiltin("string_decoder", () => require("string_decoder"));
defineBuiltin("stream", () => {
  const stream = require("stream-browserify");
  stream.promises ??= { pipeline: (...streams) => new Promise((resolve, reject) => stream.pipeline(...streams, (e) => (e ? reject(e) : resolve()))) };
  return stream;
});
defineBuiltin("stream/promises", () => require("stream-browserify").promises ?? {});
defineBuiltin("util", () => {
  const util = require("util");
  util.TextEncoder = TextEncoder;
  util.TextDecoder = TextDecoder;
  util.types ??= {};
  util.types.isUint8Array ??= (v) => v instanceof Uint8Array;
  util.types.isPromise ??= (v) => v instanceof Promise;
  util.types.isDate ??= (v) => v instanceof Date;
  util.types.isRegExp ??= (v) => v instanceof RegExp;
  util.types.isAnyArrayBuffer ??= (v) => v instanceof ArrayBuffer || (typeof SharedArrayBuffer !== "undefined" && v instanceof SharedArrayBuffer);
  util.isDeepStrictEqual ??= (a, b) => JSON.stringify(a) === JSON.stringify(b);
  util.stripVTControlCharacters ??= (s) => String(s).replace(/\x1b\[[0-9;]*m/g, "");
  util.styleText ??= (_style, text) => text;
  util.parseArgs ??= () => ({ values: {}, positionals: [] });
  return util;
});
defineBuiltin("util/types", () => require("util").types);
defineBuiltin("crypto", () => require("./crypto"));
defineBuiltin("zlib", () => require("./zlib"));
defineBuiltin("os", () => ({
  EOL: "\n",
  platform: () => "linux",
  type: () => "Linux",
  release: () => "6.0.0",
  arch: () => "x64",
  hostname: () => "iphone",
  homedir: () => "/home/player",
  tmpdir: () => "/tmp",
  cpus: () => Array.from({ length: Math.max(1, navigator.hardwareConcurrency || 4) }, () => ({ model: "browser", speed: 2000, times: { user: 0, nice: 0, sys: 0, idle: 0, irq: 0 } })),
  availableParallelism: () => navigator.hardwareConcurrency || 4,
  totalmem: () => 4 * 1024 ** 3,
  freemem: () => 2 * 1024 ** 3,
  loadavg: () => [0, 0, 0],
  uptime: () => processObject.uptime(),
  networkInterfaces: () => ({}),
  userInfo: () => ({ username: "player", uid: 0, gid: 0, shell: null, homedir: "/home/player" }),
  endianness: () => "LE",
  constants: { signals: {}, errno: {} },
}));
defineBuiltin("url", () => ({
  URL,
  URLSearchParams,
  fileURLToPath: (u) => decodeURIComponent(new URL(String(u)).pathname),
  pathToFileURL: (p) => new URL(`file://${encodeURI(pathModule.resolve(String(p)))}`),
  parse: (s) => {
    try {
      const u = new URL(s, "http://localhost");
      return { href: u.href, protocol: u.protocol, host: u.host, hostname: u.hostname, port: u.port, pathname: u.pathname, search: u.search, query: u.search.slice(1), hash: u.hash, path: u.pathname + u.search };
    } catch {
      return { pathname: s, path: s, query: "", search: "" };
    }
  },
  format: (u) => (typeof u === "string" ? u : u?.href ?? String(u)),
  resolve: (from, to) => new URL(to, new URL(from, "http://localhost")).href.replace(/^http:\/\/localhost/, ""),
}));
defineBuiltin("querystring", () => ({
  parse: (s) => Object.fromEntries(new URLSearchParams(s)),
  stringify: (o) => new URLSearchParams(o).toString(),
  escape: encodeURIComponent,
  unescape: decodeURIComponent,
}));
defineBuiltin("assert", () => {
  class AssertionError extends Error {}
  const fail = (message) => { throw new AssertionError(message ?? "Assertion failed"); };
  const assert = (value, message) => value || fail(message);
  Object.assign(assert, {
    AssertionError, fail, ok: assert,
    equal: (a, b, m) => a == b || fail(m ?? `${a} == ${b}`),
    strictEqual: (a, b, m) => Object.is(a, b) || fail(m ?? `${a} === ${b}`),
    notEqual: (a, b, m) => a != b || fail(m),
    notStrictEqual: (a, b, m) => !Object.is(a, b) || fail(m),
    deepEqual: (a, b, m) => JSON.stringify(a) === JSON.stringify(b) || fail(m),
    deepStrictEqual: (a, b, m) => JSON.stringify(a) === JSON.stringify(b) || fail(m),
    throws: (fn) => { try { fn(); } catch { return; } fail("Missing expected exception"); },
    match: (s, re, m) => re.test(s) || fail(m),
  });
  assert.strict = assert;
  return assert;
});
defineBuiltin("assert/strict", () => Module._load("assert"));
defineBuiltin("timers", () => ({ setTimeout: setTimeoutNode, setInterval: setIntervalNode, setImmediate: setImmediateNode, clearTimeout: clear, clearInterval: clear, clearImmediate: clear }));
defineBuiltin("timers/promises", () => ({
  setTimeout: (ms, value) => new Promise((resolve) => setTimeoutNode(() => resolve(value), ms)),
  setImmediate: (value) => new Promise((resolve) => setImmediateNode(() => resolve(value))),
  setInterval: async function* (ms, value) { for (;;) { await new Promise((r) => setTimeoutNode(r, ms)); yield value; } },
  scheduler: { wait: (ms) => new Promise((resolve) => setTimeoutNode(resolve, ms)), yield: () => new Promise((resolve) => setImmediateNode(resolve)) },
}));
defineBuiltin("perf_hooks", () => ({
  performance: Object.assign(performance, { eventLoopUtilization: () => ({ idle: 0, active: 0, utilization: 0 }), timerify: (fn) => fn }),
  PerformanceObserver: class { observe() {} disconnect() {} },
  monitorEventLoopDelay: () => ({ enable() {}, disable() {}, reset() {}, percentile: () => 0, mean: 0, max: 0, min: 0, stddev: 0, percentiles: new Map() }),
  constants: {},
}));
defineBuiltin("async_hooks", () => {
  class AsyncLocalStorage {
    constructor() { this.store = undefined; }
    getStore() { return this.store; }
    run(store, fn, ...args) { const previous = this.store; this.store = store; try { return fn(...args); } finally { this.store = previous; } }
    enterWith(store) { this.store = store; }
    exit(fn, ...args) { return this.run(undefined, fn, ...args); }
    disable() { this.store = undefined; }
  }
  class AsyncResource { constructor() {} runInAsyncScope(fn, thisArg, ...args) { return fn.apply(thisArg, args); } emitDestroy() {} static bind(fn) { return fn; } bind(fn) { return fn; } }
  return { AsyncLocalStorage, AsyncResource, createHook: () => ({ enable() { return this; }, disable() { return this; } }), executionAsyncId: () => 1, triggerAsyncId: () => 0 };
});
defineBuiltin("v8", () => ({
  setFlagsFromString: () => {},
  getHeapStatistics: () => ({ total_heap_size: performance.memory?.totalJSHeapSize ?? 0, used_heap_size: performance.memory?.usedJSHeapSize ?? 0, heap_size_limit: performance.memory?.jsHeapSizeLimit ?? 4e9, total_available_size: 2e9, malloced_memory: 0, external_memory: 0 }),
  getHeapSpaceStatistics: () => [],
  serialize: (value) => require("buffer").Buffer.from(JSON.stringify(value)),
  deserialize: (buffer) => JSON.parse(String(buffer)),
  writeHeapSnapshot: () => "",
  cachedDataVersionTag: () => 0,
}));
defineBuiltin("vm", () => {
  const runInContext = (code, context = {}) => {
    const keys = Object.keys(context);
    return new Function(...keys, `return eval(${JSON.stringify(String(code))});`)(...keys.map((k) => context[k]));
  };
  class Script { constructor(code) { this.code = code; } runInThisContext() { return (0, eval)(this.code); } runInNewContext(ctx) { return runInContext(this.code, ctx); } runInContext(ctx) { return runInContext(this.code, ctx); } }
  return { Script, runInThisContext: (code) => (0, eval)(code), runInNewContext: runInContext, runInContext, createContext: (o = {}) => o, isContext: () => true, compileFunction: (code, params = []) => new Function(...params, code) };
});
defineBuiltin("module", () => Module);
defineBuiltin("child_process", () => {
  const unavailable = () => { throw new Error("child_process is not available in the browser"); };
  return { spawn: unavailable, spawnSync: () => ({ status: 1, stdout: "", stderr: "unavailable", error: new Error("unavailable") }), exec: (cmd, opts, cb) => (typeof opts === "function" ? opts : cb)?.(new Error("unavailable")), execSync: unavailable, execFile: (f, a, o, cb) => [a, o, cb].find((x) => typeof x === "function")?.(new Error("unavailable")), execFileSync: unavailable, fork: unavailable };
});
defineBuiltin("worker_threads", () => ({
  isMainThread: true,
  parentPort: null,
  workerData: null,
  threadId: 0,
  Worker: class { constructor() { throw new Error("worker_threads are not available in the browser world"); } },
  MessageChannel,
  MessagePort,
  BroadcastChannel,
  markAsUntransferable: () => {},
  receiveMessageOnPort: () => undefined,
}));
defineBuiltin("readline", () => ({
  createInterface: () => {
    const EventEmitter = require("events");
    const rl = new EventEmitter();
    rl.close = () => rl.emit("close");
    rl.question = () => {};
    rl.setPrompt = rl.prompt = rl.write = () => {};
    rl[Symbol.asyncIterator] = async function* () {};
    return rl;
  },
  emitKeypressEvents: () => {},
  clearLine: () => true,
  cursorTo: () => true,
}));
defineBuiltin("tty", () => ({ isatty: () => false, WriteStream: class {}, ReadStream: class {} }));
defineBuiltin("dns", () => ({ lookup: (h, o, cb) => (typeof o === "function" ? o : cb)?.(null, "127.0.0.1", 4), promises: { lookup: async () => ({ address: "127.0.0.1", family: 4 }) } }));
defineBuiltin("constants", () => ({}));
defineBuiltin("punycode", () => ({ toASCII: (s) => s, toUnicode: (s) => s }));
defineBuiltin("diagnostics_channel", () => ({ channel: () => ({ hasSubscribers: false, publish() {}, subscribe() {}, unsubscribe() {} }), hasSubscribers: () => false, subscribe() {}, unsubscribe() {}, tracingChannel: () => ({ hasSubscribers: false, traceSync: (fn, ctx, thisArg, ...args) => fn.apply(thisArg, args), tracePromise: (fn, ctx, thisArg, ...args) => fn.apply(thisArg, args) }) }));
defineBuiltin("inspector", () => ({ url: () => undefined, open() {}, close() {}, Session: class { connect() {} post() {} disconnect() {} } }));
defineBuiltin("cluster", () => ({ isMaster: true, isPrimary: true, isWorker: false, on() {}, fork() { throw new Error("cluster unavailable"); } }));
defineBuiltin("sqlite", () => ({ DatabaseSync: class { constructor() { throw new Error("node:sqlite is not available in the browser world"); } } }));
defineBuiltin("http", () => net.http);
defineBuiltin("https", () => net.http);
defineBuiltin("http2", () => ({ constants: {}, connect() { throw new Error("http2 unavailable"); } }));
defineBuiltin("net", () => net.netModule);
defineBuiltin("tls", () => ({ connect() { throw new Error("tls unavailable"); }, createServer: () => net.http.createServer() }));
defineBuiltin("dgram", () => ({ createSocket() { throw new Error("dgram unavailable"); } }));
defineBuiltin("ws", () => net.ws);
// Plugins that call the internet (the assistant, sockets to other worlds) are off in the idle
// world; if one is still required, it fails when used, not when loaded.
defineBuiltin("node-datachannel", () => { throw new Error("node-datachannel is a native add-on"); });

module.exports = {};
