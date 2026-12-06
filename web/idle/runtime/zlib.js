/** Node's zlib: the sync calls on fflate (fast, accepts any byte view); streams on browserify-zlib. */
const fflate = require("fflate");
const { Buffer } = require("buffer");
const slow = require("browserify-zlib");

const bytes = (input) => {
  if (typeof input === "string") return new TextEncoder().encode(input);
  if (input instanceof ArrayBuffer) return new Uint8Array(input);
  if (ArrayBuffer.isView(input)) return new Uint8Array(input.buffer, input.byteOffset, input.byteLength);
  throw new TypeError("zlib input must be a string or buffer");
};
const out = (u8) => Buffer.from(u8.buffer, u8.byteOffset, u8.byteLength);
const level = (o) => (o && o.level != null && o.level >= 0 ? o.level : 6);
const wrap = (sync) => (input, options, callback) => {
  if (typeof options === "function") { callback = options; options = undefined; }
  let result, error = null;
  try { result = sync(input, options); } catch (e) { error = e; }
  queueMicrotask(() => callback?.(error, result));
};

const zlib = Object.assign({}, slow, {
  gunzipSync: (input) => out(fflate.gunzipSync(bytes(input))),
  gzipSync: (input, o) => out(fflate.gzipSync(bytes(input), { level: level(o) })),
  inflateSync: (input) => out(fflate.unzlibSync(bytes(input))),
  deflateSync: (input, o) => out(fflate.zlibSync(bytes(input), { level: level(o) })),
  inflateRawSync: (input) => out(fflate.inflateSync(bytes(input))),
  deflateRawSync: (input, o) => out(fflate.deflateSync(bytes(input), { level: level(o) })),
  unzipSync: (input) => { const b = bytes(input); return out(b[0] === 0x1f && b[1] === 0x8b ? fflate.gunzipSync(b) : fflate.unzlibSync(b)); },
});
zlib.gunzip = wrap(zlib.gunzipSync);
zlib.gzip = wrap(zlib.gzipSync);
zlib.inflate = wrap(zlib.inflateSync);
zlib.deflate = wrap(zlib.deflateSync);
zlib.inflateRaw = wrap(zlib.inflateRawSync);
zlib.deflateRaw = wrap(zlib.deflateRawSync);
zlib.unzip = wrap(zlib.unzipSync);
zlib.brotliCompressSync = zlib.brotliDecompressSync = () => { throw new Error("brotli is not available in the browser world"); };
zlib.constants ??= {};
module.exports = zlib;
