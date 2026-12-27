// Run after `yarn build`: node --test tests/forge-looks.test.cjs
// Forged gear looks its tier (plugins/forge/forge/Look.Forge.js): every item turns into its style's
// metal, worn and in the bag, with colours the client can apply one after another.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { before, after, test } = require("node:test");
require("../dist/Server").Server.installProductionPathResolver();
const { CachePipeline } = require("../dist/game/cache/CachePipeline");
const { CacheDefinitions } = require("../dist/game/cache/CacheDefinitions");
const { PluginManager: PM } = require("../dist/plugins/PluginManager");
const Items = require("../plugins/forge/forge/Items.Forge");
const Look = require("../plugins/forge/forge/Look.Forge");

before(async () => {
  await CachePipeline.initialize(path.resolve(__dirname, ".."));
  PM.loadFromDirectory(path.resolve(__dirname, "../plugins"));
  PM.emitServerStartup({});
});
after(() => PM.emitServerShutdown({}));

const TIERS = [1, 2, 3, 4, 5];

test("every forgeable item has a body and a trim, and each tier looks different", () => {
  for (const item of Items.ITEMS) {
    const look = Look.LOOKS[item.id];
    assert.ok(look?.body.length && look.trim.length, item.name);
    const seen = new Set(TIERS.map((tier) => JSON.stringify(Look.lookOf(item, tier))));
    assert.equal(seen.size, 5, `${item.name}: five looks`);
  }
});

test("no new colour is recoloured again, by a later pair or by the player's own clothes", () => {
  for (const item of Items.ITEMS) for (const tier of TIERS) {
    const { recolorFrom, recolorTo } = Look.lookOf(item, tier);
    assert.equal(recolorFrom.length, recolorTo.length);
    assert.equal(new Set(recolorFrom).size, recolorFrom.length);
    for (const to of recolorTo) assert.ok(to >= 0 && to <= 65535 && !recolorFrom.includes(to) && !Look.PLAYER_COLOURS.includes(to), `${item.name} ${tier}: ${to}`);
  }
});

test("our own models exist, and only tier V weapons burn", () => {
  const models = Look.modelRows()[0].models;
  for (const file of Object.values(models)) assert.ok(fs.existsSync(path.resolve(__dirname, "../data/models", file)), file);
  const whip = Items.ITEMS.find((item) => item.id === 4151);
  assert.equal(Look.lookOf(whip, 4).maleModel, undefined);
  assert.ok(models[Look.lookOf(whip, 5).maleModel]);
});

test("the client gets the new look instead of an outline", () => {
  const rows = new Map(CacheDefinitions.getCustomItems().map((row) => [row.id, row]));
  for (const item of Items.ITEMS) for (const tier of TIERS) {
    const { objType } = rows.get(Items.itemId(item, tier));
    assert.equal(objType.iconOutline, undefined);
    assert.ok(objType.recolorFrom.length, item.name);
  }
});

test("what is worn can be forged: the item has a worn model unless it's a ring or a blessing", () => {
  for (const item of Items.ITEMS) {
    if (/ring\b|Lightbearer|blessing/i.test(item.name)) continue;
    assert.ok(CacheDefinitions.getItem(item.id).maleModel >= 0, `${item.name} (${item.id})`);
  }
});

test("the Fire cape's lava has a colour for each tier, which the client knows", () => {
  const cape = Items.ITEMS.find((item) => item.id === 6570);
  const client = fs.readFileSync(path.resolve(__dirname, "../../client/custom/items/TintedTextures.ts"), "utf8");
  const used = TIERS.map((tier) => Look.lookOf(cape, tier).retextureTo[0]);
  assert.equal(new Set(used).size, 5);
  for (const id of used) assert.ok(client.includes(`id: ${id},`), String(id));
});
