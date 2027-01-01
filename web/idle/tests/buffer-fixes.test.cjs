// node --test web/idle/tests/buffer-fixes.test.cjs
const assert = require("node:assert/strict");
const { test } = require("node:test");
const Buffer = require("../runtime/buffer-fixes");

test("UTF-8 decodes like Node's Buffer", () => {
  const text = "﻿{\"name\":\"Zeah – Kourend 🐉\"}";
  const bytes = Buffer.from(text, "utf8");
  const native = globalThis.Buffer.from(text, "utf8");
  assert.equal(bytes.toString(), native.toString());
  assert.equal(bytes.toString("utf8"), text, "the byte order mark stays, as in Node");
  assert.equal(bytes.toString("utf-8", 3, 9), native.toString("utf-8", 3, 9));
  assert.equal(bytes.toString("utf8", -4, 1e9), native.toString("utf8", -4, 1e9));
  assert.equal(bytes.toString("utf8", 9, 3), "");
  const broken = Buffer.from([0x61, 0xe2, 0x80, 0x62, 0xff]);
  assert.equal(broken.toString(), globalThis.Buffer.from([0x61, 0xe2, 0x80, 0x62, 0xff]).toString());
  assert.equal(Buffer.from("ab", "utf8").toString("hex"), "6162", "other encodings as before");
});

test("base64url still works", () => {
  assert.equal(Buffer.from([251, 255]).toString("base64url"), "-_8");
  assert.deepEqual([...Buffer.from("-_8", "base64url")], [251, 255]);
});

test("UTF-8 encodes and is written like Node's Buffer", () => {
  const native = globalThis.Buffer;
  for (const text of ["", "plain", "Zeah – 🐉", "lone \ud83d surrogate", "\u{10ffff}é".repeat(3000)]) {
    assert.deepEqual([...Buffer.from(text)], [...native.from(text)]);
    assert.deepEqual([...Buffer.from(text, "UTF-8")], [...native.from(text, "utf8")]);
  }
  assert.ok(Buffer.isBuffer(Buffer.from("x")));
  for (const args of [["abc"], ["abc", 2], ["é🐉é", 1, 6], ["é🐉é", 1, 5], ["abcdefghijk", 4], ["abc", "utf8"], ["abc", 3, "utf8"], ["abc", 3, 2, "utf8"], ["abc", 8], ["6162", "hex"], ["6162", 2, "hex"], ["YWI=", 1, "base64"]]) {
    const a = Buffer.alloc(8, 7), b = native.alloc(8, 7);
    assert.equal(a.write(...args), b.write(...args), JSON.stringify(args));
    assert.deepEqual([...a], [...b], JSON.stringify(args));
  }
  assert.throws(() => Buffer.alloc(4).write("abc", 9));
  assert.equal(Buffer.from([1, 2, 3, 250]).toString("base64"), "AQID+g==");
  assert.equal(Buffer.from([1, 2, 3, 250]).toString("base64", 1, 3), "AgM=");
});
