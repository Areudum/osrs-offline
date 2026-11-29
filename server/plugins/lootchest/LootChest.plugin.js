/**
 * The hub's loot chest (custom, not OSRS; data/loot-chest.json): a Loot key opens it for one roll
 * on a weighted table, from coins and tokens up to boss cores, a zenyte shard, Shiny pet dye and
 * a coin jackpot (rare rolls are announced). Keys drop from tiered bosses, likelier the higher the
 * boss mastery tier, and sell in the Boss Token Store. Check shows what the chest can give.
 */
const DATA = require("./data/loot-chest.json");

const CHEST_ID = 36582; // Elven Crystal Chest's look; Prifddinas keeps its own (outside the hub)
const KEY_ID = 50027;
const HUB_BOX = { minX: 4352, maxX: 4415, minY: 4992, maxY: 5055 };
const OPEN_ANIMATION = 536;

let api;
let core;

const isReal = (player) => player?.isPlayer?.() === true && player.isPlayerBot?.() !== true;
const inHub = (location) => {
  const { x, y } = location ?? {};
  return x >= HUB_BOX.minX && x <= HUB_BOX.maxX && y >= HUB_BOX.minY && y <= HUB_BOX.maxY;
};
const fmt = (value) => value.toLocaleString("en-US");
const TOTAL_WEIGHT = DATA.table.reduce((sum, entry) => sum + entry.weight, 0);

/** One roll on the table: { entry, amount }. */
function roll(random = Math.random) {
  let pick = random() * TOTAL_WEIGHT;
  const entry = DATA.table.find((candidate) => (pick -= candidate.weight) < 0) ?? DATA.table[0];
  const [min, max] = entry.amount;
  return { entry, amount: min + Math.floor(random() * (max - min + 1)) };
}

/** Into the inventory (noted where the table says), or the bank when it won't fit. */
function give(player, entry, amount) {
  const definition = core.ItemDefinition.forId(entry.id);
  const id = entry.noted && definition?.getNoteId?.() > 0 ? definition.getNoteId() : entry.id;
  const item = new core.Item(id, amount);
  const inventory = player.getInventory();
  if ((inventory.getAddableAmount?.(item) ?? 0) >= amount) inventory.adds(id, amount);
  else player.getBank(core.Bank.getTabForItem(player, entry.id)).add(new core.Item(entry.id, amount), true);
}

function open(player) {
  const inventory = player.getInventory();
  if (inventory.getAmount(KEY_ID) < 1) {
    player.sendMessage("The chest is locked. You need a Loot key: bosses drop them, and the Boss Token Store sells them.");
    return;
  }
  inventory.delete(KEY_ID, 1);
  player.performAnimation?.(new core.Animation(OPEN_ANIMATION));
  const { entry, amount } = roll();
  give(player, entry, amount);
  player.sendMessage(`<col=ff981f>You open the loot chest and find ${fmt(amount)} x ${entry.name}!</col>`);
  if (entry.rare) {
    for (const other of api.getWorld().getPlayers()) {
      if (isReal(other)) other.sendMessage(`<col=ef1020>Loot chest: ${player.getUsername()} found ${fmt(amount)} x ${entry.name}!</col>`);
    }
  }
}

function check(player) {
  const lines = DATA.table.map((entry) => {
    const chance = TOTAL_WEIGHT / entry.weight;
    const [min, max] = entry.amount;
    return `${entry.name} (${min === max ? fmt(min) : `${fmt(min)}-${fmt(max)}`}): 1/${chance < 10 ? chance.toFixed(1) : Math.round(chance)}`;
  });
  player.sendMessage(`<col=ff981f>Loot chest:</col> ${lines.join(", ")}.`);
}

function interaction(event) {
  if (event.objectId !== CHEST_ID || !inHub(event.location)) return;
  event.handled = true;
  if (event.clickType === 1 || event.option === "Open") open(event.player);
  else check(event.player);
}

/** "combat-achievements:kill-added": a tiered boss kill may drop a key (1 in keyChance[tier]). */
function bossKill({ player, monster, previous, total }) {
  if (!isReal(player)) return;
  const request = { boss: monster, tier: 0 };
  api.emitCustomEvent("boss-mastery:tier-of", request);
  const chance = DATA.keyChance[request.tier - 1];
  if (!chance) return;
  for (let kill = previous; kill < total; kill++) {
    if (Math.random() * chance >= 1) continue;
    give(player, { id: KEY_ID }, 1);
    player.sendMessage("<col=ef1020>You find a Loot key! Open the loot chest in the hub with it.</col>");
  }
}

module.exports = {
  name: "LootChest",
  description: "The hub's loot chest: Loot keys from bosses (and the Boss Token Store) open it for a roll on its reward table.",
  _test: { roll, open, bossKill, KEY_ID, TOTAL_WEIGHT },
  register(pluginApi) {
    api = pluginApi;
    core = pluginApi.core;
    pluginApi.onBeforeObjectInteraction(interaction);
    pluginApi.onCustomEvent("combat-achievements:kill-added", bossKill);
  },
};
