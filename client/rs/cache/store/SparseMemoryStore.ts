import { GroupMissingError } from "../js5/GroupMissingError";
import { PresenceBitset } from "../js5/PresenceBitset";
import { CacheFiles } from "../CacheFiles";
import { MemoryStore } from "./MemoryStore";
import { SparseDat2 } from "./SparseDat2";
import { Sector } from "./Sector";
import { SectorCluster } from "./SectorCluster";

export type GroupSpan = {
    indexId: number;
    archiveId: number;
    startSector: number;
    sectorCount: number;
    startByte: number;
    byteLength: number;
    /** Size in bytes of the group payload (excluding sector headers). */
    dataSize: number;
};

export type GroupMissListener = (span: GroupSpan) => void;

function groupKey(indexId: number, archiveId: number): string {
    return indexId + ":" + archiveId;
}

function readIdxEntry(
    indexFile: ArrayBuffer,
    archiveId: number,
): { size: number; sector: number } | undefined {
    const offset = archiveId * SectorCluster.SIZE;
    if (offset < 0 || offset + SectorCluster.SIZE > indexFile.byteLength) {
        return undefined;
    }
    const u8 = new Uint8Array(indexFile, offset, SectorCluster.SIZE);
    const size = (u8[0] << 16) | (u8[1] << 8) | u8[2];
    const sector = (u8[3] << 16) | (u8[4] << 8) | u8[5];
    return { size, sector };
}

/**
 * The byte region of the dat2 that an index's group payloads occupy.
 * Groups of an index are packed contiguously, so [min, max) over its idx
 * entries is exact; even for a sparse layout it is a safe superset.
 */
export function computeIndexRegion(
    indexFile: ArrayBuffer,
): { startSector: number; endSector: number } | undefined {
    const entryCount = Math.floor(indexFile.byteLength / SectorCluster.SIZE);
    let min = Number.MAX_SAFE_INTEGER;
    let max = 0;
    for (let archiveId = 0; archiveId < entryCount; archiveId++) {
        const entry = readIdxEntry(indexFile, archiveId);
        if (!entry || entry.sector <= 0 || entry.size <= 0) {
            continue;
        }
        const dataPerSector = archiveId > 0xffff ? Sector.EXTENDED_DATA_SIZE : Sector.DATA_SIZE;
        const end = entry.sector + Math.ceil(entry.size / dataPerSector);
        if (entry.sector < min) {
            min = entry.sector;
        }
        if (end > max) {
            max = end;
        }
    }
    if (max === 0) {
        return undefined;
    }
    return { startSector: min, endSector: max };
}

/**
 * The dat2 chunks (SparseDat2.CHUNK_BYTES each) that the groups of `indexIds` lie in (255: the
 * reference tables), from their idx files.
 */
export function chunksOfIndexes(
    indexFile: (indexId: number) => ArrayBuffer | undefined,
    indexIds: Iterable<number>,
): Set<number> {
    const sectorsPerChunk = SparseDat2.CHUNK_BYTES / Sector.SIZE;
    const chunks = new Set<number>();
    for (const id of indexIds) {
        const file = indexFile(id);
        const region = file ? computeIndexRegion(file) : undefined;
        if (!region) continue;
        for (let c = Math.floor(region.startSector / sectorsPerChunk); c * sectorsPerChunk < region.endSector; c++) chunks.add(c);
    }
    return chunks;
}

/**
 * A MemoryStore over a sparsely-populated dat2, held as chunks allocated as data
 * lands in them (SparseDat2); a presence bitset tracks which sectors are valid. Reading a group whose sectors are absent
 * notifies the miss listener (which queues a network fetch) and throws
 * GroupMissingError, mirroring the original client's "return null, request,
 * retry" pattern.
 */
export class SparseMemoryStore extends MemoryStore {
    onMiss?: GroupMissListener;

    /** Total misses observed; lets callers detect misses across a whole task. */
    missCount = 0;

    /** Assembled data for (rare) fragmented groups that can't live in the sparse buffer. */
    private readonly overrides = new Map<string, Int8Array>();

