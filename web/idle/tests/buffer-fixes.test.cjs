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
