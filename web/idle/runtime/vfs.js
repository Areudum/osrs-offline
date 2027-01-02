/**
 * The server's file system inside the browser worker.
 *
 * Read-only files come from the server pack (deflated one by one, unpacked when first read).
 * Anything the server writes lives in memory and, under the persisted roots (saves, world edits),
 * is written back to IndexedDB so it survives closing the app. Paths are POSIX, rooted at "/srv"
 * (the server folder, the process's working directory).
 */
const { inflateSync } = require("fflate");
const lazyjson = require("./lazyjson");
const { RangeBytes, sameBytes } = require("./rangeread");
const { FileBytes, PackFile } = require("./packfile");

const ROOT = "/srv";
const PERSISTED = ["/srv/data/saves", "/srv/data/map-edits", "/srv/data/world.local.json", "/srv/logs-persist"];

const files = new Map(); // path -> { data?: Uint8Array, packed?: [offset, length, size], size, mtimeMs, virtual?: object }
const dirs = new Map(); // path -> Set(child names)
let packBytes = null; // the file bodies: a Uint8Array, FileBytes (packfile.js), or RangeBytes once released
let packBase = 0; // where the bodies start in the pack file
// What lazy JSON objects read through, so they follow packBytes when it is released.
const packView = { subarray: (start, end) => packBytes.subarray(start, end) };
const dirty = new Set();
const deleted = new Set();

function normalize(p) {
  p = String(p);
  if (p.startsWith("file://")) p = decodeURIComponent(p.slice(7));
  if (!p.startsWith("/")) p = `${ROOT}/${p}`;
  const parts = [];
  for (const part of p.split("/")) {
    if (!part || part === ".") continue;
    if (part === "..") parts.pop();
    else parts.push(part);
  }
  return `/${parts.join("/")}`;
}

function parent(p) {
  const i = p.lastIndexOf("/");
  return i <= 0 ? "/" : p.slice(0, i);
}

function ensureDir(p) {
  if (dirs.has(p)) return;
  if (p !== "/") {
    ensureDir(parent(p));
    dirs.get(parent(p)).add(p.slice(p.lastIndexOf("/") + 1));
  }
  dirs.set(p, new Set());
}

function linkFile(p) {
  ensureDir(parent(p));
  dirs.get(parent(p)).add(p.slice(p.lastIndexOf("/") + 1));
}

/** Loads the server pack, in memory or a stored file: [u32 header length][header JSON][deflated file bodies]. */
function mountPack(source) {
  const bytes = source instanceof PackFile ? new FileBytes(source, 0) : new Uint8Array(source);
  const start = bytes.subarray(0, 4);
  const headerLength = new DataView(start.buffer, start.byteOffset, 4).getUint32(0, true);
  const header = JSON.parse(new TextDecoder().decode(bytes.subarray(4, 4 + headerLength)));
  packBase = 4 + headerLength;
  packBytes = source instanceof PackFile ? new FileBytes(source, packBase) : bytes.subarray(packBase);
  const now = Date.now();
  for (const [path, offset, length, size] of header.files) {
    const p = normalize(path);
    const lazy = header.lazy?.[path];
    files.set(p, lazy
      ? { lazy: new Map(lazy.map(([key, ...at]) => [key, at])), size, mtimeMs: now }
      : { packed: [offset, length, size], size, mtimeMs: now });
    linkFile(p);
  }
  for (const dir of header.dirs ?? []) ensureDir(normalize(dir));
  return header;
}

// Unpacked read-only files, most recently read last. Most files are read once at boot (code is
// compiled, data parsed), so keeping every one unpacked held a second copy of the pack (about
// 45 MB on a phone, where the page's memory is tight). The few read again stay here.
const unpacked = new Map(); // entry -> Uint8Array
const UNPACKED_BUDGET = 8 * 1024 * 1024;
const UNPACKED_IDLE_MS = 30_000;
let unpackedBytes = 0;
let unpackedAt = 0;
let unpackedTimer = null;

/** The kept files go once nothing unpacked one for a while: most of them were read at startup. */
function forgetUnpackedWhenIdle() {
  unpackedAt = Date.now();
  if (unpackedTimer !== null) return;
  const check = () => {
    const left = unpackedAt + UNPACKED_IDLE_MS - Date.now();
    unpackedTimer = left > 0 ? setTimeout(check, left) : null;
    unpackedTimer?.unref?.();
    if (left > 0) return;
    unpacked.clear();
    unpackedBytes = 0;
  };
  unpackedTimer = setTimeout(check, UNPACKED_IDLE_MS);
  unpackedTimer.unref?.(); // Node (tests)
}

/** Gives a buffer nothing else uses back at once, not at some later garbage collection. */
function free(bytes) {
  const { buffer } = bytes;
  if (buffer instanceof ArrayBuffer && typeof buffer.transfer === "function" && !buffer.detached && bytes.length === buffer.byteLength) buffer.transfer(0);
}

