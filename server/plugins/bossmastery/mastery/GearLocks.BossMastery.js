/**
 * Which gear each Boss log boss locks (Idle World, custom; the rule is GearLock.BossMastery.js).
 * Worked out once, the first time it is asked, from data:
 * - the wearable items on the boss's collection log page (Loot.BossMastery.js pageOf). A page that
 *   several bosses share (the Dagannoth Kings) is split by each boss's own drop table, and what no
 *   table drops (raid chests) goes to all of them;
 * - gear made from an item on the page (data/boss-gear.json `madeFrom`: a hilt's godsword, a
 *   crystal's boots), the only hand-written part;
 * - every wearable item of the same name with a suffix: charged and uncharged, (or), (i), (f), the
 *   degraded Barrows pieces ("Dharok's helm 100"), and the ornament kits' results
 *   (plugins/items/data/ornament-kits.json);
 * - forge tiers and gilded copies follow their base through their item alias (`resolve`).
 * Never locked: ammunition and stackable items (thrown weapons), and anything an ordinary monster
 * drops too at 1/3,000 or likelier (a Slayer drop such as the abyssal whip, 1/512 from abyssal
 * demons as well as the Sire; a GWD bodyguard's 1/16,000 armour piece doesn't count).
 */
const Data = require("./Data.BossMastery");
const Loot = require("./Loot.BossMastery");
const OVERRIDES = require("../data/boss-gear.json");
const ORNAMENTS = require("../../items/data/ornament-kits.json");

const AMMO_WEAR_POS = 13;
const WEAR_POSITIONS = new Set([0, 1, 2, 3, 4, 5, 7, 9, 10, 12]);
const NPC_BOSS_PARAM = 1361;
const STACKABLE_ALWAYS = 1;

let api;
let core;
let built = null;

function bind(pluginApi) {
  api = pluginApi;
  core = pluginApi.core;
}

/** A name without its suffixes: "Dharok's helm 100" and "Dharok's helm" are one, "Toxic blowpipe (empty)" too. */
const baseName = (name) => String(name ?? "").toLowerCase()
  .replace(/\([^)]*\)/g, " ").replace(/\s+\d+\s*$/, "").replace(/\s+/g, " ").trim();

const ask = (name, request) => {
  api.emitCustomEvent(name, request);
  return request;
};

/** A real, wearable, unnoted item in the cache (no placeholder), by its cache entry. */
function cacheWearable(id) {
  const item = core.CacheDefinitions.getItem(id);
  if (!item?.name || item.name === "null") return null;
  if (item.noteTemplate !== -1 || item.placeholderTemplate !== -1) return null;
  if (!WEAR_POSITIONS.has(item.wearPos) || item.stackability === STACKABLE_ALWAYS) return null;
  return item;
}

/** Whether an item may be locked at all: worn (not ammunition), not stackable, not noted. */
function lockable(id) {
  const definition = core.ItemDefinition.forId(id);
  const slot = definition?.getEquipmentType?.()?.getSlot?.() ?? -1;
  if (slot < 0 || slot === AMMO_WEAR_POS || definition.isStackable() || definition.isNoted()) return false;
  return true;
}

/** Every wearable cache item: by full name and by base name. */
function nameIndex() {
  const byName = new Map();
  const byBase = new Map();
  const count = core.CacheDefinitions.getCounts().items;
  for (let id = 0; id < count; id++) {
    const item = cacheWearable(id);
    if (!item) continue;
    const name = item.name.toLowerCase();
    if (!byName.has(name)) byName.set(name, []);
    byName.get(name).push(id);
    const base = baseName(item.name);
    if (!byBase.has(base)) byBase.set(base, []);
    byBase.get(base).push(id);
  }
  return { byName, byBase };
}

/**
 * An ordinary monster's drop at least this likely makes an item ordinary gear (the abyssal whip,
 * 1/512 from abyssal demons). Rarer ones (a GWD bodyguard's 1/16,000 armour piece) don't.
 */
const ORDINARY_RATE = 1 / 3000;
/** Monsters of a boss fight the data can't tie to the boss (data/boss-gear.json `bossNpcs`). */
const FIGHT_NPCS = new Set(Object.values(OVERRIDES.bossNpcs ?? {}).flat().map((name) => name.toLowerCase()));

/** Whether an NPC is a boss: the cache's boss param, a Boss log name, or a Boss log boss's NPC. */
function bossNpcCheck(bossNpcIds) {
  const Kills = require("./Kills.BossMastery");
  return (npcId) => {
    if (bossNpcIds.has(Number(npcId))) return true;
    const name = core.NpcDefinition.forId(Number(npcId))?.getName?.();
    if (FIGHT_NPCS.has(String(name ?? "").toLowerCase())) return true;
    let param = null;
    try { param = core.CacheDefinitions.getNpc(Number(npcId))?.params?.get?.(NPC_BOSS_PARAM); } catch { /* no cache entry */ }
    if (Number.isInteger(param)) return true;
    return Boolean(Kills.bossOfName(name));
  };
}

/** The items of `ids` an ordinary (non-boss) monster drops too, at ORDINARY_RATE or likelier. */
function ordinaryDrops(ids, bossNpcIds) {
  const isBossNpc = bossNpcCheck(bossNpcIds);
  const { tables } = ask("npc-drops:sources-of", { itemIds: [...ids], sources: {}, tables: {} });
  const ordinary = new Set();
  // A table is a boss's when any NPC using it is a boss (its other forms share it).
  for (const [itemId, users] of Object.entries(tables ?? {})) {
    if (users.some(({ npcIds, rate }) => rate >= ORDINARY_RATE && !npcIds.some(isBossNpc))) ordinary.add(Number(itemId));
  }
  return ordinary;
}

