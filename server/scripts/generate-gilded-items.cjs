// Run after `yarn build`: node scripts/generate-gilded-items.cjs
// Adds to plugins/gilded/data/gilded.json every piece of gear the Sacrifice boon Gilded Drops can
// gild that the list doesn't have yet: worn gear (not ammunition), tradeable, worth 50k or more on
// the GE, and dropped by an NPC (its drop table). New items go at the end only, so the gilded ids
// already handed out (baseId + place in the list) never change.
const fs = require("node:fs");
const path = require("node:path");

const root = path.resolve(__dirname, "..");
process.chdir(root);
require(path.join(root, "dist/Server")).Server.installProductionPathResolver();
const { CachePipeline } = require(path.join(root, "dist/game/cache/CachePipeline"));
const { PluginManager: PM } = require(path.join(root, "dist/plugins/PluginManager"));

const FILE = path.join(root, "plugins/gilded/data/gilded.json");
const MINIMUM_VALUE = require(path.join(root, "plugins/sacrifice/data/sacrifice.json")).boons.find((boon) => boon.key === "gilded-drops").minimumValue;
const AMMUNITION_SLOT = 13;
const MAX_ID = 65022;

function droppedItems(tables) {
  const ids = new Set();
  const walk = (entries) => {
    for (const entry of entries ?? []) {
      if (Number.isInteger(entry.item_id)) ids.add(entry.item_id);
      if (Array.isArray(entry.entries)) walk(entry.entries);
    }
  };
  for (const list of tables.values()) {
    for (const table of list) {
      walk(table.entries);
      walk(table.tertiary);
      for (const group of table.tertiary_groups ?? []) walk(group.entries);
    }
  }
  return ids;
}

(async () => {
  await CachePipeline.initialize(root);
  PM.loadFromDirectory(path.join(root, "plugins"));
  const core = PM.getCoreApi();
  const NpcDrops = require(path.join(root, "plugins/npcs/NpcDrops.plugin.js"));
  NpcDrops.__internals.loadDrops();
  const data = JSON.parse(fs.readFileSync(FILE, "utf8"));
  const have = new Set(data.items);
  const added = [];
  for (const id of [...droppedItems(NpcDrops.__internals.tablesByNpc)].sort((a, b) => a - b)) {
    const definition = core.ItemDefinition.forId(id);
    if (!definition || definition.isNoted() || have.has(id) || id >= 50000) continue;
    const slot = definition.getEquipmentType?.()?.getSlot?.() ?? -1;
    if (slot < 0 || slot === AMMUNITION_SLOT || definition.isStackable() || !definition.isTradeable()) continue;
    if (!(definition.getGrandExchangeValue() >= MINIMUM_VALUE)) continue;
    added.push(id);
    have.add(id);
  }
  data.items.push(...added);
  if (data.baseId + data.items.length - 1 > MAX_ID) throw new Error(`gilded ids would pass ${MAX_ID}`);
  fs.writeFileSync(FILE, `${JSON.stringify(data, null, 1).replace(/\[\n\s+([\d,\s]+?)\n\s*\]/g, (_, list) => `[${list.replace(/\s+/g, " ")}]`)}\n`);
  console.log(`gilded.json: ${added.length} added, ${data.items.length} in all.`);
  PM.emitServerShutdown?.({});
  process.exit(0);
})().catch((error) => {
  console.error(error);
  process.exit(1);
});