    /** A droppable chunk read within this long stays, whatever the budget. */
    static readonly LOOSE_CHUNK_IDLE_MS = 8_000;
    /**
     * With a budget, a droppable chunk nothing read for this long goes even within it, but for the
     * few read last: what a fight or a place needed is read again and again, the rest is only held.
     */
    static readonly UNUSED_CHUNK_MS = 120_000;
    static readonly KEPT_UNUSED_CHUNKS = 4;
    /** limitLooseChunks: at most this many droppable chunks are kept (0 keeps every chunk). */
    private looseChunkBudget = 0;
    /** Chunks that hold only data read on demand (models, animations...), which may be dropped. */
    private looseChunks?: Set<number>;
    /** A later trim, while more loose chunks are held than the budget (see scheduleTrim). */
    private trimTimer?: ReturnType<typeof setTimeout>;
    private trimAt = 0;
    /** A chunk kept only because its save is pending is looked at again after this long. */
    static readonly SAVE_RETRY_MS = 2_000;
    /**
     * Whether a background save (Js5Persistence) still has to copy bytes in [offset, offset +
     * length): such a chunk is not dropped until the save is done, or its bytes would be lost
     * to disk (and a later read would fetch them again).
     */
    savePending?: (offset: number, length: number) => boolean;

    /**
     * Phones: keeps at most `budget` chunks (about 1 MB each) of the on-demand indexes `indexIds`
     * (models, animations, sounds), dropping the least recently read beyond it; a later read of
     * one is a miss that fetches it again (the app reads its own copy of the cache). A chunk that
     * also holds data of any other index is never dropped: those are read without a miss path
     * at startup. Not with shared memory, where the chunks belong to every context.
     */
    limitLooseChunks(budget: number, indexIds: readonly number[]): void {
        this.looseChunkBudget = 0;
        this.looseChunks = undefined;
        if (!(budget > 0) || this.dat2.shared) return;
        const ids = new Set(indexIds);
        const all = Array.from({ length: 256 }, (_, id) => id);
        const chunks = chunksOfIndexes((id) => this.getIndexFile(id), ids);
        for (const c of chunksOfIndexes((id) => this.getIndexFile(id), all.filter((id) => !ids.has(id)))) chunks.delete(c);
        this.looseChunks = chunks;
        this.looseChunkBudget = budget;
    }

    /**
     * Phones without shared memory: forgets the chunks holding `indexIds` that hold nothing of the
     * other indexes this context reads at once (outside `onDemandIds`), and unmarks their sectors,
     * so a later read fetches the group again. The page drops the map squares only its render
     * worker reads, which keeps its own copy. Returns how many chunks went.
     */
    releaseIndexes(indexIds: readonly number[], onDemandIds: readonly number[]): number {
        if (this.dat2.shared) return 0;
        const skip = new Set([...indexIds, ...onDemandIds]);
        const all = Array.from({ length: 256 }, (_, id) => id);
        const chunks = chunksOfIndexes((id) => this.getIndexFile(id), indexIds);
        for (const c of chunksOfIndexes((id) => this.getIndexFile(id), all.filter((id) => !skip.has(id)))) chunks.delete(c);
        let released = 0;
        for (const index of chunks) {
            if (!this.dat2.chunks[index]) continue;
            // Its save is pending: it goes once that is done (trimLooseChunks).
            if (this.savePending?.(index * SparseDat2.CHUNK_BYTES, SparseDat2.CHUNK_BYTES)) this.releaseLater.add(index);
            else this.drop(index);
            released++;
        }
        if (this.releaseLater.size > 0) this.scheduleTrim(SparseMemoryStore.SAVE_RETRY_MS);
        return released;
    }

    /** Chunks releaseIndexes let go of while a save of them was pending. */
    private readonly releaseLater = new Set<number>();

    private drop(index: number): void {
        const sectorsPerChunk = SparseDat2.CHUNK_BYTES / Sector.SIZE;
        this.presence.clearSectors(index * sectorsPerChunk, sectorsPerChunk);
        this.dat2.dropChunk(index);
    }

