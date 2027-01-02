import pako from "pako";

import { WasmRenewal } from "./WasmRenewal";

const wasmGzipUrl = require("wasm-gzip/wasm_gzip.wasm");

/** wasm-gzip's exports, used directly: its own wrapper can't let go of an instance. */
interface GzipExports {
    memory: WebAssembly.Memory;
    malloc_u8(length: number): number;
    free_u8(pointer: number, length: number): void;
    gzip_decompress(pointer: number, length: number, options: number): number;
    buffer(): number;
    error_message(): number;
    error_message_len(): number;
}

const FAILED = 0xffffffff;

export class Gzip {
    static wasmLoaded = false;
    private static module?: WebAssembly.Module;
    private static exports: GzipExports;
    private static readonly renewal = new WasmRenewal(() => Gzip.start());

    static async initWasm(): Promise<void> {
        const bytes = await (await fetch(wasmGzipUrl)).arrayBuffer();
        Gzip.module = await WebAssembly.compile(bytes);
        await Gzip.start();
    }

    private static async start(): Promise<void> {
        const instance = await WebAssembly.instantiate(Gzip.module!, {});
        Gzip.exports = instance.exports as unknown as GzipExports;
        Gzip.wasmLoaded = true;
    }

    static decompress(compressed: Uint8Array): Int8Array {
        if (!Gzip.wasmLoaded) {
            const decompressed = pako.ungzip(compressed);
            return new Int8Array(decompressed.buffer, decompressed.byteOffset, decompressed.byteLength);
        }
        const wasm = Gzip.exports;
        const source = wasm.malloc_u8(compressed.length);
        new Uint8Array(wasm.memory.buffer).set(compressed, source);
        const length = wasm.gzip_decompress(source, compressed.length, 0) >>> 0;
        wasm.free_u8(source, compressed.length);
        if (length === FAILED) {
            const message = new Uint8Array(wasm.memory.buffer, wasm.error_message() >>> 0, wasm.error_message_len());
            throw new Error(`Failed to decompress gzip: ${new TextDecoder().decode(message)}`);
        }
        // A copy: the next decompress() reuses the WASM memory.
        const at = wasm.buffer() >>> 0;
        const out = new Int8Array(wasm.memory.buffer.slice(at, at + length));
        Gzip.renewal.used(wasm.memory.buffer.byteLength);
        return out;
    }
}
