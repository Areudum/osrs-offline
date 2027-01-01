/**
 * CommonJS require() over the in-memory file system: the server's compiled code, its plugins and
 * node_modules run as they are, with Node's built-in modules replaced by browser versions
 * (runtime/builtins.js). `overrides` swaps single files for browser versions (the cache store).
 */
const path = require("path-browserify");
const vfs = require("./vfs");

const builtins = new Map(); // name -> () => exports
const builtinCache = new Map();
const overrides = new Map(); // absolute path -> exports factory
const decoder = new TextDecoder();

class Module {
  constructor(id, parentModule) {
    this.id = id;
    this.filename = id;
    this.path = path.dirname(id);
    this.exports = {};
    this.parent = parentModule ?? null;
    this.loaded = false;
    this.children = [];
    this.paths = nodeModulePaths(this.path);
  }

  require(request) {
    return Module._load(request, this, false);
  }
}

Module._cache = Object.create(null);
Module._extensions = { ".js": null, ".json": null, ".node": null };
Module.builtinModules = [];
Module.wrap = (code) => `(function (exports, require, module, __filename, __dirname) { ${code}\n});`;

const modulePaths = new Map(); // folder -> its node_modules folders: shared by its modules
function nodeModulePaths(from) {
  let out = modulePaths.get(from);
  if (out) return out;
  modulePaths.set(from, out = []);
  let dir = from;
  for (;;) {
    if (!dir.endsWith("/node_modules")) out.push(`${dir === "/" ? "" : dir}/node_modules`);
    const up = path.dirname(dir);
    if (up === dir) break;
    dir = up;
  }
  return out;
}

const isFile = (p) => vfs.files.has(p);
const isDir = (p) => vfs.dirs.has(p);

function tryFile(p) {
  if (isFile(p)) return p;
  for (const ext of [".js", ".json", ".cjs"]) if (isFile(p + ext)) return p + ext;
  return null;
}

function tryDirectory(p) {
  if (!isDir(p)) return null;
  const pkgPath = `${p}/package.json`;
  if (isFile(pkgPath)) {
    let pkg;
    try { pkg = JSON.parse(decoder.decode(vfs.contents(vfs.files.get(pkgPath)))); } catch { pkg = {}; }
    const main = mainOf(pkg);
    if (main) {
      const resolved = tryFile(path.join(p, main)) ?? tryIndex(path.join(p, main));
      if (resolved) return resolved;
    }
  }
  return tryIndex(p);
}

function mainOf(pkg) {
  const exp = pkg.exports;
  const pick = (value) => {
    if (typeof value === "string") return value;
    if (Array.isArray(value)) return value.map(pick).find(Boolean);
    if (value && typeof value === "object") return pick(value.node ?? value.require ?? value.default ?? value["."]);
    return undefined;
  };
  if (exp) {
    const root = typeof exp === "object" && !Array.isArray(exp) && "." in exp ? exp["."] : exp;
    const fromExports = pick(root);
    if (fromExports) return fromExports;
  }
  return pkg.main;
}

function tryIndex(p) {
  for (const name of ["index.js", "index.json", "index.cjs"]) if (isFile(`${p}/${name}`)) return `${p}/${name}`;
  return null;
}

/** Subpath exports ("pkg/sub") of packages that declare them. */
function trySubpathExport(packageDir, subpath) {
  const pkgPath = `${packageDir}/package.json`;
  if (!isFile(pkgPath)) return null;
  let pkg;
  try { pkg = JSON.parse(decoder.decode(vfs.contents(vfs.files.get(pkgPath)))); } catch { return null; }
  const target = pkg.exports?.[`./${subpath}`];
  const pick = (value) => typeof value === "string" ? value : value && typeof value === "object" ? pick(value.node ?? value.require ?? value.default) : undefined;
  const chosen = pick(target);
  return chosen ? tryFile(path.join(packageDir, chosen)) : null;
}

/**
 * Folder ("" for an absolute request) -> request -> file. Plugins and the server require() inside
 * functions that run over and over (every item, every tick); working the path out again each time
 * left 200 MB of garbage at startup. Only code and packages resolve, and those never change.
 */
const resolvedFrom = new Map();

