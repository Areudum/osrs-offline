import assert from "node:assert/strict";

import { Js5Persistence } from "../rs/cache/js5/Js5Persistence";
import { PresenceBitset } from "../rs/cache/js5/PresenceBitset";
import { Sector } from "../rs/cache/store/Sector";
import { SparseDat2 } from "../rs/cache/store/SparseDat2";
import { SparseMemoryStore } from "../rs/cache/store/SparseMemoryStore";

// Phones drop cache chunks they have not read lately (SparseMemoryStore.limitLooseChunks). The
// background save of fetched ranges (Js5Persistence) copies their bytes later, so a chunk is
// kept while its save is pending, and a save never stores a range the store no longer holds.

const entries = new Map<string, ArrayBuffer>();
const cache = {
    async match(request: string) {
        const body = entries.get(request);
        return body && new Response(body.slice(0));
    },
    async matchAll() {
        return [];
    },
    async put(request: string, response: Response) {
        entries.set(request, await response.arrayBuffer());
    },
    async delete(request: string) {
        return entries.delete(request);
    },
};
(globalThis as any).caches = { open: async () => cache };

const CHUNK = SparseDat2.CHUNK_BYTES;
const perChunk = CHUNK / Sector.SIZE;
const idx = (sectors: number[]) => {
    const file = new ArrayBuffer(sectors.length * 6);
    const view = new DataView(file);
    sectors.forEach((sector, i) => {
        view.setUint8(i * 6 + 2, 10);
        view.setUint8(i * 6 + 3, sector >> 16);
        view.setUint16(i * 6 + 4, sector & 0xffff);
    });
    return file;
};
const held = (store: SparseMemoryStore) => store.dat2.chunks.map((chunk, i) => (chunk ? i : -1)).filter((i) => i >= 0);

(async () => {
    const realNow = Date.now;
    let now = 1_000_000;
    Date.now = () => now;
    try {
        // Index 0 (on demand) in chunks 0-4, one group per chunk (sector 0 is the file's header).
        const files = [idx([1, perChunk, 2 * perChunk, 3 * perChunk, 4 * perChunk])];
        const store = new SparseMemoryStore(new SparseDat2(CHUNK * 5, false), files, PresenceBitset.forSectorCount(perChunk * 5, false));
        const saves = new Js5Persistence("test", "/caches/dat2", store.dat2);
        store.savePending = (offset, length) => saves.isSaving(offset, length);
        saves.holds = (start, count) => store.presence.hasSectors(start, count);
        store.limitLooseChunks(2, [0]);

        // Chunks 0-3 arrive; 0, 1 and 2 are saved, 3's save is still queued.
        for (let c = 0; c < 3; c++) {
            const bytes = new Uint8Array(Sector.SIZE).fill(c + 1);
            store.applyRange(c * CHUNK + (c === 0 ? Sector.SIZE : 0), bytes);
            saves.queue(c * CHUNK + (c === 0 ? Sector.SIZE : 0), bytes.byteLength);
        }
        await saves.flush();
        assert.equal(entries.size, 3, "three ranges stored");
        store.applyRange(3 * CHUNK, new Uint8Array(Sector.SIZE).fill(4));
        saves.queue(3 * CHUNK, Sector.SIZE);
        assert.equal(saves.isSaving(3 * CHUNK, CHUNK), true, "a queued range is pending");
        assert.equal(saves.isSaving(2 * CHUNK, CHUNK), false, "a stored range is not");

        // Everything goes idle; the budget is 2 chunks.
        now += SparseMemoryStore.LOOSE_CHUNK_IDLE_MS + 1;
        store.trimLooseChunks();
        assert.deepEqual(held(store), [2, 3], "the oldest idle chunks go without waiting for a fetch");
        assert.equal(store.isGroupPresent(0, 0), false, "a dropped chunk is a miss: the next read fetches it again");

        // Chunk 3 is the oldest now but its save is pending: chunk 4 arrives and 2 goes instead.
        now += 1000;
        store.dat2.view(2 * CHUNK, 4); // chunk 2 read after chunk 3: 3 is the least recently used
        now += 1000;
        store.applyRange(4 * CHUNK, new Uint8Array(Sector.SIZE).fill(5));
        now += SparseMemoryStore.LOOSE_CHUNK_IDLE_MS + 1;
        store.trimLooseChunks();
        assert.ok(held(store).includes(3), "a chunk whose save is pending stays");
        assert.equal(held(store).length, 2, "and another one goes in its place");

        // Once saved, it may go, and its bytes come back from the store.
        await saves.flush();
        assert.equal(saves.isSaving(3 * CHUNK, CHUNK), false);
        const stored = [...entries.keys()].find((key) => key.includes(`s=${3 * perChunk}&`));
        assert.ok(stored, "chunk 3's range was stored");
        assert.equal(new Uint8Array(entries.get(stored!)!)[0], 4, "with its own bytes");

        // A save of a range dropped meanwhile (and a chunk made again for other data) is skipped:
        // its sectors would read as zeros.
        const before = entries.size;
        saves.queue(Sector.SIZE, Sector.SIZE); // chunk 0 was dropped above (and is stored already)
        saves.queue(2 * Sector.SIZE, Sector.SIZE); // a sector of it never stored
        store.applyRange(3 * Sector.SIZE, new Uint8Array(Sector.SIZE).fill(9)); // chunk 0 exists again
        assert.equal(store.dat2.hasRange(2 * Sector.SIZE, Sector.SIZE), true);
        await saves.flush();
        assert.equal(entries.size, before + 0, "nothing stored for sectors no longer held");

        // releaseIndexes: a chunk whose save is pending is let go of once it is saved.
        const files2 = [idx([0]), idx([perChunk + 1])];
        const page = new SparseMemoryStore(new SparseDat2(CHUNK * 2, false), files2, PresenceBitset.forSectorCount(perChunk * 2, false));
        const pageSaves = new Js5Persistence("test2", "/caches/dat2b", page.dat2);
        page.savePending = (offset, length) => pageSaves.isSaving(offset, length);
        page.applyRange(CHUNK, new Uint8Array(Sector.SIZE * 2).fill(3));
        pageSaves.queue(CHUNK, Sector.SIZE * 2);
        assert.equal(page.releaseIndexes([1], []), 1);
        assert.deepEqual(held(page), [1], "kept while its save is pending");
        await pageSaves.flush();
        page.trimLooseChunks();
        assert.deepEqual(held(page), [], "and released once saved");
    } finally {
        Date.now = realNow;
    }
    console.log("sparse eviction and saves ok");
})().catch((error) => {
    console.error(error);
    process.exit(1);
});
