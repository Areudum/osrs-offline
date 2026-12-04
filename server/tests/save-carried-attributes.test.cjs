// Run after `yarn build`: node --test tests/save-carried-attributes.test.cjs
// A save's attributes that no plugin here persists (a newer version's, synced from another device,
// or a plugin that's off in pocket mode) aren't loaded, but are written back unchanged: an older
// version never drops a newer one's data.
const assert = require("node:assert/strict");
const test = require("node:test");
const { PlayerSave } = require("../dist/game/entity/impl/player/persistence/PlayerSave");
const { Player } = require("../dist/game/entity/impl/player/Player");
const { PlayerSession } = require("../dist/net/PlayerSession");

function player() {
  const ch = { kind: "test", remoteAddress: "127.0.0.1", isOpen: () => true, send: () => true, close() {}, onData() {}, onError() {}, onClose() {} };
  const p = new Player(new PlayerSession(ch));
  p.setUsername("carried");
  return p;
}

test("unknown attributes survive a load and a save; known ones are this version's", () => {
  PlayerSave.persistAttribute("test:known");
  const original = PlayerSave.fromPlayer(player());
  original.attributes = { "test:known": 5, "future:feature": { level: 3, unlocked: ["a"] } };
  const p = player();
  original.applyToPlayer(p);
  assert.equal(p.getAttribute("test:known"), 5);
  assert.equal(p.getAttribute("future:feature"), undefined, "not loaded");
  p.setAttribute("test:known", 6);
  const saved = PlayerSave.fromPlayer(p);
  assert.equal(saved.attributes["test:known"], 6);
  assert.deepEqual(saved.attributes["future:feature"], { level: 3, unlocked: ["a"] }, "written back unchanged");

  // A save without it clears it again.
  const fresh = PlayerSave.fromPlayer(player());
  fresh.attributes = {};
  fresh.applyToPlayer(p);
  assert.equal(PlayerSave.fromPlayer(p).attributes["future:feature"], undefined);
});
