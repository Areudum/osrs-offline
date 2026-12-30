/**
 * Mystery boxes (custom, not OSRS): five rarities of the OSRS mystery box (common, uncommon, rare,
 * epic, legendary; data/mystery-boxes.json). Like a clue casket, "Open" gives a bundle: a few rolls
 * of the box's supplies (potions, food, runes, bars, bones, seeds) and one main roll, a band (Gear,
 * Rare, Very rare, Ultra rare) and an item in it. The roll window (interface/rollWindow.js) spins a
 * reel of the box's items that stops on the main reward, then shows the whole bundle. Monsters drop
 * boxes (1 in a band's chance per kill; better boxes from stronger monsters and bosses) and
 * achievements pay them. The boxes trade on the Grand Exchange at their expected value.
 *
 * Hooks for content (the achievement shop's perks):
 * - "mystery-box:chance" { player, npc, chance }: lower `chance` (1 in chance per kill) to drop more.
 * - "mystery-box:rolls" { player, box, rolls }: raise `rolls` for more main rolls (Lucky Box).
 * Emits "mystery-box:opened" { player, box, rewards: [{ itemId, amount, value, band }] }.
 */
const DATA = require("./data/mystery-boxes.json");
const Values = require("../economy/Values");
const REWARDS = require("../rewards/data/rewards.json");
const RollWindow = require("../interface/rollWindow");
const Caps = require("../bonuses/Caps.Bonuses");
const IdleWorld = require("../idleworld/IdleWorld");
/** The Idle World's own box drops (plugins/idleworld `mysteryBoxes`), or {}. */
const own = () => IdleWorld.setting("mysteryBoxes", {});
/** What a boss of mastery `tier` (0: none) drops boxes from. */
const bossBand = (tier) => own().bosses?.[Math.max(1, tier) - 1] ?? DATA.drops.boss;

const REEL_LENGTH = 48;
const REEL_STOP = 41;
/** How often each band shows on the reel (not the odds): the rare bands a little more, for show. */
const REEL_BAND_SHOW = { Gear: 55, Rare: 28, "Very rare": 12, "Ultra rare": 5 };
const Rarity = require("../interface/rarity");
const BAND_COLOR = { Gear: "e6d6b0", Rare: Rarity.BY_KEY.rare.colour, "Very rare": Rarity.BY_KEY.epic.colour, "Ultra rare": Rarity.BY_KEY.legendary.colour };
const BOX_BY_ITEM = new Map(DATA.boxes.map((box) => [box.itemId, box]));
const BOX_BY_KEY = new Map(DATA.boxes.map((box) => [box.key, box]));
const fmt = (n) => Math.floor(n).toLocaleString("en-US");

let api;
let core;

const sum = (rows) => rows.reduce((total, row) => total + row.weight, 0);

/** One row of a weighted table: { itemId, amount }. `random` is Math.random or a test's. */
function pick(rows, random = Math.random) {
  let roll = random() * sum(rows);
  for (const row of rows) {
    if ((roll -= row.weight) < 0) return { itemId: row.id, amount: row.min + Math.floor(random() * (row.max - row.min + 1)) };
  }
  const last = rows.at(-1);
  return { itemId: last.id, amount: last.min };
}

/** The main roll's band by its chance. */
function pickBand(box, random = Math.random) {
  let roll = random() * box.bands.reduce((total, band) => total + band.chance, 0);
  for (const band of box.bands) if ((roll -= band.chance) < 0) return band;
  return box.bands[0];
}

/** One main roll: { itemId, amount, band }. */
function rollMain(box, random = Math.random) {
  const band = pickBand(box, random);
  return { ...pick(band.loot, random), band: band.name };
}

/** The supply bundle: `supplyRolls` rolls of the supplies. */
function rollSupplies(box, random = Math.random) {
  return Array.from({ length: box.supplyRolls ?? 1 }, () => ({ ...pick(box.supplies, random), band: "Supplies" }));
}

