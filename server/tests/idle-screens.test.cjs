// Run after `yarn build`: node --test tests/idle-screens.test.cjs
// Every custom Idle World window (plugins/interface/designKit.js) on an upright phone, a phone on its
// side, a desktop browser and a large window: words fit their place and nothing lies over anything else.
process.env.IDLE_WORLD = "1";
const assert = require("node:assert/strict");
const path = require("node:path");
const { before, after, test } = require("node:test");
const { flawsOf, SIZES } = require("./helpers/kit-window.cjs");
require("../dist/Server").Server.installProductionPathResolver();
const { CachePipeline } = require("../dist/game/cache/CachePipeline");
const { PluginManager: PM } = require("../dist/plugins/PluginManager");
const { Player } = require("../dist/game/entity/impl/player/Player");
const { PlayerSession } = require("../dist/net/PlayerSession");
const Kit = require("../plugins/interface/designKit");

const GRAARDOR = 2215;
let core;
before(async () => {
  await CachePipeline.initialize(path.resolve(__dirname, ".."));
  PM.loadFromDirectory(path.resolve(__dirname, "../plugins"));
  core = PM.getCoreApi();
  PM.emitServerStartup({});
});
after(() => PM.emitServerShutdown({}));

let next = 9700;
function player(t, level) {
  const ch = { kind: "test", remoteAddress: "127.0.0.1", isOpen: () => true, send: () => true, close() {}, onData() {}, onError() {}, onClose() {} };
  const p = new Player(new PlayerSession(ch));
  p.setIndex(next++); p.setUsername(`screens${next}`); p.setRegistered(true); p.setAttribute("bot-skip-persistence", true);
  p.setLocation(new core.Location(3233, 3295, 0));
  for (const skill of core.Skill.values()) p.getSkillManager().setMaxLevel(skill, level).setCurrentLevel(skill, level, true);
  p.setRights?.(core.PlayerRights.DEVELOPER);
  p.sendMessage = () => {};
  t.after(() => p.setRegistered(false));
  return p;
}

const command = (words) => (p) => PM.emitCommand({ player: p, base: words.split(" ")[0], command: words, parts: words.split(" "), handled: false });
const event = (name) => (p) => PM.emitCustomEvent(name, { player: p });

/** The windows on the kit: how a player opens each. */
const WINDOWS = {
  "Hub menu": command("menu"),
  "Skilling teleports": event("skilling-teleports:open"),
  "Boss log": command("bosslog"),
  "Boss mastery": command("bosses"),
  Relics: command("relics"),
  Tasks: command("tasks"),
  "Rested bounty": command("bounty"),
  Armoury: command("armoury"),
  "Gear guide": command("gearguide"),
  Sacrifice: command("sacrifice"),
  Forge: command("forge"),
  "Forge, Enchant tab": (p) => {
    const Items = require("../plugins/forge/forge/Items.Forge");
    for (const [name, tier, kinds] of [["Harmonised nightmare staff", 5, ["tide", "ember"]], ["Abyssal whip", 3, []], ["Keris partisan of breaching", 4, ["frost"]]]) {
      const item = new core.Item(Items.itemId(Items.ITEMS.find((each) => each.name === name), tier), 1);
      if (kinds.length) item.setMetaValue("trade-goods:enchantments", kinds);
      if (kinds.length > 1) item.setMetaValue("trade-goods:slots", 2);
      p.getInventory().add(item);
    }
    for (const id of [56117, 56138, 56158]) p.getInventory().add(new core.Item(id, 2));
    p.setAttribute("forge:tab", 5);
    command("forge")(p);
  },
  "Farm manager": command("farm"),
  Trading: command("trade"),
  "Weekly bounties": command("bounties"),
  "Quest Broker": command("questbroker"),
  Companion: command("companion"),
  "Herb burner": (p) => { for (const id of [249, 199, 251, 255, 257, 2998, 259, 261, 263, 3000, 265, 2481, 267, 269]) p.getBank(0).add(new core.Item(id, 12_345), false); event("herb-burner:open")(p); },
  "Drop simulator": command(`simulate 1000 ${GRAARDOR}`),
  "Max hits": command("maxhits"),
  Bonuses: command("bonuses"),
  "Pet perks": command("petperks"),
  "Collection log rewards": command("clogrewards"),
};

const openWindow = (p) => Kit.windows.get(p.getInterfaceId());

