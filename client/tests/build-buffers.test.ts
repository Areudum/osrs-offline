import assert from "node:assert/strict";
import { test } from "node:test";

import { DataBuffer } from "../game/buffer/DataBuffer";
import { freeBuildBuffer, takeBuildBufferStats } from "../render/buffer/BuildBuffers";
import { SceneBuffer } from "../render/buffer/SceneBuffer";
import { VertexIndexTable } from "../render/buffer/VertexBuffer";

const MB = 1 << 20;

test("a freed build buffer gives its memory back without a collection", () => {
    const before = process.memoryUsage.rss();
    const buffers = Array.from({ length: 8 }, () => new ArrayBuffer(16 * MB));
    for (const buffer of buffers) new Uint8Array(buffer).fill(1);
    assert.ok(process.memoryUsage.rss() - before >= 120 * MB);
    for (const buffer of buffers) freeBuildBuffer(buffer);
    assert.ok(process.memoryUsage.rss() - before < 32 * MB, "128 MB went back at once");
    for (const buffer of buffers) assert.equal(buffer.byteLength, 0);
    // Freeing twice, or freeing a small buffer, is harmless.
    freeBuildBuffer(buffers[0]);
    const small = new ArrayBuffer(1024);
    freeBuildBuffer(small);
    assert.equal(small.byteLength, 1024);
});

test("a map build's buffer keeps its contents across growth and is empty after release()", () => {
    takeBuildBufferStats();
    const scene = new SceneBuffer({} as any, new Map(), 1000, false, true);
    for (let i = 0; i < 200_000; i++) scene.vertexBuf.addVertex(i % 4000, i >> 6, i % 77, i & 0xffff, 0, 0, 0, -1);
    assert.equal(scene.vertexBuf.offset, 200_000);
    const plain = new SceneBuffer({} as any, new Map(), 1000);
    for (let i = 0; i < 200_000; i++) plain.vertexBuf.addVertex(i % 4000, i >> 6, i % 77, i & 0xffff, 0, 0, 0, -1);
    assert.deepEqual(scene.vertexBuf.byteArray(), plain.vertexBuf.byteArray(), "same packed vertices as a plain buffer");
    const copy = scene.vertexBuf.byteArray().slice();
    scene.release();
    assert.equal(scene.vertexBuf.bytes.byteLength, 0);
    assert.equal(scene.indices.length, 0);
    assert.equal(copy.length, plain.vertexBuf.byteArray().length, "a copy taken before release() stays");
    const stats = takeBuildBufferStats();
    assert.ok(stats.freedMb > 0);
});

test("a buffer that is not recycled is never freed under its views", () => {
    const buffer = new DataBuffer(12, 100000);
    const view = buffer.bytes;
    buffer.offset = 100000;
    buffer.ensureSize(1);
    buffer.release();
    assert.equal(view.byteLength, 1_200_000, "the old memory is left to the collector");
    assert.notEqual(buffer.bytes.byteLength, 0, "release() leaves a buffer that is not recycled alone");
});

test("the vertex dedupe table answers like a Map across growth and after release()", () => {
    const table = new VertexIndexTable();
    const reference = new Map<number, number>();
    for (let i = 0; i < 300_000; i++) {
        const key = Math.imul(i, 0x9e3779b1) | 0;
        table.set(key, i);
        reference.set(key, i);
    }
    for (const [key, value] of reference) assert.equal(table.get(key), value);
    table.release();
    assert.equal(table.size, 0);
    assert.equal(table.get(Math.imul(5, 0x9e3779b1) | 0), undefined);
    table.set(7, 1);
    assert.equal(table.get(7), 1, "a released table can be used again");
});
