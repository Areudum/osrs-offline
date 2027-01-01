/**
 * The world's two packs (server sources and the game cache, about 62 MB) as files of the browser's
 * private file system, read a range at a time. Workers may read such a file synchronously, so the
 * website's world never holds a pack in memory: not while it starts (a phone's memory peak) and
 * not after. The iPhone app reads its own copy over HTTP instead (rangeread.js).
 *
 * A pack is written once, straight from the download, and ends in a trailer stored last, so one cut
 * short is never used. Names carry the content's hash (build-site.mjs); another version's files go
 * once this one is stored. Anything that fails here (no such file system, storage full, the file
 * open in another tab) leaves the caller to keep the pack in memory as before.
 */
const DIR = "idle-packs";
const MAGIC = 0x4b415049; // "IPAK"
const TRAILER = 16;
/** The world of a page just reloaded may still hold the files for a moment. */
const BUSY_TRIES = 12, BUSY_WAIT_MS = 250;

const trailerOf = (length) => {
  const bytes = new Uint8Array(TRAILER);
  const view = new DataView(bytes.buffer);
  view.setUint32(0, MAGIC, true);
  view.setFloat64(4, length, true);
  view.setUint32(12, MAGIC, true);
  return bytes;
};

/** Bytes [base, ...) of an open pack file, standing in for a Uint8Array's subarray. */
class FileBytes {
  constructor(file, base) {
    this.file = file;
    this.base = base;
  }

  subarray(start, end) {
    return this.file.read(this.base + start, end - start);
  }
}

class PackFile {
  constructor(handle, length, url) {
    this.handle = handle;
    this.length = length;
    this.url = url;
    this.memory = null; // the whole pack, should the file stop reading
  }

  read(start, length) {
    if (length <= 0) return new Uint8Array(0);
    if (!this.memory) {
      try {
        const out = new Uint8Array(length);
        let got = 0;
        while (got < length) {
          const n = this.handle.read(out.subarray(got), { at: start + got });
          if (!(n > 0)) break;
          got += n;
        }
        if (got === length) return out;
        throw new Error(`${got} of ${length} bytes at ${start}`);
      } catch (e) {
        console.warn("[worker] stored pack unreadable, back to memory:", e?.message ?? e);
        this.memory = fetchWhole(this.url, this.length);
      }
    }
    return this.memory.slice(start, start + length);
  }
}

/** The pack from the page's server or its offline copy, at once (the reader can't wait). */
function fetchWhole(url, length) {
  const xhr = new XMLHttpRequest();
  xhr.open("GET", url, false);
  xhr.responseType = "arraybuffer";
  xhr.send();
  const bytes = new Uint8Array(xhr.response ?? 0);
  if (xhr.status !== 200 || bytes.length !== length) throw new Error(`${url}: HTTP ${xhr.status}, ${bytes.length} of ${length} bytes`);
  return bytes;
}

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function openHandle(file, options) {
  for (let i = 1; ; i++) {
    try {
      return await file.createSyncAccessHandle(options);
    } catch (e) {
      if (e?.name !== "NoModificationAllowedError" || i >= BUSY_TRIES) throw e;
      await wait(BUSY_WAIT_MS);
    }
  }
}

async function packDirectory() {
  const root = await navigator.storage.getDirectory();
  return root.getDirectoryHandle(DIR, { create: true });
}

const nameOf = (url) => decodeURIComponent(new URL(url).pathname).replace(/^\//, "").replace(/\//g, "~");

/** The stored pack when it is whole, else null (and the handle closed). */
async function openStored(directory, url) {
  let file;
  try { file = await directory.getFileHandle(nameOf(url)); } catch { return null; }
  const size = (await file.getFile()).size;
  if (size <= TRAILER) return null;
  // Read-only where the browser knows the word: two tabs may then read it at once.
  const handle = await openHandle(file, { mode: "read-only" });
  const length = size - TRAILER;
  const end = new Uint8Array(TRAILER);
  const whole = trailerOf(length);
  if (handle.read(end, { at: length }) === TRAILER && whole.every((b, i) => b === end[i])) return new PackFile(handle, length, url);
  await handle.close();
  return null;
}

/** Writes `response`'s body to the pack's file as it arrives. */
async function store(directory, url, response, onBytes) {
  const file = await directory.getFileHandle(nameOf(url), { create: true });
  const handle = await openHandle(file);
  try {
    await handle.truncate(0);
    const reader = response.body.getReader();
    let length = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      if (handle.write(value, { at: length }) !== value.length) throw new Error("storage full");
      length += value.length;
      onBytes(length);
    }
    await handle.flush();
    if (handle.write(trailerOf(length), { at: length }) !== TRAILER) throw new Error("storage full");
    await handle.flush();
  } finally {
    await handle.close();
  }
}

/** Removes other versions of this pack (same folder and first name part). */
async function dropOthers(directory, url) {
  const name = nameOf(url), kind = name.replace(/\.[0-9a-f]{8,}\.pack$/, ".");
  if (kind === name) return;
  for await (const other of directory.keys()) {
    if (other !== name && other.startsWith(kind) && other.endsWith(".pack")) await directory.removeEntry(other).catch(() => {});
  }
}

/** `url`'s pack as a PackFile, downloaded into storage the first time; null when that can't be. */
async function openPack(url, onProgress = () => {}) {
  try {
    if (typeof FileSystemFileHandle === "undefined" || !FileSystemFileHandle.prototype.createSyncAccessHandle) return null;
    if (!/\.[0-9a-f]{8,}\.pack$/.test(url)) return null; // only names that change with the content
    const directory = await packDirectory();
    let pack = await openStored(directory, url);
    if (!pack) {
      const response = await fetch(url, { cache: "force-cache" });
      if (!response.ok || !response.body) return null;
      const total = Number(response.headers.get("content-length")) || 0;
      await store(directory, url, response, (n) => total && onProgress(Math.min(1, n / total)));
      pack = await openStored(directory, url);
      if (pack) await dropOthers(directory, url).catch(() => {});
    }
    return pack;
  } catch (e) {
    console.warn("[worker] packs stay in memory:", e?.name ?? "", e?.message ?? e);
    return null;
  }
}

/** Forgets every stored pack: a world that failed to start gets fresh ones at the next start. */
async function forgetPacks(packs = []) {
  for (const pack of packs) try { await pack?.handle.close(); } catch {}
  try {
    const root = await navigator.storage.getDirectory();
    await root.removeEntry(DIR, { recursive: true });
  } catch {}
}

module.exports = { openPack, forgetPacks, FileBytes, PackFile };
