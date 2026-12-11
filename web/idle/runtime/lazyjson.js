/**
 * Big JSON files keyed by name (npc-dialogues.json: 54 MB of text, about 150 MB once parsed),
 * read one key at a time. scripts/pack.mjs stores each top-level value deflated on its own; a
 * `require` of the file gets an object that parses a value the first time it is read. The server
 * reads a handful of transcripts in a session, never the whole file.
 *
 * Parsed values are kept while anything still holds them (WeakRef), plus the last few read, so a
 * value read twice in a row is the same object. Keys and `in`/hasOwn/Object.keys work without
 * parsing. Spreading or Object.entries parses (and the copy holds) everything: readers that copy
 * the whole file use LAZY_EXTEND instead (NpcDialogues.plugin.js).
 */
const { inflateSync } = require("fflate");

const LAZY = Symbol.for("idle-world:lazy-json");
/** A view with extra keys laid over these (a new object; this one is unchanged). */
const LAZY_EXTEND = Symbol.for("idle-world:lazy-json-extend");
const RECENT = 16;
const decoder = new TextDecoder();

/**
 * `entries`: Map of key -> [offset, length, size] into `bytes` (deflated when length < size).
 * `extra`: plain values laid over the file's own (LAZY_EXTEND).
 */
function lazyObject(bytes, entries, extra = null, shared = null) {
  const state = shared ?? { refs: new Map(), recent: [] };
  const own = new Map(extra ? Object.entries(extra) : []);
  const hasKey = (key) => typeof key === "string" && (own.has(key) || entries.has(key));
  const keys = () => {
    if (!own.size) return [...entries.keys()];
    const out = [...entries.keys()];
    for (const key of own.keys()) if (!entries.has(key)) out.push(key);
    return out;
  };
  const read = (key) => {
    if (own.has(key)) return own.get(key);
    const kept = state.refs.get(key)?.deref();
    if (kept !== undefined) return kept;
    const [offset, length, size] = entries.get(key);
    const body = bytes.subarray(offset, offset + length);
    const value = JSON.parse(decoder.decode(length === size ? body : inflateSync(body)));
    if (value !== null && typeof value === "object") {
      state.refs.set(key, new WeakRef(value));
      state.recent.push(value);
      if (state.recent.length > RECENT) state.recent.shift();
    }
    return value;
  };
  const target = {};
  return new Proxy(target, {
    get(t, key) {
      if (hasKey(key)) return read(key);
      if (key === LAZY) return true;
      if (key === LAZY_EXTEND) return (more) => lazyObject(bytes, entries, { ...Object.fromEntries(own), ...more }, state);
      return Reflect.get(t, key);
    },
    has(t, key) {
      return hasKey(key) || Reflect.has(t, key);
    },
    ownKeys() {
      return keys();
    },
    getOwnPropertyDescriptor(t, key) {
      if (!hasKey(key)) return undefined;
      return { value: read(key), writable: true, enumerable: true, configurable: true };
    },
    set(t, key, value) {
      if (typeof key !== "string") return Reflect.set(t, key, value);
      own.set(key, value);
      return true;
    },
    defineProperty(t, key, descriptor) {
      if (typeof key !== "string" || !("value" in descriptor)) return false;
      own.set(key, descriptor.value);
      return true;
    },
    deleteProperty(t, key) {
      if (typeof key !== "string") return Reflect.deleteProperty(t, key);
      if (entries.has(key)) return false; // the file's own keys stay
      own.delete(key);
      return true;
    },
  });
}

/** The whole file as JSON text, for a reader that goes through fs instead of require. */
function lazyText(bytes, entries) {
  const parts = [];
  // One read of the span the values lie in (a released pack reads each range from the page).
  let from = Infinity, to = 0;
  for (const [offset, length] of entries.values()) { from = Math.min(from, offset); to = Math.max(to, offset + length); }
  const span = entries.size ? bytes.subarray(from, to) : new Uint8Array(0);
  for (const [key, [offset, length, size]] of entries) {
    const body = span.subarray(offset - from, offset - from + length);
    parts.push(`${JSON.stringify(key)}:${decoder.decode(length === size ? body : inflateSync(body))}`);
  }
  return `{${parts.join(",")}}`;
}

module.exports = { lazyObject, lazyText, LAZY, LAZY_EXTEND };