/** The box's expected value at today's guide prices: its supplies and its main roll. */
function expectedValue(box) {
  const supplyTotal = sum(box.supplies);
  const supplies = box.supplies.reduce((total, row) => total + (row.weight / supplyTotal) * Values.valueOf(row.id, (row.min + row.max) / 2), 0) * (box.supplyRolls ?? 1);
  const chances = box.bands.reduce((total, band) => total + band.chance, 0);
  const main = box.bands.reduce((total, band) => {
    const weights = sum(band.loot);
    return total + (band.chance / chances) * band.loot.reduce((t, row) => t + (row.weight / weights) * Values.valueOf(row.id, row.max), 0);
  }, 0);
  return supplies + main;
}

/** Every main item's overall chance (band chance x its share of the band). */
function mainOdds(box) {
  const chances = box.bands.reduce((total, band) => total + band.chance, 0);
  return box.bands.flatMap((band) => {
    const weights = sum(band.loot);
    return band.loot.map((row) => ({ id: row.id, band: band.name, chance: (band.chance / chances) * (row.weight / weights), value: Values.valueOf(row.id, row.max) }));
  });
}

/** The box's most valuable main rewards with their overall odds, best first. */
function topRewards(box, count = 8) {
  return mainOdds(box).sort((a, b) => b.value - a.value).slice(0, count)
    .map((row) => ({ id: row.id, value: row.value, odds: Math.max(1, Math.round(1 / row.chance)) }));
}

/** A reel of the box's main items ending (at REEL_STOP) on the reward; a big near miss now and then. */
function buildReel(box, reward, random = Math.random) {
  const bands = box.bands.filter((band) => band.loot.length);
  const showWeights = bands.map((band) => ({ band, weight: REEL_BAND_SHOW[band.name] ?? 10 }));
  const sample = () => {
    let roll = random() * sum(showWeights);
    const band = (showWeights.find((entry) => (roll -= entry.weight) < 0) ?? showWeights[0]).band;
    return { ...pick(band.loot, random) };
  };
  const reel = Array.from({ length: REEL_LENGTH }, sample);
  reel[REEL_STOP] = { itemId: reward.itemId, amount: reward.amount };
  if (random() < 0.45) {
    const top = bands.slice(-2).flatMap((band) => band.loot);
    if (top.length) reel[REEL_STOP + (random() < 0.5 ? -1 : 1)] = { ...pick(top, random) };
  }
  return reel.map((item) => ({ ...item, value: Values.valueOf(item.itemId, item.amount) }));
}

/** Gives an item: noted when it's many of a non-stackable, to the inventory or else the bank. */
function give(player, itemId, amount) {
  const definition = core.ItemDefinition.forId(itemId);
  const noted = amount > 1 && !definition?.isStackable?.() && definition?.getNoteId?.() > 0 ? definition.getNoteId() : itemId;
  const item = new core.Item(noted, amount);
  const inventory = player.getInventory();
  if ((inventory.getAddableAmount?.(item) ?? 0) >= amount) inventory.adds(noted, amount);
  else player.getBank(core.Bank.getTabForItem(player, noted)).add(item, true);
}

const itemName = (id) => core.ItemDefinition.forId(id)?.getName?.() ?? `item ${id}`;
const countName = (reward) => `${reward.amount > 1 ? `${fmt(reward.amount)} x ` : ""}${itemName(reward.itemId)}`;

/**
 * Opens one box from the inventory: rolls the bundle and gives it. Returns { main, extras } or null.
 * With { defer: true } nothing is given yet: the result's deliver(player) gives it (the roll window
 * calls it when the reel stops, so the inventory does not show the prize before the reveal).
 */
