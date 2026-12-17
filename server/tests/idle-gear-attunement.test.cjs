// Run after `yarn build`: node --test tests/idle-gear-attunement.test.cjs
// Boss gear locks (Idle World, custom): a Boss log boss's gear can't be worn until you have killed
// that boss once yourself (plugins/bossmastery/mastery/GearLock.BossMastery.js, GearLocks.BossMastery.js).
process.env.IDLE_WORLD = "1";
const assert = require("node:assert/strict");
const path = require("node:path");
const { before, after, test } = require("node:test");
require("../dist/Server").Server.installProductionPathResolver();
const { CachePipeline } = require("../dist/game/cache/CachePipeline");
const { PluginManager: PM } = require("../dist/plugins/PluginManager");
const { Player } = require("../dist/game/entity/impl/player/Player");
const { PlayerSession } = require("../dist/net/PlayerSession");
const GearLock = require("../plugins/bossmastery/mastery/GearLock.BossMastery");
const GearLocks = require("../plugins/bossmastery/mastery/GearLocks.BossMastery");
const Trial = require("../plugins/idleworld/Trial.IdleWorld");
const Autopilot = require("../plugins/idleworld/Autopilot.IdleWorld");

const ITEM = {
  BANDOS_GODSWORD: 11804, BANDOS_CHESTPLATE: 11832, PRIMORDIAL_BOOTS: 13239, TWISTED_BOW: 20997, DHAROKS_HELM: 4716,
  DHAROKS_HELM_100: 4880, BERSERKER_RING: 6737, BERSERKER_RING_I: 11773, SEERS_RING: 6731, DRAGON_AXE: 6739,
  ABYSSAL_WHIP: 4151, DRAGON_ARROW: 11212, TOXIC_BLOWPIPE: 12926, TOXIC_BLOWPIPE_EMPTY: 12924, SHARK: 385, RUNE_SCIMITAR: 1333,
  ARMADYL_GODSWORD: 11802, ARMADYL_GODSWORD_OR: 20368,
};
const GRAARDOR = 2215;
const VORKATH = 8061;
let core;
before(async () => {
  await CachePipeline.initialize(path.resolve(__dirname, ".."));
  PM.loadFromDirectory(path.resolve(__dirname, "../plugins"));
  core = PM.getCoreApi();
  PM.emitServerStartup({});
});
after(() => PM.emitServerShutdown({}));

let next = 9300;
function player(t) {
  const ch = { kind: "test", remoteAddress: "127.0.0.1", isOpen: () => true, send: () => true, close() {}, onData() {}, onError() {}, onClose() {} };
  const p = new Player(new PlayerSession(ch));
  p.setIndex(next++); p.setUsername(`gearlock${next}`); p.setRegistered(true); p.setAttribute("bot-skip-persistence", true);
  p.setLocation(new core.Location(3233, 3295, 0));
  for (const skill of core.Skill.values()) p.getSkillManager().setMaxLevel(skill, 99).setCurrentLevel(skill, 99, true);
  const messages = [];
  p.sendMessage = (message) => messages.push(String(message));
  p.messages = messages;
  // A new character: nothing to migrate.
  p.setAttribute(GearLock.MIGRATED_ATTRIBUTE, true);
  t.after(() => p.setRegistered(false));
  return p;
}
function spy(t, name) {
  const heard = [];
  const emit = PM.emitCustomEvent;
  PM.emitCustomEvent = function (eventName, payload) {
    if (eventName === name) heard.push(payload);
    return emit.apply(this, arguments);
  };
  t.after(() => { PM.emitCustomEvent = emit; });
  return heard;
}
const locked = (p, itemId) => {
  const request = { player: p, itemId, locked: false, boss: null };
  PM.emitCustomEvent("gear-locks:is-locked", request);
  return request.locked ? request.boss : null;
};
const kill = (p, monster, extra = {}) => PM.emitCustomEvent("combat-achievements:kill", { player: p, monster, ...extra });
const inBank = (p, id) => (p.getBanks?.() ?? []).reduce((sum, tab) => sum + (tab?.getAmount?.(id) ?? 0), 0);
/** Equips through the real inventory Wear/Wield path; returns whether it was worn. */
function wear(p, itemId) {
  const inventory = p.getInventory();
  inventory.adds(itemId, 1);
  const slot = inventory.getSlotForItemId(itemId);
  core.EquipPacketListener.equip(p, itemId, slot, inventory.constructor.INTERFACE_ID);
  return p.getEquipment().getItems().some((item) => item?.getId?.() === itemId);
}

