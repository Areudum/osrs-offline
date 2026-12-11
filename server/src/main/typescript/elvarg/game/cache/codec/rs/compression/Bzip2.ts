/**
 * bzip2 decoding for cache containers (stored without the "BZh1" stream header).
 *
 * A small decoder of our own: the npm decoder this replaced allocated a 3.6 MB and a 0.9 MB
 * buffer for every 100 KB block and moved-to-front with Array.splice, so the eight config
 * archives a world loads made about 450 MB of short-lived buffers, a large part of the
 * memory peak while the world starts. Here the work buffers are allocated once and the output
 * is written straight into one array of the size the container states.
 */
const MAX_BLOCK = 900_000;
const MAX_GROUPS = 6;
const MAX_SYMBOLS = 258;
const MAX_CODE_BITS = 20;
const GROUP_SIZE = 50;

let tt: Uint32Array | null = null;
const selectors = new Uint8Array(32768);
const selectorMtf = new Uint8Array(MAX_GROUPS);
const symbolMtf = new Uint8Array(256);
const symToByte = new Uint8Array(256);
const byteCount = new Int32Array(256);
const codeLengths = new Uint8Array(MAX_SYMBOLS);
const lengthCount = new Int32Array(MAX_CODE_BITS + 2);
const limit = new Int32Array(MAX_GROUPS * (MAX_CODE_BITS + 2));
const base = new Int32Array(MAX_GROUPS * (MAX_CODE_BITS + 2));
const perm = new Uint16Array(MAX_GROUPS * MAX_SYMBOLS);
const minLens = new Int32Array(MAX_GROUPS);
const maxLens = new Int32Array(MAX_GROUPS);

class BitReader {
    private pos = 0;
    private bitBuf = 0;
    private bitCount = 0;

    constructor(private readonly data: Uint8Array) {}

    bits(n: number): number {
        while (this.bitCount < n) {
            // Past the end reads zeros, as a truncated stream would fail its block checks.
            const byte = this.pos < this.data.length ? this.data[this.pos] : 0;
            this.pos++;
            this.bitBuf = ((this.bitBuf << 8) | byte) >>> 0;
            this.bitCount += 8;
        }
        this.bitCount -= n;
        return (this.bitBuf >>> this.bitCount) & ((1 << n) - 1);
    }

    bit(): number {
        return this.bits(1);
    }
}

class Output {
    bytes: Uint8Array;
    length = 0;

    constructor(capacity: number) {
        this.bytes = new Uint8Array(Math.max(capacity, 1));
    }

    ensure(extra: number): void {
        if (this.length + extra <= this.bytes.length) return;
        const grown = new Uint8Array(Math.max(this.bytes.length * 2, this.length + extra));
        grown.set(this.bytes.subarray(0, this.length));
        this.bytes = grown;
    }
}

