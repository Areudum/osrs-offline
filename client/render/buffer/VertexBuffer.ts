import { FloatUtil } from "../../common/utils/FloatUtil";
import { clamp } from "../../common/utils/MathUtil";
import { DataBuffer } from "../../game/buffer/DataBuffer";
import { freeBuildBuffer } from "./BuildBuffers";

/**
 * int32 key -> vertex index, like a Map<number, number> but in two typed arrays: a map square
 * adds about a million vertices, and a Map boxes most of these hash keys (they don't fit a small
 * integer) and rehashes as it grows, which left hundreds of MB of garbage per teleport.
 */
export class VertexIndexTable {
    private keyArr = new Int32Array(0);
    private valArr = new Int32Array(0); // index + 1; 0 is an empty slot
    private mask = 0;
    private shift = 32;
    size = 0;

    private slot(key: number): number {
        let at = Math.imul(key, 0x9e3779b1) >>> this.shift; // Fibonacci hashing: the high bits
        while (this.valArr[at] !== 0 && this.keyArr[at] !== key) at = (at + 1) & this.mask;
        return at;
    }

    get(key: number): number | undefined {
        if (this.size === 0) return undefined;
        const at = this.slot(key | 0);
        return this.valArr[at] === 0 ? undefined : this.valArr[at] - 1;
    }

    set(key: number, value: number): this {
        key |= 0;
        if ((this.size + 1) * 2 > this.keyArr.length) this.grow();
        const at = this.slot(key);
        if (this.valArr[at] === 0) this.size++;
        this.keyArr[at] = key;
        this.valArr[at] = value + 1;
        return this;
    }

    clear(): void {
        this.valArr.fill(0);
        this.size = 0;
    }

    *keys(): IterableIterator<number> {
        for (let i = 0; i < this.valArr.length; i++) if (this.valArr[i] !== 0) yield this.keyArr[i];
    }

    /** Lets go of the table's arrays (their memory is given back); it is empty after. */
    release(): void {
        freeBuildBuffer(this.keyArr.buffer);
        freeBuildBuffer(this.valArr.buffer);
        this.keyArr = new Int32Array(0);
        this.valArr = new Int32Array(0);
        this.mask = 0;
        this.shift = 32;
        this.size = 0;
    }

    private grow(): void {
        const oldKeys = this.keyArr;
        const oldVals = this.valArr;
        const capacity = Math.max(1024, oldKeys.length * 2);
        // The arrays never leave this class: the old ones are freed once rehashed.
        this.keyArr = new Int32Array(capacity);
        this.valArr = new Int32Array(capacity);
        this.mask = capacity - 1;
        this.shift = 32 - Math.log2(capacity);
        for (let i = 0; i < oldVals.length; i++) {
            if (oldVals[i] === 0) continue;
            const at = this.slot(oldKeys[i]);
            this.keyArr[at] = oldKeys[i];
            this.valArr[at] = oldVals[i];
        }
        freeBuildBuffer(oldKeys.buffer);
        freeBuildBuffer(oldVals.buffer);
    }
}

// Sub-tile part of a position in 1/1024ths. Top level: as a closure inside addVertex it was
// allocated on every call (hundreds of bytes and ten times the time per vertex).
function fraction(v: number): number {
    return Math.floor((v - Math.floor(v)) * 1024);
}

export class VertexBuffer extends DataBuffer {
    static readonly STRIDE = 12;

    // Hashes locate candidates; all packed words must match before reusing a vertex.
    vertexIndices: VertexIndexTable;

    constructor(count: number, stride: number = VertexBuffer.STRIDE, recycle = false) {
        super(stride, count, 0, recycle);
        this.vertexIndices = new VertexIndexTable();
    }

    /** See DataBuffer.release; the dedupe table goes too. */
    override release(): void {
        super.release();
        this.vertexIndices.release();
    }

