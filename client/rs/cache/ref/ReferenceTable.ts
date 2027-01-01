import { ByteBuffer } from "../../io/ByteBuffer";
import { StringUtil } from "../../util/StringUtil";
import { ArchiveReference } from "./ArchiveReference";

export class ReferenceTable {
    static INVALID_TABLE = new ReferenceTable(
        -1,
        -1,
        false,
        false,
        0,
        -1,
        new Int32Array(),
        new Int32Array(),
        [],
        new DataView(new ArrayBuffer(0)),
        new DataView(new ArrayBuffer(0)),
        new Int32Array(),
        new Int32Array(1),
        new Int32Array(),
        undefined,
        undefined,
    );

    static fromArchiveCount(archiveCount: number): ReferenceTable {
        const archiveIds = new Int32Array(archiveCount);
        for (let i = 0; i < archiveCount; i++) {
            archiveIds[i] = i;
        }
        const lastArchiveId = archiveCount - 1;

        const archiveNameHashes = new Int32Array(archiveCount);
        const archiveWhirlpools = new Array<Int8Array>(archiveCount);

        const archiveFileCounts = new Int32Array(archiveCount).fill(-1);

        const archiveLastFileIds = new Int32Array(archiveCount);

        return new ReferenceTable(
            -1,
            -1,
            false,
            false,
            archiveCount,
            lastArchiveId,
            archiveIds,
            archiveNameHashes,
            archiveWhirlpools,
            new DataView(new ArrayBuffer(archiveCount * 4)),
            new DataView(new ArrayBuffer(archiveCount * 4)),
            archiveFileCounts,
            new Int32Array(archiveCount + 1),
            archiveLastFileIds,
            undefined, // this cache names no file ids
            undefined,
        );
    }

    static decode(buffer: ByteBuffer): ReferenceTable {
        const protocol = buffer.readUnsignedByte();
        if (protocol < 5 || protocol > 7) {
            throw new Error("Invalid protocol: " + protocol);
        }
        const revision = protocol > 5 ? buffer.readInt() : 0;
        const flag = buffer.readUnsignedByte();
        const hasNames = (flag & 0x1) !== 0;
        const hasWhirlpool = (flag & 0x2) !== 0;
        const hasSizes = (flag & 0x4) !== 0;
        const hasUncompressedCrcs = (flag & 0x8) !== 0;
        const archiveCount = protocol === 7 ? buffer.readBigSmart() : buffer.readUnsignedShort();

        let lastArchiveId = 0;
        const archiveIds = new Int32Array(archiveCount);
        if (protocol === 7) {
            for (let i = 0; i < archiveCount; i++) {
                lastArchiveId += buffer.readBigSmart();
                archiveIds[i] = lastArchiveId;
            }
        } else {
            for (let i = 0; i < archiveCount; i++) {
                lastArchiveId += buffer.readUnsignedShort();
                archiveIds[i] = lastArchiveId;
            }
        }

        const archiveNameHashes = new Int32Array(archiveCount);
        if (hasNames) {
            for (let i = 0; i < archiveCount; i++) {
                archiveNameHashes[i] = buffer.readInt();
            }
        }

        const archiveWhirlpools = new Array<Int8Array>(archiveCount);
        if (hasWhirlpool) {
            for (let i = 0; i < archiveCount; i++) {
                archiveWhirlpools[i] = buffer.readBytes(64);
            }
        }

        const archiveCrcs = new DataView(buffer.data.buffer, buffer.offset, archiveCount * 4);
        buffer.offset += archiveCrcs.byteLength;

        if (hasSizes) {
            buffer.offset += archiveCount * 8;
        }

        const archiveRevisions = new DataView(buffer.data.buffer, buffer.offset, archiveCount * 4);
        buffer.offset += archiveRevisions.byteLength;

        const archiveFileCounts = new Int32Array(archiveCount);
        for (let i = 0; i < archiveCount; i++) {
            archiveFileCounts[i] =
                protocol === 7 ? buffer.readBigSmart() : buffer.readUnsignedShort();
        }

        // One array for every archive's file ids: most archives have one file, and the models'
        // table alone made 62,000 typed arrays (11 MB) of them, in the page and in the map worker.
        const archiveFileStarts = new Int32Array(archiveCount + 1);
        for (let i = 0; i < archiveCount; i++) {
            archiveFileStarts[i + 1] = archiveFileStarts[i] + archiveFileCounts[i];
        }
        const archiveFileIds = new Int32Array(archiveFileStarts[archiveCount]);
        const archiveLastFileIds = new Int32Array(archiveCount);
        for (let archiveIdx = 0; archiveIdx < archiveCount; archiveIdx++) {
            let lastFileId = 0;
            for (let fileIdx = 0; fileIdx < archiveFileCounts[archiveIdx]; fileIdx++) {
                lastFileId += protocol === 7 ? buffer.readBigSmart() : buffer.readUnsignedShort();
                archiveFileIds[archiveFileStarts[archiveIdx] + fileIdx] = lastFileId;
            }
            archiveLastFileIds[archiveIdx] = lastFileId;
        }

        const archiveFileNameHashes = hasNames ? new Int32Array(archiveFileIds.length) : undefined;
        if (archiveFileNameHashes) {
            for (let i = 0; i < archiveFileNameHashes.length; i++) {
                archiveFileNameHashes[i] = buffer.readInt();
            }
        }

        return new ReferenceTable(
            protocol,
            revision,
            hasNames,
            hasWhirlpool,
            archiveCount,
            lastArchiveId,
            archiveIds,
            archiveNameHashes,
            archiveWhirlpools,
            archiveCrcs,
            archiveRevisions,
            archiveFileCounts,
            archiveFileStarts,
            archiveLastFileIds,
            archiveFileIds,
            archiveFileNameHashes,
        );
    }

