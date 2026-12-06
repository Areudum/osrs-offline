/** Node's fs over the in-memory file system (runtime/vfs.js): sync, callback and promise forms. */
const { Buffer } = require("buffer");
const EventEmitter = require("events");
const vfs = require("./vfs");

const { files, dirs, normalize, parent } = vfs;
const encoder = new TextEncoder();

function error(code, syscall, p) {
  const messages = { ENOENT: "no such file or directory", EEXIST: "file already exists", ENOTDIR: "not a directory", EISDIR: "illegal operation on a directory", ENOTEMPTY: "directory not empty", EBADF: "bad file descriptor" };
  const e = new Error(`${code}: ${messages[code] ?? code}, ${syscall} '${p}'`);
  e.code = code;
  e.syscall = syscall;
  e.path = p;
  e.errno = -1;
  return e;
}

class Stats {
  constructor(kind, size, mtimeMs) {
    this._kind = kind;
    this.size = size;
    this.mtimeMs = this.ctimeMs = this.atimeMs = this.birthtimeMs = mtimeMs;
    this.mtime = this.ctime = this.atime = this.birthtime = new Date(mtimeMs);
    this.mode = kind === "dir" ? 0o40755 : 0o100644;
    this.uid = this.gid = 0;
    this.dev = this.ino = this.nlink = 1;
    this.blksize = 4096;
    this.blocks = Math.ceil(size / 512);
  }
  isFile() { return this._kind === "file"; }
  isDirectory() { return this._kind === "dir"; }
  isSymbolicLink() { return false; }
  isFIFO() { return false; }
  isSocket() { return false; }
  isBlockDevice() { return false; }
  isCharacterDevice() { return false; }
}

class Dirent {
  constructor(name, kind, dir) { this.name = name; this._kind = kind; this.path = this.parentPath = dir; }
  isFile() { return this._kind === "file"; }
  isDirectory() { return this._kind === "dir"; }
  isSymbolicLink() { return false; }
}

function toBytes(data, encoding) {
  if (typeof data === "string") return encoding && encoding !== "utf8" && encoding !== "utf-8" ? new Uint8Array(Buffer.from(data, encoding)) : encoder.encode(data);
  if (data instanceof Uint8Array) return new Uint8Array(data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength));
  if (ArrayBuffer.isView(data)) return new Uint8Array(data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength));
  if (data instanceof ArrayBuffer) return new Uint8Array(data.slice(0));
  return encoder.encode(String(data));
}

function encodingOf(options) {
  if (typeof options === "string") return options;
  return options?.encoding ?? null;
}

function existsSync(p) {
  try {
    const n = normalize(p);
    return files.has(n) || dirs.has(n);
  } catch {
    return false;
  }
}

function statSync(p, options) {
  const n = normalize(p);
  const file = files.get(n);
  if (file) return new Stats("file", file.size, file.mtimeMs);
  if (dirs.has(n)) return new Stats("dir", 4096, 0);
  if (options?.throwIfNoEntry === false) return undefined;
  throw error("ENOENT", "stat", p);
}

function readFileSync(p, options) {
  if (typeof p === "number") return readFd(p, options);
  const n = normalize(p);
  const file = files.get(n);
  if (!file) throw error(dirs.has(n) ? "EISDIR" : "ENOENT", "open", p);
  const data = vfs.contents(file);
  const encoding = encodingOf(options);
  if (encoding) return Buffer.from(data.buffer, data.byteOffset, data.byteLength).toString(encoding);
  return Buffer.from(data.buffer, data.byteOffset, data.byteLength);
}

function writeFileSync(p, data, options) {
  if (typeof p === "number") return writeSync(p, data);
  const n = normalize(p);
  if (dirs.has(n)) throw error("EISDIR", "open", p);
  if (!dirs.has(parent(n))) throw error("ENOENT", "open", p);
  const flag = typeof options === "object" ? options?.flag : undefined;
  if (flag === "wx" && files.has(n)) throw error("EEXIST", "open", p);
  const bytes = toBytes(data, encodingOf(options));
  if (flag === "a") return appendFileSync(p, data, options);
  files.set(n, { data: bytes, size: bytes.length, mtimeMs: Date.now() });
  vfs.linkFile(n);
  vfs.markDirty(n);
}

