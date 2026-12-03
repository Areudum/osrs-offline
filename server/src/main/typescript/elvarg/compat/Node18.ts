/**
 * Node 18 compatibility (ours): the iPhone app runs this server on nodejs-mobile, which ships
 * Node 18 and runs V8 without its JIT (iOS forbids one), so there is no WebAssembly. Loaded first
 * by Server.ts; on Node 22 (the Deck) it changes nothing.
 * - `crypto` is a global from Node 19 on: give Node 18 the same Web Crypto object.
 * - No Intl (nodejs-mobile has no ICU): an English stand-in, below.
 * - Node's built-in fetch loads undici, whose HTTP parser is WebAssembly: without it the first
 *   touch of `fetch` throws. A fetch that fails like an offline network stands in, so code that
 *   tries the network (cache updates, logins elsewhere) gets the error it already handles.
 */
import * as nodeCrypto from "crypto";

const g = globalThis as any;

if (typeof g.crypto === "undefined" && (nodeCrypto as any).webcrypto) {
    Object.defineProperty(g, "crypto", { value: (nodeCrypto as any).webcrypto, configurable: true, writable: true });
}

if (typeof g.WebAssembly === "undefined") {
    const offline = async () => {
        throw new TypeError("fetch failed: no network in this runtime");
    };
    Object.defineProperty(g, "fetch", { value: offline, configurable: true, writable: true });
}

/*
 * nodejs-mobile's iOS Node is built without ICU, so there is no `Intl` at all: the first
 * `new Intl.NumberFormat` (util/Misc, loaded at start) threw "Intl is not defined". A small
 * English stand-in covers what this server uses: NumberFormat (grouping and fraction digits),
 * DateTimeFormat (month, day, year, weekday names), Collator and PluralRules. Number's
 * toLocaleString, which without ICU prints plain digits, gets the same grouping ("1,234").
 */
if (typeof g.Intl === "undefined") {
    type NumberOptions = { minimumFractionDigits?: number; maximumFractionDigits?: number; useGrouping?: boolean };
    const formatNumber = (value: unknown, options: NumberOptions = {}): string => {
        const n = Number(value);
        if (!Number.isFinite(n)) return Number.isNaN(n) ? "NaN" : n > 0 ? "∞" : "-∞";
        const min = Math.max(0, Math.min(20, options.minimumFractionDigits ?? 0));
        const max = Math.max(min, Math.min(20, options.maximumFractionDigits ?? Math.max(min, 3)));
        const fixed = Math.abs(n).toFixed(max);
        let [whole, fraction = ""] = fixed.split(".");
        while (fraction.length > min && fraction.endsWith("0")) fraction = fraction.slice(0, -1);
        if (options.useGrouping !== false) whole = whole.replace(/\B(?=(\d{3})+(?!\d))/g, ",");
        const negative = n < 0 && Number(fixed) !== 0;
        return `${negative ? "-" : ""}${whole}${fraction ? `.${fraction}` : ""}`;
    };
    const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
    const DAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
    class NumberFormat {
        constructor(_locale?: unknown, private readonly options: NumberOptions = {}) {}
        format(value: unknown): string { return formatNumber(value, this.options); }
        formatToParts(value: unknown) { return [{ type: "literal", value: this.format(value) }]; }
        resolvedOptions() { return { locale: "en-US", ...this.options }; }
    }
    class DateTimeFormat {
        constructor(_locale?: unknown, private readonly options: Record<string, string> = {}) {}
        format(input?: unknown): string {
            const date = input instanceof Date ? input : new Date(input === undefined ? Date.now() : Number(input));
            const o = this.options;
            const month = o.month === "long" ? MONTHS[date.getMonth()] : o.month === "short" ? MONTHS[date.getMonth()].slice(0, 3)
                : o.month ? String(date.getMonth() + 1) : "";
            const weekday = o.weekday === "long" ? DAYS[date.getDay()] : o.weekday ? DAYS[date.getDay()].slice(0, 3) : "";
            const day = o.day ? String(date.getDate()) : "";
            const year = o.year ? String(date.getFullYear()) : "";
            if (!o.month && !o.day && !o.year && !o.weekday) return `${date.getMonth() + 1}/${date.getDate()}/${date.getFullYear()}`;
            const monthDay = [month, day].filter(Boolean).join(o.month === "long" || o.month === "short" ? " " : "/");
            return [weekday, [monthDay, year].filter(Boolean).join(month && (o.month === "long" || o.month === "short") ? ", " : "/")]
                .filter(Boolean).join(", ");
        }
        resolvedOptions() { return { locale: "en-US", timeZone: "UTC", ...this.options }; }
    }
    class Collator {
        compare(a: unknown, b: unknown): number { const x = String(a); const y = String(b); return x < y ? -1 : x > y ? 1 : 0; }
    }
    class PluralRules {
        select(n: number): string { return Number(n) === 1 ? "one" : "other"; }
    }
    Object.defineProperty(g, "Intl", {
        value: { NumberFormat, DateTimeFormat, Collator, PluralRules, getCanonicalLocales: () => ["en-US"] },
        configurable: true, writable: true,
    });
    Object.defineProperty(Number.prototype, "toLocaleString", {
        value: function toLocaleString(this: number, _locales?: unknown, options?: NumberOptions) { return formatNumber(this, options); },
        configurable: true, writable: true,
    });
}

export {};
