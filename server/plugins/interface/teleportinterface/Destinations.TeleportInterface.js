/**
 * The ::teleports destinations from data/teleports.json: every destination's row, and which
 * of them each tab lists.
 * A destination's row id is its position in the file, so ids only have to agree between a
 * player's open interface and the server; anything saved uses the destination's key.
 */
const DATA = require("../data/teleports.json");
const { generatedDestinations } = require("./Generated.TeleportInterface");
const { skillingDestinations } = require("./Skilling.TeleportInterface");

// Training and Monsters (built from world data) come first; the file's own tabs follow in this order.
const TAB_SEQUENCE = ["training", "monsters", "bosses", "skilling", "places", "minigames", "wilderness", "saved", "all"];
const SHORT_LABELS = { training: "Training", monsters: "Monsters", minigames: "Games", wilderness: "Wildy" };
const FILE_TABS = new Map(DATA.tabs.map(({ key, label }) => [key, label]));
const TABS = TAB_SEQUENCE.filter((key) => FILE_TABS.has(key) || SHORT_LABELS[key])
  .map((key) => ({ key, label: SHORT_LABELS[key] ?? FILE_TABS.get(key) }));
for (const [key, label] of FILE_TABS) if (!TAB_SEQUENCE.includes(key)) TABS.push({ key, label });

const TAB = Object.fromEntries(TABS.map(({ key }) => [key.toUpperCase(), key]));
const TAB_ORDER = TABS.map(({ key }) => key);
const TAB_LABELS = Object.fromEntries(TABS.map(({ key, label }) => [key, label]));

/**
 * Other game modes' copies of a monster (Deadman's, the PvM Arena's, Leagues' Echo bosses): the
 * Wiki names them "General Graardor (Deadman) (Apocalypse)". They have more hitpoints and no drop
 * table here, so they are never the one a destination stands for while the real one exists.
 */
