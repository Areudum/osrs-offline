import assert from "node:assert/strict";
import { PresenceBitset } from "../rs/cache/js5/PresenceBitset";
import { Sector } from "../rs/cache/store/Sector";
import { SparseDat2 } from "../rs/cache/store/SparseDat2";
import { SparseMemoryStore } from "../rs/cache/store/SparseMemoryStore";

const CHUNK = SparseDat2.CHUNK_BYTES;
assert.equal(CHUNK % Sector.SIZE, 0, "chunks hold whole sectors, so no sector straddles two");

// Nothing is allocated until data lands, and then only the chunks it lands in.
const dat2 = new SparseDat2(CHUNK * 3 + 100, false);
assert.equal(dat2.allocatedBytes, 0, "a fresh dat2 commits no memory");
const created: number[] = [];
dat2.onChunk((index) => created.push(index));
const bytes = new Uint8Array(40).map((_, i) => i + 1);
dat2.write(CHUNK - 20, bytes);
assert.deepEqual(created, [0, 1], "a write across a boundary creates both chunks, announcing each");
assert.equal(dat2.allocatedBytes, CHUNK * 2);
assert.deepEqual(Array.from(dat2.read(CHUNK - 20, 40)), Array.from(bytes), "it reads back across the boundary");
assert.deepEqual(Array.from(dat2.read(CHUNK * 2, 4)), [0, 0, 0, 0], "an absent chunk reads as zero");
assert.equal(dat2.hasRange(CHUNK - 20, 40), true);
assert.equal(dat2.hasRange(CHUNK * 2, 10), false);
dat2.write(CHUNK * 3 + 90, new Uint8Array(50).fill(7));
assert.equal(dat2.chunks[3]!.byteLength, 100, "the last chunk is only as long as the file");
assert.equal(dat2.read(CHUNK * 3 + 99, 1)[0], 7, "and the write stops at the end of the file");

