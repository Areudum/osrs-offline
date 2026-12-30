// Run after `yarn build`: node --test tests/idle-mystery-boxes.test.cjs
// The Idle World's mystery box drops (plugins/idleworld/data/idle-world.json `mysteryBoxes`): three times
// rarer than elsewhere, and a harder boss gives more and better boxes, live and away.
process.env.IDLE_WORLD = "1";
const assert = require("node:assert/strict");
const path = require("node:path");
const { before, after, test } = require("node:test");
require("../dist/Server").Server.installProductionPathResolver();
const { CachePipeline } = require("../dist/game/cache/CachePipeline");
const { NpcDefinitionLoader } = require("../dist/game/definition/loader/impl/NpcDefinitionLoader");
const { PluginManager: PM } = require("../dist/plugins/PluginManager");

let core, Boxes;
before(async () => {
  await CachePipeline.initialize(path.resolve(__dirname, ".."));
  new NpcDefinitionLoader().load();
  PM.loadFromDirectory(path.resolve(__dirname, "../plugins"));
  core = PM.getCoreApi();
  PM.emitServerStartup({});
  Boxes = require("../plugins/mysteryboxes/MysteryBoxes.plugin");
});
after(() => PM.emitServerShutdown({}));

const live = (id) => {
  const definition = core.NpcDefinition.forId(id);
  return { getId: () => id, getDefinition: () => definition, getMaxHitpoints: () => definition.getHitpoints?.() ?? 0 };
};
const worth = ({ chance, weights }) => {
  const total = weights.reduce((a, b) => a + b, 0);
  return weights.reduce((sum, weight, i) => sum + (weight / total) * Boxes._test.expectedValue(Boxes.DATA.boxes[i]), 0) / chance;
};

test("bosses by mastery tier: 1 in 450, 300 and 180, worth more a kill each tier", () => {
  const bands = [["Giant Mole", 5779], ["Zulrah", 2042], ["Corporeal Beast", 319]].map(([name, id]) => {
    assert.equal(core.NpcDefinition.forId(id).getName(), name);
    return Boxes._test.bandOf(live(id));
  });
  assert.deepEqual(bands.map(({ chance }) => chance), [450, 300, 180]);
  const [easy, middle, hard] = bands.map(worth);
  assert.ok(easy * 2 < middle && middle * 2 < hard, `${easy} ${middle} ${hard}`);
  console.log(`# coins a kill: ${[easy, middle, hard].map(Math.round)}`);
});

test("other monsters: three times rarer, the same boxes", () => {
  const band = Boxes._test.bandOf({ getId: () => 415, getDefinition: () => ({ getCombatLevel: () => 124, getName: () => "Abyssal demon" }), getMaxHitpoints: () => 150 });
  assert.equal(band.chance, 330);
  assert.deepEqual(band.weights, Boxes.DATA.drops.bands[2].weights);
});

test("a kill made away rolls the same odds", () => {
  const player = { isPlayer: () => true, isPlayerBot: () => false, getAttribute: () => null, getUsername: () => "x" };
  let boxes = 0;
  const { random } = Math;
  let seed = 7;
  Math.random = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  try {
    for (let i = 0; i < 45_000; i++) { const drops = []; Boxes._test.offlineRoll({ player, npcId: 5779, drops }); boxes += drops.length; }
  } finally { Math.random = random; }
  assert.ok(boxes > 70 && boxes < 135, `${boxes} boxes in 45,000 Giant Moles`);
});
