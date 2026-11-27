/**
 * Edgeville home hub (custom, not OSRS): spawns the hub NPCs from data/edgeville-hub.json,
 * moves the world spawn there, adds two coin shops and a Hub Guide with a teleport menu and a
 * full restore. NPCs with role "native" keep their own OSRS behaviour (bank, GE, slayer, shops);
 * only this plugin's own guide/shop spawns are claimed, so the same NPCs elsewhere are untouched.
 */
const HUB = require("./data/edgeville-hub.json");

const MAX_OPTIONS = 5; // the chatbox option menu (script 58) shows at most five
const RESTORE_ANIMATION = 7305; // poh_pool_drink, as Ferox's Pool of Refreshment

let api;
let core;
const roles = new WeakMap(); // hub NPC -> role, for this plugin's own spawns only
const shopIdByRole = new Map(HUB.shops.map((shop) => [shop.role, shop.id]));

function hubShops() {
  return HUB.shops.map(({ id, name, items, stockAmount }) => ({ id, name, items, stockAmount, currency: "COINS" }));
}

function moveSpawn() {
  const { x, y, z = 0 } = HUB.spawn;
  core.WorldDefinition.WORLD_SPAWN.set(x, y, z);
}

function spawnHubNpcs() {
  moveSpawn();
  for (const entry of HUB.npcs) {
    const npc = api.spawnNpc({ id: entry.id, x: entry.x, y: entry.y, z: entry.z ?? 0, wanderRadius: 0 });
    if (!npc) {
      api.log?.(`EdgevilleHub: could not spawn ${entry.name} (${entry.id})`);
      continue;
    }
    if (entry.role !== "native") roles.set(npc, entry.role);
  }
}

function teleportTo(player, [label, x, y, z = 0]) {
  const destination = new core.Location(x, y, z);
  if (!core.TeleportHandler.checkReqs(player, destination)) return;
  core.TeleportHandler.teleport(player, destination, core.TeleportType.NORMAL, false,
    () => player.sendMessage(`Welcome to ${label}.`));
}

/** A paged chatbox menu: four entries a page plus More.../Back, since the menu holds five. */
function pagedMenu(player, title, entries, onPick, onBack, page = 0) {
  const perPage = MAX_OPTIONS - 1;
  const start = page * perPage;
  const slice = entries.slice(start, start + perPage);
  const pairs = [];
  for (const entry of slice) pairs.push(entry.label, () => onPick(entry));
  if (start + perPage < entries.length) {
    pairs.push("More...", () => pagedMenu(player, title, entries, onPick, onBack, page + 1));
  } else {
    pairs.push(page > 0 ? "Back to start" : "Back", () => (page > 0
      ? pagedMenu(player, title, entries, onPick, onBack, 0)
      : onBack()));
  }
  api.sendMultiChatboxPrompt(player, title, ...pairs);
}

function teleportMenu(player) {
  const categories = Object.keys(HUB.teleports).map((name) => ({ label: name }));
  pagedMenu(player, "Where would you like to go?", categories,
    ({ label }) => destinationMenu(player, label),
    () => guideMenu(player));
}

function destinationMenu(player, category) {
  const entries = HUB.teleports[category].map((row) => ({ label: row[0], row }));
  pagedMenu(player, category, entries, ({ row }) => teleportTo(player, row), () => teleportMenu(player));
}

function restore(player) {
  const skills = player.getSkillManager();
  for (const skill of core.Skill.values()) skills.setCurrentLevels(skill, skills.getMaxLevel(skill));
  player.setPoisonDamage(0);
  player.setVenomed(false);
  player.setRunEnergy(100);
  player.setSpecialPercentage(100);
  core.CombatSpecial.updateBar(player);
  player.getPacketSender().sendRunEnergy();
  api.emitCustomEvent("disease:cure", { player, immunity: 1 });
  player.performAnimation(new core.Animation(RESTORE_ANIMATION));
  player.sendMessage("You feel fully restored.");
}

function openShop(player, role) {
  const shopId = shopIdByRole.get(role);
  if (shopId === undefined || !core.ShopManager.open(player, shopId)) {
    player.sendMessage("That shop isn't available right now.");
  }
}

function guideMenu(player) {
  api.sendMultiChatboxPrompt(player, "Hub Guide",
    "Teleports", () => teleportMenu(player),
    "Restore my stats", () => restore(player),
    "Skilling supplies", () => openShop(player, "supplies"),
    "Food, potions and tabs", () => openShop(player, "provisions"),
    "Nothing, thanks.", () => {});
}

/** Claims every option on this plugin's guide and shop spawns before their native handlers. */
function claimHubNpc(event) {
  const role = roles.get(event.npc);
  if (!role) return;
  event.handled = true;
  if (role === "guide") guideMenu(event.player);
  else openShop(event.player, role);
}

function hubCommand({ player }) {
  teleportTo(player, ["Edgeville", HUB.spawn.x, HUB.spawn.y, HUB.spawn.z ?? 0]);
  return true;
}

function initialize(pluginApi) {
  api = pluginApi;
  core = pluginApi.core;
}

module.exports = {
  name: "EdgevilleHub",
  description: "A home hub in Edgeville: GE clerks, banker, slayer masters, shops, decanter, tanner, a teleport/restore guide; also the world spawn.",
  register(pluginApi) {
    initialize(pluginApi);
    pluginApi.registerDefinitionSource("shops", { name: "edgeville-hub", load: hubShops });
    pluginApi.onServerStartup(spawnHubNpcs);
    pluginApi.onBeforeNpcInteraction(claimHubNpc);
    pluginApi.registerCommand("hub", hubCommand, undefined, "Teleport to the Edgeville hub");
  },
};