    constructor(
        readonly protocol: number,
        readonly revision: number,
        readonly named: boolean,
        readonly usesWhirlpool: boolean,
        readonly archiveCount: number,
        readonly lastArchiveId: number,
        /** Ascending, as the table stores them. */
        readonly archiveIds: Int32Array,
        private readonly _archiveNameHashes: Int32Array,
        private readonly _archiveWhirlpools: Int8Array[],
        private readonly _archiveCrcs: DataView,
        private readonly _archiveRevisions: DataView,
        private readonly _archiveFileCounts: Int32Array,
        /** Where each archive's file ids start in the two arrays below. */
        private readonly _archiveFileStarts: Int32Array,
        private readonly _archiveLastFileIds: Int32Array,
        private readonly _archiveFileIds: Int32Array | undefined,
        private readonly _archiveFileNameHashes: Int32Array | undefined,
    ) {}

    private _archiveNameHashIdMap?: Map<number, number>;

    getArchiveId(name: string): number | undefined {
        if (!this.named) return undefined;
        if (!this._archiveNameHashIdMap) {
            this._archiveNameHashIdMap = new Map();
            for (let i = 0; i < this.archiveIds.length; i++) {
                this._archiveNameHashIdMap.set(this._archiveNameHashes[i], this.archiveIds[i]);
            }
        }
        return this._archiveNameHashIdMap.get(StringUtil.hashDjb2(name));
    }

    /** Where archive `id` is in the table, or -1: a search of the ids, not a Map of 62,000 entries. */
    private indexOfArchive(id: number): number {
        const ids = this.archiveIds;
        if (id >= 0 && ids[id] === id) return id; // no gaps before it
        let low = 0;
        let high = ids.length - 1;
        while (low <= high) {
            const mid = (low + high) >>> 1;
            if (ids[mid] === id) return mid;
            if (ids[mid] < id) low = mid + 1;
            else high = mid - 1;
        }
        return -1;
    }

    archiveExists(id: number): boolean {
        return this.indexOfArchive(id) >= 0;
    }

    getArchiveReference(id: number): ArchiveReference | undefined {
        const i = this.indexOfArchive(id);
        if (i < 0) {
            return undefined;
        }

        const nameHash = this._archiveNameHashes[i];
        const whirlpool = this._archiveWhirlpools[i];
        const crc = this._archiveCrcs.getInt32(i * 4, false);
        const revision = this._archiveRevisions.getInt32(i * 4, false);
        const fileCount = this._archiveFileCounts[i];
        const lastFileId = this._archiveLastFileIds[i];
        const start = this._archiveFileStarts[i];
        // Copies: a view would keep the whole table alive, and callers may hold or transfer them.
        const fileIds = this._archiveFileIds?.slice(start, start + fileCount) as Int32Array;
        const fileNameHashes = this._archiveFileNameHashes?.slice(start, start + fileCount) as Int32Array;

        const fileIdIndexMap: Map<number, number> = new Map();
        for (let fileIdx = 0; fileIdx < fileCount; fileIdx++) {
            fileIdIndexMap.set(fileIds[fileIdx], fileIdx);
        }
        return new ArchiveReference(
            id,
            nameHash,
            whirlpool,
            crc,
            revision,
            fileCount,
            lastFileId,
            fileIdIndexMap,
            fileIds,
            fileNameHashes,
        );
    }

    get archiveReferences(): ArchiveReference[] {
        const refs = new Array<ArchiveReference>(this.archiveIds.length);
        for (let i = 0; i < this.archiveIds.length; i++) {
            const ref = this.getArchiveReference(this.archiveIds[i]);
            if (ref) {
                refs[i] = ref;
            }
        }
        return refs;
    }
}
