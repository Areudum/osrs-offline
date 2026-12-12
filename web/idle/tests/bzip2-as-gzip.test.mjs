// node --test web/idle/tests/bzip2-as-gzip.test.mjs   (after `yarn --cwd server build`, with the game cache)
// pack.mjs stores the cache's bzip2 containers as gzip: the server must read the same bytes from them.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { bzip2AsGzip } from "../scripts/bzip2-as-gzip.mjs";

const SERVER = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../server");
const require = createRequire(import.meta.url);
const dist = (p) => path.join(SERVER, "dist/game/cache/codec/rs", p);
const built = fs.existsSync(dist("cache/Container.js"));
const target = fs.existsSync(path.join(SERVER, "target.txt")) ? fs.readFileSync(path.join(SERVER, "target.txt"), "utf8").trim() : "";
const cacheDir = path.join(SERVER, "caches", target);
const haveCache = built && target && fs.existsSync(path.join(cacheDir, "main_file_cache.dat2"));

/** The configs index's archives (bzip2 in the OSRS cache), read as pack.mjs reads them. */
function configArchives(limit) {
  const idx = fs.readFileSync(path.join(cacheDir, "main_file_cache.idx2"));
  const dat2 = fs.openSync(path.join(cacheDir, "main_file_cache.dat2"), "r");
  const out = [];
  try {
    for (let id = 0; id < idx.length / 6 && out.length < limit; id++) {
      const size = idx.readUIntBE(id * 6, 3);
      let sector = idx.readUIntBE(id * 6 + 3, 3);
      if (size <= 0 || sector <= 0) continue;
      const data = Buffer.alloc(size);
      for (let done = 0; done < size;) {
        const n = Math.min(512, size - done);
        const block = Buffer.alloc(8 + n);
        fs.readSync(dat2, block, 0, 8 + n, sector * 520);
        block.copy(data, done, 8, 8 + n);
        done += n;
        sector = block.readUIntBE(4, 3);
      }
      out.push(data);
    }
  } finally {
    fs.closeSync(dat2);
  }
  return out;
}

test("bzip2 containers read the same as gzip ones", { skip: !haveCache && "needs the server build and its game cache" }, () => {
  const { Bzip2 } = require(dist("compression/Bzip2.js"));
  const { Container } = require(dist("cache/Container.js"));
  const { ByteBuffer } = require(dist("io/ByteBuffer.js"));
  const decode = (bytes) => Buffer.from(Container.decode(new ByteBuffer(new Int8Array(bytes.buffer, bytes.byteOffset, bytes.length))).data);
  let checked = 0;
  for (const original of configArchives(40)) {
    const packed = bzip2AsGzip(original, Bzip2);
    if (original[0] !== 1) { assert.equal(packed, original, "only bzip2 containers change"); continue; }
    assert.equal(packed[0], 2);
    assert.deepEqual(decode(packed), decode(original));
    assert.deepEqual(packed.subarray(packed.length - (original.length - 9 - original.readUInt32BE(1))), original.subarray(9 + original.readUInt32BE(1)), "version trailer kept");
    checked++;
  }
  assert.ok(checked > 0, "the configs index has bzip2 containers");
});

test("unreadable bzip2 comes back as it is", () => {
  const broken = Buffer.from([1, 0, 0, 0, 4, 0, 0, 0, 8, 1, 2, 3, 4]);
  const Bzip2 = { decompress() { throw new Error("bad block"); } };
  assert.equal(bzip2AsGzip(broken, Bzip2), broken);
  const gzip = Buffer.from([2, 0, 0, 0, 1, 0, 0, 0, 1, 0]);
  assert.equal(bzip2AsGzip(gzip, Bzip2), gzip);
});
