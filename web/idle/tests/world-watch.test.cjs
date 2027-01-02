// node --test web/idle/tests/world-watch.test.cjs
// A worker that stopped answering gets the page reloaded; one that is busy, or a page put away, doesn't.
const assert = require("node:assert/strict");
const { test } = require("node:test");
const { createWatch, TICK_MS, SILENT_MS, MAX_RELOADS, RELOADS_WITHIN_MS } = require("../host/world-watch");

function setup(stored = []) {
  const s = { visible: true, names: ["world"], answers: true, dead: [], stored, time: 1_000_000 };
  s.watch = createWatch({
    visible: () => s.visible, watched: () => s.names,
    ping: (name) => { if (s.answers) s.watch.heard(name); },
    dead: (name) => s.dead.push(name),
    reloads: { read: () => s.stored, write: (times) => { s.stored = times; } },
    now: () => s.time,
  });
  s.run = (ms) => { for (let t = 0; t < ms; t += TICK_MS) { s.time += TICK_MS; s.watch.tick(); } };
  return s;
}

test("answering workers are left alone; a silent one is reported once", () => {
  const s = setup();
  s.run(10 * SILENT_MS);
  assert.deepEqual(s.dead, []);
  s.answers = false;
  s.run(SILENT_MS - TICK_MS);
  assert.deepEqual(s.dead, [], "a long job isn't a dead worker");
  s.run(5 * SILENT_MS);
  assert.deepEqual(s.dead, ["world"]);
  assert.equal(s.stored.length, 1);
});

test("time put away, and a worker not watched any more, don't count", () => {
  const s = setup();
  s.answers = false;
  s.run(SILENT_MS - 2 * TICK_MS);
  s.visible = false; s.run(TICK_MS); s.visible = true;
  s.run(SILENT_MS - TICK_MS);
  assert.deepEqual(s.dead, []);
  s.names = []; s.run(SILENT_MS * 3);
  assert.deepEqual(s.dead, []);
});

test("reloads that don't help stop, and start again later", () => {
  const s = setup(Array.from({ length: MAX_RELOADS }, () => 1_000_000));
  s.answers = false;
  s.run(3 * SILENT_MS);
  assert.deepEqual(s.dead, []);
  const later = setup(Array.from({ length: MAX_RELOADS }, () => 1_000_000 - RELOADS_WITHIN_MS));
  later.answers = false;
  later.run(3 * SILENT_MS);
  assert.deepEqual(later.dead, ["world"]);
});
