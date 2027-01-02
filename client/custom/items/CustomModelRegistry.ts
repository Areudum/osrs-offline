import { base64FromBytes, bytesFromBase64 } from "../../common/utils/Base64";

export type CustomModelRow = { id: number; data: string };

// Keep encoded bytes: callers recolour/resize decoded ModelData in place. The rows they came in
// are made again when asked for (getAll), not held as text beside them.
const models = new Map<number, Int8Array>();

function decodeModel(row: CustomModelRow) {
    if (!row || !Number.isInteger(row.id) || row.id < 1000000 || row.id > 0x7fffffff ||
        typeof row.data !== "string" || row.data.length > 1400000) {
        throw new Error("Invalid custom model");
    }
    const bytes = bytesFromBase64(row.data);
    if (bytes.length < 18) throw new Error("Custom model is truncated");
    return bytes;
}

export const CustomModelRegistry = {
    revision: 0,
    register(row: CustomModelRow): void {
        models.set(row.id, decodeModel(row));
        this.revision++;
    },
    /** Whole snapshots replace atomically; a malformed model keeps the previous world intact. */
    replace(input: unknown): void {
        if (!Array.isArray(input)) throw new Error("Custom models must be a list");
        const next = new Map<number, Int8Array>();
        for (const row of input) {
            const model = decodeModel(row);
            if (next.has(row.id)) throw new Error("Duplicate custom model");
            next.set(row.id, model);
        }
        models.clear();
        for (const [id, model] of next) models.set(id, model);
        this.revision++;
    },
    get(id: number): Int8Array | undefined { return models.get(id); },
    getAll(): CustomModelRow[] { return Array.from(models, ([id, bytes]) => ({ id, data: base64FromBytes(bytes) })); },
    clear(): void { models.clear(); this.revision++; },
};
