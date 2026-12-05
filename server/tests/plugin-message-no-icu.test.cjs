const assert = require('node:assert/strict');
const { test } = require('node:test');

// The iPhone app's Node (nodejs-mobile) is built without ICU: TextDecoder's `fatal` option throws
// ERR_NO_ICU there. Every connection's first packet (the protocol greeting) is a plugin message,
// so its strict UTF-8 check must not use that option, or no login ever gets its greeting.
test('plugin messages encode and decode on a Node built without ICU', () => {
  const Original = globalThis.TextDecoder;
  globalThis.TextDecoder = class extends Original {
    constructor(label = 'utf-8', options = {}) {
      if (options?.fatal) throw Object.assign(new TypeError('"fatal" option is not supported on Node.js compiled without ICU'), { code: 'ERR_NO_ICU' });
      super(label, options);
    }
  };
  try {
    const protocol = require('../dist/net/protocol/ClientProtocol.js');
    const packet = protocol.encodePluginMessage('protocol:version', { version: 1, name: 'Rübén ✓' });
    assert.ok(packet.length > 0);
    const payload = Buffer.from(JSON.stringify({ channel: 'protocol:version', data: { name: 'Rübén ✓' } }), 'utf8');
    assert.deepEqual(protocol.decodePluginMessagePayload(payload).data, { name: 'Rübén ✓' });
    // Still strict: bytes that aren't UTF-8 are refused, not turned into U+FFFD.
    assert.throws(() => protocol.decodeUtf8Strict(Buffer.from([0x7b, 0xff, 0x7d])), /not valid UTF-8/);
    assert.equal(protocol.decodeUtf8Strict(new Uint8Array([0x68, 0x69])), 'hi');
  } finally {
    globalThis.TextDecoder = Original;
  }
});
