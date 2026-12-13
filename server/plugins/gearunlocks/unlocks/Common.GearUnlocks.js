/**
 * Gear unlocks' shared state (Idle World only): the data (data/gear-unlocks.json) with item ids
 * and source NPC ids resolved from the cache and the world's spawns, what a player owns, and the
 * per-source kill tallies the window shows.
 */
const DATA = require("../data/gear-unlocks.json");

/** { sourceKey: kills } of every source's monsters, live and away. */
const KILLS_ATTRIBUTE = "gear-unlocks:kills";
/** How long a player's owned-items scan is reused (an away run rolls thousands of kills at once). */
const OWNED_TTL_MS = 1000;

let api = null;
let core = null;

function bind(pluginApi) {
  api = pluginApi;
  core = pluginApi.core;
}

const isRealPlayer = (player) => player?.isPlayer?.() === true && player.isPlayerBot?.() !== true;
const fmt = (value) => Math.floor(Number(value) || 0).toLocaleString("en-US");
/** "Rune defender (t)" and a recoloured "Graceful hood" own what "Rune defender" and "Graceful hood" ask for. */
const baseName = (name) => String(name ?? "").toLowerCase().replace(/\s*\([^)]*\)\s*$/, "").trim();

// ---------------------------------------------------------------- items

let idsByName = null;
/** The first cache item of that name, as the hub's stores resolved the names they sold. */
function itemId(name) {
  if (!idsByName) {
    idsByName = new Map();
    const count = core.CacheDefinitions.getCounts().items;
    for (let id = 0; id < count; id++) {
      const item = core.CacheDefinitions.getItem(id);
      const key = String(item?.name ?? "").toLowerCase();
      // Notes and placeholders share the name: the real item comes first, but skip them anyway.
      if (!key || idsByName.has(key) || item.noteTemplate > 0 || item.placeholderTemplate > 0) continue;
      idsByName.set(key, id);
    }
  }
  return idsByName.get(String(name).toLowerCase()) ?? null;
}

const owned = new WeakMap(); // player -> { at, names: Set of base names }
/** Base names of everything the player has: inventory, every bank tab and worn equipment. */
function ownedNames(player) {
  const cached = owned.get(player);
  if (cached && Date.now() - cached.at < OWNED_TTL_MS) return cached.names;
  const names = new Set();
  const scan = (container) => {
    for (const item of container?.getItems?.() ?? []) {
      if (!item || !(item.getAmount?.() > 0)) continue;
      const name = core.ItemDefinition.forId(item.getId())?.getName?.();
      if (name) names.add(baseName(name));
    }
  };
  scan(player.getInventory?.());
  scan(player.getEquipment?.());
  for (const bank of player.getBanks?.() ?? []) scan(bank);
  owned.set(player, { at: Date.now(), names });
  return names;
}

const owns = (player, name) => ownedNames(player).has(baseName(name));
/** Forget the scan: an item just arrived. */
const refreshOwned = (player) => owned.delete(player);

/** Into the bank (where away loot goes), else the inventory, else the ground. */
function giveItem(player, id) {
  const item = new core.Item(id, 1);
  const bank = player.getBank?.(core.Bank.getTabForItem(player, id));
  if (bank && (bank.getFreeSlots() > 0 || bank.contains(id))) {
    bank.add(item, true);
  } else if (player.getInventory().getAddableAmount?.(item) > 0) {
    player.getInventory().add(item, true);
  } else {
    core.ItemOnGroundManager?.registers?.(player, item);
  }
  refreshOwned(player);
}

// ---------------------------------------------------------------- sources

const inArea = (x, y, z, [x1, y1, x2, y2, plane]) => z === plane && x >= x1 && x <= x2 && y >= y1 && y <= y2;
const inSource = (source, x, y, z) => (source.areas ?? []).some((area) => inArea(x, y, z, area));
const attackable = (npcId) => (core.CacheDefinitions.getNpc(npcId)?.actions ?? []).some((action) => /^attack$/i.test(String(action ?? "")));

