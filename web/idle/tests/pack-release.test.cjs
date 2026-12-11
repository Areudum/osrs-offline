// node --test web/idle/tests/pack-release.test.cjs
// The iPhone app lets go of the world's two packs once it has booted (runtime/vfs.js,
// runtime/cachestore.js): later reads come from the app's copy, a range at a time, and read the same.
const assert = require("node:assert/strict");
const zlib = require("node:zlib");
const { test } = require("node:test");

const served = new Map(); // url -> { bytes, honourRange }
let requests = 0;
globalThis.XMLHttpRequest = class {
  open(method, url, async) { assert.equal(async, false); this.url = url; this.headers = {}; }
  setRequestHeader(name, value) { this.headers[name.toLowerCase()] = value; }
  send() {
    requests++;
    const file = served.get(this.url);
    if (!file) { this.status = 404; this.response = new ArrayBuffer(0); return; }
    const m = /^bytes=(\d+)-(\d+)$/.exec(this.headers.range ?? "");
    if (!m || !file.honourRange) { this.status = 200; this.response = file.bytes.slice().buffer; return; }
    this.status = 206;
    this.response = file.bytes.slice(Number(m[1]), Number(m[2]) + 1).buffer;
  }
};

function serverPack(files, lazy) {
  const bodies = [];
  const header = { files: [], dirs: [], lazy: {} };
  let offset = 0;
  for (const [path, text] of Object.entries(files)) {
    const data = Buffer.from(text);
    const stored = zlib.deflateRawSync(data);
    header.files.push([path, offset, stored.length, data.length]);
    bodies.push(stored);
    offset += stored.length;
  }
  for (const [path, object] of Object.entries(lazy)) {
    header.lazy[path] = Object.entries(object).map(([key, value]) => {
      const text = Buffer.from(JSON.stringify(value));
      bodies.push(text);
      const entry = [key, offset, text.length, text.length];
      offset += text.length;
      return entry;
    });
    header.files.push([path, 0, 0, 0]);
  }
  const head = Buffer.from(JSON.stringify(header));
  const length = Buffer.alloc(4);
  length.writeUInt32LE(head.length);
  return new Uint8Array(Buffer.concat([length, head, ...bodies]));
}

test("server pack: files and lazy JSON read the same once released", () => {
  const vfs = require("../runtime/vfs");
  const url = "http://app.local/idle/server.pack";
  const bytes = serverPack({ "data/a.json": '{"a":1}', "plugins/b.js": "x".repeat(5000) }, { "data/big.json": { one: { n: 1 }, two: [2] } });
  served.set(url, { bytes, honourRange: true });
  vfs.mountPack(bytes.slice().buffer);
  const big = vfs.lazyJson(vfs.files.get("/srv/data/big.json"));
  const text = (p) => new TextDecoder().decode(vfs.contents(vfs.files.get(p)));
  const before = [text("/srv/data/a.json"), text("/srv/plugins/b.js")];
  assert.equal(vfs.releasePack(url), true);
  const reads = requests;
  assert.deepEqual([text("/srv/data/a.json"), text("/srv/plugins/b.js")], before);
  assert.deepEqual(big.two, [2], "a lazy object made before the release reads through it");
  assert.deepEqual(JSON.parse(text("/srv/data/big.json")), { one: { n: 1 }, two: [2] }, "the whole text in one read");
  assert.ok(requests > reads, "read from the page after the release");
});

test("cache pack: archives and idx files read the same once released; no release without Range", () => {
  const cachestore = require("../runtime/cachestore");
  const idx = Buffer.alloc(12);
  const archive = Buffer.from([1, 2, 3, 4, 5]);
  const header = Buffer.from(JSON.stringify({ name: "t", idx: { 5: [0, 12] }, archives: { 5: { 1: [12, 5] } } }));
  const length = Buffer.alloc(4);
  length.writeUInt32LE(header.length);
  const bytes = new Uint8Array(Buffer.concat([length, header, idx, archive]));
  const url = "http://app.local/idle/cache.pack";
  served.set(url, { bytes, honourRange: false });
  cachestore.mountCachePack(bytes.slice().buffer, "http://app.local/dat2", url);
  const store = new cachestore.FileStore();
  assert.deepEqual([...store.read(5, 1)], [1, 2, 3, 4, 5]);
  assert.equal(cachestore.releaseCachePack(), false, "a server that ignores Range keeps the pack in memory");
  served.get(url).honourRange = true;
  assert.equal(cachestore.releaseCachePack(), true);
  assert.deepEqual([...store.read(5, 1)], [1, 2, 3, 4, 5]);
  assert.deepEqual([...new cachestore.FileStore().read(5, 1)], [1, 2, 3, 4, 5], "a store made after the release");
  assert.equal(cachestore.stats().released, true);
});