test("the lock list comes from the collection log pages, recipes and name variants", () => {
  const { missing } = GearLocks.data();
  assert.deepEqual(missing, [], "every made-from name in data/boss-gear.json is an item");
  const bosses = (id) => GearLocks.bossesOf(id).sort();
  assert.deepEqual(bosses(ITEM.BANDOS_CHESTPLATE), ["General Graardor"]);
  assert.deepEqual(bosses(ITEM.BANDOS_GODSWORD), ["General Graardor"], "a godsword follows its hilt's general");
  assert.deepEqual(bosses(ITEM.PRIMORDIAL_BOOTS), ["Cerberus"], "boots follow the crystal's boss");
  assert.deepEqual(bosses(ITEM.TOXIC_BLOWPIPE), ["Zulrah"]);
  assert.deepEqual(bosses(ITEM.TOXIC_BLOWPIPE_EMPTY), ["Zulrah"], "uncharged variant");
  assert.deepEqual(bosses(ITEM.DHAROKS_HELM_100), ["Barrows"], "degraded variant");
  assert.deepEqual(bosses(ITEM.BERSERKER_RING_I), ["DK: Rex"], "imbued variant");
  assert.deepEqual(bosses(ITEM.ARMADYL_GODSWORD_OR), ["Kree'arra"], "ornament variant");
  assert.deepEqual(bosses(ITEM.DRAGON_AXE), ["DK: Prime", "DK: Rex", "DK: Supreme"]);
  assert.deepEqual(bosses(ITEM.ABYSSAL_WHIP), [], "a Slayer drop isn't locked");
  assert.deepEqual(bosses(ITEM.DRAGON_ARROW), [], "ammunition isn't locked");
  assert.deepEqual(bosses(ITEM.RUNE_SCIMITAR), [], "ordinary gear isn't locked");
  // Forge tiers follow their base.
  const forged = [...GearLocks.allLocked().keys()].filter((id) => core.ItemAliases.baseOf(id) === ITEM.BANDOS_GODSWORD);
  assert.ok(forged.length > 0, "the forge's Bandos godsword tiers are listed");
  for (const id of forged) assert.deepEqual(GearLocks.bossesOf(id), ["General Graardor"]);
});