let resolved = null; // sourceKey -> { ...source, key, ids: Set, spot: { x, y, z, npcId, count } | null }
/**
 * Each source's NPC ids: attackable NPCs of its names (or gameval names) that spawn in its areas,
 * from data/definitions/npc-spawns.json (read once and let go), and its busiest map square, where
 * the window's Idle button lands.
 */
function sources() {
  if (resolved) return resolved;
  resolved = new Map();
  let spawns = [];
  try {
    spawns = JSON.parse(require("fs").readFileSync(require("path").join(core.GameConstants.DEFINITIONS_DIRECTORY, "npc-spawns.json"), "utf8"));
  } catch {
    spawns = [];
  }
  for (const [key, source] of Object.entries(DATA.sources)) {
    const entry = { ...source, key, ids: new Set(), spot: null };
    resolved.set(key, entry);
    if (source.native) continue;
    const names = new Set((source.names ?? []).map((name) => name.toLowerCase()));
    const gameIds = new Set((source.npcs ?? []).map((name) => core.CacheDefinitions.getNpcId(name)).filter(Number.isInteger));
    // Idle lands on these monsters when listed (e.g. easier demons than Abyssal ones).
    const idleNames = new Set((source.idleNames ?? []).map((name) => name.toLowerCase()));
    const squares = new Map();
    for (const spawn of spawns) {
      const id = spawn?.id;
      const z = spawn?.level ?? spawn?.z ?? 0;
      if (!Number.isInteger(id) || !inSource(source, spawn.x, spawn.y, z)) continue;
      const name = String(core.CacheDefinitions.getNpc(id)?.name ?? spawn.name ?? "").toLowerCase();
      const wanted = gameIds.size ? gameIds.has(id) : names.has("*") || names.has(name);
      if (!wanted || !attackable(id)) continue;
      entry.ids.add(id);
      if (idleNames.size && !idleNames.has(name)) continue;
      const square = `${spawn.x >> 3},${spawn.y >> 3},${z}`;
      const group = squares.get(square) ?? { x: spawn.x, y: spawn.y, z, npcId: id, count: 0 };
      group.count += 1;
      squares.set(square, group);
    }
    entry.spot = [...squares.values()].sort((a, b) => b.count - a.count)[0] ?? null;
  }
  return resolved;
}

const source = (key) => sources().get(key) ?? null;

/** The rows' items with ids, once. */
let combat = null;
function combatEntries() {
  combat ??= DATA.combat.map((entry) => ({ ...entry, id: itemId(entry.item), requiresId: entry.requires ? itemId(entry.requires) : null }));
  return combat;
}

let outfits = null;
function outfitEntries() {
  outfits ??= DATA.outfits.map((outfit) => ({ ...outfit, pieces: outfit.pieces.map((name) => ({ name, id: itemId(name) })) }));
  return outfits;
}

/** The combat entries whose monsters include this NPC (at `where` {x, y, z}, when it's known). */
function entriesFor(npcId, where = null) {
  return combatEntries().filter((entry) => {
    const from = source(entry.source);
    if (!from || from.native || !from.ids.has(npcId)) return false;
    return !where || inSource(from, where.x, where.y, where.z);
  });
}

/** The sources an NPC belongs to (for the kill tallies). */
function sourcesFor(npcId, where = null) {
  return [...new Set(entriesFor(npcId, where).map((entry) => entry.source))];
}

function kills(player) {
  const saved = player.getAttribute(KILLS_ATTRIBUTE);
  return saved && typeof saved === "object" && !Array.isArray(saved) ? { ...saved } : {};
}

function addKills(player, keys, amount = 1) {
  if (!keys.length || !(amount > 0)) return;
  const tally = kills(player);
  for (const key of keys) tally[key] = (Number(tally[key]) || 0) + amount;
  player.setAttribute(KILLS_ATTRIBUTE, tally);
}

module.exports = {
  DATA, KILLS_ATTRIBUTE, bind, get api() { return api; }, get core() { return core; },
  isRealPlayer, fmt, itemId, owns, ownedNames, refreshOwned, giveItem, sources, source, inSource,
  combatEntries, outfitEntries, entriesFor, sourcesFor, kills, addKills,
};
