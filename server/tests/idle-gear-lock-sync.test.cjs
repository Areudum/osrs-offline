const assert = require('node:assert/strict');
const { test } = require('node:test');

// The gear-lock plugin emits "gear-locks:sync" with every item a player can't wear yet; GearLockBadges
// forwards that set to the player's web client (plugin message "gear-locks"), Idle World only.
const plugin = require('../plugins/interface/GearLockBadges.plugin');

function load() {
  const handlers = {};
  plugin.register({
    core: { encodePluginMessage: (channel, data) => ({ channel, data }) },
    onCustomEvent: (name, handler) => { handlers[name] = handler; },
    onPlayerLogin: (handler) => { handlers.login = handler; },
  });
  const packets = [];
  const player = { getSession: () => ({ sendClientPacket: (packet) => packets.push(packet) }) };
  return { handlers, packets, player };
}

function withIdleWorld(value, fn) {
  const before = process.env.IDLE_WORLD;
  if (value === undefined) delete process.env.IDLE_WORLD; else process.env.IDLE_WORLD = value;
  try { fn(); } finally {
    if (before === undefined) delete process.env.IDLE_WORLD; else process.env.IDLE_WORLD = before;
  }
}

const LOCKED = [
  { itemId: 11832, boss: 'General Graardor' },
  { itemId: 11834, boss: 'General Graardor' },
  { itemId: 11826, boss: "Kree'arra" },
  { itemId: 11832, boss: 'General Graardor' },
  { itemId: 'junk', boss: 'Nobody' },
];

test('a sync sends the player the locked items, grouped by boss', () => {
  withIdleWorld('1', () => {
    const { handlers, packets, player } = load();
    handlers['gear-locks:sync']({ player, locked: LOCKED });
    assert.deepEqual(packets, [{ channel: 'gear-locks', data: {
      reset: true, bosses: { 'General Graardor': [11832, 11834], "Kree'arra": [11826] },
    } }]);
  });
});

test('an empty set still resets the client, and login resends the last set', () => {
  withIdleWorld('1', () => {
    const { handlers, packets, player } = load();
    handlers['gear-locks:sync']({ player, locked: [] });
    assert.deepEqual(packets, [{ channel: 'gear-locks', data: { reset: true, bosses: {} } }]);
    handlers['gear-locks:sync']({ player, locked: LOCKED.slice(0, 1) });
    packets.length = 0;
    handlers.login({ player });
    assert.deepEqual(packets, [{ channel: 'gear-locks', data: { reset: true, bosses: { 'General Graardor': [11832] } } }]);
    const fresh = { getSession: () => ({ sendClientPacket: (packet) => packets.push(packet) }) };
    packets.length = 0;
    handlers.login({ player: fresh });
    assert.deepEqual(packets, [], 'nothing to resend before the first sync');
  });
});

test('a large set is split under the plugin-message cap, the first chunk resetting', () => {
  const locked = [];
  for (let i = 0; i < 4000; i++) locked.push({ itemId: 20000 + i, boss: `Boss number ${i % 37}` });
  const messages = plugin.syncMessages(locked);
  assert.ok(messages.length > 1);
  assert.deepEqual(messages.map((m) => m.reset), messages.map((_, i) => i === 0));
  const ids = [];
  for (const message of messages) {
    assert.ok(Buffer.byteLength(JSON.stringify({ channel: 'gear-locks', data: message })) < 16_384);
    for (const list of Object.values(message.bosses)) ids.push(...list);
  }
  assert.equal(ids.length, 4000);
  assert.equal(new Set(ids).size, 4000);
});

test('nothing is sent outside the Idle World', () => {
  withIdleWorld(undefined, () => {
    const { handlers, packets, player } = load();
    handlers['gear-locks:sync']({ player, locked: LOCKED });
    handlers.login({ player });
    assert.deepEqual(packets, []);
  });
});
