// Run after `yarn build`: node --test tests/boss-teleport-entrances.test.cjs
// A boss teleport that lands outside the boss's door, gate or crevice names that entrance, and the
// teleport uses it on arrival. Each named entrance is on the cache map, by the landing, with the
// option the teleport clicks.
const assert = require("node:assert/strict");
const { test, before } = require("node:test");
const path = require("node:path");

const { Server } = require("../dist/Server");
Server.installProductionPathResolver();
const { CachePipeline } = require("../dist/game/cache/CachePipeline");
const { RegionManager } = require("../dist/game/collision/RegionManager");
const { PluginManager } = require("../dist/plugins/PluginManager");
const DATA = require("../plugins/interface/data/teleports.json");

let core;
before(async () => {
  await CachePipeline.initialize(path.resolve(__dirname, ".."));
  RegionManager.init();
  core = PluginManager.getCoreApi();
});

/** The map's locs with this id on this tile (bridged tiles count one plane down, as drawn). */
function locsAt(id, x, y, z) {
  const regionId = ((x >> 6) << 8) | (y >> 6);
  const template = core.readTemplateRegion(regionId);
  if (!template) return [];
  const found = [];
  for (const chunk of template.chunks) {
    for (const loc of chunk ?? []) {
      if (loc.id !== id || (x & 63) !== loc.localX || (y & 63) !== loc.localY) continue;
      const bridge = template.settings[(1 << 12) | (loc.localX << 6) | loc.localY] & 2;
      if (loc.plane - (bridge ? 1 : 0) === z) found.push(loc);
    }
  }
  return found;
}

test("every boss entrance is on the map beside its landing, with the option the teleport uses", () => {
  const entrances = DATA.destinations.filter((entry) => entry.enter);
  assert.ok(entrances.length >= 12, `${entrances.length} boss teleports go through an entrance`);
  for (const entry of entrances.filter((item) => item.enter.id)) {
    const { id, x, y, z, option, clickType } = entry.enter;
    assert.equal(entry.tab, "bosses", `${entry.key} is a boss teleport`);
    assert.ok(locsAt(id, x, y, z).length, `${entry.key}: no object ${id} at ${x},${y},${z}`);
    // A multi-loc's options are its forms' (the Kings' ladder).
    const forms = [id, ...(core.CacheDefinitions.getObject(id)?.transforms ?? []).filter((form) => form >= 0)];
    const actions = forms.flatMap((form) => core.ObjectDefinition.forId(form)?.getInteractions?.() ?? []).map((action) => (action ?? "").toLowerCase());
    // A loc with no options for this player (Vardorvis's rocks) is used by its slot.
    if (!clickType) assert.ok(actions.includes(option.toLowerCase()), `${entry.key}: object ${id} has no "${option}" (${actions.join(", ")})`);
    const [tx, ty, tz] = entry.tile;
    assert.equal(tz, z, `${entry.key}: entrance on the landing's plane`);
    assert.ok(Math.hypot(x - tx, y - ty) <= 20, `${entry.key}: entrance a short walk of the landing`);
  }
});

test("a lair entered by its plugin names an event that plugin answers", () => {
  const fs = require("node:fs");
  const files = fs.readdirSync(path.join(__dirname, "../plugins/bosses"), { recursive: true }).filter((file) => String(file).endsWith(".js"))
    .map((file) => fs.readFileSync(path.join(__dirname, "../plugins/bosses", String(file)), "utf8")).join("\n");
  for (const entry of DATA.destinations.filter((item) => item.enter?.event)) {
    assert.ok(files.includes(`"${entry.enter.event}"`), `${entry.key}: nothing answers ${entry.enter.event}`);
  }
});
