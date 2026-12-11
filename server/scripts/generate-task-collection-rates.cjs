// Generates plugins/tasks/data/collection-rates.json: what each collection log slot pays in the
// Idle World's Tasks (plugins/tasks), by how rare the item is. Run after `yarn build`:
//
//   node scripts/generate-task-collection-rates.cjs [--check]
//
// Read-only inputs: the cache's collection log (tab structs 471-475, as Data.CollectionLog reads
// them), data/definitions/npc-drops.json and npc-drop-subtables.json (per-kill rates, shared
// tables multiplied through), data/definitions/clue-caskets.json (per-casket rates: the average
// roll count times the item's weight; reward-caskets.json's beginner casket likewise) and plugins/tasks/data/collection-rates.source.json (the
// raids' per-raid rates and the few sources no table holds). An item's rate is its best source's.
// Pets (the log's "All Pets" page) pay the pet amount whatever their rate. Same inputs, same file;
// --check fails when the committed file differs.
const fs = require("node:fs");
const path = require("node:path");

const ROOT = path.resolve(__dirname, "..");
const OUT = path.join(ROOT, "plugins/tasks/data/collection-rates.json");
const SOURCE = require(path.join(ROOT, "plugins/tasks/data/collection-rates.source.json"));
const TASKS = require(path.join(ROOT, "plugins/tasks/data/tasks.json"));
const TAB_STRUCTS = [471, 472, 473, 474, 475];

function fraction(raw) {
  const match = /^\s*([\d.]+)\s*\/\s*([\d.,]+)\s*$/.exec(String(raw ?? ""));
  if (!match) return null;
  const value = Number(match[1]) / Number(match[2].replace(/,/g, ""));
  return Number.isFinite(value) && value > 0 ? value : null;
}

/** Item id -> best per-kill rate over every NPC drop table (shared tables multiplied through). */
function dropRates() {
  const drops = JSON.parse(fs.readFileSync(path.join(ROOT, "data/definitions/npc-drops.json"), "utf8"));
  const shared = JSON.parse(fs.readFileSync(path.join(ROOT, "data/definitions/npc-drop-subtables.json"), "utf8"));
  const best = new Map();
  const note = (itemId, rate) => {
    if (!Number.isInteger(itemId) || !(rate > 0)) return;
    if (rate > (best.get(itemId) ?? 0)) best.set(itemId, rate);
  };
  const rateOf = (entry) => (entry.always ? 1 : Number(entry.rarity) || fraction(entry.rarity_raw) || (entry.weight > 0 && entry.out_of > 0 ? entry.weight / entry.out_of : 0));
  for (const tableId of Object.keys(drops.tables).sort()) {
    const table = drops.tables[tableId];
    for (const entry of [...(table.entries ?? []), ...(table.tertiary ?? [])]) {
      const rate = rateOf(entry);
      if (entry.shared_table) {
        for (const sub of shared[entry.shared_table]?.entries ?? []) note(sub.item_id, rate * (fraction(sub.rarity_raw) ?? 0));
      } else note(entry.item_id, rate);
    }
  }
  return best;
}

/** Item id -> best per-casket rate over the clue tiers. */
function clueRates() {
  const caskets = JSON.parse(fs.readFileSync(path.join(ROOT, "data/definitions/clue-caskets.json"), "utf8"));
  const beginner = JSON.parse(fs.readFileSync(path.join(ROOT, "data/definitions/reward-caskets.json"), "utf8")).beginner;
  const tables = { ...caskets.tables, beginner };
  const best = new Map();
  for (const tier of Object.keys(tables).sort()) {
    const table = tables[tier];
    const rolls = Array.isArray(table.rolls) ? (table.rolls[0] + table.rolls[table.rolls.length - 1]) / 2 : 1;
    for (const entry of table.entries ?? []) {
      if (!(entry.weight > 0) || !(table.out_of > 0)) continue;
      const rate = Math.min(1, (rolls * entry.weight) / table.out_of);
      if (rate > (best.get(entry.item_id) ?? 0)) best.set(entry.item_id, rate);
    }
  }
  return best;
}

