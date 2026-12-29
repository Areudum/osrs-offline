const test = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");

const IdleWorld = require("../plugins/idleworld/IdleWorld");
const WORLD_IDLE = JSON.parse(fs.readFileSync(path.join(__dirname, "../data/definitions/world.idle.json"), "utf8"));

test("idle-world settings apply only with IDLE_WORLD=1", () => {
  const before = process.env.IDLE_WORLD;
  delete process.env.IDLE_WORLD;
  assert.strictEqual(IdleWorld.active(), false);
  assert.deepStrictEqual(IdleWorld.setting("removedShopRoles", []), []);
  process.env.IDLE_WORLD = "1";
  assert.strictEqual(IdleWorld.active(), true);
  assert.deepStrictEqual(IdleWorld.setting("removedShopRoles", null), ["store-boss", "store-pvm", "store-skilling"]);
  if (before === undefined) delete process.env.IDLE_WORLD; else process.env.IDLE_WORLD = before;
});

test("every idle store override item has a price, and no store sells XP lamps", () => {
  for (const [id, shop] of Object.entries(IdleWorld.DATA.shops ?? {})) {
    for (const item of shop.items) {
      assert.ok(Number.isInteger(shop.prices[String(item)]), `shop ${id}: no price for ${item}`);
      assert.ok(!(Number(item) >= 50005 && Number(item) <= 50009), `shop ${id} sells an XP lamp`);
    }
  }
});

test("world.idle.json switches off plugins that exist, and is 1x", () => {
  assert.strictEqual(WORLD_IDLE.experienceMultiplier, 1);
  const names = new Set();
  const walk = (dir) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      if (entry.isDirectory()) walk(path.join(dir, entry.name));
      else if (entry.name.endsWith(".plugin.js")) names.add(entry.name.slice(0, -".plugin.js".length));
    }
  };
  walk(path.join(__dirname, "../plugins"));
  for (const name of Object.keys(WORLD_IDLE.plugins)) assert.ok(names.has(name), `no plugin named ${name}`);
});

test("hidden hub panels name real panels", () => {
  const { panels } = require("../plugins/hubmenu/data/hub-menu.json");
  const events = new Set(panels.map((panel) => panel.event));
  for (const event of IdleWorld.DATA.hiddenHubPanels) assert.ok(events.has(event), `no hub panel ${event}`);
});

test("the Idle World's hub menu: no Boss mastery panel (the Boss log replaces it), no caps on Bonuses", () => {
  const before = process.env.IDLE_WORLD;
  process.env.IDLE_WORLD = "1";
  const file = require.resolve("../plugins/hubmenu/HubMenu.plugin");
  delete require.cache[file];
  try {
    const rows = require(file).rows();
    const byName = new Map(rows.map((row) => [row.name, row]));
    assert.ok(!byName.has("Boss mastery"), "Boss mastery hidden");
    assert.ok(byName.has("Boss log"));
    assert.doesNotMatch(byName.get("Bonuses").panel.description, /cap/);
    assert.strictEqual(byName.get("Perk web").icon, 22305);
  } finally {
    delete require.cache[file];
    if (before === undefined) delete process.env.IDLE_WORLD; else process.env.IDLE_WORLD = before;
  }
});