/** A packed file's bytes, in an array of their own. */
function unpack([offset, length, size]) {
  const body = packBytes.subarray(offset, offset + length);
  const own = !(packBytes instanceof Uint8Array); // read for this call alone (a stored file, a range)
  if (length === size) return own ? body : body.slice();
  const data = inflateSync(body, { out: new Uint8Array(size) });
  if (own) free(body);
  return data;
}

/** A file read once as text (code, data parsed at startup): its bytes are not kept. */
function text(entry) {
  if (!entry.packed || unpacked.has(entry)) return new TextDecoder().decode(contents(entry));
  const data = unpack(entry.packed);
  const out = new TextDecoder().decode(data);
  free(data);
  return out;
}

function contents(entry) {
  if (entry.data) return entry.data;
  if (entry.packed) {
    const kept = unpacked.get(entry);
    if (kept) {
      unpacked.delete(entry);
      unpacked.set(entry, kept);
      return kept;
    }
    const data = unpack(entry.packed);
    const size = data.length;
    if (size <= UNPACKED_BUDGET / 4) {
      unpacked.set(entry, data);
      unpackedBytes += data.length;
      forgetUnpackedWhenIdle();
      for (const [old, bytes] of unpacked) {
        if (unpackedBytes <= UNPACKED_BUDGET) break;
        unpacked.delete(old);
        unpackedBytes -= bytes.length;
      }
    }
    return data;
  }
  if (entry.lazy) return new TextEncoder().encode(lazyjson.lazyText(packView, entry.lazy)); // fs readers: the whole text, not kept
  if (entry.virtual) throw Object.assign(new Error(`EVIRTUAL: ${entry.virtual.name} is read through its store`), { code: "EVIRTUAL" });
  return new Uint8Array(0);
}

function isPersisted(p) {
  return PERSISTED.some((root) => p === root || p.startsWith(`${root}/`));
}

function markDirty(p) {
  if (!isPersisted(p)) return;
  deleted.delete(p);
  dirty.add(p);
  scheduleFlush();
}

function markDeleted(p) {
  if (!isPersisted(p)) return;
  dirty.delete(p);
  deleted.add(p);
  scheduleFlush();
}

// --- IndexedDB persistence -------------------------------------------------------------------
const DB_NAME = "osrs-idle-world";
let dbPromise = null;
function db() {
  dbPromise ??= new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, 1);
    request.onupgradeneeded = () => request.result.createObjectStore("files");
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
  return dbPromise;
}

async function restorePersisted() {
  const database = await db();
  const entries = await new Promise((resolve, reject) => {
    const out = [];
    const request = database.transaction("files").objectStore("files").openCursor();
    request.onsuccess = () => {
      const cursor = request.result;
      if (!cursor) return resolve(out);
      out.push([cursor.key, cursor.value]);
      cursor.continue();
    };
    request.onerror = () => reject(request.error);
  });
  for (const [p, value] of entries) {
    if (value?.dir) {
      ensureDir(p);
      continue;
    }
    const data = new Uint8Array(value.data);
    files.set(p, { data, size: data.length, mtimeMs: value.mtimeMs ?? Date.now() });
    linkFile(p);
  }
  return entries.length;
}

let flushTimer = null;
let flushing = null;
function scheduleFlush() {
  if (flushTimer) return;
  flushTimer = setTimeout(() => {
    flushTimer = null;
    flush();
  }, 1500);
}

async function flush() {
  if (flushing) await flushing;
  if (!dirty.size && !deleted.size) return 0;
  const writes = [...dirty];
  const removals = [...deleted];
  dirty.clear();
  deleted.clear();
  flushing = (async () => {
    const database = await db();
    await new Promise((resolve, reject) => {
      const tx = database.transaction("files", "readwrite");
      const store = tx.objectStore("files");
      for (const p of writes) {
        const entry = files.get(p);
        if (entry) store.put({ data: contents(entry).slice().buffer, mtimeMs: entry.mtimeMs }, p);
        else if (dirs.has(p)) store.put({ dir: true }, p);
      }
      for (const p of removals) store.delete(p);
      tx.oncomplete = resolve;
      tx.onerror = () => reject(tx.error);
    });
  })();
  try {
    await flushing;
  } finally {
    flushing = null;
  }
  return writes.length + removals.length;
}

/** A JSON file packed key by key: an object that parses each key when read (runtime/lazyjson.js). */
function lazyJson(entry) {
  return entry?.lazy ? lazyjson.lazyObject(packView, entry.lazy) : null;
}

/**
 * Lets go of the pack in memory once the world has booted (it compiled its code and read its data
 * then): a file read later is read from `url`, the same pack, a range at a time. Only when `url`
 * answers range reads with the same bytes (the iPhone app's local server). Returns whether it did.
 */
function releasePack(url) {
  if (!(packBytes instanceof Uint8Array) || !sameBytes(url, packBase, packBytes)) return false;
  packBytes = new RangeBytes(url, packBase);
  return true;
}

module.exports = {
  ROOT, files, dirs, normalize, parent, ensureDir, linkFile, mountPack, releasePack, contents, text, lazyJson,
  markDirty, markDeleted, restorePersisted, flush, isPersisted,
};