const itemName = (id) => core.ItemDefinition.forId(id)?.getName?.() ?? `item ${id}`;

/** Every boss's page: { boss -> { category, items } }. */
function pages() {
  const all = new Map();
  for (const boss of Data.TIERS.flatMap((tier) => tier.bosses)) {
    const page = Loot._test.pageOf(api, boss);
    if (page) all.set(boss, page);
  }
  return all;
}

/** The Boss log's NPC for a boss (its teleport's), or null. */
function npcOf(boss) {
  try { return require("./BossLog.BossMastery").npcOf(boss) ?? null; } catch { return null; }
}

/** The boss's own drops' item ids (its NPC's table), for splitting a shared page. */
const ownDrops = (boss) => new Set(Loot._test.dropRows(api, npcOf(boss)).map((row) => row.itemId));

function build() {
  const { byName, byBase } = nameIndex();
  const bossPages = pages();
  const candidates = new Set();
  for (const page of bossPages.values()) for (const id of page.items) candidates.add(id);
  const bossNpcIds = new Set([...bossPages.keys()].map(npcOf).filter(Number.isInteger));
  const ordinary = ordinaryDrops(candidates, bossNpcIds);
  const sharers = new Map(); // category -> bosses
  for (const [boss, page] of bossPages) {
    if (!sharers.has(page.category)) sharers.set(page.category, []);
    sharers.get(page.category).push(boss);
  }
  const madeFrom = new Map(Object.entries(OVERRIDES.madeFrom).map(([from, to]) => [from.toLowerCase(), to]));
  const missing = [];
  const dropCache = new Map();
  const drops = (boss) => {
    if (!dropCache.has(boss)) dropCache.set(boss, ownDrops(boss));
    return dropCache.get(boss);
  };
  const gearOf = new Map(); // boss -> ordered base items (what the windows list)
  const byItem = new Map(); // item id (variants too) -> Set of bosses
  const add = (boss, id) => {
    if (!byItem.has(id)) byItem.set(id, new Set());
    byItem.get(id).add(boss);
  };
  const productIds = (name) => {
    const ids = byName.get(name.toLowerCase()) ?? [];
    if (!ids.length) missing.push(name);
    return ids.filter(lockable);
  };
  for (const [boss, page] of bossPages) {
    const shared = sharers.get(page.category);
    let items = page.items.filter((id) => !ordinary.has(id));
    if (shared.length > 1) {
      const own = drops(boss);
      const claimed = new Set(shared.flatMap((other) => [...drops(other)]));
      items = items.filter((id) => own.has(id) || !claimed.has(id));
    }
    // One entry a name: its variants and same-named copies lock with it.
    const gear = [];
    const named = new Set();
    const push = (id) => {
      const key = baseName(itemName(id));
      if (named.has(key)) return;
      named.add(key);
      gear.push(id);
    };
    for (const id of items) {
      if (lockable(id)) push(id);
      for (const product of madeFrom.get(itemName(id).toLowerCase()) ?? []) for (const made of productIds(product)) push(made);
    }
    gearOf.set(boss, gear);
  }
  // Variants: the same base name, then ornament kits' results of anything locked.
  const variantsOf = new Map();
  for (const [boss, gear] of gearOf) {
    for (const id of gear) {
      const variants = new Set([id, ...(byBase.get(baseName(itemName(id))) ?? []).filter(lockable)]);
      variantsOf.set(id, variants);
      for (const variant of variants) add(boss, variant);
    }
  }
  for (const kit of ORNAMENTS.kits ?? []) {
    const bosses = byItem.get(kit.base);
    if (!bosses || !lockable(kit.result)) continue;
    for (const boss of bosses) add(boss, kit.result);
    for (const variants of variantsOf.values()) if (variants.has(kit.base)) variants.add(kit.result);
  }
  // Custom copies (forge tiers, gilded): listed with their base so the client can mark them too.
  for (const id of core.ItemDefinition.definitions.keys()) {
    if (id < core.CacheDefinitions.getCounts().items) continue;
    const base = core.ItemAliases.baseOf(id);
    const bosses = base !== null ? byItem.get(base) : null;
    if (bosses) for (const boss of bosses) add(boss, id);
  }
  if (missing.length) console.warn(`[GearLocks] data/boss-gear.json names no item called: ${[...new Set(missing)].join(", ")}`);
  return { gearOf, byItem, variantsOf, missing: [...new Set(missing)], ordinary };
}

function data() {
  built ??= build();
  return built;
}

/** The item an id stands for: itself, or the base of a forge tier or gilded copy. */
function resolve(itemId) {
  const id = Number(itemId);
  const { byItem } = data();
  if (byItem.has(id)) return id;
  let base = core.ItemAliases.baseOf(id);
  for (let depth = 0; base !== null && depth < 4; depth++) {
    if (byItem.has(base)) return base;
    base = core.ItemAliases.baseOf(base);
  }
  return id;
}

/** The bosses (Boss log names) that unlock an item; empty when it isn't locked. */
const bossesOf = (itemId) => [...(data().byItem.get(resolve(itemId)) ?? [])];

/** The gear a boss locks, as the windows list it (base items, no variants). */
const gearOf = (boss) => data().gearOf.get(boss) ?? [];

/** Every locked item id (variants and copies included) with the bosses that unlock it. */
const allLocked = () => data().byItem;

/** The bosses that lock any gear, in Boss log order. */
const bossesWithGear = () => Data.TIERS.flatMap((tier) => tier.bosses).filter((boss) => gearOf(boss).length > 0);

/** For tests: rebuild on the next ask. */
const reset = () => { built = null; };

module.exports = { bind, bossesOf, gearOf, allLocked, bossesWithGear, resolve, baseName, data, reset };
