// Run after `yarn build`: node --test tests/idle-weapon-effects.test.cjs
// The Idle World's fight maths against real attacks: weapons whose hits aren't one plain roll.
process.env.IDLE_WORLD = "1";
const assert = require("node:assert/strict");
const path = require("node:path");
const { before, after, test } = require("node:test");
require("../dist/Server").Server.installProductionPathResolver();
const { CachePipeline } = require("../dist/game/cache/CachePipeline");
const { PluginManager: PM } = require("../dist/plugins/PluginManager");
const { Player } = require("../dist/game/entity/impl/player/Player");
const { PlayerSession } = require("../dist/net/PlayerSession");

let core, FightMaths, GearSwitch;
before(async () => {
  await CachePipeline.initialize(path.resolve(__dirname, ".."));
  PM.loadFromDirectory(path.resolve(__dirname, "../plugins"));
  core = PM.getCoreApi();
  PM.emitServerStartup({});
  new (require("../dist/game/definition/loader/impl/NpcDefinitionLoader").NpcDefinitionLoader)().load();
  FightMaths = require("../plugins/idleworld/FightMaths.IdleWorld");
  GearSwitch = require("../plugins/idleworld/GearSwitch.IdleWorld");
});
after(() => PM.emitServerShutdown({}));

const GRAARDOR = 2215;
const ZILYANA = 2205;
const SHOTS = 12000;
let next = 9400;

function fighter(t) {
  const ch = { kind: "test", remoteAddress: "127.0.0.1", isOpen: () => true, send: () => true, close() {}, onData() {}, onError() {}, onClose() {} };
  const p = new Player(new PlayerSession(ch));
  p.setIndex(next++); p.setUsername(`effects${next}`); p.setRegistered(true); p.setAttribute("bot-skip-persistence", true);
  p.setLocation(new core.Location(3233, 3295, 0));
  p.sendMessage = () => {};
  for (const skill of core.Skill.values()) p.getSkillManager().setMaxLevel(skill, 99).setCurrentLevel(skill, 99, true);
  t.after(() => p.setRegistered(false));
  return p;
}

function gear(worn, metas = {}) {
  return worn.map(([slot, id, amount = 1]) => {
    const item = new core.Item(id, amount);
    for (const [key, value] of Object.entries(metas)) item.setMetaValue(key, value);
    return [slot, item];
  });
}

const WEAPONS = [
  ["Osmumten's fang", GRAARDOR, [[3, 26219]]],
  ["Soulreaper axe", GRAARDOR, [[3, 28338]]],
  ["Obligator", GRAARDOR, [[3, 34715]], { "obligator-charges": 20000 }],
  ["Obligator, small target", 484, [[3, 34715]], { "obligator-charges": 20000 }],
  ["Tonalztics of Ralos", GRAARDOR, [[3, 28922]], { "tonalztics-of-ralos:charges": 5000 }],
  ["Verac's set", GRAARDOR, [[3, 4755], [0, 4753], [4, 4757], [7, 4759]]],
  ["Eye of Ayak and Confliction gauntlets", GRAARDOR, [[3, 31113], [9, 31106]], { "eye-of-ayak-charges": 20000 }],
  ["Dragon crossbow, ruby bolts", GRAARDOR, [[3, 21902], [13, 21944, 5000]]],
  ["Dragon crossbow, diamond bolts", GRAARDOR, [[3, 21902], [13, 21946, 5000]]],
  ["Zaryte crossbow, onyx bolts", ZILYANA, [[3, 26374], [13, 21950, 5000]]],
  ["Zaryte crossbow, dragonstone bolts", ZILYANA, [[3, 26374], [13, 21948, 5000]]],
];

test("the average attack of each special weapon is what it really deals", (t) => {
  for (const [name, npcId, worn, metas] of WEAPONS) {
    const p = fighter(t);
    const npc = core.NPC.create(npcId, new core.Location(3234, 3295, 0));
    GearSwitch.wearing(p, { slots: gear(worn, metas) }, (method) => {
      const type = method.type();
      const maxHit = FightMaths.maxHit(p, npc, type);
      const chance = FightMaths.hitChance(p, npc, type);
      const request = { player: p, target: npc, maxHit, chance, factor: 1 };
      PM.emitCustomEvent("combat:expected-swing", request);
      const maths = (maxHit * chance * request.factor) / 2;
      const life = npc.getHitpoints();
      p.getCombat().setTarget(npc);
      let dealt = 0;
      for (let shot = 0; shot < SHOTS; shot++) {
        // Ruby bolts take a share of what is left: even steps through the monster's life.
        if (name.includes("ruby")) npc.setHitpoints(Math.max(1, Math.round(life * (1 - shot / SHOTS))));
        else npc.setHitpoints(life);
        for (const hit of method.hits(p, npc)) for (const part of hit.getHits()) dealt += part?.getDamage?.() ?? 0;
      }
      const real = dealt / SHOTS;
      if (process.env.SHOW) console.log(`OUT ${name}: maths ${maths.toFixed(2)}, real ${real.toFixed(2)}, factor ${request.factor.toFixed(2)}`);
      assert.ok(Math.abs(maths / real - 1) < 0.06, `${name}: ${maths.toFixed(2)} by the maths, ${real.toFixed(2)} for real`);
    });
  }
});
