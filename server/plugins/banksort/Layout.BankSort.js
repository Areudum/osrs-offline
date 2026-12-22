/**
 * How a sorted bank tab is drawn (custom, not OSRS): the bank shows a tab as rows of WIDTH, and
 * closes empty slots up when it opens, so a layout may never leave a hole. Things that belong
 * together stand in columns (an armour set: helmet, body, legs, boots); the cells beside and
 * inside those columns are filled with the tab's next items, and only the last row may be short.
 *
 * Works on plain entries { id, name, slot, value, level, style, rank } so it can be tested alone.
 */
const WIDTH = 8;
const UNRANKED = 1e6; // `rank` of an item no group names
const SET_SLOTS = [0, 4, 7, 10]; // helmet, body, legs, boots: a set column from top to bottom
// The other worn slots, in the order they fill the cells beside the sets: gloves, boots, capes, necklaces, rings, shields.
const LOOSE_SLOTS = [0, 4, 7, 9, 10, 1, 2, 12, 5, 3, 13];

const PIECE = new RegExp(`\\b(${[
  "boro", "strawhat", "garb", "full helm", "med helm", "great helm", "helmet", "helm", "faceguard", "facemask", "sallet", "headpiece", "headband", "headdress", "hood", "hat", "mask", "coif", "cowl", "crown", "tiara",
  "robe top", "robetop", "robe bottoms?", "robeskirt", "robe skirt", "robe legs", "robe", "platebody", "chainbody", "leather body", "body", "chestplate", "chestguard", "chestpiece", "breastplate", "hauberk", "torso", "jacket", "shirt", "tunic", "top", "bodyrobe",
  "platelegs", "plateskirt", "chainskirt", "skirt", "legguards", "leggings", "legs", "tassets", "chaps", "cuisse", "greaves", "trousers", "waders", "pants", "bottoms?", "robes",
  "boots", "shoes", "sandals", "feet", "gloves", "vambraces", "gauntlets",
].join("|")})\\b`, "g");

/** What a set's pieces have in common: "Torva full helm" and "Torva platelegs" -> "torva". */
const setKey = (name) => name.toLowerCase()
  .replace(/^void (melee|ranger|mage) /, "void knight ") // the three helmets go with the one set
  .replace(/ (0|25|50|75|100)$/, "") // Barrows wear
  .replace(PIECE, " ").replace(/\bof the\b/g, " ").replace(/\s+/g, " ").trim();

// Thrown and stacked weapons go with the ammunition, not between the bows.
const THROWN = /chinchompa|\b(dart|knife|javelin|thrownaxe)s?\b/i;
const AMMO_SLOT = 13;
const AMMO_ORDER = [/arrow/i, /bolt/i, /javelin/i, /dart/i, /knife|knives/i, /thrownaxe/i, /chinchompa/i];
const ammoRank = (entry) => {
  const index = AMMO_ORDER.findIndex((kind) => kind.test(entry.name));
  return index < 0 ? AMMO_ORDER.length : index;
};

const byPower = (a, b) => b.level - a.level || a.style - b.style || b.value - a.value || a.name.localeCompare(b.name) || a.id - b.id;
const byRank = (a, b) => a.rank - b.rank || b.value - a.value || a.name.localeCompare(b.name) || a.id - b.id;

/**
 * Stands `columns` (each an array of `height` entries or null) in rows, WIDTH at a time, filling
 * every hole from the front of `loose`. A band the items can't fill isn't drawn: its columns come
 * out one after the other instead, then what is left of `loose`.
 */
function pack(columns, loose, height) {
  const out = [];
  const pool = [...loose];
  const rest = [...columns];
  while (rest.length) {
    const band = rest.slice(0, WIDTH);
    const filled = band.reduce((sum, column) => sum + column.filter(Boolean).length, 0);
    if (WIDTH * height - filled > pool.length) break;
    rest.splice(0, WIDTH);
    for (let row = 0; row < height; row++) {
      for (let col = 0; col < WIDTH; col++) out.push(band[col]?.[row] ?? pool.shift());
    }
  }
  for (const column of rest) out.push(...column.filter(Boolean));
  return [...out, ...pool];
}

