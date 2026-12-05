/**
 * The iPhone app (client at http://127.0.0.1:3000, its Node at 3001): the client's errors and
 * warnings go to the app's server.log too (POST 3001/log, ios/bootstrap/main.js), so one file in
 * the Files app shows both sides of a problem. Nothing happens anywhere else (the Deck and the
 * web use other addresses).
 */
const POCKET = typeof window !== "undefined" && window.location.hostname === "127.0.0.1" && window.location.port === "3000";
const ENDPOINT = "http://127.0.0.1:3001/log";
const MAX_LINES = 300;
let sent = 0;

function text(args: unknown[]): string {
    return args.map((arg) => {
        if (arg instanceof Error) return `${arg.message}\n${arg.stack ?? ""}`;
        if (typeof arg === "string") return arg;
        try { return JSON.stringify(arg); } catch { return String(arg); }
    }).join(" ").slice(0, 2000);
}

export function pocketLog(level: string, message: string): void {
    if (!POCKET || sent >= MAX_LINES) return;
    sent++;
    try {
        void fetch(ENDPOINT, { method: "POST", body: `${level} ${message}`, mode: "no-cors", keepalive: true }).catch(() => {});
    } catch {}
}

if (POCKET) {
    for (const level of ["error", "warn"] as const) {
        const original = console[level].bind(console);
        console[level] = (...args: unknown[]) => {
            original(...args);
            pocketLog(level, text(args));
        };
    }
    // The connection's own progress, to follow a login that goes wrong.
    const log = console.log.bind(console);
    console.log = (...args: unknown[]) => {
        log(...args);
        const first = typeof args[0] === "string" ? args[0] : "";
        if (first.startsWith("[ws]") || first.startsWith("[GameStateMachine]")) pocketLog("log", text(args));
    };
    window.addEventListener("error", (event) => pocketLog("pageerror", `${event.message} at ${event.filename}:${event.lineno}`));
    window.addEventListener("unhandledrejection", (event) => pocketLog("rejection", text([event.reason])));
    pocketLog("info", `client started: ${navigator.userAgent}`);
}
