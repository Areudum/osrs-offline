// cd client && npx tsx tests/low-garbage-helpers.test.ts
// Base64 and the sound filter's 64-bit multiply, written without an object per byte or product.
import assert from "node:assert/strict";
import { base64FromBytes, bytesFromBase64 } from "../common/utils/Base64";
import { multiplyAsLong } from "../rs/audio/legacy/Instrument";

for (const length of [0, 1, 2, 3, 0x2000, 0x2001, 70_000]) {
    const bytes = Uint8Array.from({ length }, (_, i) => (i * 31) ^ (i >> 7));
    const text = Buffer.from(bytes).toString("base64");
    assert.equal(base64FromBytes(bytes), text);
    assert.ok(Buffer.from(bytesFromBase64(text).buffer).equals(Buffer.from(bytes)));
    assert.equal(base64FromBytes(new Int8Array(bytes.buffer, 0, length)), text);
}
assert.throws(() => bytesFromBase64("not base64!"));

const edges = [0, 1, -1, 65535, 65536, -65536, -65537, 2147483647, -2147483648];
const values = [...edges];
for (let i = 0, seed = 7; i < 3000; i++) values.push((seed = (Math.imul(seed, 1103515245) + 12345) | 0) >> (i % 24));
for (let i = 0; i < values.length; i++) for (const b of [...edges, values[(i * 7) % values.length]]) {
    assert.equal(multiplyAsLong(values[i], b) + 0, Number((BigInt(values[i]) * BigInt(b)) >> 16n), `${values[i]} * ${b}`);
}
console.log("ok: base64, 64-bit filter multiply");
