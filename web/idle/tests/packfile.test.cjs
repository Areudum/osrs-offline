// node --test web/idle/tests/packfile.test.cjs
// The website's packs live in browser files (runtime/packfile.js), not in the world's memory:
// stored once from the download, never used when cut short, read the same, and given up for
// memory when anything about them fails.
const assert = require("node:assert/strict");
const { test, beforeEach } = require("node:test");

class FakeFile {
  constructor() { this.bytes = new Uint8Array(0); this.open = false; this.broken = false; }
}
let dir, fetches, full;
const notFound = () => Object.assign(new Error("none"), { name: "NotFoundError" });
globalThis.FileSystemFileHandle = class {
  constructor(file) { this.file = file; }
  async getFile() { return { size: this.file.bytes.length }; }
  async createSyncAccessHandle() {
    const file = this.file;
    if (file.open) throw Object.assign(new Error("busy"), { name: "NoModificationAllowedError" });
    file.open = true;
    return {
      read(into, { at }) {
        if (file.broken) throw new Error("gone");
        const part = file.bytes.subarray(at, at + into.length);
        into.set(part);
        return part.length;
      },
      write(bytes, { at }) {
        if (full && at + bytes.length > full) return 0;
        const next = new Uint8Array(Math.max(file.bytes.length, at + bytes.length));
        next.set(file.bytes);
        next.set(bytes, at);
        file.bytes = next;
        return bytes.length;
      },
      truncate(n) { file.bytes = file.bytes.slice(0, n); },
      flush() {},
      close() { file.open = false; },
    };
  }
};
const directory = {
  async getFileHandle(name, options) {
    if (!dir.has(name)) { if (!options?.create) throw notFound(); dir.set(name, new FakeFile()); }
    return new FileSystemFileHandle(dir.get(name));
  },
  async *keys() { yield* [...dir.keys()]; },
  async removeEntry(name) { dir.delete(name); },
};
Object.defineProperty(globalThis, "navigator", { configurable: true, value: { storage: { getDirectory: async () => ({
  getDirectoryHandle: async () => directory,
  removeEntry: async () => dir.clear(),
}) } } });

const { openPack, forgetPacks, FileBytes } = require("../runtime/packfile");
const URL_A = "http://site.local/game/idle/server.aaaaaaaaaaaa.pack";
const URL_B = "http://site.local/game/idle/server.bbbbbbbbbbbb.pack";
const CACHE = "http://site.local/game/idle/cache.cccccccccccc.pack";
const body = Uint8Array.from({ length: 1000 }, (_, i) => i % 251);

beforeEach(() => {
  dir = new Map();
  fetches = 0;
  full = 0;
  globalThis.fetch = async () => { fetches++; return new Response(body, { headers: { "content-length": "1000" } }); };
});

test("stored from the download once, then read without it", async () => {
  const first = await openPack(URL_A);
  assert.deepEqual(new FileBytes(first, 10).subarray(5, 8), body.slice(15, 18));
  first.handle.close();
  const again = await openPack(URL_A);
  assert.equal(fetches, 1);
  assert.deepEqual(again.read(0, 1000), body);
});

test("a download cut short is not used and is fetched again", async () => {
  const pack = await openPack(URL_A);
  pack.handle.close();
  const file = [...dir.values()][0];
  file.bytes = file.bytes.slice(0, 600);
  assert.deepEqual((await openPack(URL_A)).read(0, 1000), body);
  assert.equal(fetches, 2);
});

test("a new version takes the old one's place, other packs stay", async () => {
  for (const url of [URL_A, CACHE, URL_B]) (await openPack(url)).handle.close();
  assert.deepEqual([...dir.keys()].map((name) => name.split("~").pop()).sort(), ["cache.cccccccccccc.pack", "server.bbbbbbbbbbbb.pack"]);
});

test("no room, or no such files: the caller keeps the pack in memory", async () => {
  full = 500;
  assert.equal(await openPack(URL_A), null);
  full = 0;
  assert.ok(await openPack(CACHE), "the next try starts over");
  assert.equal(await openPack("http://site.local/game/idle/server.pack"), null, "a name without a hash can go stale");
});

test("a file that stops reading: the whole pack comes back into memory", async () => {
  const pack = await openPack(URL_A);
  [...dir.values()][0].broken = true;
  globalThis.XMLHttpRequest = class { open() {} send() { this.status = 200; this.response = body.slice().buffer; } };
  assert.deepEqual(pack.read(100, 50), body.slice(100, 150));
  assert.ok(pack.memory);
});

test("a failed start forgets the stored packs", async () => {
  const pack = await openPack(URL_A);
  await forgetPacks([pack]);
  assert.equal(dir.size, 0);
});
