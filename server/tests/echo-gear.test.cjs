// Run after `yarn build`: node --test tests/echo-gear.test.cjs
// Echo equipment as end-game gear (Idle World, custom; plugins/echogate/echogate/Gear.EchoGate.js): stats and
// prices, the Exchange's lock until the first drop, forged copies, and effects counted in fights away.
process.env.IDLE_WORLD = "1";
const assert = require("node:assert/strict");
const path = require("node:path");
const { before, after, test } = require("node:test");
require("../dist/Server").Server.installProductionPathResolver();
const { CachePipeline } = require("../dist/game/cache/CachePipeline");
const { PluginManager: PM } = require("../dist/plugins/PluginManager");
const { NpcDefinitionLoader } = require("../dist/game/definition/loader/impl/NpcDefinitionLoader");
const { Player } = require("../dist/game/entity/impl/player/Player");
const { PlayerSession } = require("../dist/net/PlayerSession");
const Gear = require("../plugins/echogate/echogate/Gear.EchoGate");
const Loot = require("../plugins/modes/echobosses/Loot.EchoBosses");
const Forge = require("../plugins/forge/forge/Items.Forge");
const SlayerAway = require("../plugins/idleworld/SlayerAway.IdleWorld");
const GE = require("../plugins/interface/GrandExchange.plugin");

const [GRAARDOR, SCYTHE, SHADOW, ZCB] = [2215, 22325, 27275, 26374];
const [BARRAGE, FANG, TECPATL, DRYGORE, DRYGORE_EMPTY, RECURVE, HELM, LITHIC] = [33251, 33249, 33243, 30374, 30373, 33245, 33247, 33255];
let core;
before(async () => {
  await CachePipeline.initialize(path.resolve(__dirname, ".."));
  PM.loadFromDirectory(path.resolve(__dirname, "../plugins"));
  core = PM.getCoreApi();
  PM.emitServerStartup({});
  // Real defence bonuses, which the game loads at startup (GameBuilder).
  new NpcDefinitionLoader().load();
  core.World.processCycle = 1000;
});
after(() => PM.emitServerShutdown({}));

let next = 9900;
function player(slots = {}) {
  const ch = { kind: "test", remoteAddress: "127.0.0.1", isOpen: () => true, send: () => true, close() {}, onData() {}, onError() {}, onClose() {} };
  const p = new Player(new PlayerSession(ch));
  p.setIndex(next++); p.setUsername(`echogear${next}`); p.setRegistered(true); p.setAttribute("bot-skip-persistence", true);
  p.setLocation(new core.Location(3233, 3295, 0));
  p.messages = [];
  p.sendMessage = (line) => p.messages.push(line);
  for (const skill of [core.Skill.ATTACK, core.Skill.STRENGTH, core.Skill.DEFENCE, core.Skill.RANGED, core.Skill.MAGIC, core.Skill.HITPOINTS, core.Skill.PRAYER]) {
    p.getSkillManager().setMaxLevel(skill, 99); p.getSkillManager().setCurrentLevel(skill, 99);
  }
  for (const [slot, [id, amount = 1, meta]] of Object.entries(slots)) {
    const item = new core.Item(id, amount);
    for (const [key, value] of Object.entries(meta ?? {})) item.setMetaValue(key, value);
    p.getEquipment().setItem(core.Equipment[slot], item);
  }
  p.setWeapon(p.getEquipment().get(core.Equipment.WEAPON_SLOT).getDefinition().getWeaponInterface());
  core.BonusManager.update(p);
  return p;
}
/** Damage a tick away, at the best of the weapon's styles. */
function strength(slots) {
  const p = player(slots);
  let best = 0;
  for (const style of Object.values(p.getWeapon().getFightType())) {
    p.setFightType(style);
    core.BonusManager.update(p);
    const method = core.CombatFactory.getMethod(p);
    if (method.poweredStaff) p.getCombat().setCastSpell(method.builtInSpell(p));
    const fight = SlayerAway._test.fightWith(p, GRAARDOR);
    if (fight.fightTicks) best = Math.max(best, fight.hitpoints / fight.fightTicks);
  }
  return best;
}
const bolts = { AMMUNITION_SLOT: [21944, 1000] };