    /**
     * Drops the least recently read loose chunks beyond the budget. Only chunks nothing read
     * lately: a build that misses retries soon and must find the chunks it already read, or a
     * scene needing more than the budget would never finish; and never a chunk whose save is
     * pending. While anything is held past the budget a later trim is scheduled, so what a build
     * read goes once it is done with, not only at the next fetch (a place the player left).
     */
    trimLooseChunks(): void {
        for (const index of this.releaseLater) {
            if (this.savePending?.(index * SparseDat2.CHUNK_BYTES, SparseDat2.CHUNK_BYTES)) continue;
            this.releaseLater.delete(index);
            if (this.dat2.chunks[index]) this.drop(index);
        }
        if (this.releaseLater.size > 0) this.scheduleTrim(SparseMemoryStore.SAVE_RETRY_MS);
        const loose = this.looseChunks;
        if (!loose || this.looseChunkBudget <= 0) return;
        const held: number[] = [];
        for (const index of loose) if (this.dat2.chunks[index]) held.push(index);
        if (held.length === 0) return;
        held.sort((a, b) => this.dat2.lastUse(a) - this.dat2.lastUse(b));
        const now = Date.now();
        if (held.length <= this.looseChunkBudget) {
            this.trimUnusedChunks(held, now);
            return;
        }
        const idleBefore = now - SparseMemoryStore.LOOSE_CHUNK_IDLE_MS;
        let excess = held.length - this.looseChunkBudget;
        let retryAt = Infinity;
        for (const index of held) {
            if (excess <= 0) break;
            const lastUse = this.dat2.lastUse(index);
            if (lastUse > idleBefore) {
                // Oldest first: every chunk after this one was read later still.
                retryAt = Math.min(retryAt, lastUse + SparseMemoryStore.LOOSE_CHUNK_IDLE_MS);
                break;
            }
            if (this.savePending?.(index * SparseDat2.CHUNK_BYTES, SparseDat2.CHUNK_BYTES)) {
                retryAt = Math.min(retryAt, now + SparseMemoryStore.SAVE_RETRY_MS);
                continue;
            }
            this.drop(index);
            excess--;
        }
        this.scheduleTrim(excess > 0 && retryAt < Infinity ? retryAt - now : SparseMemoryStore.UNUSED_CHUNK_MS);
    }

    /** Within the budget: lets go of chunks unread for UNUSED_CHUNK_MS, `held` being oldest first. */
    private trimUnusedChunks(held: number[], now: number): void {
        const droppable = held.slice(0, Math.max(0, held.length - SparseMemoryStore.KEPT_UNUSED_CHUNKS));
        for (const index of droppable) {
            const age = now - this.dat2.lastUse(index);
            if (age < SparseMemoryStore.UNUSED_CHUNK_MS) {
                this.scheduleTrim(SparseMemoryStore.UNUSED_CHUNK_MS - age);
                return;
            }
            if (this.savePending?.(index * SparseDat2.CHUNK_BYTES, SparseDat2.CHUNK_BYTES)) {
                this.scheduleTrim(SparseMemoryStore.SAVE_RETRY_MS);
                return;
            }
            this.drop(index);
        }
    }

    private scheduleTrim(delayMs: number): void {
        const at = Date.now() + Math.max(100, delayMs + 50);
        if (this.trimTimer !== undefined) {
            if (this.trimAt <= at) return;
            clearTimeout(this.trimTimer);
        }
        this.trimAt = at;
        this.trimTimer = setTimeout(() => {
            this.trimTimer = undefined;
            this.trimLooseChunks();
        }, at - Date.now());
        // Node (tests): a pending trim must not keep the process alive.
        (this.trimTimer as { unref?: () => void }).unref?.();
    }

    /** Loose chunks held now and the budget (memory checks). */
    looseChunkStats(): { held: number; budget: number } {
        let held = 0;
        for (const index of this.looseChunks ?? []) if (this.dat2.chunks[index]) held++;
        return { held, budget: this.looseChunkBudget };
    }

