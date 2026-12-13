/**
 * What a boss drops, for the Boss log (custom): its uniques first, then its other notable drops,
 * each with its base rate. The rates come from the same effective drop source the monster examine
 * window and the teleport list read ("npc-drops:describe", Drops.MonsterExamine.js); the uniques are
 * the items of the boss's collection log page ("collection-log:category-items"). A boss with no
 * drop table of its own, or whose page fills from a chest (raids, Barrows, the waves, Obor's chest),
 * lists its page's items with no rate. Rates are before drop-rate bonuses, as everywhere else.
 */
const { buildDrops } = require("../../interface/monsterexamine/Drops.MonsterExamine");
const { shortRate } = require("../../interface/teleportinterface/Monster.TeleportInterface");
const Rarity = require("../../interface/rarity");
const Data = require("./Data.BossMastery");

/** Other drops shown after the uniques: the most valuable per drop. */
const OTHER_LIMIT = 10;
const cache = new Map(); // boss name -> { uniques, others, category, items }

const shortName = (boss) => boss.replace(/^(.*), The$/, "The $1");

function ask(api, name, request) {
  api.emitCustomEvent(name, request);
  return request;
}

/** The boss's collection log page: { category, items } or null. */
function pageOf(api, boss) {
  for (const name of [Data.DATA.collectionLog?.[boss], shortName(boss), boss, Data.teleportName(boss)]) {
    if (!name) continue;
    const page = ask(api, "collection-log:category-items", { name, category: null, items: null });
    if (page.category && page.items?.length) return { category: page.category, items: page.items };
  }
  return null;
}

/** The boss's drops, one row per item: { itemId, rate (null: not a fixed rate), always, mean }. */
function dropRows(api, npcId) {
  if (!Number.isInteger(npcId)) return [];
  const definition = api.core.NpcDefinition.forId(npcId);
  if (!definition) return [];
  const query = { player: null, npc: { getCurrentDefinition: () => definition, getLocation: () => null }, npcId, source: null };
  api.emitCustomEvent("npc-drops:describe", query);
  if (!query.source?.table) return [];
  const byItem = new Map();
  for (const row of buildDrops(query.source, (id) => api.core.ItemDefinition.forId(id)?.getName?.() ?? `item ${id}`).rows) {
    if (!(row.icon > 0)) continue;
    const rate = row.rate > 0 ? Math.min(1, row.rate) : null;
    const known = byItem.get(row.icon);
    // The commonest way an item comes (several amounts are several rows).
    if (!known || (rate ?? 0) > (known.rate ?? 0)) byItem.set(row.icon, { itemId: row.icon, rate, always: row.always === true, mean: row._mean ?? 1 });
  }
  return [...byItem.values()];
}

function valueOf(api, itemId) {
  const definition = api.core.ItemDefinition.forId(itemId);
  const base = definition?.isNoted?.() ? api.core.ItemDefinition.forId(definition.unNote()) : definition;
  return Number(base?.getGrandExchangeValue?.() ?? base?.getValue?.() ?? 0) || 0;
}

/**
 * The boss's loot: { uniques: [{ itemId, rate }], others: [{ itemId, rate }], category, items }.
 * Uniques rarest first (the chase items lead), those with no fixed rate after; others by worth.
 */
function lootOf(api, boss, npcId) {
  if (cache.has(boss)) return cache.get(boss);
  const page = pageOf(api, boss);
  const logged = new Set(page?.items ?? []);
  const rows = dropRows(api, npcId);
  // None of its page in its drops (raids, Barrows, Obor's chest): its page as it is, no rates.
  let uniques = rows.filter((row) => logged.has(row.itemId));
  if (!uniques.length) uniques = [...logged].map((itemId) => ({ itemId, rate: null, always: false, mean: 1 }));
  uniques.sort((a, b) => (a.rate ?? 2) - (b.rate ?? 2));
  const others = rows.filter((row) => !logged.has(row.itemId) && !row.always && row.rate > 0)
    .map((row) => ({ ...row, worth: valueOf(api, row.itemId) * row.mean }))
    .filter((row) => row.worth > 0)
    .sort((a, b) => b.worth - a.worth)
    .slice(0, OTHER_LIMIT);
  const loot = {
    uniques: uniques.map(({ itemId, rate }) => ({ itemId, rate })),
    others: others.map(({ itemId, rate }) => ({ itemId, rate })),
    category: page?.category ?? null,
    items: page?.items ?? [],
  };
  cache.set(boss, loot);
  return loot;
}

/** A rate as the Boss log shows it, coloured on the rarity scale: "1/381", "Always", "Varies". */
function rateText(rate) {
  if (!(rate > 0)) return "<col=b8ab94>Varies</col>";
  return `<col=${Rarity.byChance(rate).colour}>${shortRate(rate)}</col>`;
}

module.exports = { lootOf, rateText, OTHER_LIMIT, _test: { cache, pageOf, dropRows } };
