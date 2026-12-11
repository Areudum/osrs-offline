/**
 * Reads byte ranges of a file the page serves, synchronously (workers may): the iPhone app's local
 * server answers Range requests from the app's own copy, so a pack the world has finished booting
 * from need not stay in memory (vfs.js, cachestore.js release theirs).
 */
let reads = 0;

function rangeRead(url, start, length) {
  if (length <= 0) return new Uint8Array(0);
  const xhr = new XMLHttpRequest();
  xhr.open("GET", url, false);
  xhr.responseType = "arraybuffer";
  xhr.setRequestHeader("Range", `bytes=${start}-${start + length - 1}`);
  xhr.send();
  if (xhr.status !== 206) throw new Error(`${url}: range ${start}+${length} answered HTTP ${xhr.status}`);
  const bytes = new Uint8Array(xhr.response);
  if (bytes.length !== length) throw new Error(`${url}: range ${start}+${length} gave ${bytes.length} bytes`);
  reads++;
  return bytes;
}

/** Bytes [base, base + n) of `url`, read on demand, standing in for a Uint8Array's subarray. */
class RangeBytes {
  constructor(url, base) {
    this.url = url;
    this.base = base;
  }

  subarray(start, end) {
    return rangeRead(this.url, this.base + start, end - start);
  }
}

/**
 * Whether `url` answers range reads with the same bytes as `bytes` (held at `base` in it): checked
 * before a pack is let go, so a server that ignores Range keeps the pack in memory instead.
 */
function sameBytes(url, base, bytes) {
  try {
    for (const at of [0, Math.max(0, bytes.length - 64), Math.floor(bytes.length / 2)]) {
      const length = Math.min(64, bytes.length - at);
      const remote = rangeRead(url, base + at, length);
      for (let i = 0; i < length; i++) if (remote[i] !== bytes[at + i]) return false;
    }
    return true;
  } catch (e) {
    console.warn("[worker] range reads unavailable:", e?.message ?? e);
    return false;
  }
}

module.exports = { rangeRead, RangeBytes, sameBytes, stats: () => ({ reads }) };
