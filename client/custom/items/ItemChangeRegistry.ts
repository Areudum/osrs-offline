/** What a world changes on a real cache item (the server's "itemChanges"): whether it trades, and its stat params. */
export interface ItemChange {
    id: number;
    isTradable?: boolean;
    params?: [number, number][];
}

class ItemChangeRegistryImpl {
    private changes = new Map<number, ItemChange>();
    revision = 0;

    /** The whole set; rows that aren't an item's change are left out. */
    replaceAll(rows: unknown[]): void {
        const next = new Map<number, ItemChange>();
        for (const row of rows as Partial<ItemChange>[]) {
            if (!row || !Number.isInteger(row.id) || row.id! < 0) continue;
            const params = Array.isArray(row.params)
                ? row.params.filter((entry) => Array.isArray(entry) && entry.length === 2 && entry.every(Number.isFinite))
                : undefined;
            next.set(row.id!, {
                id: row.id!, params, isTradable: typeof row.isTradable === "boolean" ? row.isTradable : undefined,
            });
        }
        if (!next.size && !this.changes.size) return;
        this.changes = next;
        this.revision++;
    }

    get(id: number): ItemChange | undefined {
        return this.changes.get(id);
    }
}

export const ItemChangeRegistry = new ItemChangeRegistryImpl();