function appendFileSync(p, data, options) {
  const n = normalize(p);
  const existing = files.get(n);
  const add = toBytes(data, encodingOf(options));
  if (!existing) return writeFileSync(p, add);
  const old = vfs.contents(existing);
  const next = new Uint8Array(old.length + add.length);
  next.set(old);
  next.set(add, old.length);
  files.set(n, { data: next, size: next.length, mtimeMs: Date.now() });
  vfs.markDirty(n);
}

function mkdirSync(p, options) {
  const n = normalize(p);
  if (dirs.has(n)) {
    if (options?.recursive) return undefined;
    throw error("EEXIST", "mkdir", p);
  }
  if (files.has(n)) throw error("EEXIST", "mkdir", p);
  if (!options?.recursive && !dirs.has(parent(n))) throw error("ENOENT", "mkdir", p);
  vfs.ensureDir(n);
  vfs.markDirty(n);
  return options?.recursive ? n : undefined;
}

function readdirSync(p, options) {
  const n = normalize(p);
  const children = dirs.get(n);
  if (!children) throw error(files.has(n) ? "ENOTDIR" : "ENOENT", "scandir", p);
  const names = [...children].sort();
  if (options?.withFileTypes) return names.map((name) => new Dirent(name, dirs.has(`${n === "/" ? "" : n}/${name}`) ? "dir" : "file", p));
  return names;
}

function unlinkSync(p) {
  const n = normalize(p);
  if (!files.has(n)) throw error("ENOENT", "unlink", p);
  files.delete(n);
  dirs.get(parent(n))?.delete(n.slice(n.lastIndexOf("/") + 1));
  vfs.markDeleted(n);
}

function rmSync(p, options) {
  const n = normalize(p);
  if (files.has(n)) return unlinkSync(p);
  if (!dirs.has(n)) {
    if (options?.force) return;
    throw error("ENOENT", "rm", p);
  }
  if (!options?.recursive && dirs.get(n).size) throw error("ENOTEMPTY", "rm", p);
  for (const name of [...dirs.get(n)]) rmSync(`${n}/${name}`, { recursive: true, force: true });
  dirs.delete(n);
  dirs.get(parent(n))?.delete(n.slice(n.lastIndexOf("/") + 1));
  vfs.markDeleted(n);
}

function rmdirSync(p, options) {
  return rmSync(p, { recursive: options?.recursive, force: false });
}

function renameSync(from, to) {
  const a = normalize(from);
  const b = normalize(to);
  if (files.has(a)) {
    const entry = files.get(a);
    files.delete(a);
    dirs.get(parent(a))?.delete(a.slice(a.lastIndexOf("/") + 1));
    vfs.markDeleted(a);
    vfs.contents(entry); // packed bodies stay readable after the move
    files.set(b, entry);
    vfs.linkFile(b);
    vfs.markDirty(b);
    return;
  }
  if (dirs.has(a)) {
    vfs.ensureDir(b);
    for (const name of [...dirs.get(a)]) renameSync(`${a}/${name}`, `${b}/${name}`);
    rmSync(a, { recursive: true, force: true });
    return;
  }
  throw error("ENOENT", "rename", from);
}

function copyFileSync(from, to) {
  writeFileSync(to, readFileSync(from));
}

function accessSync(p) {
  if (!existsSync(p)) throw error("ENOENT", "access", p);
}

function realpathSync(p) {
  const n = normalize(p);
  if (!existsSync(n)) throw error("ENOENT", "realpath", p);
  return n;
}
realpathSync.native = realpathSync;

// --- file descriptors ------------------------------------------------------------------------
const fds = new Map();
let nextFd = 10;
function openSync(p, flags = "r") {
  const n = normalize(p);
  const writing = /[wa+]/.test(String(flags));
  if (!files.has(n)) {
    if (!writing) throw error("ENOENT", "open", p);
    writeFileSync(n, "");
  } else if (String(flags).startsWith("w")) writeFileSync(n, "");
  const fd = nextFd++;
  fds.set(fd, { path: n, position: String(flags).startsWith("a") ? files.get(n).size : 0 });
  return fd;
}

