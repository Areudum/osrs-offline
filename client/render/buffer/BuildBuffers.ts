/**
 * Frees big ArrayBuffers the moment their owner is done with them, instead of leaving them to the
 * garbage collector: the buffers a map-square build grows through (packed vertices, the vertex
 * dedupe table) and, on the page, a built square's geometry once it is on the GPU. A teleport goes
 * through hundreds of MB of such buffers, which the render worker and the page held as garbage
 * until a collection came: on a phone, hundreds of MB on top of what its page can hold.
 *
 * Freeing detaches the buffer (`transfer(0)`), which gives its memory back to the system at once.
 * Every view of it reads as empty afterwards. Where `transfer` is missing, freeing is left to the
 * collector.
 */

/** Smaller buffers are left to the collector. */
const MIN_FREED_BYTES = 64 << 10;

type Transferable = ArrayBuffer & { transfer?: (length: number) => ArrayBuffer; detached?: boolean };

let freedBytes = 0;

/**
 * Gives a buffer's memory back now. Nothing may use it again: every view of it is empty
 * afterwards. Shared and small buffers are left alone.
 */
export function freeBuildBuffer(buffer: ArrayBufferLike | undefined): void {
    const owned = buffer as Transferable | undefined;
    if (!owned || !(owned instanceof ArrayBuffer) || owned.detached || owned.byteLength < MIN_FREED_BYTES || !owned.transfer) return;
    freedBytes += owned.byteLength;
    owned.transfer(0);
}

/** MB freed through here since the last call (memory checks). */
export function takeBuildBufferStats(): { freedMb: number } {
    const stats = { freedMb: Math.round(freedBytes / 1048576) };
    freedBytes = 0;
    return stats;
}
