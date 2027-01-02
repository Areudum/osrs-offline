#!/usr/bin/env node
/**
 * Builds the two files the browser world downloads:
 *   server.pack  the server folder as the worker's file system: dist, plugins, data (no saves),
 *                production node_modules, cache metadata (idx files, keys) - each file deflated.
 *   cache.pack   every archive of the cache indexes the server reads, as stored (bzip2 ones as gzip).
 * The server's JavaScript goes in without comments and spacing (names kept): the browser keeps the
 * text of every script it compiled for good, about 50 MB as written. Stack traces then point at
 * line 1; IDLE_PACK_SOURCE=1 packs the files as written.
 * Usage: node scripts/pack.mjs <out dir>   (after `yarn --cwd server build`)
 */
import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";
import { fileURLToPath } from "node:url";
import { transformSync } from "esbuild";
import { createRequire } from "node:module";
import { bzip2AsGzip } from "./bzip2-as-gzip.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const SERVER = path.resolve(HERE, "../../../server");
const OUT = path.resolve(process.argv[2] ?? path.join(HERE, "../dist"));
fs.mkdirSync(OUT, { recursive: true });

const SKIP_MODULES = new Set(["typescript", "@types", "node-datachannel", "node-gyp", "nodemon", "ts-node", "treemap", ".bin", ".cache", "prebuild-install", "@anthropic-ai"]);
const SKIP_EXT = /\.(map|ts|tsx|md|markdown|png|jpe?g|gif|webp|zip|gz|node|exe|dll|so|dylib|tsbuildinfo|log|sqlite|db)$/i;
const KEEP_TS = /\.d\.ts$/; // never needed; covered by SKIP_EXT
const SKIP_DIR = new Set(["test", "tests", "__tests__", "docs", "example", "examples", ".github", "coverage"]);
const SKIP_PLUGIN_DIRS = ["plugins/tools/cache-editor/web", "plugins/tools/worldadmin/web"];

const files = [];
const dirs = new Set();

function add(rel, abs) {
  files.push([rel, abs]);
}

function walk(relDir, { modules = false } = {}) {
  const absDir = path.join(SERVER, relDir);
  if (!fs.existsSync(absDir)) return;
  dirs.add(relDir);
  for (const entry of fs.readdirSync(absDir, { withFileTypes: true })) {
    const rel = `${relDir}/${entry.name}`;
    if (entry.isDirectory()) {
      if (modules && relDir === "node_modules" && SKIP_MODULES.has(entry.name)) continue;
      if (modules && SKIP_DIR.has(entry.name)) continue;
      if (SKIP_PLUGIN_DIRS.includes(rel)) continue;
      if (rel === "data/saves" || rel === "data/backups") continue;
      walk(rel, { modules });
    } else if (entry.isFile() || entry.isSymbolicLink()) {
      if (SKIP_EXT.test(entry.name) && !(relDir.startsWith("data") && /\.(png|gif)$/i.test(entry.name))) continue;
      add(rel, path.join(absDir, entry.name));
    }
  }
}

for (const f of ["package.json", "target.txt"]) add(f, path.join(SERVER, f));
walk("dist");
walk("plugins");
walk("data");
walk("scripts/model-extractor"); // the cache editor plugin loads it
walk("node_modules", { modules: true });

// Cache: metadata files are real files; the 250 MB data file is an empty stand-in (the store
// reads archives from cache.pack and the public copy instead).
const target = fs.readFileSync(path.join(SERVER, "target.txt"), "utf8").trim();
const cacheDir = path.join(SERVER, "caches", target);
add("caches/caches.json", path.join(SERVER, "caches", "caches.json"));
for (const name of fs.readdirSync(cacheDir)) {
  if (name === "main_file_cache.dat2") continue;
  add(`caches/${target}/${name}`, path.join(cacheDir, name));
}
const EMPTY = Symbol("empty");
files.push([`caches/${target}/main_file_cache.dat2`, EMPTY]);

