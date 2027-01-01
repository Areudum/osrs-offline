// node --test web/idle/tests/loader-resolve.test.cjs
const assert = require("node:assert/strict");
const { test } = require("node:test");
const vfs = require("../runtime/vfs");
const { Module } = require("../runtime/loader");

const encode = (text) => new TextEncoder().encode(text);
function put(path, text) {
  vfs.files.set(path, { data: encode(text), size: text.length, mtimeMs: 0 });
  vfs.linkFile(path);
}

test("requests resolve per folder, the same the second time, and not at all when missing", () => {
  put("/srv/a/x.js", "module.exports = 'a';");
  put("/srv/b/x.js", "module.exports = 'b';");
  put("/srv/a/main.js", "exports.x = () => require('./x'); exports.pkg = () => require('pkg/sub'); exports.gone = () => require('./later');");
  put("/srv/b/main.js", "exports.x = () => require('./x');");
  put("/srv/node_modules/pkg/package.json", JSON.stringify({ exports: { "./sub": "./lib/sub.js" } }));
  put("/srv/node_modules/pkg/lib/sub.js", "module.exports = 'sub';");
  const a = Module._load("/srv/a/main.js", null, false), b = Module._load("/srv/b/main.js", null, false);
  for (let i = 0; i < 2; i++) {
    assert.equal(a.x(), "a");
    assert.equal(b.x(), "b");
    assert.equal(a.pkg(), "sub");
    assert.throws(a.gone, { code: "MODULE_NOT_FOUND" });
  }
  put("/srv/a/later.js", "module.exports = 1;");
  assert.equal(a.gone(), 1, "a miss is looked for again");
});
