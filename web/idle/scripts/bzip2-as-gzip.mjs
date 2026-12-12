/**
 * A cache container compressed with bzip2, as the same container compressed with gzip (pack.mjs):
 * the world decodes its configs, gamevals and reference tables at every start, and bzip2 in
 * JavaScript is about twenty times slower than gzip. The container format is unchanged:
 * [type u8][compressed length u32][size u32][data][version u16, optional]; type 1 is bzip2, 2 gzip.
 * `Bzip2` is the server's own decoder (dist/.../compression/Bzip2.js), so the bytes are the ones the
 * server would have read. Anything else (gzip, stored, encrypted, unreadable) comes back as it is.
 */
import zlib from "node:zlib";

const BZIP2 = 1;
const GZIP = 2;

export function bzip2AsGzip(container, Bzip2) {
  if (container[0] !== BZIP2 || container.length < 9) return container;
  const length = container.readUInt32BE(1);
  const size = container.readUInt32BE(5);
  if (9 + length > container.length) return container;
  let data;
  try {
    const out = Bzip2.decompress(new Uint8Array(container.buffer, container.byteOffset + 9, length), size);
    data = Buffer.from(out.buffer, out.byteOffset, out.length);
  } catch {
    return container;
  }
  if (data.length !== size) return container;
  const gz = zlib.gzipSync(data, { level: 9 });
  if (!zlib.gunzipSync(gz).equals(data)) return container;
  const head = Buffer.alloc(9);
  head[0] = GZIP;
  head.writeUInt32BE(gz.length, 1);
  head.writeUInt32BE(size, 5);
  return Buffer.concat([head, gz, container.subarray(9 + length)]);
}
