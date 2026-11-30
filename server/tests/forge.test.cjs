// Run after `yarn build`: node --test tests/forge.test.cjs
// The forge (custom): no prestige needed; a tier costs coins and boss tokens, and from tier III
// boss cores; forging swaps the inventory item for the next tier, whose bonuses are raised. Real engine.
const assert = require("node:assert/strict");
const path = require("node:path");
const { before, after, test } = require("node:test");
require("../dist/Server").Server.installProductionPathResolver();
const { CachePipeline } = require("../dist/game/cache/CachePipeline");
const { PluginManager: PM } = require("../dist/plugins/PluginManager");
const { Player } = require("../dist/game/entity/impl/player/Player");
const { PlayerSession } = require("../dist/net/PlayerSession");
const Items = require("../plugins/forge/forge/Items.Forge");
const Upgrade = require("../plugins/forge/forge/Upgrade.Forge");

const WHIP = 4151;
const COINS = 995;
const BOSS_TOKEN = 50014;
const CORE_I = 52000;
let core;
before(async () => {
  await CachePipeline.initialize(path.resolve(__dirname, ".."));
  PM.loadFromDirectory(path.resolve(__dirname, "../plugins"));
  core = PM.getCoreApi();
  PM.emitServerStartup({});
});
after(() => PM.emitServerShutdown({}));

let next = 9400;
function player(t, attackPrestige) {
  const ch = { kind: "test", remoteAddress: "127.0.0.1", isOpen: () => true, send: () => true, close() {}, onData() {}, onError() {}, onClose() {} };
  const p = new Player(new PlayerSession(ch));
  p.setIndex(next++); p.setUsername("fg" + p.getIndex()); p.setRegistered(true); p.setAttribute("bot-skip-persistence", true);
  p.setLocation(new core.Location(3091, 3497, 0));
  p.setAttribute("prestige:ranks", { Attack: attackPrestige });
  t.after(() => p.setRegistered(false));
  return p;
}
const whip = () => Items.ITEMS.find((item) => item.id === WHIP);
const balance = (p) => Number(p.getAttribute("rewards:boss-tokens")) || 0;
// Boss tokens are a balance now (plugins/rewards), not an item.
const give = (p, id, amount) => (id === BOSS_TOKEN ? p.setAttribute("rewards:boss-tokens", balance(p) + amount) : p.getInventory().add(new core.Item(id, amount)));

test("a forged whip's bonuses rise by its tier's share", () => {
  const item = whip();
  assert.equal(Items.bonusesAt(item, 0)[1], 82);
  assert.equal(Items.bonusesAt(item, 1)[1], 92);
  assert.equal(Items.bonusesAt(item, 5)[1], 131);
  assert.equal(Items.bonusesAt(item, 5)[10], 131);
  assert.equal(Items.bonusesAt(item, 5)[13], 10);
  assert.equal(core.ItemDefinition.forId(Items.itemId(item, 3)).getName(), "Abyssal whip III");
});

test("tier I: prestige 1, coins and boss tokens; the whip becomes Abyssal whip I", (t) => {
  const p = player(t, 1);
  give(p, WHIP, 1); give(p, COINS, 2_000_000); give(p, BOSS_TOKEN, 5_000);
  assert.equal(Upgrade.refusal(p, whip()), null);
  Upgrade.forge(p, whip());
  assert.equal(p.getInventory().getAmount(Items.itemId(whip(), 1)), 1);
  assert.equal(p.getInventory().getAmount(WHIP), 0);
  assert.equal(p.getInventory().getAmount(COINS), 0);
  assert.equal(balance(p), 0);
});

test("no prestige is needed: tier II forges with prestige 0, for its costs", (t) => {
  const p = player(t, 0);
  give(p, Items.itemId(whip(), 1), 1); give(p, COINS, 5_000_000); give(p, BOSS_TOKEN, 10_000);
  assert.equal(Upgrade.refusal(p, whip()), null);
});

test("the forge has the endgame gear and a Tools tab; a forged tool of a skill is found", (t) => {
  const names = Items.ITEMS.map((item) => item.name);
  for (const name of ["Twisted bow", "Torva platebody", "Masori body", "Elysian spirit shield", "Ultor ring", "Dragon pickaxe"]) assert.ok(names.includes(name), name);
  assert.ok(Items.DATA.tabs.includes("Tools"));
  const p = player(t, 0);
  const pickaxe = Items.ITEMS.find((item) => item.name === "Dragon pickaxe");
  give(p, Items.itemId(pickaxe, 3), 1);
  const Tools = require("../plugins/forge/forge/Tools.Forge");
  assert.equal(Tools.toolTier(p, core.Skill.MINING), 3);
  assert.equal(Tools.toolTier(p, core.Skill.WOODCUTTING), 0);
  // Mining keys pickaxes by id: the forged one answers as its dragon pickaxe, under its own id.
  const request = { player: p, pickaxes: [{ id: 11920, requiredLevel: 61, rank: 7 }], pickaxe: null };
  PM.emitCustomEvent("mining:tool", request);
  assert.equal(request.pickaxe?.id, Items.itemId(pickaxe, 3));
  assert.equal(request.pickaxe?.requiredLevel, 61);
});

test("tier III needs five tier I boss cores and takes them", (t) => {
  const p = player(t, 3);
  give(p, Items.itemId(whip(), 2), 1); give(p, COINS, 10_000_000); give(p, BOSS_TOKEN, 20_000); give(p, CORE_I, 4);
  assert.match(Upgrade.refusal(p, whip()), /needs 5 x Boss core \(I\)/);
  give(p, CORE_I, 2);
  assert.equal(Upgrade.refusal(p, whip()), null);
  Upgrade.forge(p, whip());
  assert.equal(p.getInventory().getAmount(Items.itemId(whip(), 3)), 1);
  assert.equal(p.getInventory().getAmount(CORE_I), 1);
});

test("the Imbue tab imbues for PvM tokens, or free with an Imbue scroll", (t) => {
  const Imbue = require("../plugins/forge/forge/Imbue.Forge");
  const ring = Imbue.FAMILIES.find((family) => family.name === "Berserker ring");
  const helmet = Imbue.FAMILIES.find((family) => family.name === "Slayer helmet");
  const p = player(t, 0);
  assert.match(Imbue.refusal(p, ring), /Carry a Berserker ring/);
  p.getInventory().add(new core.Item(6737, 1));
  p.setAttribute("rewards:pvm-tokens", 44_000);
  assert.match(Imbue.refusal(p, ring), /costs 45,000 PvM tokens/);
  p.setAttribute("rewards:pvm-tokens", 50_000);
  assert.match(Imbue.imbue(p, ring), /imbues your Berserker ring/);
  assert.equal(p.getInventory().getAmount(11773), 1, "Berserker ring (i)");
  assert.equal(p.getInventory().getAmount(6737), 0);
  assert.equal(Number(p.getAttribute("rewards:pvm-tokens")), 5_000);
  // A recoloured slayer helmet imbues to its own (i), paid with the scroll; tokens untouched.
  p.getInventory().add(new core.Item(21264, 1));
  p.getInventory().add(new core.Item(Imbue.IMBUE_SCROLL, 1));
  assert.match(Imbue.imbue(p, helmet), /an Imbue scroll/);
  assert.equal(p.getInventory().getAmount(21266), 1, "Purple slayer helmet (i)");
  assert.equal(p.getInventory().getAmount(Imbue.IMBUE_SCROLL), 0);
  assert.equal(Number(p.getAttribute("rewards:pvm-tokens")), 5_000);
  assert.equal(Imbue.ownsImbued(p, helmet), true);
});
