/**
 * Node 18 compatibility (ours): the iPhone app runs this server on nodejs-mobile, which ships
 * Node 18 and runs V8 without its JIT (iOS forbids one), so there is no WebAssembly. Loaded first
 * by Server.ts; on Node 22 (the Deck) it changes nothing.
 * - `crypto` is a global from Node 19 on: give Node 18 the same Web Crypto object.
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

export {};