/** Decodes one block into `out`; false at the end-of-stream marker. */
function decodeBlock(reader: BitReader, out: Output): boolean {
    const magicHigh = reader.bits(24);
    const magicLow = reader.bits(24);
    if (magicHigh === 0x177245 && magicLow === 0x385090) return false;
    if (magicHigh !== 0x314159 || magicLow !== 0x265359) throw new Error("bzip2: bad block header");
    reader.bits(16); // block CRC
    reader.bits(16);
    if (reader.bit()) throw new Error("bzip2: randomised blocks are not supported");
    const origPtr = reader.bits(24);

    // Bytes used in the block.
    let symTotal = 0;
    const usedGroups = reader.bits(16);
    for (let i = 0; i < 16; i++) {
        if ((usedGroups & (0x8000 >> i)) === 0) continue;
        const used = reader.bits(16);
        for (let j = 0; j < 16; j++) if (used & (0x8000 >> j)) symToByte[symTotal++] = i * 16 + j;
    }
    if (symTotal === 0) throw new Error("bzip2: no symbols");

    const groupCount = reader.bits(3);
    if (groupCount < 2 || groupCount > MAX_GROUPS) throw new Error("bzip2: bad group count");
    const selectorCount = reader.bits(15);
    if (selectorCount === 0) throw new Error("bzip2: no selectors");
    for (let i = 0; i < groupCount; i++) selectorMtf[i] = i;
    for (let i = 0; i < selectorCount; i++) {
        let j = 0;
        while (reader.bit()) {
            j++;
            if (j >= groupCount) throw new Error("bzip2: bad selector");
        }
        const group = selectorMtf[j];
        for (; j > 0; j--) selectorMtf[j] = selectorMtf[j - 1];
        selectorMtf[0] = group;
        selectors[i] = group;
    }

    // Canonical Huffman tables, one per group.
    const symCount = symTotal + 2;
    for (let g = 0; g < groupCount; g++) {
        let length = reader.bits(5);
        for (let s = 0; s < symCount; s++) {
            for (;;) {
                if (length < 1 || length > MAX_CODE_BITS) throw new Error("bzip2: bad code length");
                if (!reader.bit()) break;
                length += reader.bit() ? -1 : 1;
            }
            codeLengths[s] = length;
        }
        let minLen = codeLengths[0];
        let maxLen = codeLengths[0];
        for (let s = 1; s < symCount; s++) {
            if (codeLengths[s] > maxLen) maxLen = codeLengths[s];
            else if (codeLengths[s] < minLen) minLen = codeLengths[s];
        }
        minLens[g] = minLen;
        maxLens[g] = maxLen;
        const tableAt = g * (MAX_CODE_BITS + 2);
        const permAt = g * MAX_SYMBOLS;
        let p = 0;
        for (let len = minLen; len <= maxLen; len++) {
            for (let s = 0; s < symCount; s++) if (codeLengths[s] === len) perm[permAt + p++] = s;
        }
        lengthCount.fill(0);
        for (let s = 0; s < symCount; s++) lengthCount[codeLengths[s]]++;
        // code: the first code of the current length; shorter: how many codes are shorter.
        let code = 0;
        let shorter = 0;
        base[tableAt + minLen] = 0;
        for (let len = minLen; len < maxLen; len++) {
            code += lengthCount[len];
            limit[tableAt + len] = code - 1;
            code <<= 1;
            shorter += lengthCount[len];
            base[tableAt + len + 1] = code - shorter;
        }
        limit[tableAt + maxLen] = code + lengthCount[maxLen] - 1;
    }

    // Huffman + run-length (RUNA/RUNB) + move-to-front, into tt.
    if (!tt) tt = new Uint32Array(MAX_BLOCK);
    const buf = tt;
    byteCount.fill(0);
    for (let i = 0; i < 256; i++) symbolMtf[i] = i;
    let count = 0;
    let selector = 0;
    let groupLeft = 0;
    let tableAt = 0;
    let permAt = 0;
    let minLen = 0;
    let maxLen = 0;
    let run = 0;
    let runWeight = 0;
    for (;;) {
        if (groupLeft === 0) {
            if (selector >= selectorCount) throw new Error("bzip2: out of selectors");
            const g = selectors[selector++];
            tableAt = g * (MAX_CODE_BITS + 2);
            permAt = g * MAX_SYMBOLS;
            minLen = minLens[g];
            maxLen = maxLens[g];
            groupLeft = GROUP_SIZE;
        }
        groupLeft--;
        let len = minLen;
        let code = reader.bits(len);
        while (code > limit[tableAt + len]) {
            len++;
            if (len > maxLen) throw new Error("bzip2: bad code");
            code = (code << 1) | reader.bit();
        }
        const index = code - base[tableAt + len];
        if (index < 0 || index >= MAX_SYMBOLS) throw new Error("bzip2: bad symbol");
        const sym = perm[permAt + index];

        if (sym <= 1) { // RUNA, RUNB: a bijective base-2 run length of the front byte
            if (runWeight === 0) {
                runWeight = 1;
                run = 0;
            }
            run += sym === 0 ? runWeight : 2 * runWeight;
            runWeight <<= 1;
            continue;
        }
        if (runWeight !== 0) {
            runWeight = 0;
            if (count + run > MAX_BLOCK) throw new Error("bzip2: block too large");
            const byte = symToByte[symbolMtf[0]];
            byteCount[byte] += run;
            buf.fill(byte, count, count + run);
            count += run;
        }
        if (sym > symTotal) break; // end of block
        if (count >= MAX_BLOCK) throw new Error("bzip2: block too large");
        let at = sym - 1;
        const front = symbolMtf[at];
        for (; at > 0; at--) symbolMtf[at] = symbolMtf[at - 1];
        symbolMtf[0] = front;
        const byte = symToByte[front];
        byteCount[byte]++;
        buf[count++] = byte;
    }
    if (origPtr >= count) throw new Error("bzip2: bad origin pointer");

    // Inverse Burrows-Wheeler: link each position to the next in the high 24 bits.
    let sum = 0;
    for (let i = 0; i < 256; i++) {
        const n = byteCount[i];
        byteCount[i] = sum;
        sum += n;
    }
    for (let i = 0; i < count; i++) {
        const byte = buf[i] & 0xff;
        buf[byteCount[byte]++] |= i << 8;
    }

    // Walk the links, undoing the initial run-length step (4 equal bytes, then a repeat count).
    out.ensure(count);
    let pos = buf[origPtr] >>> 8;
    let previous = -1;
    let same = 0;
    for (let left = count; left > 0; left--) {
        const entry = buf[pos];
        const byte = entry & 0xff;
        pos = entry >>> 8;
        if (same === 4) {
            out.ensure(byte);
            out.bytes.fill(previous, out.length, out.length + byte);
            out.length += byte;
            same = 0;
            previous = -1;
            continue;
        }
        if (byte === previous) same++;
        else {
            previous = byte;
            same = 1;
        }
        out.ensure(1);
        out.bytes[out.length++] = byte;
    }
    return true;
}

export class Bzip2 {
    static decompress(compressed: Uint8Array, actualSize: number): Int8Array {
        const reader = new BitReader(compressed);
        const out = new Output(actualSize);
        while (decodeBlock(reader, out)) {
            // next block
        }
        return out.length === out.bytes.length
            ? new Int8Array(out.bytes.buffer, 0, out.length)
            : new Int8Array(out.bytes.buffer.slice(0, out.length));
    }
}
