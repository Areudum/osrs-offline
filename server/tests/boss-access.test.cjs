// node --test tests/boss-access.test.cjs
// No boss prerequisites (a solo player's server choice): the gates bosses keep on live - Slayer
// tasks and levels, quests, keys - are gone, so a teleport to a boss is enough to fight it.
const assert = require("node:assert/strict");
const { test } = require("node:test");

function fakePlayer({ slayer = 1, attributes = {} } = {}) {
  const store = new Map(Object.entries(attributes));
  return {
    isPlayer: () => true,
    getSkillManager: () => ({ getCurrentLevel: () => slayer, getMaxLevel: () => slayer }),
    getAttribute: (key) => store.get(key),
    setAttribute: (key, value) => store.set(key, value),
    getPacketSender: () => ({ sendVarbit: () => {} }),
  };
}

test("a quest-gated boss is open unless the player is part-way through the quest", () => {
  const QuestRuntime = require("../plugins/quests/QuestRuntime");
  const api = new Proxy({ core: {} }, { get: (target, key) => (key in target ? target[key] : () => {}) });
  QuestRuntime.registerQuest(api, { key: "boss_access_test_quest", name: "Boss Access Test Quest", completionValue: 10 });
  const ask = (stage) => {
    const request = { player: fakePlayer({ attributes: { "quest.boss_access_test_quest.stage": stage } }), key: "boss_access_test_quest", unlocked: true };
    QuestRuntime.answerBossUnlocked(request);
    return request.unlocked;
  };
  assert.equal(ask(0), true, "never started");
  assert.equal(ask(4), false, "part-way: the quest's own scenes keep the door");
  assert.equal(ask(10), true, "complete");
  const unknown = { player: fakePlayer(), key: "no_such_quest", unlocked: true };
  QuestRuntime.answerBossUnlocked(unknown);
  assert.equal(unknown.unlocked, true, "a quest the server does not have never locks a boss");
});

test("a boss's Slayer level is not asked; an ordinary Slayer monster's still is", () => {
  const Slayer = require("../plugins/skills/slayer/Combat.Slayer");
  const BOSS_PARAM = 1361;
  Slayer.init({ core: {
    Skill: { SLAYER: 18 },
    CacheDefinitions: { getNpc: (id) => ({ params: new Map(id === 494 ? [[BOSS_PARAM, 1]] : []) }) },
  } });
  const npc = (id, name, level) => ({ isNpc: () => true, getId: () => id, getCurrentDefinition: () => ({ getSlayerLevel: () => level, getName: () => name }) });
  const attack = (target) => {
    const event = { attacker: fakePlayer({ slayer: 1 }), target, allow: null };
    Slayer.canAttack(event);
    return event.allow;
  };
  assert.equal(attack(npc(494, "Kraken", 87)), null, "the Kraken (cache boss) at 1 Slayer");
  assert.equal(attack(npc(13668, "Araxxor", 92)), null, "Araxxor (a boss the cache leaves unmarked)");
  assert.equal(attack(npc(415, "Abyssal demon", 85)), false, "an abyssal demon still needs 85");
});

test("the Abyssal Sire, Cerberus and the Alchemical Hydra need no Slayer task", () => {
  const Sire = require("../plugins/bosses/abyssalsire/Lair.AbyssalSire");
  const Cerberus = require("../plugins/bosses/cerberus/Common.Cerberus");
  const Hydra = require("../plugins/bosses/alchemicalhydra/Common.AlchemicalHydra");
  assert.equal(Sire.mayWake(fakePlayer(), {}), true);
  assert.equal(Cerberus.mayFight(fakePlayer(), {}), true);
  assert.equal(Hydra.mayFight(fakePlayer(), {}), true);
});

test("the Kraken and its tentacles need no task; cave krakens still do", () => {
  const Shared = require("../plugins/bosses/kraken/Shared.Kraken");
  const ids = { WHIRLPOOL: 493, CAVE_KRAKEN: 492, WHIRLPOOL_2: 496, KRAKEN: 494, WHIRLPOOL_3: 5534, ENORMOUS_TENTACLE: 5535 };
  Shared.bind({ core: { NpcIdentifiers: ids }, emitCustomEvent: (name, request) => { if (name === "slayer:on-task") request.onTask = false; } });
  const npc = (id) => ({ getId: () => id, getLocation: () => null });
  for (const id of [ids.KRAKEN, ids.ENORMOUS_TENTACLE, ids.WHIRLPOOL_2, ids.WHIRLPOOL_3]) assert.equal(Shared.mayAttack(fakePlayer(), npc(id)), true, `npc ${id}`);
  assert.equal(Shared.mayAttack(fakePlayer(), npc(ids.CAVE_KRAKEN)), false);
});

test("Zulrah's boat takes anyone: no sacrifice stage, no Regicide", () => {
  const Access = require("../plugins/bosses/zulrah/Access.Zulrah");
  assert.equal(Access.stageOf(fakePlayer()), Access.STAGE.SACRIFICED);
  assert.equal(Access.refuseBoarding(fakePlayer()), false);
});

test("the Wilderness boss lairs need no diary or task unless the world asks for it", () => {
  const plugin = require("../plugins/bosses/WildernessBosses.plugin");
  assert.equal(plugin.config["WildernessBosses:requireDiary"].default, false);
});
