import assert from "node:assert/strict";
import { TINTED_TEXTURES, tintPalette } from "../custom/items/TintedTextures";

// Darkest and brightest take the ends of the ramp; black (see-through) stays black.
const palette = [0, 0xf05a20, 0xffb944];
tintPalette(palette, [0x101010, 0x808080, 0xf0f0f0]);
assert.deepEqual(palette, [0, 0x101010, 0xf0f0f0]);

// With the 216 of the cache, 32 for gear and the white layer, everything fits in 256 layers.
assert.ok(216 + 32 + 1 + TINTED_TEXTURES.length <= 256);
assert.equal(new Set(TINTED_TEXTURES.map(({ id }) => id)).size, TINTED_TEXTURES.length);
console.log("tinted textures ok");
