import { freeBuildBuffer } from "../../render/buffer/BuildBuffers";

export class DataBuffer {
    stride: number;

    view: DataView;

    bytes: Uint8Array;

    offset: number;

    /**
     * recycle: a buffer nothing keeps a view of across a resize (a map build's): its memory is
     * given back at once on each resize and at release() (BuildBuffers).
     */
    constructor(stride: number, count: number, offset: number = 0, readonly recycle: boolean = false) {
        this.stride = stride;
        this.view = new DataView(new ArrayBuffer(count * this.stride));
        this.bytes = new Uint8Array(this.view.buffer);
        this.offset = offset;
    }

    ensureSize(count: number): boolean {
        const byteOffset = this.offset * this.stride;
        if (byteOffset + count * this.stride > this.view.byteLength) {
            const newLength = Math.max(
                this.view.byteLength * 2,
                this.stride * 128,
                byteOffset + count * this.stride,
            );
            const newView = new DataView(new ArrayBuffer(newLength));
            const newBytes = new Uint8Array(newView.buffer);
            newBytes.set(this.bytes, 0);
            if (this.recycle) freeBuildBuffer(this.view.buffer);
            this.view = newView;
            this.bytes = newBytes;
            return true;
        }
        return false;
    }

    /** A recycled buffer is done: its memory is given back and the buffer is left empty. */
    release(): void {
        if (!this.recycle) return;
        freeBuildBuffer(this.view.buffer);
        this.view = new DataView(new ArrayBuffer(0));
        this.bytes = new Uint8Array(this.view.buffer);
        this.offset = 0;
    }

    byteOffset(): number {
        return this.offset * this.stride;
    }

    byteArray(): Uint8Array {
        return this.bytes.subarray(0, this.byteOffset());
    }
}
