// cd client && npx tsx tests/db-rows-lazy.test.ts
// Cache table rows decode when read and are let go of again, and read the same as rows decoded whole.
import assert from "node:assert/strict";
import { ByteBuffer } from "../rs/io/ByteBuffer";
import { ReferenceTable } from "../rs/cache/ref/ReferenceTable";
import { DbRepository } from "../rs/config/db/DbRepository";
import { ConfigType } from "../rs/cache/ConfigType";

/** A row of `table` with one int column (0) holding `value`. */
const rowFile = (table: number, value: number) =>
    Int8Array.from([3, 1, 0, 1, 0, 1, (value >> 24) & 255, (value >> 16) & 255, (value >> 8) & 255, value & 255, 255, 4, table, 0]);
const rows = new Map<number, Int8Array>();
for (let id = 0; id < 9000; id++) rows.set(id, rowFile(id % 3, id * 7));
let reads = 0;
const archive = { fileIds: [...rows.keys()], getFileData: (id: number) => (reads++, rows.get(id)) };
const repository = new DbRepository({
    getIndex: () => ({ getArchive: (id: number) => (id === ConfigType.OSRS.dbRow ? archive : undefined) }),
} as any);

const check = (table: number) => {
    const list = repository.getRows(table);
    assert.equal(list.length, 3000);
    for (const row of list) assert.deepEqual(row.getColumn(0)?.values, [row.id * 7]);
};
check(0);
assert.equal(reads, 12000, "loading reads each row once, then a table's rows when asked");
check(0);
assert.equal(reads, 12000, "a table in use stays decoded");
check(1);
check(2); // past the bound: table 0 goes
check(1);
assert.equal(reads, 18000);
check(0);
assert.equal(reads, 21000, "decoded again after it was let go");
assert.equal(repository.getRowById(5)?.tableId, 2);
assert.equal(repository.getRows(77).length, 0);

// Reference tables: ids with gaps, archives of several files, and names.
const bytes: number[] = [6, 0, 0, 0, 1, 1, 0, 3]; // protocol 6, revision, named, three archives
const u16 = (...values: number[]) => values.forEach((v) => bytes.push((v >> 8) & 255, v & 255));
const i32 = (...values: number[]) => values.forEach((v) => bytes.push((v >> 24) & 255, (v >> 16) & 255, (v >> 8) & 255, v & 255));
u16(0, 1, 5); // ids 0, 1, 6
i32(97, 98, 99); // "a", "b", "c"
i32(11, 12, 13); // crcs
i32(21, 22, 23); // revisions
u16(1, 3, 1); // file counts
u16(0, 2, 1, 4, 9); // files: [0], [2, 3, 7], [9]
i32(1, 2, 3, 4, 5); // file names
const table = ReferenceTable.decode(new ByteBuffer(Int8Array.from(bytes)));
assert.deepEqual([0, 1, 2, 5, 6, 7, -1].map((id) => table.archiveExists(id)), [true, true, false, false, true, false, false]);
assert.equal(table.getArchiveReference(3), undefined);
assert.equal(table.getArchiveReference(undefined as any), undefined);
const middle = table.getArchiveReference(1)!;
assert.deepEqual([...middle.fileIds], [2, 3, 7]);
assert.deepEqual([...middle.fileNameHashes], [2, 3, 4]);
assert.equal(middle.getFileReference(7)?.nameHash, 4);
assert.deepEqual([middle.crc, middle.revision, middle.lastFileId, middle.fileCount], [12, 22, 7, 3]);
assert.deepEqual([...table.getArchiveReference(6)!.fileIds], [9]);
assert.equal(table.getArchiveId("c"), 6);
assert.equal(ReferenceTable.fromArchiveCount(4).getArchiveReference(2)?.fileIds, undefined);
console.log("ok: lazy table rows, flat reference tables");