/** Armour or outfits as columns, best first; then the other worn items, weapons and ammunition; then the rest in group order. */
function sets(entries) {
  const byKey = new Map();
  for (const entry of entries) {
    if (!SET_SLOTS.includes(entry.slot)) continue;
    const key = setKey(entry.name);
    if (!byKey.has(key)) byKey.set(key, []);
    byKey.get(key).push(entry);
  }
  const used = new Set();
  const found = [];
  for (const pieces of byKey.values()) {
    const column = SET_SLOTS.map((slot) => pieces.filter((piece) => piece.slot === slot).sort(byPower)[0] ?? null);
    if (column.slice(0, 3).filter(Boolean).length < 2) continue; // two of helmet, body and legs make a set
    column.forEach((piece) => piece && used.add(piece));
    const all = column.filter(Boolean);
    found.push({ column, lead: { ...all[0], level: Math.max(...all.map((p) => p.level)), style: Math.min(...all.map((p) => p.style)), value: all.reduce((sum, p) => sum + p.value, 0) } });
  }
  found.sort((a, b) => byPower(a.lead, b.lead));
  const kind = (entry) => (THROWN.test(entry.name) ? AMMO_SLOT : entry.slot);
  const slotRank = (entry) => (LOOSE_SLOTS.includes(kind(entry)) ? LOOSE_SLOTS.indexOf(kind(entry)) : LOOSE_SLOTS.length);
  const loose = entries.filter((entry) => !used.has(entry)).sort((a, b) => {
    if (a.rank < UNRANKED || b.rank < UNRANKED) return byRank(a, b); // named in the tab's groups: tools, slayer gear
    if (slotRank(a) !== slotRank(b)) return slotRank(a) - slotRank(b);
    if (kind(a) === AMMO_SLOT) return ammoRank(a) - ammoRank(b) || byPower(a, b);
    if (a.slot === 3) return a.style - b.style || byPower(a, b); // weapons: melee, ranged, magic
    return byPower(a, b);
  });
  return pack(found.map((set) => set.column), loose, SET_SLOTS.length);
}

/** Full potions on the left half beside the food on the right; part-used potions below, a column each. */
function supplies(entries) {
  const doseOf = (entry) => Number((entry.name.match(/\(([1-4])\)$/) ?? [])[1] ?? 0);
  const baseOf = (entry) => entry.name.replace(/\s*\(\d\)$/, "").toLowerCase();
  const sorted = [...entries].sort(byRank);
  const partial = sorted.filter((entry) => doseOf(entry) > 0 && doseOf(entry) < 4);
  const food = sorted.filter((entry) => !partial.includes(entry) && entry.food);
  const full = sorted.filter((entry) => !partial.includes(entry) && !entry.food);
  const byBase = new Map();
  for (const entry of partial) {
    const base = baseOf(entry);
    if (!byBase.has(base)) byBase.set(base, [null, null, null]);
    byBase.get(base)[3 - doseOf(entry)] ??= entry;
  }
  const count = (column) => column.filter(Boolean).length;
  const columns = [...byBase.values()].filter((column) => count(column) >= 2);
  const placed = new Set(columns.flat().filter(Boolean));
  const singles = partial.filter((entry) => !placed.has(entry));
  const half = WIDTH / 2;
  const rows = [];
  while (full.length >= half && food.length >= half) rows.push([...full.splice(0, half), ...food.splice(0, half)]);
  const spare = [...singles, ...full, ...food];
  // The columns start right under the full rows. What didn't make a full row fills the cells beside
  // them, and if that isn't enough the lowest full rows do.
  const holes = Math.ceil(columns.length / WIDTH) * WIDTH * 3 - columns.reduce((sum, column) => sum + count(column), 0);
  while (columns.length && spare.length < holes && rows.length > 1) spare.push(...rows.pop());
  return [...rows.flat(), ...pack(columns, spare, 3)];
}

/** Herbs as columns: grimy, clean, unfinished potion, seed; secondaries and the other seeds around them. */
function herbs(entries, names) {
  const columns = [];
  const placed = new Set();
  const forms = (herb) => [
    new RegExp(`^grimy ${herb}`, "i"), new RegExp(`^${herb}( leaf| weed)?$`, "i"),
    new RegExp(`^${herb}.*\\(unf\\)$`, "i"), new RegExp(`^${herb} seed$`, "i"),
  ];
  for (const herb of names) {
    const column = forms(herb).map((form) => entries.find((entry) => !placed.has(entry) && form.test(entry.name)) ?? null);
    if (!column.some(Boolean)) continue;
    column.forEach((entry) => entry && placed.add(entry));
    columns.push(column);
  }
  return pack(columns, entries.filter((entry) => !placed.has(entry)).sort(byRank), 4);
}

const list = (entries) => [...entries].sort(byRank);

/** The entries of a tab in the order its slots hold them. */
function arrange(layout, entries, options = {}) {
  if (layout === "sets") return sets(entries);
  if (layout === "supplies") return supplies(entries);
  if (layout === "herbs") return herbs(entries, options.herbs ?? []);
  return list(entries);
}

module.exports = { WIDTH, UNRANKED, arrange, setKey, pack };
