// cd client && npx tsx tests/scene-build-scratch.test.ts
// A scene build's typed scratch: the index list, and the closed-mesh check against a plain one.
import assert from "node:assert/strict";
import { IndexList } from "../render/buffer/IndexList";
import { SceneBuffer } from "../render/buffer/SceneBuffer";
import { isClosedMesh } from "../render/loader/FarScene";

const list = new IndexList(true);
const expected: number[] = [];
for (let i = 0; i < 40_000; i++) {
    if (i % 3 === 0) { list.pushFace(i, i + 1, i + 2); expected.push(i, i + 1, i + 2); }
    else { list.push(i); expected.push(i); }
}
assert.deepEqual([...list.toArray()], expected);
const moved = new IndexList();
moved.push(7);
moved.pushMoved(list.values, list.length, 100);
assert.deepEqual([...moved.toArray()], [7, ...expected.map((i) => i + 100)]);
list.clear();
assert.equal(list.toArray().length, 0);
list.push(5);
assert.deepEqual([...list.toArray()], [5]);
list.release();
assert.equal(list.length, 0);
list.push(6);
assert.deepEqual([...list.toArray()], [6]);

const buffer = new SceneBuffer({} as any, new Map(), 16, false, true);
for (let i = 0; i < 50_000; i++) buffer.indices.push(buffer.vertexBuf.addVertex(i % 999, i >> 9, 3, i & 0x7fff, 255, 0, 0, -1));
const bytes = buffer.vertexBuf.byteArray().slice(), indices = buffer.indices.toArray();
const taken = buffer.takeGeometry();
assert.deepEqual(taken.vertices, bytes);
assert.deepEqual(taken.indices, indices);
assert.equal(buffer.vertexCount() + buffer.indices.length, 0, "the buffer is let go of");

/** The same rule in Maps and strings. */
function closed(m: any): boolean {
    const at = (i: number) => `${m.verticesX[i]},${m.verticesY[i]},${m.verticesZ[i]}`;
    for (const axis of [m.verticesX, m.verticesY, m.verticesZ]) for (const v of axis) if (v < -65536 || v >= 65536) return false;
    const edges = new Map<string, number>();
    for (let f = 0; f < m.faceCount; f++) {
        if (m.faceColors3[f] === -2) continue;
        const c = [at(m.indices1[f]), at(m.indices2[f]), at(m.indices3[f])];
        for (let e = 0; e < 3; e++) {
            const [p, q] = [c[e], c[(e + 1) % 3]].sort();
            if (p !== q) edges.set(`${p}|${q}`, (edges.get(`${p}|${q}`) ?? 0) + 1);
        }
    }
    return edges.size > 0 && [...edges.values()].every((n) => n === 2);
}
let seed = 1;
const random = (n: number) => (seed = (Math.imul(seed, 1103515245) + 12345) >>> 0) % n;
/** A lat/long ball of boxes (closed), with split vertices; then maybe a face hidden or moved. */
function ball(rings: number, sides: number): any {
    const x: number[] = [], y: number[] = [], z: number[] = [], a: number[] = [], b: number[] = [], c: number[] = [];
    const point = (r: number, s: number) => {
        const angle = ((s % sides) / sides) * Math.PI * 2, tilt = (r / rings) * Math.PI;
        x.push(Math.round(Math.sin(tilt) * Math.cos(angle) * 900)); y.push(Math.round(Math.cos(tilt) * 900)); z.push(Math.round(Math.sin(tilt) * Math.sin(angle) * 900));
        return x.length - 1;
    };
    for (let r = 0; r < rings; r++) for (let s = 0; s < sides; s++) {
        if (r < rings - 1) { a.push(point(r, s)); b.push(point(r + 1, s)); c.push(point(r + 1, s + 1)); }
        if (r > 0) { a.push(point(r, s)); b.push(point(r + 1, s + 1)); c.push(point(r, s + 1)); }
    }
    return { verticesCount: x.length, verticesX: Int32Array.from(x), verticesY: Int32Array.from(y), verticesZ: Int32Array.from(z),
        faceCount: a.length, indices1: Int32Array.from(a), indices2: Int32Array.from(b), indices3: Int32Array.from(c), faceColors3: new Int32Array(a.length) };
}
let closedOnes = 0;
for (let n = 0; n < 400; n++) {
    const model = ball(2 + random(9), 3 + random(14));
    if (random(3) === 0) model.faceColors3[random(model.faceCount)] = -2;
    if (random(3) === 0) model.verticesX[random(model.verticesCount)] += random(3);
    if (random(20) === 0) model.verticesY[0] = 70_000;
    const want = closed(model);
    if (want) closedOnes++;
    assert.equal(isClosedMesh(model), want, `mesh ${n}`);
}
assert.ok(closedOnes > 50 && closedOnes < 350, `${closedOnes} closed`);
console.log("ok: index list, taken geometry, closed meshes");
