/**
 * WebAssembly memory only grows: after the biggest config archives (read once, at the start) each
 * decompressor kept 6-7 MB in the page and again in the map worker. Once a decompressor has been
 * quiet for a while, a grown one is swapped for a fresh one; the old stays in use until then.
 */
const GROWN_BYTES = 3 << 20;
const QUIET_MS = 4_000;

export class WasmRenewal {
    private usedAt = 0;
    private timer?: ReturnType<typeof setTimeout>;

    constructor(private readonly renew: () => Promise<void>) {}

    /** Call after each use with the instance's memory size. */
    used(memoryBytes: number): void {
        if (memoryBytes < GROWN_BYTES) return;
        this.usedAt = Date.now();
        this.timer ??= setTimeout(this.check, QUIET_MS);
        (this.timer as { unref?: () => void }).unref?.(); // Node (tests)
    }

    private readonly check = (): void => {
        const left = this.usedAt + QUIET_MS - Date.now();
        if (left > 0) {
            this.timer = setTimeout(this.check, left);
            return;
        }
        this.renew()
            .catch((e) => console.warn("[cache] decompressor kept as it is:", e))
            .finally(() => (this.timer = undefined));
    };
}
