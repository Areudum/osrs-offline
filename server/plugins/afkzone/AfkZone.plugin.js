/**
 * The AFK zone (custom, after the August private server): a fenced area south of the Edgeville
 * hub where gathering never depletes, gathered items go straight to the bank, and every minute
 * spent training pays bonus skilling tokens (the Skilling Token Store). ::afk takes you there. Idle mode carries
 * on from here like anywhere else. Training dummies and fishing spots are spawned here; the rest
 * of the zone is map placements. Bounds, rates and NPCs: data/afk-zone.json.
 */
const DATA = require("./data/afk-zone.json");
const SKILLING_TOKEN = 50016;

const TICKS_PER_MINUTE = 100;
const NO_RETALIATE = "combat:no-retaliate";
const HOUSE_PRICE = 1000; // NPC flag the combat code reads (as house combat dummies use)
let api;
let zone;
const lastXp = new WeakMap(); // player -> time of their last XP drop in the zone
const ticks = new WeakMap(); // player -> ticks spent in the zone since the last payout
const dummies = new WeakSet(); // the zone's training dummies

const inZone = (player) => Boolean(zone) && player?.getArea?.() === zone;

function createZone(pluginApi) {
  class AfkZone extends pluginApi.core.Area {
    process(mobile) {
      if (mobile?.isPlayer?.() === true) tickPlayer(mobile);
      else if (dummies.has(mobile)) tendDummy(mobile);
    }

    postEnter(mobile) {
      if (mobile?.isPlayer?.() === true) mobile.sendMessage(require("../idleworld/IdleWorld").active()
        ? "You enter the AFK zone: nothing runs out, and your gathering goes to the bank."
        : "You enter the AFK zone: nothing runs out, your gathering goes to the bank, and training earns bonus skilling tokens.");
    }

    postLeave(mobile) {
      if (mobile?.isPlayer?.() === true) ticks.delete(mobile);
    }
  }
  return new AfkZone(DATA.bounds.map(({ x, y, x2, y2, z }) => new pluginApi.core.Boundary(x, x2, y, y2, z)));
}

/** A minute in the zone with XP in the last `activeWithinSeconds` pays the minute's bonus skilling tokens. */
function tickPlayer(player) {
  const count = (ticks.get(player) ?? 0) + 1;
  if (count < TICKS_PER_MINUTE) {
    ticks.set(player, count);
    return;
  }
  ticks.set(player, 0);
  const active = Date.now() - (lastXp.get(player) ?? 0) <= DATA.activeWithinSeconds * 1000;
  const amount = require("../idleworld/IdleWorld").tokenAmount(SKILLING_TOKEN, DATA.skillingTokensPerMinute);
  if (active && amount > 0) api.emitCustomEvent("rewards:give-token", { player, itemId: SKILLING_TOKEN, amount });
}

function noteXp({ player }) {
  if (inZone(player)) lastXp.set(player, Date.now());
}

function toBank(player, itemId, amount) {
  const { Bank, Item } = api.core;
  const bank = player.getBank(Bank.getTabForItem(player, itemId));
  if (bank.getFreeSlots() <= 0 && !bank.contains(itemId)) return false;
  bank.add(new Item(itemId, amount), true);
  return true;
}

/** "storage:gather": everything gathered in the zone goes to the bank. */
function bankGathered(request) {
  if (!inZone(request.player)) return;
  const left = request.amount - (Number(request.stored) || 0);
  if (left > 0 && toBank(request.player, request.itemId, left)) request.stored = request.amount;
}

/** "storage:room": the bank has room, so a full inventory doesn't stop gathering. */
function bankRoom(request) {
  if (inZone(request.player)) request.room = true;
}

/** Rocks, trees, fishing spots and stalls in the zone never run out. */
function neverDeplete(request) {
  if (inZone(request.player)) request.handled = true;
}

/**
 * "afk-house:open" (the zone's builder, a hub NPC): your house, in home or building mode, for
 * Construction. It is Teleport to House's own arrival ("construction:house-tablet").
 */