test("a normal boss: its gear won't go on until it's killed once, then the popup and chat say so", (t) => {
  const p = player(t);
  const sync = spy(t, "gear-locks:sync");
  const popups = spy(t, "notification:show");
  assert.equal(locked(p, ITEM.BANDOS_GODSWORD), "General Graardor");
  assert.equal(wear(p, ITEM.BANDOS_GODSWORD), false);
  assert.ok(p.messages.some((m) => /You need to defeat General Graardor once to wield this\. Boss log > Teleport\./.test(m)), p.messages.join("\n"));
  assert.equal(p.getInventory().getAmount(ITEM.BANDOS_GODSWORD), 1, "it stays in the inventory");
  // A real kill: Graardor dies to the player.
  PM.emitNpcDeath({ killer: p, npc: new core.NPC(GRAARDOR, new core.Location(2864, 5354, 2)), npcId: GRAARDOR, damagers: [] });
  assert.equal(GearLock.isBeaten(p, "General Graardor"), true);
  assert.equal(locked(p, ITEM.BANDOS_GODSWORD), null);
  assert.equal(locked(p, ITEM.BANDOS_CHESTPLATE), null);
  const popup = popups.find((event) => event.player === p && /gear unlocked/.test(event.title));
  assert.equal(popup?.title, "Bandos gear unlocked!");
  assert.match(popup.text, /Bandos chestplate/);
  assert.ok(popup.jingle, "with the jingle");
  assert.ok(p.messages.some((m) => /General Graardor defeated: you can now wear its gear \(.*Bandos godsword/.test(m)));
  const last = sync.filter((event) => event.player === p).at(-1);
  assert.ok(last && !last.locked.some((entry) => entry.itemId === ITEM.BANDOS_GODSWORD), "the client hears the new list");
  assert.ok(last.locked.some((entry) => entry.itemId === ITEM.PRIMORDIAL_BOOTS && entry.boss === "Cerberus"));
  assert.equal(wear(p, ITEM.BANDOS_GODSWORD), true);
  // The second kill says nothing more.
  const before = popups.length;
  kill(p, "General Graardor");
  assert.equal(popups.length, before);
});

test("a crafted item follows its material's boss: primordial boots need Cerberus", (t) => {
  const p = player(t);
  assert.equal(locked(p, ITEM.PRIMORDIAL_BOOTS), "Cerberus");
  assert.equal(wear(p, ITEM.PRIMORDIAL_BOOTS), false);
  kill(p, "Cerberus");
  assert.equal(wear(p, ITEM.PRIMORDIAL_BOOTS), true);
});

test("a raid: one completion unlocks its chest's gear; the Challenge Mode counts too", (t) => {
  const p = player(t);
  assert.equal(locked(p, ITEM.TWISTED_BOW), "Chambers of Xeric");
  kill(p, "CM: Chambers of Xeric");
  assert.equal(locked(p, ITEM.TWISTED_BOW), null);
});

test("Barrows: a full set of six counts, sets made away don't", (t) => {
  const p = player(t);
  PM.emitCustomEvent("barrows:count-chests", { player: p, amount: 3 });
  assert.equal(locked(p, ITEM.DHAROKS_HELM), "Barrows", "away sets don't unlock");
  // The hills' sixth brother of a set (Hills.Barrows.js) counts a chest the way a looted one does.
  require("../plugins/minigames/Barrows.plugin")._test.countChest(p, 1, false);
  assert.equal(locked(p, ITEM.DHAROKS_HELM), null);
  assert.equal(locked(p, ITEM.DHAROKS_HELM_100), null);
});

test("Dagannoth Kings: each king unlocks his own items", (t) => {
  const p = player(t);
  kill(p, "DK: Rex");
  assert.equal(locked(p, ITEM.BERSERKER_RING), null);
  assert.equal(locked(p, ITEM.DRAGON_AXE), null, "all three drop the axe");
  assert.equal(locked(p, ITEM.SEERS_RING), "Dagannoth Prime");
});

test("a Boss trial's winning kill doesn't unlock gear, whichever counts first; the next real kill does", (t) => {
  const p = player(t);
  // The kill counted while the attempt runs (the boss's death counted before the trial heard it).
  const npc = new core.NPC(VORKATH, new core.Location(2272, 4065, 0));
  Trial._test.begin(p, npc, "Vorkath");
  kill(p, "Vorkath");
  Trial._test.npcDied({ killer: p, npc });
  assert.equal(GearLock.isBeaten(p, "Vorkath"), false);
  // The other order: the trial won first, the kill counted after.
  const again = new core.NPC(VORKATH, new core.Location(2272, 4065, 0));
  Trial._test.begin(p, again, "Vorkath");
  Trial._test.npcDied({ killer: p, npc: again });
  kill(p, "Vorkath");
  assert.equal(GearLock.isBeaten(p, "Vorkath"), false);
  kill(p, "Vorkath");
  assert.equal(GearLock.isBeaten(p, "Vorkath"), true, "a normal kill after the trial");
});

test("kills made away don't unlock gear", (t) => {
  const p = player(t);
  kill(p, "Zulrah", { amount: 40, idle: true });
  assert.equal(locked(p, ITEM.TOXIC_BLOWPIPE), "Zulrah");
  const KillCredit = require("../plugins/idle/KillCredit.Idle");
  KillCredit.credit(p, { [GRAARDOR]: 20 });
  assert.equal(locked(p, ITEM.BANDOS_GODSWORD), "General Graardor");
});

test("existing saves: bosses with kills count as beaten; worn gear still locked goes to the bank", (t) => {
  const p = player(t);
  p.setAttribute(GearLock.MIGRATED_ATTRIBUTE, false);
  p.setAttribute("combat-achievements:kills", { "General Graardor": 12 });
  p.getEquipment().setItem(core.Equipment.WEAPON_SLOT, new core.Item(ITEM.BANDOS_GODSWORD, 1));
  p.getEquipment().setItem(core.Equipment.FEET_SLOT, new core.Item(ITEM.PRIMORDIAL_BOOTS, 1));
  const sync = spy(t, "gear-locks:sync");
  GearLock._test.login({ player: p });
  assert.equal(GearLock.isBeaten(p, "General Graardor"), true);
  assert.equal(p.getEquipment().getItems()[core.Equipment.WEAPON_SLOT].getId(), ITEM.BANDOS_GODSWORD, "unlocked gear stays on");
  assert.equal(p.getEquipment().getItems()[core.Equipment.FEET_SLOT].getId(), -1);
  assert.equal(inBank(p, ITEM.PRIMORDIAL_BOOTS), 1);
  assert.ok(p.messages.some((m) => /went to your bank: Primordial boots/.test(m)), p.messages.join("\n"));
  assert.equal(sync.filter((event) => event.player === p).length, 1, "the client hears the list at login");
});

test("the normal game is unchanged: nothing is locked", (t) => {
  const p = player(t);
  process.env.IDLE_WORLD = "0";
  try {
    assert.equal(GearLock.lockedBy(p, ITEM.BANDOS_GODSWORD), null);
    const event = { player: p, item: new core.Item(ITEM.BANDOS_GODSWORD, 1), slot: core.Equipment.WEAPON_SLOT, allow: null };
    GearLock._test.canEquip(event);
    assert.equal(event.allow, null);
  } finally {
    process.env.IDLE_WORLD = "1";
  }
});

test("the autopilot's setup leaves locked gear out with a word, and its bank trips skip it", (t) => {
  const p = player(t);
  const said = [];
  p.sendMessage = (m) => said.push(String(m));
  const inventory = p.getInventory();
  inventory.adds(ITEM.SHARK, 5);
  inventory.adds(ITEM.TOXIC_BLOWPIPE, 1);
  const held = Autopilot._test.saveSetup(p);
  assert.equal(held.has(ITEM.TOXIC_BLOWPIPE), false);
  assert.equal(held.get(ITEM.SHARK), 5);
  assert.ok(said.some((m) => /Left out of the setup until you defeat its boss: Toxic blowpipe \(Zulrah\)/.test(m)), said.join("\n"));
  // An older setup with the blowpipe in it: the trip restocks the sharks and leaves the blowpipe banked.
  inventory.delete(ITEM.TOXIC_BLOWPIPE, 1);
  inventory.delete(ITEM.SHARK, 5);
  p.getBank(core.Bank.getTabForItem(p, ITEM.SHARK)).add(new core.Item(ITEM.SHARK, 20), true);
  p.getBank(core.Bank.getTabForItem(p, ITEM.TOXIC_BLOWPIPE)).add(new core.Item(ITEM.TOXIC_BLOWPIPE, 1), true);
  Autopilot._test.bank(p, { setup: new Map([[ITEM.SHARK, 5], [ITEM.TOXIC_BLOWPIPE, 1]]) });
  assert.equal(inventory.getAmount(ITEM.SHARK), 5);
  assert.equal(inventory.getAmount(ITEM.TOXIC_BLOWPIPE), 0);
  assert.ok(said.some((m) => /leaves in the bank the setup's boss gear you haven't unlocked: Toxic blowpipe/.test(m)));
});

// ---------------------------------------------------------------- the Boss log and the Grand Exchange

test("the Boss log's details list the gear a boss unlocks: padlocked before the first kill, ticked after", (t) => {
  const p = player(t);
  const BossLog = require("../plugins/bossmastery/mastery/BossLog.BossMastery");
  const { layoutView, gearPart, gearOf, uniqueMark, C, uid } = BossLog._test;
  const Loot = require("../plugins/bossmastery/mastery/Loot.BossMastery");
  const lootApi = { core, emitCustomEvent: (name, payload) => PM.emitCustomEvent(name, payload) };
  const sender = p.getPacketSender();
  const strings = new Map();
  const hiddenState = new Map();
  const sendString = sender.sendString.bind(sender);
  sender.sendString = (value, target) => { strings.set(target, String(value)); return sendString(value, target); };
  const display = sender.sendInterfaceDisplayState.bind(sender);
  sender.sendInterfaceDisplayState = (target, hidden) => { hiddenState.set(target, hidden); return display(target, hidden); };
  const viewOf = (name, view) => {
    const boss = BossLog.BOSSES.find((entry) => entry.name === name);
    const entries = layoutView(p, view, { panel: BossLog.panelOf(p, boss), loot: Loot.lootOf(lootApi, boss.name, BossLog.npcOf(boss.name)), gear: gearOf(p, boss.name) });
    const box = (component) => entries.find((entry) => entry.startsWith(`${component},`))?.split(",").slice(1).map(Number);
    return { box, height: Number(strings.get(uid(C.CONTENT_HEIGHT))) };
  };
  const phone = BossLog.layoutFor(512, 524).view;
  const graardor = viewOf("General Graardor", phone);
  assert.equal(hiddenState.get(uid(C.GEAR_HEAD)), false, "the Unlocks gear block shows");
  assert.match(strings.get(uid(C.GEAR_STATUS)), /Locked until your first kill \(and the marked uniques\)/);
  // The godsword (made from the hilt) as its own icon, padlocked; the armour marked among the uniques.
  assert.equal(hiddenState.get(uid(gearPart(0, "BOX"))), false);
  assert.equal(hiddenState.get(uid(gearPart(0, "LOCK"))), false, "a padlock");
  assert.equal(hiddenState.get(uid(gearPart(0, "TICK"))), true);
  assert.equal(hiddenState.get(uid(gearPart(1, "BOX"))), true, "only the godsword isn't a unique");
  const uniques = Loot.lootOf(lootApi, "General Graardor", BossLog.npcOf("General Graardor")).uniques.map((drop) => drop.itemId);
  const chest = uniques.indexOf(ITEM.BANDOS_CHESTPLATE);
  assert.ok(chest >= 0);
  assert.equal(hiddenState.get(uid(uniqueMark(chest, false))), false, "the chestplate unique is padlocked");
  const cell = graardor.box(gearPart(0, "BOX"));
  assert.ok(cell && cell[0] + cell[2] <= phone.width, "inside the view");
  kill(p, "General Graardor");
  viewOf("General Graardor", phone);
  assert.match(strings.get(uid(C.GEAR_STATUS)), /Gear unlocked/);
  assert.equal(hiddenState.get(uid(gearPart(0, "LOCK"))), true);
  assert.equal(hiddenState.get(uid(gearPart(0, "TICK"))), false, "ticked");
  assert.equal(hiddenState.get(uid(uniqueMark(chest, false))), true);
  assert.equal(hiddenState.get(uid(uniqueMark(chest, true))), false, "the unique ticked");
  // A boss with no gear (Scurrius): no block.
  viewOf("Scurrius", phone);
  assert.equal(hiddenState.get(uid(C.GEAR_HEAD)), true);
  // On a phone upright every boss's details still fit without scrolling, as before.
  const over = BossLog.BOSSES.map((boss) => [boss.name, viewOf(boss.name, phone).height]).filter(([, height]) => height > phone.height);
  assert.deepEqual(over, [], `fits ${phone.height}`);
  // Every boss's cells stay inside the view, on a phone upright and on a desktop.
  for (const view of [phone, BossLog.layoutFor(800, 560).view, BossLog.layoutFor().view]) {
    for (const boss of BossLog.BOSSES) {
      const { box } = viewOf(boss.name, view);
      for (let slot = 0; slot < 24; slot++) {
        const at = box(gearPart(slot, "BOX"));
        if (at) assert.ok(at[0] >= 0 && at[0] + at[2] <= view.width, `${boss.name} gear ${slot} in a ${view.width} view`);
      }
    }
  }
});

test("the Grand Exchange still buys locked gear, and its offer screen says what unlocks it", (t) => {
  const p = player(t);
  const GE = require("../plugins/interface/GrandExchange.plugin");
  const examine = GE._test?.offerExamine;
  assert.ok(examine, "offerExamine is exposed for tests");
  assert.match(examine(p, 22111), /^<col=ff5c5c>Locked until you defeat Vorkath\.<\/col> /);
  assert.doesNotMatch(examine(p, ITEM.RUNE_SCIMITAR), /Locked/);
});

test("the Armoury lists every boss's gear, locked or unlocked, with Teleport and Items", (t) => {
  const p = player(t);
  const Window = require("../plugins/gearunlocks/unlocks/Window.GearUnlocks");
  const { width } = require("../plugins/interface/textFit");
  const bosses = Window.bossRows(p);
  assert.equal(bosses.length, GearLocks.bossesWithGear().length);
  assert.ok(bosses.length >= 40, `${bosses.length} bosses with gear`);
  assert.match(Window.header(p), new RegExp(`^Unlocked 0 / ${bosses.length} bosses' gear$`));
  const graardor = bosses.find((row) => row.name === "General Graardor");
  assert.ok(graardor.locked && !graardor.owned);
  assert.match(graardor.status, /Locked until your first kill/);
  assert.match(graardor.about, /Bandos/);
  assert.deepEqual(graardor.buttons.map((button) => button?.label ?? null), ["Teleport", "Items"]);
  for (const row of bosses) {
    assert.ok(width(row.about) <= Window.TEXT_WIDTH, `${row.name}: "${row.about}"`);
    assert.ok(width(row.name, 495) <= Window.TEXT_WIDTH, row.name);
  }
  // Each Dagannoth King has his own row.
  assert.ok(["Dagannoth Rex", "Dagannoth Prime", "Dagannoth Supreme"].every((name) => bosses.some((row) => row.name === name)));
  // Items: that boss's gear a row each, padlocked; the godsword among them.
  const items = Window.itemRows(p, "General Graardor");
  const godsword = items.find((row) => row.itemId === ITEM.BANDOS_GODSWORD);
  assert.ok(godsword?.locked);
  assert.match(godsword.about, /Locked until you defeat General Graardor once/);
  assert.deepEqual(godsword.buttons.map((button) => button?.label ?? null), ["Teleport", null]);
  // Teleport is the Boss log's (no teleport window in the test, so it reports none found).
  const asked = spy(t, "boss-log:teleport");
  graardor.buttons[0].act(p);
  assert.equal(asked[0]?.boss, "General Graardor");
  // After the kill: unlocked, ticked, counted at the top.
  kill(p, "General Graardor");
  const after = Window.bossRows(p).find((row) => row.name === "General Graardor");
  assert.ok(after.owned && !after.locked);
  assert.match(after.status, /Unlocked/);
  assert.match(Window.header(p), /^Unlocked 1 \//);
  assert.ok(Window.itemRows(p, "General Graardor").every((row) => !row.locked));
  // Items and Back keep your place in the list.
  const st = Window._test.stateOf(p);
  st.tab = 0; st.page = 2;
  p.setInterfaceId(Window.GROUP_ID);
  Window._test.showBoss(p, "Vorkath");
  assert.equal(st.boss, "Vorkath");
  assert.equal(st.page, 0);
  Window._test.clickBack({ player: p });
  assert.equal(st.boss, null);
  // The old content stays, as its own tabs; the header fits right of them.
  assert.deepEqual(Window.TABS, ["Boss gear", "Minigame gear", "Outfits"]);
  for (const label of Window.TABS) assert.ok(width(label, 495) <= Window.TAB_WIDTH - 8, label);
  assert.ok(width(`Unlocked ${bosses.length} / ${bosses.length} bosses' gear`, 495) <= Window.HEADER_WIDTH);
  assert.ok(Window.combatRows(p).length > 0 && Window.skillingRows(p).length > 0);
  const hub = require("../plugins/hubmenu/data/hub-menu.json").panels.find((panel) => panel.event === "gear-unlocks:open");
  assert.equal(hub.name, "Armoury");
});
