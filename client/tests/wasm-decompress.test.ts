// cd client && npx tsx tests/wasm-decompress.test.ts
// The WebAssembly decompressors read right, before and after a grown one is swapped for a fresh one.
import assert from "node:assert/strict";
import fs from "node:fs";
import Module from "node:module";
import zlib from "node:zlib";
import { mock } from "node:test";

const wasmPath = require.resolve("wasm-gzip/wasm_gzip.wasm");
(Module as any)._extensions[".wasm"] = (module: any, file: string) => (module.exports = file);
globalThis.fetch = (async (url: string) => new Response(fs.readFileSync(url))) as any;
mock.timers.enable({ apis: ["setTimeout", "Date"] });

(async () => {
    assert.ok(fs.existsSync(wasmPath));
    const { Gzip } = require("../rs/compression/Gzip.web") as typeof import("../rs/compression/Gzip.web");
    const small = Buffer.from("a map square ".repeat(40));
    const big = Buffer.alloc(3_000_000);
    for (let i = 0; i < big.length; i++) big[i] = (i * 7 + (i >> 9)) & 255;
    const read = (data: Buffer) => assert.ok(Buffer.from(Gzip.decompress(zlib.gzipSync(data)).buffer as ArrayBuffer).equals(data));
    read(small); // pako, until the module is there
    await Gzip.initWasm();
    const memory = () => (Gzip as any).exports.memory.buffer.byteLength as number;
    const fresh = memory();
    read(small);
    read(big);
    read(small);
    assert.ok(memory() > 3 << 20, "the big one grew it");
    const grown = (Gzip as any).exports;
    mock.timers.tick(3000);
    read(small); // still in use: not yet
    mock.timers.tick(3000);
    assert.equal((Gzip as any).exports, grown);
    mock.timers.tick(2000);
    for (let i = 0; i < 50 && (Gzip as any).exports === grown; i++) await new Promise((r) => setImmediate(r));
    assert.ok(memory() <= fresh + 65536, `a fresh one (${memory()} bytes)`);
    read(small);
    read(big);
    assert.throws(() => Gzip.decompress(Uint8Array.from([1, 2, 3, 4])), /Failed to decompress gzip/);
    read(small);
    console.log("ok: wasm gzip reads right and gives its memory back");
})();
