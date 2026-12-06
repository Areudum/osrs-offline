/**
 * The server's cache store in the browser. Replaces dist/.../store/FileStore.js.
 *
 * The cache pack holds every archive of the indexes the server reads (configs, maps, sprites,
 * fonts, animations...) plus all idx files. Anything else (models, music...) is read on demand
 * from the public copy of the same cache with synchronous Range requests, which workers allow.
 */
const SECTOR_SIZE = 520;
const META_INDEX_ID = 255;

let pack = null; // { bytes: Uint8Array, header }
let remoteDat2Url = null;

function mountCachePack(buffer, dat2Url) {
  const bytes = new Uint8Array(buffer);
  const headerLength = new DataView(bytes.buffer, bytes.byteOffset).getUint32(0, true);
  const header = JSON.parse(new TextDecoder().decode(bytes.subarray(4, 4 + headerLength)));
  pack = { bytes: bytes.subarray(4 + headerLength), header };
  remoteDat2Url = dat2Url;
  return header;
}

const windows = []; // cached remote dat2 ranges: { start, bytes }
let remoteReads = 0;

function remoteRange(offset, length) {
  for (const w of windows) if (offset >= w.start && offset + length <= w.start + w.bytes.length) return w.bytes.subarray(offset - w.start, offset - w.start + length);
  const size = Math.max(length, 128 * 1024);
  const xhr = new XMLHttpRequest();
  xhr.open("GET", remoteDat2Url, false);
  xhr.responseType = "arraybuffer";
  xhr.setRequestHeader("Range", `bytes=${offset}-${offset + size - 1}`);
  xhr.send();
  if (xhr.status !== 206 && xhr.status !== 200) throw new Error(`Cache range ${offset} failed: HTTP ${xhr.status}`);
  let bytes = new Uint8Array(xhr.response);
  if (xhr.status === 200) bytes = bytes.subarray(offset, offset + size); // server ignored Range
  remoteReads++;
  windows.push({ start: offset, bytes });
  if (windows.length > 24) windows.shift();
  return bytes.subarray(0, length);
}

class FileStore {
  constructor() {
    if (!pack) throw new Error("Cache pack not mounted");
    this.indexFiles = new Map();
    for (const [id, [offset, length]] of Object.entries(pack.header.idx)) {
      this.indexFiles.set(Number(id), new Int8Array(pack.bytes.buffer, pack.bytes.byteOffset + offset, length));
    }
    this.hasMetaIndex = this.indexFiles.has(META_INDEX_ID);
  }

  read(indexId, archiveId) {
    const packed = pack.header.archives[indexId]?.[archiveId];
    if (packed) return new Int8Array(pack.bytes.buffer, pack.bytes.byteOffset + packed[0], packed[1]).slice();
    if (pack.header.archives[indexId] && !pack.header.partial?.includes(indexId)) {
      // Packed index without this archive: it has no data (empty idx slot).
      const index = this.indexFiles.get(indexId);
      const p = archiveId * 6;
      if (!index || p + 6 > index.length) throw new Error(`Invalid ptr: ${p}, indexId: ${indexId}, archiveId: ${archiveId}`);
    }
    return this.readRemote(indexId, archiveId);
  }

  readRemote(indexId, archiveId) {
    const index = this.indexFiles.get(indexId);
    if (!index) throw new Error(`Index ${indexId} not found`);
    const p = archiveId * 6;
    if (p < 0 || p + 6 > index.length) throw new Error(`Invalid ptr: ${p}, fileSize: ${index.length}, indexId: ${indexId}, archiveId: ${archiveId}`);
    const u = (i) => index[p + i] & 0xff;
    const size = (u(0) << 16) | (u(1) << 8) | u(2);
    let sector = (u(3) << 16) | (u(4) << 8) | u(5);
    const data = new Int8Array(size);
    const extended = archiveId > 65535;
    const headerSize = extended ? 10 : 8;
    const dataSize = extended ? 510 : 512;
    const sectorIndexId = this.hasMetaIndex ? indexId : indexId + 1;
    let chunk = 0;
    let remaining = size;
    while (remaining > 0) {
      const n = Math.min(dataSize, remaining);
      const b = remoteRange(sector * SECTOR_SIZE, headerSize + n);
      let o = 0;
      const archive = extended ? ((b[0] << 24) | (b[1] << 16) | (b[2] << 8) | b[3]) >>> 0 : (b[0] << 8) | b[1];
      o = extended ? 4 : 2;
      const c = (b[o] << 8) | b[o + 1];
      const next = (b[o + 2] << 16) | (b[o + 3] << 8) | b[o + 4];
      const idx = b[o + 5];
      if (idx !== sectorIndexId || archive !== archiveId || c !== chunk) throw new Error(`Invalid cache sector for index ${indexId}, archive ${archiveId}`);
      data.set(new Int8Array(b.buffer, b.byteOffset + headerSize, n), size - remaining);
      remaining -= n;
      chunk++;
      sector = next;
    }
    return data;
  }

  close() {}
}

module.exports = { FileStore, mountCachePack, stats: () => ({ remoteReads, windows: windows.length }) };
