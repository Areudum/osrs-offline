/** buffer@6 predates "base64url"; Node has it. Add it on top of base64. */
const { Buffer } = require("buffer");
const toString = Buffer.prototype.toString;
Buffer.prototype.toString = function (encoding, start, end) {
  if (typeof encoding === "string" && encoding.toLowerCase() === "base64url") {
    return toString.call(this, "base64", start, end).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
  }
  return toString.call(this, encoding, start, end);
};
const from = Buffer.from;
Buffer.from = function (value, encodingOrOffset, length) {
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
  return write.call(this, string, offset, length, encoding);
};
module.exports = Buffer;
