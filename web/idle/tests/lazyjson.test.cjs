// node --test web/idle/tests/lazyjson.test.cjs
// The browser world's key-by-key JSON (runtime/lazyjson.js): reads like the parsed object.
const assert = require("node:assert/strict");
const zlib = require("node:zlib");
const { test } = require("node:test");
const { lazyObject, lazyText, LAZY, LAZY_EXTEND } = require("../runtime/lazyjson");

function pack(object) {
  const bodies = [];
  const entries = new Map();
  let offset = 0;
  for (const [key, value] of Object.entries(object)) {
    const text = Buffer.from(JSON.stringify(value));
    const deflated = zlib.deflateRawSync(text);
    const stored = deflated.length < text.length ? deflated : text;
    entries.set(key, [offset, stored.length, text.length]);
    bodies.push(stored);
    offset += stored.length;
  }
  return [new Uint8Array(Buffer.concat(bodies)), entries];
}

const SOURCE = {
  "Sol Heredit": { variants: { standard: [{ npc: "Kneel." }] }, default: "standard" },
  "Captain Barnaby": { steps: [{ npc: "Do you want to go on a trip?" }, { player: "Yes".repeat(100) }] },
  tiny: 1,
  nothing: null,
};

test("reads like the parsed file", () => {
  const data = lazyObject(...pack(SOURCE));
  assert.deepEqual(data["Sol Heredit"], SOURCE["Sol Heredit"]);
  assert.equal(data.tiny, 1);
  assert.equal(data.nothing, null);
  assert.equal(data.missing, undefined);
  assert.equal(data["Sol Heredit"], data["Sol Heredit"], "a value read twice is the same object");
  assert.ok(Object.hasOwn(data, "Captain Barnaby"));
  assert.ok("tiny" in data);
  assert.ok(!Object.hasOwn(data, "missing"));
  assert.deepEqual(Object.keys(data), Object.keys(SOURCE));
  assert.deepEqual({ ...data }, SOURCE);
  assert.deepEqual(JSON.parse(JSON.stringify(data)), SOURCE);
  assert.equal(typeof data, "object");
  assert.equal(Array.isArray(data), false);
  assert.equal(data[LAZY], true);
});

test("extra keys lay over a new view; the file's keys stay", () => {
  const data = lazyObject(...pack(SOURCE));
  const view = data[LAZY_EXTEND]({ Event: { activation: "explicit" }, tiny: 2 });
  assert.deepEqual(view.Event, { activation: "explicit" });
  assert.equal(view.tiny, 2);
  assert.ok(Object.hasOwn(view, "Event"));
  assert.ok(!Object.hasOwn(data, "Event"), "the shared object is unchanged");
  assert.equal(view["Sol Heredit"], data["Sol Heredit"], "both views share parsed values");
  assert.deepEqual(Object.keys(view), [...Object.keys(SOURCE), "Event"]);
});

test("the whole text, for fs readers", () => {
  assert.deepEqual(JSON.parse(lazyText(...pack(SOURCE))), SOURCE);
});