const buildInfo = { time: Date.now() };
try {
  const { execFileSync } = await import("node:child_process");
  buildInfo.commit = execFileSync("git", ["-C", SERVER, "log", "-1", "--format=%H"], { encoding: "utf8" }).trim();
  buildInfo.time = Number(execFileSync("git", ["-C", SERVER, "log", "-1", "--format=%ct"], { encoding: "utf8" }).trim()) * 1000;
} catch {}
const extra = [["build-info.json", Buffer.from(JSON.stringify(buildInfo))]];

// --- server.pack ---------------------------------------------------------------------------
const bodies = [];
const header = { files: [], dirs: [...dirs].sort() };
let offset = 0;
let raw = 0;
const KEEP_SOURCE = process.env.IDLE_PACK_SOURCE === "1";
let minified = 0;
// ascii: one character outside Latin-1 makes the engine hold the whole source at two bytes a letter.
const compact = (rel, data) => {
  if (KEEP_SOURCE || !/\.c?js$/.test(rel) || !/^(dist|plugins|node_modules)\//.test(rel)) return data;
  try {
    const out = Buffer.from(transformSync(data.toString("utf8"), { loader: "js", minifyWhitespace: true, legalComments: "none", charset: "ascii", logLevel: "silent" }).code);
    minified += data.length - out.length;
    return out.length < data.length ? out : data;
  } catch {
    return data; // what esbuild can't parse as a script goes in as written
  }
};
const put = (rel, data) => {
  data = compact(rel, data);
  const deflated = data.length > 64 ? zlib.deflateRawSync(data, { level: 9 }) : data;
  const stored = deflated.length < data.length ? deflated : data;
  header.files.push([rel, offset, stored.length, data.length]);
  bodies.push(stored);
  offset += stored.length;
  raw += data.length;
};
// Big JSON files keyed by name: each top-level value deflated on its own, so the worker parses
// only the keys the server reads (runtime/lazyjson.js). npc-dialogues.json is 54 MB of text and
// about 150 MB of objects parsed whole; a session reads a few of its 3,000 transcripts.
const LAZY_JSON = new Set(["data/definitions/npc-dialogues.json"]);
header.lazy = {};
const putLazy = (rel, data) => {
  const parsed = JSON.parse(data.toString("utf8"));
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) throw new Error(`${rel}: expected an object keyed by name`);
  const entries = [];
  for (const [key, value] of Object.entries(parsed)) {
    const text = Buffer.from(JSON.stringify(value));
    const deflated = text.length > 64 ? zlib.deflateRawSync(text, { level: 9 }) : text;
    const stored = deflated.length < text.length ? deflated : text;
    entries.push([key, offset, stored.length, text.length]);
    bodies.push(stored);
    offset += stored.length;
  }
  header.lazy[rel] = entries;
  header.files.push([rel, 0, 0, data.length]);
  raw += data.length;
};
for (const [rel, abs] of files) {
  if (LAZY_JSON.has(rel)) putLazy(rel, fs.readFileSync(abs));
  else put(rel, abs === EMPTY ? Buffer.alloc(0) : fs.readFileSync(abs));
}
for (const [rel, data] of extra) put(rel, data);
const headerBytes = Buffer.from(JSON.stringify(header));
const lengthBytes = Buffer.alloc(4);
lengthBytes.writeUInt32LE(headerBytes.length);
fs.writeFileSync(path.join(OUT, "server.pack"), Buffer.concat([lengthBytes, headerBytes, ...bodies]));
console.log(`server.pack: ${header.files.length} files, ${(raw / 1e6).toFixed(1)} MB -> ${((offset + headerBytes.length) / 1e6).toFixed(1)} MB (${(minified / 1e6).toFixed(1)} MB of script spacing and comments left out)`);