Module._resolveFilename = function resolveFilename(request, parentModule) {
  const bare = request.startsWith("node:") ? request.slice(5) : request;
  if (builtins.has(bare)) return bare;
  if (overrides.has(request)) return request;
  const folder = request.startsWith("/") ? "" : parentModule?.path ?? vfs.ROOT;
  let known = resolvedFrom.get(folder);
  if (!known) resolvedFrom.set(folder, known = new Map());
  const hit = known.get(request);
  if (hit !== undefined && isFile(hit)) return hit;
  let resolved = null;
  if (request.startsWith("./") || request.startsWith("../") || request.startsWith("/") || request === "." || request === "..") {
    const base = request.startsWith("/") ? vfs.normalize(request) : path.resolve(parentModule?.path ?? vfs.ROOT, request);
    resolved = tryFile(base) ?? tryDirectory(base);
  } else {
    const [scopeOrName, ...rest] = request.split("/");
    const name = scopeOrName.startsWith("@") ? `${scopeOrName}/${rest.shift()}` : scopeOrName;
    const subpath = rest.join("/");
    for (const dir of parentModule?.paths ?? nodeModulePaths(vfs.ROOT)) {
      const packageDir = `${dir}/${name}`;
      if (!isDir(packageDir)) continue;
      resolved = subpath
        ? trySubpathExport(packageDir, subpath) ?? tryFile(`${packageDir}/${subpath}`) ?? tryDirectory(`${packageDir}/${subpath}`)
        : tryDirectory(packageDir);
      if (resolved) break;
    }
  }
  if (!resolved) {
    const e = new Error(`Cannot find module '${request}' from '${parentModule?.filename ?? vfs.ROOT}'`);
    e.code = "MODULE_NOT_FOUND";
    throw e;
  }
  known.set(request, resolved);
  return resolved;
};

Module._load = function load(request, parentModule, isMain) {
  const filename = Module._resolveFilename(request, parentModule, isMain);
  if (builtins.has(filename)) return builtin(filename);
  const cached = Module._cache[filename];
  if (cached) return cached.exports;
  const module = new Module(filename, parentModule);
  Module._cache[filename] = module;
  parentModule?.children.push(module);
  let ok = false;
  try {
    if (overrides.has(filename)) module.exports = overrides.get(filename)(module);
    else if (filename.endsWith(".json")) module.exports = vfs.lazyJson(vfs.files.get(filename)) ?? JSON.parse(decoder.decode(vfs.contents(vfs.files.get(filename))));
    else if (filename.endsWith(".node")) throw new Error(`Native addon ${filename} is not available in the browser`);
    else compile(module, decoder.decode(vfs.contents(vfs.files.get(filename))));
    ok = true;
  } finally {
    if (!ok) delete Module._cache[filename];
  }
  module.loaded = true;
  return module.exports;
};

function makeRequire(module) {
  const require = (request) => Module._load(request, module, false);
  require.resolve = (request) => Module._resolveFilename(request, module);
  require.resolve.paths = () => module.paths;
  require.cache = Module._cache;
  require.main = Module.main;
  require.extensions = Module._extensions;
  return require;
}

function compile(module, source) {
  if (source.startsWith("#!")) source = `//${source}`;
  const fn = new Function("exports", "require", "module", "__filename", "__dirname", `${source}\n//# sourceURL=${module.filename}`);
  fn.call(module.exports, module.exports, makeRequire(module), module, module.filename, module.path);
}

Module.createRequire = (filename) => {
  const p = String(filename).startsWith("file://") ? decodeURIComponent(String(filename).slice(7)) : String(filename);
  const module = new Module(vfs.normalize(p));
  return makeRequire(module);
};
Module.isBuiltin = (name) => builtins.has(String(name).replace(/^node:/, ""));
Module.Module = Module;
Module.syncBuiltinESMExports = () => {};
Module.findSourceMap = () => undefined;
Module.register = () => {};

function builtin(name) {
  if (!builtinCache.has(name)) {
    const factory = builtins.get(name);
    builtinCache.set(name, {}); // cycles get the placeholder
    builtinCache.set(name, factory());
  }
  return builtinCache.get(name);
}

function defineBuiltin(name, factory) {
  builtins.set(name, factory);
  Module.builtinModules.push(name);
}

function override(absolutePath, factory) {
  overrides.set(vfs.normalize(absolutePath), factory);
}

/** Runs a file as the main module, as `node file` would. */
function runMain(filename) {
  const module = new Module(vfs.normalize(filename));
  Module._cache[module.filename] = module;
  Module.main = module;
  compile(module, decoder.decode(vfs.contents(vfs.files.get(module.filename))));
  return module.exports;
}

module.exports = { Module, defineBuiltin, override, builtin, runMain };
