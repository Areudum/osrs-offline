// Run after `yarn build`: node --test tests/artisan-items.test.cjs
// Items the workshop makes (tools/workshop) load with their own models, and a worn one follows the body.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { test } = require("node:test");
const { ITEMS } = require("../plugins/artisan/Artisan.plugin");
const own = require("../data/definitions/custom-items.json");

const MODELS = path.resolve(__dirname, "../data/models");

test("every item has its own id, models and stats", () => {
  const ids = new Set(own.map((row) => row.id)), models = new Set();
  for (const row of ITEMS) {
    assert.ok(!ids.has(row.id), `${row.id} is free`);
    ids.add(row.id);
    for (const [id, file] of Object.entries(row.models)) {
      assert.ok(!models.has(id) && Number(id) >= 1_000_000, `model ${id} is free`);
      models.add(id);
      assert.ok(fs.statSync(path.join(MODELS, file)).size > 18, file);
    }
    assert.ok(row.models[row.objType.model], `${row.objType.name} has a bag model`);
    // A charm goes in the ammo slot, which shows nothing on the body.
    const charm = row.objType.inventoryActions[1] === "Wear" && row.baseItemId === 20220;
    const worn = !charm && /^We?i?/.test(row.objType.inventoryActions[1] ?? "-");
    assert.equal(Boolean(row.models[row.objType.maleModel] && row.models[row.objType.femaleModel]), worn, `${row.objType.name}: worn models for both bodies`);
    assert.ok(row.itemDef.value > 0);
    if (worn) assert.equal(row.itemDef.bonuses.length, 14);
  }
});

test("nothing is recoloured from an OSRS item", () => {
  for (const { objType } of ITEMS) assert.deepEqual([objType.recolorFrom, objType.retextureFrom], [[], []]);
});