// --- cache.pack ----------------------------------------------------------------------------
// Indexes the server reads. Left out (read on demand): 4 music, 6 music, 7 models, 14 sound
// effects, 18/20 (unused by the server), 22 (textures/worldmap data).
const PACKED_INDEXES = (process.env.CACHE_PACK_INDEXES ?? "0,1,2,3,5,8,9,10,11,12,13,15,16,17,19,21,24,255").split(",").map(Number);
const dat2 = fs.openSync(path.join(cacheDir, "main_file_cache.dat2"), "r");
const readSector = (sector, length) => {
  const b = Buffer.alloc(length);
  fs.readSync(dat2, b, 0, length, sector * 520);
  return b;
};
function readArchive(idx, indexId, archiveId) {
  const p = archiveId * 6;
  const size = idx.readUIntBE(p, 3);
  let sector = idx.readUIntBE(p + 3, 3);
  if (size <= 0 || sector <= 0) return null;
  const extended = archiveId > 65535;
  const headerSize = extended ? 10 : 8;
  const dataSize = extended ? 510 : 512;
  const out = Buffer.alloc(size);
  let remaining = size;
  let chunk = 0;
  while (remaining > 0) {
    const n = Math.min(dataSize, remaining);
    const b = readSector(sector, headerSize + n);
    const archive = extended ? b.readUInt32BE(0) : b.readUInt16BE(0);
    const o = extended ? 4 : 2;
    if (archive !== archiveId || b.readUInt16BE(o) !== chunk || b[o + 5] !== indexId) return null;
    b.copy(out, size - remaining, headerSize, headerSize + n);
    remaining -= n;
    chunk++;
    sector = b.readUIntBE(o + 2, 3);
  }
  return out;
}
// Bzip2 containers go in as gzip (scripts/bzip2-as-gzip.mjs): decompressed and recompressed here
// once instead of on every start, for about 5% more pack.
const { Bzip2 } = createRequire(import.meta.url)(path.join(SERVER, "dist/game/cache/codec/rs/compression/Bzip2.js"));
let transcoded = 0, transcodedFrom = 0, transcodedTo = 0;
const asGzip = (container) => {
  const out = bzip2AsGzip(container, Bzip2);
  if (out !== container) { transcoded++; transcodedFrom += container.length; transcodedTo += out.length; }
  return out;
};

const cacheHeader = { name: target, idx: {}, archives: {} };
const cacheBodies = [];
let cacheOffset = 0;
const push = (bytes) => { cacheBodies.push(bytes); const at = cacheOffset; cacheOffset += bytes.length; return [at, bytes.length]; };
for (const name of fs.readdirSync(cacheDir)) {
  const m = /^main_file_cache\.idx(\d+)$/.exec(name);
  if (m) cacheHeader.idx[m[1]] = push(fs.readFileSync(path.join(cacheDir, name)));
}
for (const indexId of PACKED_INDEXES) {
  const file = path.join(cacheDir, `main_file_cache.idx${indexId}`);
  if (!fs.existsSync(file)) continue;
  const idx = fs.readFileSync(file);
  const entries = {};
  for (let archiveId = 0; archiveId < idx.length / 6; archiveId++) {
    const data = readArchive(idx, indexId, archiveId);
    if (data) entries[archiveId] = push(asGzip(data));
  }
  cacheHeader.archives[indexId] = entries;
}
const cacheHeaderBytes = Buffer.from(JSON.stringify(cacheHeader));
const cacheLength = Buffer.alloc(4);
cacheLength.writeUInt32LE(cacheHeaderBytes.length);
fs.writeFileSync(path.join(OUT, "cache.pack"), Buffer.concat([cacheLength, cacheHeaderBytes, ...cacheBodies]));
console.log(`cache.pack: indexes ${Object.keys(cacheHeader.archives).join(",")}, ${((cacheOffset + cacheHeaderBytes.length) / 1e6).toFixed(1)} MB (${transcoded} bzip2 archives as gzip: ${(transcodedFrom / 1e6).toFixed(1)} -> ${(transcodedTo / 1e6).toFixed(1)} MB)`);