function openBox(player, box, { defer = false } = {}) {
  const inventory = player.getInventory();
  if (inventory.getAmount(box.itemId) < 1) return null;
  inventory.delete(box.itemId, 1);
  const request = { player, box: box.key, rolls: 1 };
  api.emitCustomEvent("mystery-box:rolls", request);
  const rolls = Math.max(1, Math.min(3, Math.floor(request.rolls) || 1));
  const mains = Array.from({ length: rolls }, () => rollMain(box));
  const supplies = rollSupplies(box);
  const rewards = [...mains, ...supplies].map((reward) => ({ ...reward, value: Values.valueOf(reward.itemId, reward.amount) }));
  const deliver = (who) => {
    for (const reward of rewards) give(who, reward.itemId, reward.amount);
    api.emitCustomEvent("mystery-box:opened", { player: who, box: box.key, rewards });
  };
  if (!defer) deliver(player);
  return { main: rewards[0], extras: rewards.slice(1), deliver: defer ? deliver : undefined };
}

function announce(player, box, opened) {
  const { main, extras } = opened;
  const color = BAND_COLOR[main.band] ?? "e6d6b0";
  player.sendMessage(`<col=${box.color}>${box.name} mystery box:</col> <col=${color}>${countName(main)}</col> (${RollWindow.short(main.value)})`
    + (main.band !== "Gear" ? ` <col=${color}>[${main.band}]</col>` : "") + ".");
  const bundle = extras.map(countName).join(", ");
  if (bundle) player.sendMessage(`<col=b8ab94>With it: ${bundle}.</col>`);
  if (main.band === "Very rare" || main.band === "Ultra rare") {
    for (const other of api.getWorld?.()?.getPlayers?.() ?? []) {
      if (other !== player && other?.isPlayerBot?.() !== true) other.sendMessage(`<col=${color}>${player.getUsername()} found ${countName(main)} in a ${box.name.toLowerCase()} mystery box!</col>`);
    }
  }
}

/** Opens a box and spins it in the roll window. */
function openAndRoll(player, box) {
  if (RollWindow.isRolling(player)) return;
  const opened = openBox(player, box, { defer: true });
  if (!opened) {
    player.sendMessage(`You have no ${box.name.toLowerCase()} mystery boxes.`);
    return;
  }
  const { main, extras } = opened;
  const items = [main, ...extras];
  const total = items.reduce((t, item) => t + item.value, 0);
  const left = player.getInventory().getAmount(box.itemId);
  const article = /^[aeiou]/i.test(box.name) ? "an" : "a";
  const color = BAND_COLOR[main.band] ?? "e6d6b0";
  RollWindow.roll(player, {
    title: `${box.name} mystery box`,
    intro: `You open ${article} <col=${box.color}>${box.name.toLowerCase()} mystery box</col>...`,
    reel: buildReel(box, main),
    stop: REEL_STOP,
    result: {
      headline: `${main.band !== "Gear" ? `<col=${color}>${main.band}!</col>  ` : ""}<col=${RollWindow.hex(RollWindow.worthOf(main.value).color)}>${countName(main)}</col>`,
      items,
      total: `Bundle worth ${RollWindow.short(total)}`,
    },
    strip: {
      title: `Best rewards in ${article} ${box.name.toLowerCase()} box  -  about ${RollWindow.short(expectedValue(box))} a box on average`,
      items: topRewards(box).map((top) => ({ itemId: top.id, amount: 1, label: `1/${fmt(top.odds)}` })),
    },
    againLabel: left > 0 ? `Open another (${left})` : "None left",
    onAgain: (who) => openAndRoll(who, box),
    deliver: opened.deliver,
    onReveal: (who) => announce(who, box, opened),
  });
}

function itemAction(event) {
  if (event.handled) return;
  const box = BOX_BY_ITEM.get(event.itemId);
  if (!box || !(event.option ? event.option === "Open" : event.clickType === 1)) return;
  event.handled = true;
  openAndRoll(event.player, box);
}

// ---------------------------------------------------------------- drops

