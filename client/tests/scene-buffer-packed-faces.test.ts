import assert from "node:assert/strict";
import { Model } from "../rs/model/Model";

(globalThis as any).self = globalThis;
const { SceneBuffer, getModelFacesFiltered, countModelFaces, getModelFaces, isModelFaceTransparent } =
    require("../render/buffer/SceneBuffer");
const { VertexIndexTable } = require("../render/buffer/VertexBuffer");

// addModelAnimFrame reads faces into shared typed arrays instead of one object per face; the
// geometry must be byte for byte what addModel makes from getModelFacesFiltered, including the
// priority order of translucent faces.
let seed = 7;
const random = (n: number) => {
    seed = (seed * 1103515245 + 12345) & 0x7fffffff;
    return seed % n;
};
function model(faces: number, vertices: number): Model {
    const m = new Model();
    m.verticesCount = m.usedVertexCount = vertices;
    m.faceCount = faces;
    m.verticesX = new Int32Array(vertices).map(() => random(512) - 256);
    m.verticesY = new Int32Array(vertices).map(() => -random(256));
    m.verticesZ = new Int32Array(vertices).map(() => random(512) - 256);
    m.indices1 = new Int32Array(faces).map(() => random(vertices));
    m.indices2 = new Int32Array(faces).map(() => random(vertices));
    m.indices3 = new Int32Array(faces).map(() => random(vertices));
    m.faceColors1 = new Int32Array(faces).map(() => random(65000));
    m.faceColors2 = new Int32Array(faces).map(() => random(65000));
    m.faceColors3 = new Int32Array(faces).map(() => [-1, -2, random(65000), random(65000)][random(4)]);
    m.faceAlphas = new Int8Array(faces).map(() => [0, 0, 0, 100, -1][random(5)]);
    m.faceRenderPriorities = new Int8Array(faces).map(() => random(3));
    return m;
}
const textures = { isTransparent: () => false } as any;
for (let round = 0; round < 20; round++) {
    const m = model(200 + random(400), 50 + random(100));
    if (round % 3 === 0) m.faceRenderLayers = new Uint8Array(m.faceCount).map(() => random(4));
    for (const transparent of [false, true]) {
        const packed = new SceneBuffer(textures, new Map(), 16);
        const objects = new SceneBuffer(textures, new Map(), 16);
        packed.addModelAnimFrame(m, transparent);
        objects.addModel(m, getModelFacesFiltered(m, textures, transparent));
        assert.deepEqual(packed.indices, objects.indices, `indices, round ${round} transparent ${transparent}`);
        assert.deepEqual(packed.vertexBuf.byteArray(), objects.vertexBuf.byteArray(), "vertices");
    }
    const counts = new Int32Array(2);
    countModelFaces(m, textures, counts);
    const faces = getModelFaces(m);
    assert.equal(counts[0], faces.filter((f: any) => !isModelFaceTransparent(textures, f)).length);
    assert.equal(counts[1], faces.filter((f: any) => isModelFaceTransparent(textures, f)).length);
}

// The vertex lookup table answers as a Map would.
const table = new VertexIndexTable();
const reference = new Map<number, number>();
for (let i = 0; i < 50_000; i++) {
    const key = (random(0x7fffffff) - random(0x7fffffff)) | 0;
    if (random(3) === 0) {
        assert.equal(table.get(key), reference.get(key));
    } else {
        table.set(key, i);
        reference.set(key, i);
    }
}
assert.equal(table.size, reference.size);
for (const [key, value] of reference) assert.equal(table.get(key), value);
assert.deepEqual([...table.keys()].sort((a, b) => a - b), [...reference.keys()].sort((a, b) => a - b));
table.clear();
assert.equal(table.get([...reference.keys()][0]), undefined);
console.log("scene buffer packed faces ok");