const MODE_VARIANT = /\((Deadman|PvM Arena|Echo)\b/i;

/** The attackable monster a boss destination is for, by its `npc`, kill-count or own name (the toughest of that name): name -> { id, hitpoints }. */
function monstersByName(monsters) {
  const byName = new Map();
  for (const monster of Object.values(monsters)) {
    if (!monster?.name || !(monster.combat_level > 0) || !(monster.hitpoints > 0)) continue;
    const key = monster.name.toLowerCase();
    const best = byName.get(key);
    const variant = MODE_VARIANT.test(monster.wiki_name ?? "");
    if (!best || (best.variant && !variant) || (best.variant === variant && monster.hitpoints > best.hitpoints)) {
      byName.set(key, { id: monster.id, hitpoints: monster.hitpoints, variant });
    }
  }
  return byName;
}

/** Combat level and hitpoints by NPC id: the dump's own key first, else a row's id. */
function monsterStats(monsters) {
  const byId = new Map();
  const rows = Object.entries(monsters);
  for (const [key, row] of rows) if (row) byId.set(String(key), row);
  for (const [, row] of rows) if (row && !byId.has(String(Number(row.id)))) byId.set(String(Number(row.id)), row);
  const stats = new Map();
  for (const [key, row] of byId) stats.set(key, { level: row.combat_level, hitpoints: row.hitpoints });
  return stats;
}

/**
 * monsters-complete.json, read once here and let go: `require` would keep the whole dump in the
 * module cache, for the few fields the list keeps.
 */
const { MONSTER_BY_NAME, MONSTER_STATS, GENERATED } = (() => {
  const file = require("path").join(__dirname, "..", "..", "..", "data", "definitions", "monsters-complete.json");
  const monsters = JSON.parse(require("fs").readFileSync(file, "utf8"));
  return { MONSTER_BY_NAME: monstersByName(monsters), MONSTER_STATS: monsterStats(monsters), GENERATED: generatedDestinations(monsters) };
})();

function npcIdFor(entry) {
  if (Number.isInteger(entry.npcId)) return entry.npcId;
  for (const name of [entry.npc, entry.kc, entry.name]) {
    if (!name) continue;
    const key = String(name).toLowerCase();
    const found = MONSTER_BY_NAME.get(key) ?? MONSTER_BY_NAME.get(key.replace(/^the /, ""));
    if (found) return Number(found.id);
  }
  return null;
}

/** Combat level and hitpoints of a destination's monster, or null. */
function monsterOf(entry) {
  if (!Number.isInteger(entry.npcId)) return null;
  const monster = MONSTER_STATS.get(String(entry.npcId));
  return monster ? { id: entry.npcId, level: monster.level, hitpoints: monster.hitpoints } : null;
}

const DESTINATIONS = [...GENERATED, ...skillingDestinations(), ...DATA.destinations].map((entry, index) => ({
  ...entry,
  id: index + 1,
  tabs: [].concat(entry.tab),
  type: entry.type ?? "NORMAL",
  // Monster and boss destinations show their monster (model, combat level, rarest drops).
  npcId: [].concat(entry.tab).some((tab) => ["monsters", "bosses", "training", "wilderness"].includes(tab)) ? npcIdFor(entry) : null,
}));
const BY_ID = new Map(DESTINATIONS.map((entry) => [entry.id, entry]));
const BY_KEY = new Map(DESTINATIONS.map((entry) => [entry.key, entry]));

let core;
const iconIds = new Map();
const wildernessLevels = new Map();

function init(pluginApi) {
  core = pluginApi.core;
}

/** The item id a destination's icon names, or -1 when the cache does not know it. */
function iconId(entry) {
  if (!iconIds.has(entry.key)) iconIds.set(entry.key, core.CacheDefinitions.getObjId(entry.icon) ?? -1);
  return iconIds.get(entry.key);
}

function location(tile) {
  return new core.Location(...tile);
}

/** The Wilderness level of a tile; 0 off PvP ground (Corp's cave sits in a levelled box). */
function levelAt(tile) {
  return core.Wilderness.isInLocation(location(tile)) ? core.Wilderness.levelAt(tile[0], tile[1]) : 0;
}

/** The Wilderness level a fixed destination lands in; a live one is only known when used. */
function wildernessLevel(entry) {
  if (!entry.tile) return 0;
  if (!wildernessLevels.has(entry.key)) wildernessLevels.set(entry.key, levelAt(entry.tile));
  return wildernessLevels.get(entry.key);
}

function row(entry, panelOf, lockedOf) {
  const level = wildernessLevel(entry);
  const quest = lockedOf?.(entry);
  return {
    id: entry.id, name: entry.name, icon: iconId(entry), detail: quest ? " Quest" : level > 0 ? ` Lvl ${level}` : "", terms: entry.terms ?? "",
    // A place its quest still blocks is listed greyed out.
    ...(quest ? { locked: true } : {}),
    ...(panelOf ? { panel: panelOf(entry) } : {}),
  };
}

/** Every destination's row once; `panelOf(entry)` adds its details-panel text, `lockedOf(entry)` greys out the ones it answers for. */
function catalog(panelOf = undefined, lockedOf = undefined) {
  return DESTINATIONS.map((entry) => row(entry, panelOf, lockedOf));
}

/** Row ids under headers, in the order each header first appears, each section sorted by name. */
function grouped(entries, headerOf) {
  const sections = new Map();
  for (const entry of entries) {
    const header = headerOf(entry);
    if (!sections.has(header)) sections.set(header, []);
    sections.get(header).push(entry);
  }
  const layout = [];
  for (const [header, members] of sections) {
    layout.push({ header });
    const ordered = members.every((entry) => entry.sortLevel !== undefined)
      ? [...members].sort((a, b) => a.sortLevel - b.sortLevel || a.name.localeCompare(b.name))
      : [...members].sort((a, b) => a.name.localeCompare(b.name));
    for (const entry of ordered) layout.push(entry.id);
  }
  return layout;
}

/** Favourites by name, then the most recent teleports, newest first. */
function savedLayout(favouriteKeys, recentKeys) {
  const layout = [];
  const section = (header, entries) => {
    if (entries.length === 0) return;
    layout.push({ header });
    for (const entry of entries) layout.push(entry.id);
  };
  const known = (keys) => keys.map((key) => BY_KEY.get(key)).filter(Boolean);
  section("Favourites", known(favouriteKeys).sort((a, b) => a.name.localeCompare(b.name)));
  section("Recent", known(recentKeys));
  return layout;
}

function tabLayout(tab, favouriteKeys = [], recentKeys = []) {
  if (tab === TAB.SAVED) return savedLayout(favouriteKeys, recentKeys);
  if (tab === TAB.ALL) return grouped(DESTINATIONS, (entry) => TAB_LABELS[entry.tabs[0]]);
  return grouped(DESTINATIONS.filter((entry) => entry.tabs.includes(tab)), (entry) => entry.group ?? TAB_LABELS[tab]);
}

/** What each tab lists, in TAB_ORDER, as the list runtime's `tabs` layout expects. */
function layouts(favouriteKeys = [], recentKeys = []) {
  return TAB_ORDER.map((tab) => tabLayout(tab, favouriteKeys, recentKeys));
}

module.exports = {
  TAB, TAB_ORDER, TAB_LABELS, TABS, DESTINATIONS, init, iconId, location, levelAt, wildernessLevel, catalog, layouts,
  byId: (id) => BY_ID.get(id),
  byKey: (key) => BY_KEY.get(key),
  monsterOf,
  /** The attackable monster by name ("Dagannoth Prime"), as a destination picks its own: its NPC id, or null. */
  monsterNamed: (name) => npcIdFor({ npc: name }),
};