test("every Echo item trades, at its price and with its own stats, and the client is told", () => {
  for (const item of Gear.GEAR.items) {
    const definition = core.ItemDefinition.forId(item.id);
    assert.equal(definition.isTradeable(), true, definition.getName());
    assert.equal(definition.getGrandExchangeValue(), item.price, definition.getName());
    assert.deepEqual([...definition.getBonuses()], item.bonuses, definition.getName());
    assert.ok(item.price >= 400e6 && item.price < 2_147_483_647);
  }
  assert.equal(core.ItemDefinition.forId(DRYGORE_EMPTY).isTradeable(), true, "an empty blowpipe is what drops");
});

test("the Exchange won't sell you one before it has dropped for you; selling is always fine", () => {
  const p = player();
  const offer = (itemId, sell = false) => {
    const event = { player: p, itemId, sell, quantity: 1, accepted: true };
    PM.emitCustomEvent("ge:offer-confirmed", event);
    return event.accepted;
  };
  assert.equal(offer(BARRAGE), false);
  assert.match(p.messages.at(-1), /can't buy this until .*King Black Dragon.* dropped it/i);
  assert.match(GE._test.offerExamine(p, BARRAGE, true), /can't buy/i);
  assert.doesNotMatch(GE._test.offerExamine(p, BARRAGE), /can't buy/i);
  assert.equal(offer(BARRAGE, true), true);
  assert.equal(offer(4151), true, "nothing else is locked");
  p.setAttribute("echo-boss:loot", { version: 1, kills: {}, received: { [`king-black-dragon:${BARRAGE}`]: true, [`kalphite-queen:${DRYGORE_EMPTY}`]: true } });
  assert.ok(Loot.stateOf(p));
  assert.equal(offer(BARRAGE), true);
  assert.equal(offer(DRYGORE), true, "the loaded blowpipe is the empty one's");
  assert.equal(offer(DRYGORE_EMPTY), true);
  assert.equal(offer(TECPATL), false, "each item has its own lock");
});

test("they out-damage the best of their kind", () => {
  const scythe = strength({ WEAPON_SLOT: [SCYTHE] });
  assert.ok(strength({ WEAPON_SLOT: [TECPATL] }) > scythe * 1.1, "tecpatl");
  assert.ok(strength({ WEAPON_SLOT: [FANG] }) > strength({ WEAPON_SLOT: [4151] }) * 1.2, "fang");
  const crossbow = strength({ WEAPON_SLOT: [ZCB], ...bolts });
  assert.ok(strength({ WEAPON_SLOT: [BARRAGE], ...bolts }) > crossbow * 1.2, "barrage");
  assert.ok(strength({ WEAPON_SLOT: [RECURVE], AMMUNITION_SLOT: [11212, 1000] }) > crossbow * 1.1, "recurve");
  const lithic = strength({ WEAPON_SLOT: [LITHIC, 1, { "lithic-sceptre-charges": 1000 }] });
  assert.ok(lithic > strength({ WEAPON_SLOT: [SHADOW, 1, { "tumekens-shadow-charges": 1000 }] }), "lithic");
});

test("V's helm and Nature's recurve take food off a fight away", () => {
  const recovery = (slots) => {
    const request = { player: player(slots), dealt: 1000, taken: 1, healed: 0 };
    PM.emitCustomEvent("combat:expected-recovery", request);
    return request;
  };
  assert.equal(recovery({ HEAD_SLOT: [HELM] }).taken, 0.9);
  assert.equal(recovery({ WEAPON_SLOT: [RECURVE] }).healed, 100);
  assert.deepEqual([recovery({}).taken, recovery({}).healed], [1, 0]);
});

test("a forged Echo item keeps its effect and is stronger", () => {
  for (const id of [BARRAGE, FANG, TECPATL, RECURVE, HELM, 33253, 30371, 30384]) assert.ok(Forge.tierOf(id), `${id} forges`);
  const forged = (id) => Forge.itemId(Forge.tierOf(id).item, 5);
  assert.ok(strength({ WEAPON_SLOT: [forged(FANG)] }) > strength({ WEAPON_SLOT: [FANG] }) * 1.1);
  const helm = { player: player({ HEAD_SLOT: [forged(HELM)] }), dealt: 0, taken: 1, healed: 0 };
  PM.emitCustomEvent("combat:expected-recovery", helm);
  assert.equal(helm.taken, 0.9);
});