function fdEntry(fd) {
  const entry = fds.get(fd);
  if (!entry) throw error("EBADF", "read", String(fd));
  return entry;
}

function readSync(fd, buffer, offset = 0, length, position) {
  if (typeof offset === "object" && offset !== null) ({ offset = 0, length, position } = offset);
  const entry = fdEntry(fd);
  const file = files.get(entry.path);
  length ??= buffer.byteLength - offset;
  const start = position ?? entry.position;
  let read;
  if (file.virtual) read = file.virtual.read(buffer, offset, length, start);
  else {
    const data = vfs.contents(file);
    const chunk = data.subarray(start, Math.min(data.length, start + length));
    new Uint8Array(buffer.buffer, buffer.byteOffset, buffer.byteLength).set(chunk, offset);
    read = chunk.length;
  }
  if (position == null) entry.position += read;
  return read;
}

function readFd(fd, options) {
  const entry = fdEntry(fd);
  return readFileSync(entry.path, options);
}

function writeSync(fd, data, offsetOrPosition, lengthOrEncoding, position) {
  const entry = fdEntry(fd);
  const bytes = typeof data === "string" ? toBytes(data, typeof lengthOrEncoding === "string" ? lengthOrEncoding : undefined)
    : toBytes(typeof offsetOrPosition === "number" && typeof lengthOrEncoding === "number" ? data.subarray(offsetOrPosition, offsetOrPosition + lengthOrEncoding) : data);
  const file = files.get(entry.path);
  const old = vfs.contents(file);
  const at = (typeof data === "string" ? offsetOrPosition : position) ?? entry.position;
  const next = new Uint8Array(Math.max(old.length, at + bytes.length));
  next.set(old);
  next.set(bytes, at);
  files.set(entry.path, { data: next, size: next.length, mtimeMs: Date.now() });
  vfs.markDirty(entry.path);
  entry.position = at + bytes.length;
  return bytes.length;
}

function closeSync(fd) { fds.delete(fd); }
function fstatSync(fd) { return statSync(fdEntry(fd).path); }
function fsyncSync() {}
function ftruncateSync(fd, len = 0) {
  const entry = fdEntry(fd);
  const data = vfs.contents(files.get(entry.path)).slice(0, len);
  files.set(entry.path, { data, size: data.length, mtimeMs: Date.now() });
  vfs.markDirty(entry.path);
}
function truncateSync(p, len = 0) {
  const data = vfs.contents(files.get(normalize(p))).slice(0, len);
  writeFileSync(p, data);
}
function utimesSync() {}
function chmodSync() {}
function symlinkSync(target, p) { copyFileSync(target, p); }

function mkdtempSync(prefix) {
  const p = `${prefix}${Math.random().toString(36).slice(2, 8)}`;
  mkdirSync(p, { recursive: true });
  return p;
}

// --- streams and watchers --------------------------------------------------------------------
function createWriteStream(p, options) {
  const stream = new EventEmitter();
  const flags = typeof options === "object" ? options?.flags : undefined;
  if (flags !== "a" || !existsSync(p)) {
    try { mkdirSync(parent(normalize(p)), { recursive: true }); writeFileSync(p, ""); } catch {}
  }
  stream.writable = true;
  stream.bytesWritten = 0;
  stream.write = (chunk, encoding, callback) => {
    if (typeof encoding === "function") callback = encoding;
    // Log files would grow without bound in memory: keep only the tail.
    try {
      const n = normalize(p);
      const file = files.get(n);
      if (file && file.size > 512 * 1024) writeFileSync(p, "");
      appendFileSync(p, chunk);
      stream.bytesWritten += chunk?.length ?? 0;
    } catch {}
    callback?.();
    return true;
  };
  stream.end = (chunk, encoding, callback) => {
    if (typeof chunk === "function") callback = chunk;
    else if (chunk != null) stream.write(chunk);
    stream.writable = false;
    queueMicrotask(() => { stream.emit("finish"); stream.emit("close"); callback?.(); });
    return stream;
  };
  stream.destroy = () => stream;
  stream.cork = stream.uncork = () => {};
  stream.setDefaultEncoding = () => stream;
  queueMicrotask(() => { stream.emit("open"); stream.emit("ready"); });
  return stream;
}

