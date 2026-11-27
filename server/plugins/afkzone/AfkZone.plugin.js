/**
 * The AFK zone (custom, after the August private server): a fenced area south of the Edgeville
 * hub where gathering never depletes, gathered items go straight to the bank, and every minute
 * spent training pays AFK points for the AFK Store. ::afk takes you there. Idle mode carries
 * on from here like anywhere else. Bounds and rates: data/afk-zone.json.
 */
const DATA = require("./data/afk-zone.json");

const TICKS_PER_MINUTE = 100;
let api;
let zone;
const lastXp = new WeakMap(); // player -> time of their last XP drop in the zone
const ticks = new WeakMap(); // player -> ticks spent in the zone since the last payout

const inZone = (player) => Boolean(zone) && player?.getArea?.() === zone;

function createZone(pluginApi) {
  const { x, y, x2, y2, z } = DATA.bounds;
  class AfkZone extends pluginApi.core.Area {
    process(mobile) {
      if (mobile?.isPlayer?.() === true) tickPlayer(mobile);
    }

    postEnter(mobile) {
      if (mobile?.isPlayer?.() === true) mobile.sendMessage("You enter the AFK zone: nothing runs out, your gathering goes to the bank, and training earns AFK points.");
    }

    postLeave(mobile) {
      if (mobile?.isPlayer?.() === true) ticks.delete(mobile);
    }
  }
  return new AfkZone([new pluginApi.core.Boundary(x, x2, y, y2, z)]);
}

/** A minute in the zone with XP in the last `activeWithinSeconds` pays the minute's AFK points. */
function tickPlayer(player) {
  const count = (ticks.get(player) ?? 0) + 1;
  if (count < TICKS_PER_MINUTE) {
    ticks.set(player, count);
    return;
  }
  ticks.set(player, 0);
  const active = Date.now() - (lastXp.get(player) ?? 0) <= DATA.activeWithinSeconds * 1000;
  if (active) api.emitCustomEvent("rewards:afk-points", { player, points: DATA.afkPointsPerMinute });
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

function goToZone({ player }) {
  const { x, y, z } = DATA.arrival;
  const destination = new api.core.Location(x, y, z);
  if (!api.core.TeleportHandler.checkReqs(player, destination)) return true;
  api.core.TeleportHandler.teleport(player, destination, api.core.TeleportType.NORMAL, false,
    () => player.sendMessage("Welcome to the AFK zone."));
  return true;
}

function registerZone(pluginApi) {
  zone = createZone(pluginApi);
  pluginApi.registerArea(zone);
}

module.exports = {
  name: "AfkZone",
  description: "AFK zone south of the Edgeville hub: no depletion, gathering to the bank, AFK points per minute (::afk).",
  register(pluginApi) {
    api = pluginApi;
    registerZone(pluginApi);
    pluginApi.registerCommand("afk", goToZone, undefined, "Teleport to the AFK zone");
    pluginApi.onCustomEvent("afk-zone:teleport", goToZone);
    pluginApi.onExperienceGained(noteXp);
    pluginApi.onCustomEvent("storage:gather", bankGathered);
    pluginApi.onCustomEvent("storage:room", bankRoom);
    pluginApi.onCustomEvent("mining:deplete-rock", neverDeplete);
    pluginApi.onCustomEvent("woodcutting:deplete-tree", neverDeplete);
    pluginApi.onCustomEvent("fishing:continue", neverDeplete);
    pluginApi.onCustomEvent("thieving:deplete-stall", neverDeplete);
  },
};