    // Compress OSRS face priorities (typically 0..11) into 3 bits (0..7)
    // while preserving useful ordering bands. Collapses 4..7 into two bands
    // and 8..11 into the top two bands so overlays remain clearly above base.
    private static compressPriority(p: number): number {
        if (p < 0) return 0;
        if (p <= 3) return p; // 0..3 -> 0..3
        if (p <= 7) return 4 + ((p - 4) >> 1); // 4..5 -> 4, 6..7 -> 5
        return 6 + ((p - 8) >> 1); // 8..9 -> 6, 10..11 -> 7
    }

    addVertex(
        x: number,
        y: number,
        z: number,
        hsl: number,
        alpha: number,
        u: number,
        v: number,
        textureId: number,
        reuseVertex: boolean = true,
        priority: number = 0,
        priorityIsPacked: boolean = false,
        actorData: number = 0,
    ) {
        if (textureId >= 1024) {
            textureId = -1;
        }
        const isTextured = textureId !== -1;
        if (isTextured) {
            // textureId = 119;
            // only light
            hsl &= 127;
            hsl |= (textureId & 0x1ff) << 7;
        }

        const xPos = clamp(x + 0x4000, 0, 0x8000);
        const yPos = clamp(-y + 0x4000, 0, 0x8000);
        const zPos = clamp(z + 0x4000, 0, 0x8000);

        const fractions = this.stride >= 20
            ? fraction(xPos) | (fraction(yPos) << 10) | (fraction(zPos) << 20) : 0;

        const uPacked = clamp(FloatUtil.packFloat11(u), 0, 0x7ff);
        const vPacked = clamp(FloatUtil.packFloat11(v), 0, 0x7ff);

        const v0 = (xPos << 17) | ((uPacked & 0x3f) << 11) | vPacked;

        const v1 = yPos | (hsl << 15) | (Number(isTextured) << 31);

        // Pack per-face priority (0-7, 3 bits) into bits [8:6] (previously unused)
        // Keep uPacked high bits at [4:0] and textureId bit at [5]
        const packedPriority = priorityIsPacked
            ? clamp(priority, 0, 7)
            : VertexBuffer.compressPriority(priority);
        const v2 =
            (zPos << 17) |
            (alpha << 9) |
            ((packedPriority & 0x7) << 6) |
            (((textureId >> 9) & 0x1) << 5) |
            (uPacked >> 6);

        if (reuseVertex) {
            let key = Math.imul(v0, 0x85ebca6b) ^ Math.imul(v1, 0xc2b2ae35);
            key = Math.imul(key ^ (key >>> 16) ^ v2, 0x85ebca6b);
            if (this.stride > VertexBuffer.STRIDE) {
                key = Math.imul(key ^ actorData, 0xc2b2ae35) ^ fractions;
            }
            key ^= key >>> 16;
            for (;;) {
                const cachedIndex = this.vertexIndices.get(key);
                if (cachedIndex === undefined) {
                    this.vertexIndices.set(key, this.offset);
                    break;
                }
                const at = cachedIndex * this.stride;
                if (this.view.getInt32(at, true) === v0 &&
                    this.view.getInt32(at + 4, true) === v1 &&
                    this.view.getInt32(at + 8, true) === v2 &&
                    (this.stride <= VertexBuffer.STRIDE || this.view.getInt32(at + 12, true) === (actorData | 0)) &&
                    (this.stride < 20 || this.view.getInt32(at + 16, true) === fractions)) {
                    return cachedIndex;
                }
                // Probe past hash collisions instead of merging different packed vertices.
                key = (key + 1) | 0;
            }
        }
        this.ensureSize(1);
        const byteOffset = this.byteOffset();

        this.view.setUint32(byteOffset, v0, true);
        this.view.setUint32(byteOffset + 4, v1, true);
        this.view.setUint32(byteOffset + 8, v2, true);
        if (this.stride > VertexBuffer.STRIDE) this.view.setUint32(byteOffset + 12, actorData, true);

        if (this.stride >= 20) this.view.setUint32(byteOffset + 16, fractions, true);

        return this.offset++;
    }
}
