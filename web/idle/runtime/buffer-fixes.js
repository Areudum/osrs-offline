/** buffer@6 fixes: "base64url" (it predates it; Node has it) and native UTF-8 and base64. */
const { Buffer } = require("buffer");
const toString = Buffer.prototype.toString;
// buffer@6 decodes UTF-8 in JavaScript, a number per character: reading the world's JSON files
// made gigabytes of garbage at startup. TextDecoder does it natively (ignoreBOM: Node keeps it).
const utf8 = typeof TextDecoder === "function" ? new TextDecoder("utf-8", { ignoreBOM: true }) : null;
Buffer.prototype.toString = function (encoding, start, end) {
  if (typeof encoding === "string" && encoding.toLowerCase() === "base64url") {
    return toString.call(this, "base64", start, end).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
  }
  if (utf8 && (encoding === undefined || encoding === null || /^utf-?8$/i.test(encoding))) {
    const length = this.length;
    const from = start === undefined ? 0 : Math.max(0, Math.trunc(Number(start)) || 0);
    const to = end === undefined ? length : Math.min(length, Math.trunc(Number(end)) || 0);
    return to <= from ? "" : utf8.decode(this.subarray(from, to));
  }
  if (typeof this.toBase64 === "function" && typeof encoding === "string" && encoding.toLowerCase() === "base64" && start === undefined && end === undefined) {
    return this.toBase64();
  }
  return toString.call(this, encoding, start, end);
};
const isUtf8 = (encoding) => encoding === undefined || encoding === null || encoding === "" || (typeof encoding === "string" && /^utf-?8$/i.test(encoding));
// Encoding UTF-8 and base64 was the same: an array of numbers (8 bytes each) per byte.
const encoder = typeof TextEncoder === "function" ? new TextEncoder() : null;
const from = Buffer.from;
Buffer.from = function (value, encodingOrOffset, length) {
  if (encoder && typeof value === "string" && isUtf8(encodingOrOffset)) {
    const bytes = encoder.encode(value);
    return from.call(Buffer, bytes.buffer, bytes.byteOffset, bytes.byteLength);
  }
  if (typeof value === "string" && typeof encodingOrOffset === "string" && encodingOrOffset.toLowerCase() === "base64url") {
    return from.call(Buffer, value.replace(/-/g, "+").replace(/_/g, "/"), "base64");
  }
  return from.call(Buffer, value, encodingOrOffset, length);
};
const isEncoding = Buffer.isEncoding;
Buffer.isEncoding = (e) => String(e).toLowerCase() === "base64url" || isEncoding(e);
const byteLength = Buffer.byteLength;
Buffer.byteLength = (s, e) => (typeof s === "string" && String(e).toLowerCase() === "base64url" ? Buffer.from(s, "base64url").length : byteLength(s, e));
const write = Buffer.prototype.write;
Buffer.prototype.write = function (string, offset, length, encoding) {
  for (const [i, v] of [offset, length, encoding].entries()) {
    if (typeof v === "string" && v.toLowerCase() === "base64url") {
      const bytes = Buffer.from(string, "base64url");
      const at = typeof offset === "number" ? offset : 0;
      return bytes.copy(this, at, 0, Math.min(bytes.length, typeof length === "number" ? length : bytes.length));
    }
  }
  // write(string[, offset[, length]][, encoding])
  const named = [offset, length, encoding].find((v) => typeof v === "string");
  const at = typeof offset === "number" ? offset : 0;
  if (encoder && typeof string === "string" && isUtf8(named) && Number.isInteger(at) && at >= 0 && at <= this.length) {
    const room = this.length - at;
    return encoder.encodeInto(string, this.subarray(at, at + (typeof length === "number" ? Math.max(0, Math.min(length, room)) : room))).written;
  }
  return write.call(this, string, offset, length, encoding);
};
module.exports = Buffer;