function createReadStream(p) {
  const { Readable } = require("stream");
  const data = readFileSync(p);
  return Readable.from([data]);
}

function watch() {
  const watcher = new EventEmitter();
  watcher.close = () => {};
  watcher.ref = watcher.unref = () => watcher;
  return watcher;
}

function watchFile() {}
function unwatchFile() {}

// --- callback and promise forms ---------------------------------------------------------------
const sync = {
  readFile: readFileSync, writeFile: writeFileSync, appendFile: appendFileSync, mkdir: mkdirSync, readdir: readdirSync,
  stat: statSync, lstat: statSync, unlink: unlinkSync, rm: rmSync, rmdir: rmdirSync, rename: renameSync, copyFile: copyFileSync,
  access: accessSync, realpath: realpathSync, open: openSync, close: closeSync, fstat: fstatSync, utimes: utimesSync,
  chmod: chmodSync, mkdtemp: mkdtempSync, truncate: truncateSync, ftruncate: ftruncateSync, fsync: fsyncSync,
};

const callbacks = {};
const promises = {};
for (const [name, fn] of Object.entries(sync)) {
  callbacks[name] = (...args) => {
    const callback = typeof args[args.length - 1] === "function" ? args.pop() : null;
    let result;
    let failure = null;
    try { result = fn(...args); } catch (e) { failure = e; }
    if (callback) setTimeout(() => callback(failure, result), 0);
  };
  promises[name] = async (...args) => fn(...args);
}
callbacks.exists = (p, callback) => setTimeout(() => callback(existsSync(p)), 0);
callbacks.read = (fd, buffer, offset, length, position, callback) => {
  try { const n = readSync(fd, buffer, offset, length, position); setTimeout(() => callback(null, n, buffer), 0); } catch (e) { setTimeout(() => callback(e), 0); }
};
callbacks.write = (fd, data, ...rest) => {
  const callback = typeof rest[rest.length - 1] === "function" ? rest.pop() : null;
  try { const n = writeSync(fd, data, ...rest); callback && setTimeout(() => callback(null, n, data), 0); } catch (e) { callback && setTimeout(() => callback(e), 0); }
};
promises.open = async (p, flags) => {
  const fd = openSync(p, flags);
  return {
    fd,
    read: async (buffer, offset, length, position) => ({ bytesRead: readSync(fd, buffer, offset, length, position), buffer }),
    write: async (data, ...rest) => ({ bytesWritten: writeSync(fd, data, ...rest), buffer: data }),
    writeFile: async (data) => writeFileSync(p, data),
    readFile: async (options) => readFileSync(p, options),
    stat: async () => statSync(p),
    sync: async () => {},
    datasync: async () => {},
    truncate: async (len) => ftruncateSync(fd, len),
    close: async () => closeSync(fd),
  };
};
promises.constants = {};

const constants = { F_OK: 0, R_OK: 4, W_OK: 2, X_OK: 1, O_RDONLY: 0, O_WRONLY: 1, O_RDWR: 2, O_CREAT: 64, O_EXCL: 128, O_TRUNC: 512, O_APPEND: 1024, COPYFILE_EXCL: 1 };

module.exports = {
  ...callbacks,
  existsSync, statSync, lstatSync: statSync, readFileSync, writeFileSync, appendFileSync, mkdirSync, readdirSync,
  unlinkSync, rmSync, rmdirSync, renameSync, copyFileSync, accessSync, realpathSync, openSync, readSync, writeSync,
  closeSync, fstatSync, fsyncSync, fdatasyncSync: fsyncSync, ftruncateSync, truncateSync, utimesSync, chmodSync, symlinkSync, mkdtempSync,
  createWriteStream, createReadStream, watch, watchFile, unwatchFile, promises, constants, Stats, Dirent,
};