/** Every view a player reaches from here by tabs and by the first cards of a tab (clicks that change the view). */
function check(p, name) {
  const flaws = new Set();
  let views = 0;
  const kit = openWindow(p);
  assert.ok(kit, `${name} opens a kit window (group ${p.getInterfaceId()})`);
  const look = (where) => {
    if (openWindow(p) !== kit) return false;
    views += 1;
    for (const [size, at] of Object.entries(SIZES)) for (const flaw of flawsOf(kit.sceneOf(p, at))) flaws.add(`${where} (${size}): ${flaw}`);
    return true;
  };
  const goes = (part) => kit.sceneOf(p).clicks && [...kit.sceneOf(p).clicks].filter(([component]) => kit.sceneOf(p).parts.get(component)?.kind === "go" && kit.sceneOf(p).parts.get(component)?.where === part).map(([component]) => component);
  look("first view");
  const tabs = goes("fixed");
  const start = { ...kit.stateOf(p).view };
  for (const tab of tabs.length ? tabs : [null]) {
    if (openWindow(p) !== kit) break;
    kit.show(p, { ...start });
    if (tab !== null) kit.click({ player: p, buttonId: kit.uid(tab), opId: 1 });
    if (tab !== null && !look(`tab ${tab - tabs[0] + 1}`)) break;
    const view = { ...kit.stateOf(p).view };
    for (const [index, card] of goes("view").slice(0, 4).entries()) {
      kit.show(p, { ...view });
      kit.click({ player: p, buttonId: kit.uid(card), opId: 1 });
      if (!look(`tab ${tab === null ? 1 : tab - tabs[0] + 1}, card ${index + 1}`)) return { flaws, views };
    }
  }
  return { flaws, views };
}

for (const [name, open] of Object.entries(WINDOWS)) {
  test(`${name}: everything fits at every size`, (t) => {
    for (const level of [1, 99]) {
      const p = player(t, level);
      open(p);
      const { flaws, views } = check(p, name);
      t.diagnostic(`level ${level}: ${views} views`);
      assert.deepEqual([...flaws].slice(0, 20), [], `${flaws.size} flaws`);
    }
  });
}

test("Forge, Enchant tab: the question before replacing fits, and answers", (t) => {
  const Enchantments = require("../plugins/tradegoods/tradegoods/Enchantments.TradeGoods");
  const p = player(t, 99);
  WINDOWS["Forge, Enchant tab"](p);
  const kit = openWindow(p);
  const staff = p.getInventory().getItems()[0];
  for (const said of [{ good: true, words: "Your Harmonised nightmare staff V now has the Tide enchantment." }, null]) {
    kit.show(p, { tab: 5, weapon: staff, asking: "frost", said });
    for (const [size, at] of Object.entries(SIZES)) assert.deepEqual([...flawsOf(kit.sceneOf(p, at))], [], size);
  }
  const { clicks, parts } = kit.sceneOf(p);
  const ember = [...clicks.keys()].filter((component) => parts.get(component)?.kind === "hit")[1];
  assert.deepEqual(Enchantments.listOf(staff), ["tide", "ember"]);
  kit.click({ player: p, buttonId: kit.uid(ember), opId: 1 });
  assert.deepEqual(Enchantments.listOf(staff), ["tide", "frost"], "the second button replaces Ember");
  assert.equal(p.getInventory().getAmount(56158), 1);
});

/** The windows with a client-side list or reel: their parts inside the window, none over another it isn't part of. */
test("Teleports, Commands, Grouping and the rolls: every part is inside the window, and lists clear the buttons", () => {
  assert.ok(Kit.panels.size >= 4);
  for (const [group, panel] of Kit.panels) {
    const layers = new Map(panel.definition().widgets.map((widget) => [widget.fileId ?? widget.uid & 0xffff, widget]));
    for (const [size, at] of Object.entries(SIZES)) {
      const placed = [...panel.placesOf(null, at)].filter(([, [x, , width, height]]) => x !== "" && width > 0 && height > 0);
      for (const [component, [x, y, width, height]] of placed) {
        assert.ok(x >= 0 && y >= 0 && x + width <= at.width && y + height <= at.height, `${group}:${component} leaves the window (${size}): ${[x, y, width, height]}`);
      }
      // Clickable parts, scrolled lists and words: never over each other, but a button and its own words.
      const solid = placed.filter(([component]) => layers.get(component)?.actions?.length);
      for (let i = 0; i < solid.length; i++) for (let j = i + 1; j < solid.length; j++) {
        const [[one, a], [two, b]] = [solid[i], solid[j]];
        const across = Math.min(a[0] + a[2], b[0] + b[2]) - Math.max(a[0], b[0]);
        const down = Math.min(a[1] + a[3], b[1] + b[3]) - Math.max(a[1], b[1]);
        const inside = (p, q) => p[0] >= q[0] - 1 && p[1] >= q[1] - 1 && p[0] + p[2] <= q[0] + q[2] + 1 && p[1] + p[3] <= q[1] + q[3] + 1;
        assert.ok(across <= 0 || down <= 0 || inside(a, b) || inside(b, a), `${group}: ${one} over ${two} (${size})`);
      }
    }
  }
});
