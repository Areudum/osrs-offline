import type { ArchiveFile } from "../../cache/ArchiveFile";
import type { CacheSystem } from "../../cache/CacheSystem";
import { ConfigType } from "../../cache/ConfigType";
import { IndexType } from "../../cache/IndexType";
import type { DbRow } from "./DbRow";
import { loadLazyDbRows } from "./DbRowLoader";
import type { DbTableDefinition } from "./DbTableDefinition";
import { loadDbTable } from "./DbTableLoader";

/** Decoded rows kept, of the tables read last (a table read over and over is never decoded twice). */
const KEPT_ROWS = 6000;

export class DbRepository {
    private tables?: Map<number, DbTableDefinition>;
    private rowsByTable?: Map<number, DbRow[]>;
    /** Tables whose rows may be decoded, the one read last at the end. */
    private readonly recent = new Set<number>();
    private lastTable = -1;

    constructor(private readonly cacheSystem: CacheSystem) {}

    private ensureLoaded() {
        if (this.tables && this.rowsByTable) return;

        const tables = new Map<number, DbTableDefinition>();
        const rowsByTable = new Map<number, DbRow[]>();

        try {
            const configs = this.cacheSystem.getIndex(IndexType.DAT2.configs);
            const dbTableArchive = configs.getArchive(ConfigType.OSRS.dbTable);
            if (dbTableArchive) {
                for (const file of dbTableArchive.files as ArchiveFile[]) {
                    const buffer = file.getDataAsBuffer();
                    const tableDef = loadDbTable(file.id, buffer);
                    tables.set(tableDef.id, tableDef);
                }
            }

            const dbRowArchive = configs.getArchive(ConfigType.OSRS.dbRow);
            if (dbRowArchive) {
                for (const row of loadLazyDbRows(dbRowArchive)) {
                    if (row.tableId >= 0) {
                        const list = rowsByTable.get(row.tableId) || [];
                        list.push(row);
                        rowsByTable.set(row.tableId, list);
                    }
                }
            }
        } catch (err) {
            console.error("DbRepository: failed to load", err);
        }

        this.tables = tables;
        this.rowsByTable = rowsByTable;
    }

    getTables(): Map<number, DbTableDefinition> {
        this.ensureLoaded();
        return this.tables ?? new Map();
    }

    getRows(tableId: number): DbRow[] {
        this.ensureLoaded();
        const rows = this.rowsByTable?.get(tableId);
        if (!rows) return [];
        if (tableId !== this.lastTable) this.touch(tableId);
        return rows;
    }

    /** Marks a table as the one read last, and lets go of the columns of those read longest ago. */
    private touch(tableId: number): void {
        this.lastTable = tableId;
        this.recent.delete(tableId);
        this.recent.add(tableId);
        let kept = 0;
        for (const id of this.recent) kept += this.rowsByTable!.get(id)!.length;
        for (const id of this.recent) {
            if (kept <= KEPT_ROWS || id === tableId) break;
            const rows = this.rowsByTable!.get(id)!;
            for (const row of rows) row.release();
            kept -= rows.length;
            this.recent.delete(id);
        }
    }

    findRows(predicate: (row: DbRow, table: DbTableDefinition | undefined) => boolean): DbRow[] {
        this.ensureLoaded();
        const result: DbRow[] = [];
        if (!this.rowsByTable) return result;
        for (const [tableId, rows] of this.rowsByTable.entries()) {
            const table = this.tables?.get(tableId);
            for (const row of rows) {
                if (predicate(row, table)) {
                    result.push(row);
                }
            }
        }
        return result;
    }

    /**
     * Look up a row by its ID directly (across all tables).
     * Used by DB_GETROWTABLE to find which table a row belongs to.
     */
    getRowById(rowId: number): DbRow | undefined {
        this.ensureLoaded();
        if (!this.rowsByTable) return undefined;
        for (const rows of this.rowsByTable.values()) {
            const row = rows.find((r) => r.id === rowId);
            if (row) return row;
        }
        return undefined;
    }
}
