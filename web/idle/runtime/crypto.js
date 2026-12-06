/** Node's crypto for the worker: crypto-browserify plus the pieces it lacks (scrypt, randomUUID). */
const cb = require("crypto-browserify");
const { Buffer } = require("buffer");
const scryptJs = require("scrypt-js");

const crypto = Object.assign({}, cb);
crypto.webcrypto = self.crypto;
crypto.subtle = self.crypto.subtle;
crypto.randomUUID = () => self.crypto.randomUUID();
crypto.getRandomValues = (array) => self.crypto.getRandomValues(array);
crypto.randomBytes = (size, callback) => {
  const out = Buffer.alloc(size);
  for (let i = 0; i < size; i += 65536) self.crypto.getRandomValues(out.subarray(i, Math.min(size, i + 65536)));
  if (callback) { queueMicrotask(() => callback(null, out)); return undefined; }
  return out;
};
crypto.randomInt = (min, max, callback) => {
  if (max === undefined || typeof max === "function") { callback = max; max = min; min = 0; }
  const value = min + Math.floor((self.crypto.getRandomValues(new Uint32Array(1))[0] / 2 ** 32) * (max - min));
  if (callback) { queueMicrotask(() => callback(null, value)); return undefined; }
  return value;
};
crypto.timingSafeEqual = (a, b) => {
  if (a.length !== b.length) throw new RangeError("Input buffers must have the same byte length");
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a[i] ^ b[i];
  return diff === 0;
};
const scryptOptions = (options = {}) => ({ N: options.N ?? options.cost ?? 16384, r: options.r ?? options.blockSize ?? 8, p: options.p ?? options.parallelization ?? 1 });
const bytes = (v) => (typeof v === "string" ? Buffer.from(v, "utf8") : Buffer.from(v));
crypto.scrypt = (password, salt, keylen, options, callback) => {
  if (typeof options === "function") { callback = options; options = {}; }
  const { N, r, p } = scryptOptions(options);
  scryptJs.scrypt(bytes(password), bytes(salt), N, r, p, keylen).then((key) => callback(null, Buffer.from(key)), (error) => callback(error));
};
crypto.scryptSync = (password, salt, keylen, options) => {
  const { N, r, p } = scryptOptions(options);
  return Buffer.from(scryptJs.syncScrypt(bytes(password), bytes(salt), N, r, p, keylen));
};
crypto.getHashes ??= () => ["sha1", "sha256", "sha512", "md5"];
crypto.constants ??= {};
crypto.X509Certificate = class { constructor() { throw new Error("X509 unavailable"); } };
module.exports = crypto;
