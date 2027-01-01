import { freeBuildBuffer } from "./BuildBuffers";

const MIN_CAPACITY = 1024;

/**
 * The indices of a SceneBuffer: a number[] with push and length, in a typed array. A busy square
 * has millions of them, which a JavaScript array stores in 8 bytes each on Safari, and leaves every
 * array it grew through to the garbage collector; with `recycle` those are given back at once.
 */
export class IndexList {
    /** The backing array: only its first `length` values are set. Replaced as the list grows. */
    values = new Int32Array(0);
    length = 0;

    constructor(private readonly recycle = false) {}

    push(a: number): void {
        if (this.length === this.values.length) this.reserve(1);
        this.values[this.length++] = a;
    }

    pushFace(a: number, b: number, c: number): void {
        if (this.length + 3 > this.values.length) this.reserve(3);
        const values = this.values;
        let at = this.length;
        values[at++] = a;
        values[at++] = b;
        values[at++] = c;
        this.length = at;
    }

    /** Adds `count` of another list's indices, each moved by `offset` vertices. */
    pushMoved(source: Int32Array, count: number, offset: number): void {
        this.reserve(count);
        const values = this.values;
        let at = this.length;
        for (let i = 0; i < count; i++) values[at++] = source[i] + offset;
        this.length = at;
    }

    /** Room for `count` more. */
    private reserve(count: number): void {
        const needed = this.length + count;
        if (needed <= this.values.length) return;
        const old = this.values;
        this.values = new Int32Array(Math.max(MIN_CAPACITY, needed, old.length + (old.length >> 1)));
        this.values.set(old.subarray(0, this.length));
        if (this.recycle) freeBuildBuffer(old.buffer);
    }

    /** The indices in an array of their own. */
    toArray(): Int32Array {
        return this.values.slice(0, this.length);
    }

    /** Empties the list; its room stays for the next use. */
    clear(): void {
        this.length = 0;
    }

    /** Empties the list and lets go of its room. */
    release(): void {
        if (this.recycle) freeBuildBuffer(this.values.buffer);
        this.values = new Int32Array(0);
        this.length = 0;
    }
}