async function logPages() {
  require("../dist/Server").Server.installProductionPathResolver();
  const { CachePipeline } = require("../dist/game/cache/CachePipeline");
  const { CacheDefinitions } = require("../dist/game/cache/CacheDefinitions");
  await CachePipeline.initialize(ROOT);
  const pages = [];
  for (const struct of TAB_STRUCTS) {
    const params = CacheDefinitions.getStructParams(struct);
    const tab = String(params.get(682));
    for (const categoryStruct of CacheDefinitions.getEnumValues(Number(params.get(683))).values()) {
      const category = CacheDefinitions.getStructParams(Number(categoryStruct));
      const items = [...CacheDefinitions.getEnumValues(Number(category.get(690))).values()].map(Number);
      pages.push({ tab, name: String(category.get(689)), items, nameOf: (id) => CacheDefinitions.getItem(id)?.name ?? String(id) });
    }
  }
  return pages;
}

/** The points a rate pays: the first band the rate is at least. */
function pointsFor(rate, bands) {
  for (const band of bands) if (rate >= 1 / band.rarerThan) return band.points;
  return bands[bands.length - 1].points;
}

async function main() {
  const { bands, pet, petPage } = TASKS.collection;
  const pages = await logPages();
  const drops = dropRates();
  const clues = clueRates();
  const raidRates = new Map();
  for (const [page, items] of Object.entries(SOURCE.raids)) for (const [name, rate] of Object.entries(items)) raidRates.set(`${page}|${name.toLowerCase()}`, fraction(rate));
  const named = new Map(Object.entries(SOURCE.items).map(([name, rate]) => [name.toLowerCase(), fraction(rate)]));
  const pets = new Set(pages.filter((page) => page.name === petPage).flatMap((page) => page.items));
  const items = {};
  const unrated = new Set();
  for (const page of pages) {
    for (const itemId of page.items) {
      if (items[itemId]) continue;
      const name = page.nameOf(itemId);
      if (pets.has(itemId)) {
        items[itemId] = [pet, 0, "pet"];
        continue;
      }
      const raid = raidRates.get(`${page.name}|${name.toLowerCase()}`);
      const candidates = [
        [raid, "raid"], [drops.get(itemId), "drop"], [clues.get(itemId), "clue"], [named.get(name.toLowerCase()), "source"],
      ].filter(([rate]) => rate > 0);
      if (!candidates.length) {
        unrated.add(itemId);
        continue;
      }
      // A raid page's rate is the per-raid one even where a table lists the item elsewhere.
      const [rate, source] = raid ? [raid, "raid"] : candidates.reduce((most, next) => (next[0] > most[0] ? next : most));
      items[itemId] = [pointsFor(rate, bands), Math.max(1, Math.round(1 / rate)), source];
    }
  }
  // A slot no table rates (shop rewards, minigame points, quest items) pays the unrated amount.
  for (const itemId of unrated) items[itemId] = [TASKS.collection.unrated, 0, "unrated"];
  const sorted = Object.fromEntries(Object.keys(items).map(Number).sort((a, b) => a - b).map((id) => [id, items[id]]));
  const counts = {};
  for (const [points] of Object.values(sorted)) counts[points] = (counts[points] ?? 0) + 1;
  const total = Object.values(sorted).reduce((sum, [points]) => sum + points, 0);
  const output = {
    $comment: "Generated by server/scripts/generate-task-collection-rates.cjs (node scripts/generate-task-collection-rates.cjs, after yarn build); never edit by hand. Each collection log slot (the cache's log, every item once): [points it pays in Tasks, 1-in rate (0 for pets and unrated), source]. The rate is the item's best source: an NPC drop table's per-kill rate (shared tables multiplied through), a clue casket's per-casket rate, a raid's per-raid rate (collection-rates.source.json) or a named source; bands and amounts are tasks.json `collection`.",
    counts,
    total,
    items: sorted,
  };
  const text = `${JSON.stringify(output, null, 1).replace(/\[\n\s+(\d+),\n\s+(\d+),\n\s+("[a-z]+")\n\s+\]/g, "[$1, $2, $3]")}\n`;
  if (process.argv.includes("--check")) {
    const current = fs.existsSync(OUT) ? fs.readFileSync(OUT, "utf8") : "";
    if (current !== text) {
      console.error("plugins/tasks/data/collection-rates.json is stale: run node scripts/generate-task-collection-rates.cjs");
      process.exit(1);
    }
    console.log("collection-rates.json is up to date");
    process.exit(0);
  }
  fs.writeFileSync(OUT, text);
  console.log(`${Object.keys(sorted).length} slots, ${total} points, by points: ${JSON.stringify(counts)}, unrated ${unrated.size}`);
  process.exit(0);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
