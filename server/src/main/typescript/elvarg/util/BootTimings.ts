/**
 * How long each startup phase took: cache, plugins (one by one), definitions, world setup. Cheap
 * (a clock read per phase), so it is always on. Server.main logs one summary line when the world is
 * up; the Idle World's worker (web/idle/runtime/worker.js) reads `globalThis.__bootTimings` and
 * hands it to the page, which writes the whole start-up to the app's log.
 */
export interface BootTimingRecord {
    /** Phase name, in the order the phases ran. */
    name: string;
    /** Milliseconds. */
    ms: number;
}

function slowest(times: Map<string, number>, limit: number): BootTimingRecord[] {
    return [...times].map(([name, ms]) => ({ name, ms })).sort((a, b) => b.ms - a.ms).slice(0, limit);
}

const now = (): number => (typeof performance !== "undefined" ? performance.now() : Date.now());

export class BootTimings {
    private static readonly phases: BootTimingRecord[] = [];
    private static readonly plugins = new Map<string, number>();
    private static readonly startupHooks = new Map<string, number>();
    private static readonly loginHooks = new Map<string, number>();
    private static loginReported = false;
    private static readonly startedAt = now();

    /** Runs `fn` as the phase `name`. */
    public static time<T>(name: string, fn: () => T): T {
        const start = now();
        try {
            return fn();
        } finally {
            BootTimings.record(name, now() - start);
        }
    }

    public static async timeAsync<T>(name: string, fn: () => Promise<T>): Promise<T> {
        const start = now();
        try {
            return await fn();
        } finally {
            BootTimings.record(name, now() - start);
        }
    }

    public static record(name: string, ms: number): void {
        BootTimings.phases.push({ name, ms });
        BootTimings.publish();
    }

    /** A plugin's share: loading its files and registering it (added up when it registers twice). */
    public static plugin(name: string, ms: number): void {
        BootTimings.plugins.set(name, (BootTimings.plugins.get(name) ?? 0) + ms);
    }

    /** A plugin's server-startup hook (PluginManager.emitServerStartup). */
    public static startupHook(name: string, ms: number): void {
        BootTimings.startupHooks.set(name, (BootTimings.startupHooks.get(name) ?? 0) + ms);
    }

    /** A plugin's login hook (PluginManager.emitPlayerLogin), for the first login's report. */
    public static loginHook(name: string, ms: number): void {
        if (BootTimings.loginReported) return;
        BootTimings.loginHooks.set(name, (BootTimings.loginHooks.get(name) ?? 0) + ms);
    }

    /** The first player into the world: one line on how long entering took and its slowest login hooks. */
    public static loginEntered(username: string, ms: number, hooksMs: number): void {
        if (BootTimings.loginReported) return;
        BootTimings.loginReported = true;
        const hooks = slowest(BootTimings.loginHooks, 8).map((p) => `${p.name} ${Math.round(p.ms)}ms`).join(", ");
        console.info(`[boot] ${username} entered the world in ${Math.round(ms)}ms (login hooks ${Math.round(hooksMs)}ms: ${hooks})`);
        BootTimings.loginHooks.clear();
    }

    /** The slowest plugins first. */
    public static slowestPlugins(limit = 15): BootTimingRecord[] {
        return slowest(BootTimings.plugins, limit);
    }

    public static slowestStartupHooks(limit = 15): BootTimingRecord[] {
        return slowest(BootTimings.startupHooks, limit);
    }

    /** One line: every phase, then the slowest plugins. */
    public static summary(): string {
        const ms = (value: number) => `${Math.round(value)}ms`;
        const phases = BootTimings.phases.map((p) => `${p.name} ${ms(p.ms)}`).join(", ");
        const plugins = BootTimings.slowestPlugins(10).map((p) => `${p.name} ${ms(p.ms)}`).join(", ");
        const hooks = BootTimings.slowestStartupHooks(5).map((p) => `${p.name} ${ms(p.ms)}`).join(", ");
        return `[boot] server up in ${ms(now() - BootTimings.startedAt)}: ${phases}; slowest plugins (of ${BootTimings.plugins.size}): ${plugins}; slowest startup hooks: ${hooks}`;
    }

    private static publish(): void {
        (globalThis as any).__bootTimings = {
            phases: BootTimings.phases,
            plugins: BootTimings.slowestPlugins(25),
            pluginCount: BootTimings.plugins.size,
            startupHooks: BootTimings.slowestStartupHooks(10),
        };
    }
}