// A render worker's store: the presence bits are shared, but a chunk the main thread created
// after the worker started is only readable once it arrives.
const index = new ArrayBuffer(6);
const entry = new DataView(index);
entry.setUint8(2, 10); // 10-byte group
entry.setUint8(5, 2); // at sector 2
const presence = PresenceBitset.forSectorCount(Math.ceil(dat2.byteLength / Sector.SIZE), false);
const mainStore = new SparseMemoryStore(new SparseDat2(dat2.byteLength, false), [index], presence);
const workerDat2 = SparseDat2.from(JSON.parse(JSON.stringify({ byteLength: dat2.byteLength, shared: false, chunks: [] })));
const workerStore = new SparseMemoryStore(workerDat2, [index], presence);
const sector = new Uint8Array(Sector.SIZE);
sector.set([0, 0, 0, 0, 0, 0, 0, 0], 0); // header: archive 0, part 0, next 0, index 0
sector.set([1, 2, 3, 4, 5, 6, 7, 8, 9, 10], Sector.HEADER_SIZE);
mainStore.applyRange(2 * Sector.SIZE, sector);
assert.equal(mainStore.isGroupPresent(0, 0), true);
assert.equal(workerStore.isGroupPresent(0, 0), false, "presence alone is not enough without the chunk");
workerDat2.addChunk(0, mainStore.dat2.chunks[0]!);
assert.equal(workerStore.isGroupPresent(0, 0), true, "the arriving chunk makes the group readable");
assert.deepEqual(Array.from(workerStore.read(0, 0)), [1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);

// Phones keep only a few chunks of the on-demand indexes: the least recently read go once idle,
// and a chunk shared with any other index stays.
{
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
    // Index 0 (read at startup) ends in chunk 1; index 1 (on demand) spans chunks 1 to 5.
    const files = [idx([1, perChunk + 1]), idx([perChunk + 2, 2 * perChunk, 3 * perChunk, 4 * perChunk, 5 * perChunk])];
    const store = new SparseMemoryStore(
        new SparseDat2(CHUNK * 6, false),
        files,
        PresenceBitset.forSectorCount(perChunk * 6, false),
    );
    store.limitLooseChunks(2, [1]);
    const realNow = Date.now;
    let now = 1_000_000;
    Date.now = () => now;
    try {
        for (let c = 1; c <= 5; c++) {
            store.applyRange(c * CHUNK, new Uint8Array(Sector.SIZE));
            now += 1000;
        }
        const held = () => store.dat2.chunks.map((chunk, i) => (chunk ? i : -1)).filter((i) => i >= 0);
        assert.deepEqual(held(), [1, 2, 3, 4, 5], "chunks read within the idle time all stay");
        now += SparseMemoryStore.LOOSE_CHUNK_IDLE_MS;
        store.dat2.view(5 * CHUNK, 4); // chunk 5 read just now
        store.applyRange(5 * CHUNK + Sector.SIZE, new Uint8Array(Sector.SIZE));
        assert.deepEqual(held(), [1, 4, 5], "the oldest loose chunks go; chunk 1 also holds index 0");
        assert.equal(store.presence.hasSectors(2 * perChunk, 1), false, "a dropped chunk reads as missing again");
        // Within the budget: what nothing read for minutes goes too, but for the few read last.
        const roomy = new SparseMemoryStore(new SparseDat2(CHUNK * 9, false),
            [idx([1]), idx([1, 2, 3, 4, 5, 6, 7, 8].map((c) => c * perChunk))], PresenceBitset.forSectorCount(perChunk * 9, false));
        roomy.limitLooseChunks(16, [1]);
        for (let c = 1; c <= 8; c++) roomy.applyRange(c * CHUNK, new Uint8Array(Sector.SIZE));
        now += SparseMemoryStore.UNUSED_CHUNK_MS - 1;
        roomy.dat2.view(2 * CHUNK, 4);
        roomy.trimLooseChunks();
        assert.equal(roomy.looseChunkStats().held, 8, "not yet");
        now += 1;
        roomy.trimLooseChunks();
        assert.equal(roomy.looseChunkStats().held, SparseMemoryStore.KEPT_UNUSED_CHUNKS);
        assert.ok(roomy.dat2.chunks[2], "the one read since stays");
    } finally {
        Date.now = realNow;
    }
}
// Without shared memory the page lets go of chunks only its render worker reads (the map squares),
// keeping any chunk that also holds an index the page reads at once.
{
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
    // Index 0 (page) in chunks 0-1; index 1 (worker only) in chunks 1-3; index 2 (on demand) in chunk 3-4.
    const files = [idx([1, perChunk + 1]), idx([perChunk + 2, 2 * perChunk, 3 * perChunk]), idx([3 * perChunk + 5, 4 * perChunk])];
    const store = new SparseMemoryStore(new SparseDat2(CHUNK * 5, false), files, PresenceBitset.forSectorCount(perChunk * 5, false));
    for (let c = 0; c < 5; c++) store.applyRange(c * CHUNK, new Uint8Array(CHUNK));
    assert.equal(store.releaseIndexes([1], [2]), 2, "chunks 2 and 3 hold only the worker's index and on-demand data");
    assert.deepEqual(store.dat2.chunks.map((chunk, i) => (chunk ? i : -1)).filter((i) => i >= 0), [0, 1, 4]);
    assert.equal(store.isGroupPresent(1, 1), false, "a released group is a miss again");
    assert.equal(store.isGroupPresent(1, 0), true, "chunk 1 also holds index 0 and stays");
    const shared = new SparseMemoryStore(new SparseDat2(CHUNK * 5, true), files, PresenceBitset.forSectorCount(perChunk * 5, true));
    assert.equal(shared.releaseIndexes([1], [2]), 0, "shared chunks belong to every context");
}
console.log("sparse dat2 ok");

// A render worker is sent only the chunks of the indexes it loads (and the reference tables).
void (async () => {
    const { RenderDataWorkerPool } = await import("../game/worker/RenderDataWorkerPool");
    const { CacheFiles } = await import("../rs/cache/CacheFiles");
    const perChunk = CHUNK / Sector.SIZE;
    const at = (sector: number) => {
        const file = new ArrayBuffer(6);
        new DataView(file).setUint8(2, 10);
        new DataView(file).setUint8(5, 0);
        new DataView(file).setUint16(4, sector);
        return file;
    };
    // 255 in chunk 0, interfaces (3) in chunk 1, maps (5) in chunk 2.
    const files = new Map([[CacheFiles.INDEX_FILE_PREFIX + 255, at(1)], [CacheFiles.INDEX_FILE_PREFIX + 3, at(perChunk + 1)],
        [CacheFiles.INDEX_FILE_PREFIX + 5, at(2 * perChunk + 1)]]);
    const page = new SparseDat2(CHUNK * 3, false);
    for (let c = 0; c < 3; c++) page.write(c * CHUNK, new Uint8Array(1));
    const cache = { info: { game: "oldschool", revision: 230 }, files: new CacheFiles(files),
        sparse: { dat2: page, presenceBits: new Uint8Array(0), dat2Url: "" } } as any;
    const copy = RenderDataWorkerPool.workerCopy(cache);
    assert.deepEqual(copy.sparse!.dat2.chunks.map((c, i) => (c ? i : -1)).filter((i) => i >= 0), [0, 2], "no interface chunk for the worker");
    assert.equal(page.chunks[1] !== undefined, true, "the page keeps its own");
    const sharedCache = { ...cache, sparse: { ...cache.sparse, dat2: new SparseDat2(CHUNK * 3, true) } };
    assert.equal(RenderDataWorkerPool.workerCopy(sharedCache), sharedCache, "shared memory is sent whole");
    console.log("worker cache copy ok");
})();