/** A boss's mastery tier (1-3), 0 for a boss without one, null for no boss. */
function bossTier(npc) {
  const request = { npc, tier: 0 };
  api.emitCustomEvent("boss-mastery:npc-tier", request);
  if (request.tier > 0) return request.tier;
  return (npc.getMaxHitpoints?.() ?? 0) >= REWARDS.bossHitpoints ? 0 : null;
}

/** The band a monster drops boxes from: { chance, weights } or null. */
function bandOf(npc) {
  const level = npc?.getDefinition?.()?.getCombatLevel?.() ?? 0;
  if (level < DATA.drops.minimumLevel) return null;
  const tier = bossTier(npc);
  if (tier !== null) return bossBand(tier);
  const band = [...DATA.drops.bands].reverse().find((each) => level >= each.minLevel);
  return band ? { ...band, chance: band.chance * (own().rarer ?? 1) } : null;
}

function pickBox(weights, random = Math.random) {
  let roll = random() * weights.reduce((a, b) => a + b, 0);
  for (let index = 0; index < weights.length; index++) if ((roll -= weights[index]) < 0) return DATA.boxes[index];
  return DATA.boxes[0];
}

/** "npc-drops:add": sometimes a mystery box joins the kill's loot. */
function addDrop(event) {
  const box = rollBox(event);
  if (box) {
    event.drops.push({ itemId: box.itemId, amount: 1 });
    event.player.sendMessage(`<col=${box.color}>A ${box.name.toLowerCase()} mystery box drops!</col>`);
  }
}

/**
 * "mystery-box:offline-roll" { player, npcId, drops }: one kill made while away (plugins/idle),
 * rolled at the same odds as a live kill; a box joins `drops` quietly.
 */
function offlineRoll(event) {
  const definition = core.NpcDefinition.forId?.(Number(event.npcId));
  if (!definition) return;
  const npc = { getId: () => Number(event.npcId), getDefinition: () => definition, getMaxHitpoints: () => definition.getHitpoints?.() ?? 0 };
  const box = rollBox({ ...event, npc });
  if (box) event.drops.push({ itemId: box.itemId, amount: 1 });
}

/** The box a kill drops, or null. */
function rollBox(event) {
  const { player, npc, drops } = event;
  if (!player?.isPlayer?.() || player.isPlayerBot?.() === true || !Array.isArray(drops)) return null;
  const band = bandOf(npc);
  if (!band) return null;
  const request = { player, npc, chance: band.chance };
  api.emitCustomEvent("mystery-box:chance", request);
  request.chance = Caps.chanceAfter(band.chance, request, Caps.CAPS.boxChance);
  if (Math.random() * Math.max(1, request.chance) >= 1) return null;
  return pickBox(band.weights);
}

module.exports = {
  name: "MysteryBoxes",
  description: "Mystery boxes in five rarities: a supply bundle and a main reward, spun on a reel; dropped by monsters and paid by achievements.",
  DATA,
  _test: { pick, pickBand, rollMain, rollSupplies, expectedValue, mainOdds, topRewards, buildReel, openBox, bandOf, pickBox, addDrop, offlineRoll, REEL_STOP },
  register(pluginApi) {
    api = pluginApi;
    core = pluginApi.core;
    RollWindow.attach(pluginApi);
    pluginApi.onItemAction(itemAction);
    pluginApi.onCustomEvent("npc-drops:add", addDrop);
    pluginApi.onCustomEvent("mystery-box:offline-roll", offlineRoll);
    // "mystery-box:open" { player, itemId }: opens one of the player's boxes on the reel (a prestige's box).
    pluginApi.onCustomEvent("mystery-box:open", ({ player, itemId }) => {
      const box = BOX_BY_ITEM.get(itemId);
      if (box && player?.getInventory?.().getAmount(itemId) > 0) openAndRoll(player, box);
    });
  },
};