    static fromSparseFiles(
        cacheFiles: CacheFiles,
        presence: PresenceBitset,
        dat2: SparseDat2,
        indicesToLoad: number[] = [],
    ): SparseMemoryStore {
        const files = cacheFiles.files;

        const indexFiles: ArrayBuffer[] = [];
        const indicesSet = new Set(indicesToLoad);
        for (const [name, data] of files.entries()) {
            if (
                name !== CacheFiles.META_FILE_NAME &&
                name.startsWith(CacheFiles.INDEX_FILE_PREFIX)
            ) {
                const indexId = parseInt(name.slice(CacheFiles.INDEX_FILE_PREFIX.length));
                if (indicesSet.size === 0 || indicesSet.has(indexId)) {
                    indexFiles[indexId] = data;
                }
            }
        }

        const metaFile = files.get(CacheFiles.META_FILE_NAME);
        return new SparseMemoryStore(dat2, indexFiles, presence, metaFile);
    }

    constructor(
        readonly dat2: SparseDat2,
        indexFiles: (ArrayBuffer | undefined)[],
        readonly presence: PresenceBitset,
        metaFile?: ArrayBuffer,
    ) {
        super(new ArrayBuffer(0), indexFiles, metaFile);
    }

    /** Present here: its sectors are marked and this context holds the chunks they live in. */
    private hasSpan(span: GroupSpan): boolean {
        return this.presence.hasSectors(span.startSector, span.sectorCount) &&
            this.dat2.hasRange(span.startByte, span.byteLength);
    }

    protected override sectorBytes(offset: number, length: number): Int8Array {
        const bytes = this.dat2.view(offset, length);
        if (!bytes) throw new Error(`[js5] dat2 sector at ${offset} is not loaded`);
        return bytes;
    }

    getGroupSpan(indexId: number, archiveId: number): GroupSpan | undefined {
        const indexFile = this.getIndexFile(indexId);
        if (!indexFile) {
            return undefined;
        }
        const entry = readIdxEntry(indexFile, archiveId);
        if (!entry || entry.sector <= 0 || entry.size <= 0) {
            return undefined;
        }
        const dataPerSector = archiveId > 0xffff ? Sector.EXTENDED_DATA_SIZE : Sector.DATA_SIZE;
        const sectorCount = Math.ceil(entry.size / dataPerSector);
        return {
            indexId,
            archiveId,
            startSector: entry.sector,
            sectorCount,
            startByte: entry.sector * Sector.SIZE,
            byteLength: sectorCount * Sector.SIZE,
            dataSize: entry.size,
        };
    }

    isGroupPresent(indexId: number, archiveId: number): boolean {
        if (this.overrides.has(groupKey(indexId, archiveId))) {
            return true;
        }
        const span = this.getGroupSpan(indexId, archiveId);
        if (!span) {
            // Nothing to fetch; let the base read path produce its natural error.
            return true;
        }
        return this.hasSpan(span);
    }

    setOverride(indexId: number, archiveId: number, data: Int8Array): void {
        this.overrides.set(groupKey(indexId, archiveId), data);
    }

    /** Write fetched bytes into the sparse buffer and mark their sectors present. */
    applyRange(byteOffset: number, bytes: Uint8Array): void {
        if (byteOffset % Sector.SIZE !== 0) {
            console.warn(`[js5] Ignoring unaligned range at ${byteOffset}`);
            return;
        }
        const end = Math.min(byteOffset + bytes.byteLength, this.dat2.byteLength);
        if (end <= byteOffset) {
            return;
        }
        this.dat2.write(byteOffset, bytes.subarray(0, end - byteOffset));
        // The final sector of the file may be truncated; treat reaching EOF as
        // completing that sector.
        const sectorCount =
            end >= this.dat2.byteLength
                ? Math.ceil((end - byteOffset) / Sector.SIZE)
                : Math.floor((end - byteOffset) / Sector.SIZE);
        this.presence.markSectors(byteOffset / Sector.SIZE, sectorCount);
        this.trimLooseChunks();
    }

    override read(indexId: number, archiveId: number): Int8Array {
        const override = this.overrides.get(groupKey(indexId, archiveId));
        if (override) {
            return override;
        }
        const span = this.getGroupSpan(indexId, archiveId);
        if (span && !this.hasSpan(span)) {
            this.missCount++;
            this.onMiss?.(span);
            throw new GroupMissingError(indexId, archiveId, span.startByte, span.byteLength);
        }
        return super.read(indexId, archiveId);
    }
}
