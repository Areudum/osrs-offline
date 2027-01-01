import type { ScriptVarTypeId } from "./ScriptVarType";

export type DbColumnValueSet = {
    columnId: number;
    types: ScriptVarTypeId[];
    values: any[];
};

/**
 * A row of a cache database table. Its columns are decoded from `source` when first read, and may be
 * let go of again (release): all rows of the cache decoded take 20 MB, their bytes 2.
 */
export class DbRow {
    tableId = -1;
    private decoded?: Map<number, DbColumnValueSet>;

    constructor(
        readonly id: number,
        /** Shared by every row of an archive: fills a row's columns from its file. */
        private readonly source?: { decode(into: DbRow): void },
    ) {}

    get columns(): ReadonlyMap<number, DbColumnValueSet> {
        if (!this.decoded) {
            this.decoded = new Map();
            this.source?.decode(this);
        }
        return this.decoded;
    }

    setColumn(valueSet: DbColumnValueSet) {
        (this.decoded ??= new Map()).set(valueSet.columnId, valueSet);
    }

    getColumn(columnId: number): DbColumnValueSet | undefined {
        return this.columns.get(columnId);
    }

    /** Forgets the decoded columns when they can be decoded again. */
    release(): void {
        if (this.source) this.decoded = undefined;
    }
}