function houseMenu({ player }) {
  const owned = { player, owns: false };
  api.emitCustomEvent("construction:owns-house", owned);
  if (!owned.owns) {
    api.sendMultiChatboxPrompt(player, "You don't own a house yet.",
      `Buy a house (${HOUSE_PRICE.toLocaleString()} coins)`, () => buyHouse(player),
      "Cancel", () => {});
    return;
  }
  api.sendMultiChatboxPrompt(player, "Construction",
    "Go to my house", () => enterHouse(player, false),
    "Go to my house (building mode)", () => enterHouse(player, true),
    "Cancel", () => {});
}

/** A starter house, as an estate agent sells it (Wiki: 1,000 coins, in Rimmington). */
function buyHouse(player) {
  const inventory = player.getInventory();
  if (inventory.getAmount(api.core.ItemIdentifiers.COINS) < HOUSE_PRICE) {
    player.sendMessage(`You need ${HOUSE_PRICE.toLocaleString()} coins to buy a house.`);
    return;
  }
  const grant = { player, granted: false };
  api.emitCustomEvent("construction:grant-house", grant);
  if (!grant.granted) return;
  inventory.delete(api.core.ItemIdentifiers.COINS, HOUSE_PRICE);
  player.sendMessage("You buy a house. Talk to me again to go there.");
}

function enterHouse(player, buildingMode) {
  const request = { player, option: "inside", buildingMode, destination: null, onArrival: null };
  api.emitCustomEvent("construction:house-tablet", request);
  request.onArrival?.();
}

function goToZone({ player }) {
  const { x, y, z } = DATA.arrival;
  const destination = new api.core.Location(x, y, z);
  if (!api.core.TeleportHandler.checkReqs(player, destination)) return true;
  // Through the shared confirm, as every chosen teleport.
  api.core.TeleportHandler.confirm(player, destination, () => api.core.TeleportHandler.teleport(player, destination, api.core.TeleportType.NORMAL, false,
    () => player.sendMessage("Welcome to the AFK zone.")));
  return true;
}

function registerZone(pluginApi) {
  zone = createZone(pluginApi);
  pluginApi.registerArea(zone);
}

/** The farm plot's patches join Farming's own, so they grow, save and show like any patch. */
function addFarmPatches() {
  api.emitCustomEvent("farming:add-patches", { patches: DATA.farmPatches ?? [] });
}

/** The zone's own NPCs (data `npcs`): training dummies and the river's fishing spots. */
function spawnNpcs() {
  for (const entry of DATA.npcs ?? []) {
    const npc = api.spawnNpc({ id: entry.id, x: entry.x, y: entry.y, z: entry.z ?? 0, wanderRadius: entry.wander ?? 0 });
    if (!npc) {
      api.log?.(`AfkZone: could not spawn ${entry.name} (${entry.id})`);
      continue;
    }
    if (entry.dummy) {
      npc.setFlag?.(NO_RETALIATE, true);
      dummies.add(npc);
    }
  }
}

/** A dummy never falls: topped up every tick, like a house's combat dummy. */
function tendDummy(npc) {
  const full = npc.getDefinition?.()?.getHitpoints?.();
  if (full && npc.getHitpoints() < full) npc.setHitpoints(full);
}

module.exports = {
  name: "AfkZone",
  description: "AFK zone south of the Edgeville hub: no depletion, gathering to the bank, bonus skilling tokens per minute (::afk).",
  register(pluginApi) {
    api = pluginApi;
    registerZone(pluginApi);
    pluginApi.onServerStartup(spawnNpcs);
    pluginApi.onServerStartup(addFarmPatches);
    pluginApi.registerCommand("afk", goToZone, undefined, "Teleport to the AFK zone");
    pluginApi.onCustomEvent("afk-zone:teleport", goToZone);
    pluginApi.onCustomEvent("afk-house:open", houseMenu);
    pluginApi.onExperienceGained(noteXp);
    pluginApi.onCustomEvent("storage:gather", bankGathered);
    // "afk-zone:inside" { player, inside }: whether the player is in the zone (gathering goes to the bank).
    pluginApi.onCustomEvent("afk-zone:inside", (request) => { if (request?.player) request.inside = inZone(request.player); });
    pluginApi.onCustomEvent("storage:room", bankRoom);
    pluginApi.onCustomEvent("mining:deplete-rock", neverDeplete);
    pluginApi.onCustomEvent("woodcutting:deplete-tree", neverDeplete);
    pluginApi.onCustomEvent("fishing:continue", neverDeplete);
    pluginApi.onCustomEvent("thieving:deplete-stall", neverDeplete);
  },
};
