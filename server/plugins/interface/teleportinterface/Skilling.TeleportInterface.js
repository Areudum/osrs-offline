/**
 * Skilling teleports (custom, not OSRS): data/teleport-skilling.json's spots, one row each on the
 * Skilling tab, grouped by skill and sorted by level. Each is bought once with coins and lands
 * right by the spot: the nearest object or NPC of the named kind around the anchor, on a free
 * tile beside it, so a rough anchor still puts the player at the tree, rock, spot or altar.
 */
const DATA = require("../data/teleport-skilling.json");
const IdleWorld = require("../../idleworld/IdleWorld");

const UNLOCKED_ATTRIBUTE = "teleports:skilling-unlocked";
const LIVE_EVENT = "teleports:skilling-spot";
const REGION_SIZE = 64;

let api;
let core;
const objectTiles = new Map(); // key -> the object's landing tile, found once (map objects don't move)

const slug = (text) => text.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
const keyOf = (spot) => `skilling-${slug(spot.name)}`;
const BY_KEY = new Map(DATA.destinations.map((spot) => [keyOf(spot), spot]));

function formatCoins(amount) {
  if (amount >= 1_000_000) return `${Math.round(amount / 100_000) / 10}M`;
  if (amount >= 1_000) return `${Math.round(amount / 1_000)}K`;
  return String(amount);
}

/**
 * The Skilling tab's rows, in the destination format the teleport menu uses. In the Idle World
 * (1x) every spot is free: training means going where the resource is, and the priced unlocks
 * are sized for the normal world's rates.
 */
function skillingDestinations() {
  return DATA.destinations.map((spot) => ({
    key: keyOf(spot), name: spot.name, tab: "skilling", group: spot.skill, sortLevel: spot.level,
    tile: spot.anchor, live: LIVE_EVENT, icon: spot.icon, price: IdleWorld.active() ? 0 : spot.price, skillLevel: spot.level,
    description: `${spot.note} ${spot.skill} level ${spot.level}.`,
    terms: `${spot.skill} ${spot.target.names.join(" ")} skilling`, quest: spot.quest,
    unavailable: spot.star ? "No shooting star has landed at the moment." : undefined,
  }));
}

function unlocked(player) {
  const keys = player.getAttribute(UNLOCKED_ATTRIBUTE);
  return Array.isArray(keys) ? keys : [];
}

function isUnlocked(player, entry) {
  return !entry.price || unlocked(player).includes(entry.key);
}

/**
 * The quest that still blocks a spot for this player, or null. `quest` in the data is only set where the
 * game itself refuses the training without it. `sold`: the quest exists here, so the Quest Broker has it.
 * A boss's quest (Idle World) is answered by plugins/bossmastery ("boss-quest:lock").
 */
function questLock(player, entry) {
  const { quest } = entry;
  if (!quest) {
    if (!entry.kc && ![].concat(entry.tab ?? []).includes("bosses")) return null;
    const asked = { player, teleport: { kc: entry.kc ?? null, name: entry.name }, lock: null };
    api?.emitCustomEvent?.("boss-quest:lock", asked);
    return asked.lock ? { quest: asked.lock.quest, sold: true } : null;
  }
  const request = { player, name: quest, complete: null };
  api?.emitCustomEvent?.("quest:is-complete", request);
  return request.complete === true ? null : { quest, sold: request.complete === false };
}

/** A destination's note. The Idle World's bosses do need their quest, so what says otherwise is left out. */
function describe({ description = "" }) {
  if (!IdleWorld.active()) return description;
  return description.replace(/No quest needed[.;]\s*/g, "").replace("No quest or sacrifice needed", "No sacrifice needed")
    .replace("No Slayer task, level or quest needed", "No Slayer task or level needed").replace("No quest, rope,", "No rope,")
    .replace(" The Moons can be faced without Perilous Moons.", "").trim();
}

/** The panel line naming the blocking quest. */
function questLine(player, entry) {
  const lock = questLock(player, entry);
  if (!lock) return "";
  return `<col=ff7070>Needs ${lock.quest}</col><br>${lock.sold ? "Buy it at the Quest Broker." : "This quest isn't in the game yet."}`;
}

/** The panel line for a skilling teleport: its price, or that it's yours. */
function unlockLine(player, entry) {
  if (!entry.price) return "";
  return isUnlocked(player, entry) ? "<col=7fff7f>Unlocked</col>" : `<col=ffb83f>Unlock: ${formatCoins(entry.price)} coins</col>`;
}

function coinsOwned(player) {
  const coins = core.ItemIdentifiers.COINS;
  let total = player.getInventory().getAmount(coins);
  for (const bank of player.getBanks?.() ?? []) total += bank?.getAmount?.(coins) ?? 0;
  return total;
}

/** Takes coins from the inventory first, then the bank. */
function payCoins(player, amount) {
  if (coinsOwned(player) < amount) return false;
  const coins = core.ItemIdentifiers.COINS;
  let left = amount;
  const inventory = player.getInventory();
  const fromInventory = Math.min(left, inventory.getAmount(coins));
  if (fromInventory > 0) inventory.delete(coins, fromInventory);
  left -= fromInventory;
  for (const bank of player.getBanks?.() ?? []) {
    if (left <= 0) break;
    const take = Math.min(left, bank?.getAmount?.(coins) ?? 0);
    if (take > 0) {
      bank.delete(coins, take);
      left -= take;
    }
  }
  return true;
}

/** Asks to buy a locked teleport; `then` runs once it's bought. */
function offerUnlock(player, entry, then) {
  const { DialogueChainBuilder, OptionDialogue } = core;
  const price = formatCoins(entry.price);
  player.getDialogueManager().startDialogues(new DialogueChainBuilder().add(
    new OptionDialogue(0, {
      executeOption(option) {
        player.getPacketSender().sendInterfaceRemoval();
        if (Number(option) !== 1) return;
        if (!payCoins(player, entry.price)) {
          player.sendMessage(`You need ${price} coins in your inventory or bank to unlock this teleport.`);
          return;
        }
        player.setAttribute(UNLOCKED_ATTRIBUTE, [...unlocked(player), entry.key]);
        player.sendMessage(`<col=7fff7f>Unlocked: ${entry.name}. It's free from now on.</col>`);
        then();
      },
    }, `Yes, pay ${price} coins.`, "No.").setTitle(`Unlock ${entry.name} for ${price} coins?`),
  ));
}

function regionIdsAround(x, y, radius) {
  const ids = new Set();
  for (let rx = (x - radius) >> 6; rx <= (x + radius) >> 6; rx++) {
    for (let ry = (y - radius) >> 6; ry <= (y + radius) >> 6; ry++) ids.add((rx << 8) | ry);
  }
  return [...ids];
}

/**
 * An object's names, lower case: its own, and for a multi-loc (farming patches, dense runestone,
 * foundry moulds) the names of the forms it can show, since the base form is often unnamed.
 */
function objectNames(id) {
  const names = new Set([(core.ObjectDefinition.forId(id)?.getName?.() ?? "").toLowerCase()]);
  for (const form of core.CacheDefinitions?.getObject?.(id)?.transforms ?? []) {
    if (form >= 0) names.add((core.ObjectDefinition.forId(form)?.getName?.() ?? "").toLowerCase());
  }
  names.delete("");
  names.delete("null");
  return [...names];
}

/** The nearest map object with one of `names` around the anchor, from the cache's map files. */
function nearestObject(anchor, names, radius) {
  const [ax, ay, az] = anchor;
  const wanted = new Set(names.map((name) => name.toLowerCase()));
  const nameOf = new Map();
  let best = null;
  for (const regionId of regionIdsAround(ax, ay, radius)) {
    const template = core.readTemplateRegion(regionId);
    if (!template) continue;
    const baseX = (regionId >> 8) * REGION_SIZE;
    const baseY = (regionId & 0xff) * REGION_SIZE;
    for (const chunk of template.chunks) {
      for (const loc of chunk ?? []) {
        const bridge = template.settings[(1 << 12) | (loc.localX << 6) | loc.localY] & 2;
        if (loc.plane - (bridge ? 1 : 0) !== az) continue;
        if (!nameOf.has(loc.id)) nameOf.set(loc.id, objectNames(loc.id));
        if (!nameOf.get(loc.id).some((name) => wanted.has(name))) continue;
        const x = baseX + loc.localX;
        const y = baseY + loc.localY;
        const distance = Math.hypot(x - ax, y - ay);
        if (distance > radius || (best && distance >= best.distance)) continue;
        const definition = core.ObjectDefinition.forId(loc.id);
        const turned = loc.face % 2 === 1;
        best = {
          x, y, z: az, distance,
          sizeX: (turned ? definition?.getSizeY?.() : definition?.getSizeX?.()) ?? 1,
          sizeY: (turned ? definition?.getSizeX?.() : definition?.getSizeY?.()) ?? 1,
        };
      }
    }
  }
  return best;
}

/** The nearest live NPC with one of `names` (and the option, if given) around the anchor. */
function nearestNpc(anchor, names, option, radius) {
  const [ax, ay, az] = anchor;
  const wanted = new Set(names.map((name) => name.toLowerCase()));
  let best = null;
  for (const npc of core.World.getNpcsNear(new core.Location(ax, ay, az), radius) ?? []) {
    const definition = npc.getDefinition?.();
    if (!wanted.has((definition?.getName?.() ?? "").toLowerCase())) continue;
    if (option && !(definition.getActions?.() ?? []).some((action) => action?.toLowerCase() === option.toLowerCase())) continue;
    const at = npc.getLocation();
    const distance = Math.hypot(at.getX() - ax, at.getY() - ay);
    if (!best || distance < best.distance) best = { x: at.getX(), y: at.getY(), z: at.getZ(), distance, sizeX: npc.size?.() ?? 1, sizeY: npc.size?.() ?? 1 };
  }
  return best;
}

function standable(x, y, z) {
  const { RegionManager } = core;
  return [[1, 0], [-1, 0], [0, 1], [0, -1]].some(([dx, dy]) => RegionManager.canMove(x, y, x + dx, y + dy, z, 1, 1, null));
}

/** A free tile touching the target's edge, nearest the anchor; widening a ring at a time. */
function besideTarget(target, anchor) {
  const { RegionManager } = core;
  RegionManager.loadMapFiles(target.x, target.y);
  for (let ring = 1; ring <= 3; ring++) {
    let best = null;
    for (let x = target.x - ring; x < target.x + target.sizeX + ring; x++) {
      for (let y = target.y - ring; y < target.y + target.sizeY + ring; y++) {
        const inside = x >= target.x && x < target.x + target.sizeX && y >= target.y && y < target.y + target.sizeY;
        if (inside || !standable(x, y, target.z)) continue;
        const distance = Math.hypot(x - anchor[0], y - anchor[1]);
        if (!best || distance < best.distance) best = { tile: [x, y, target.z], distance };
      }
    }
    if (best) return best.tile;
  }
  return null;
}

/**
 * The anchor, or the free tile nearest it: NPCs far from every player aren't in the world yet, and a
 * fishing spot's own tile is water.
 */
function freeAnchor(anchor) {
  const [x, y, z] = anchor;
  core.RegionManager.loadMapFiles(x, y);
  return standable(x, y, z) ? anchor : besideTarget({ x, y, z, sizeX: 1, sizeY: 1 }, anchor) ?? anchor;
}

/** "teleports:skilling-spot" { player, key }: where a skilling teleport lands right now. */
function landing(request) {
  const spot = BY_KEY.get(request.key);
  if (!spot || request.tile !== undefined) return;
  if (spot.star) {
    // Beside the star that is down now; with none, null: the window says there isn't one.
    const star = { player: request.player };
    api.emitCustomEvent("shooting-stars:current", star);
    request.tile = star.tile ?? null;
    return;
  }
  if (!spot.target.names.length) {
    request.tile = spot.anchor;
    return;
  }
  const key = keyOf(spot);
  if (spot.target.type === "object" && objectTiles.has(key)) {
    request.tile = objectTiles.get(key);
    return;
  }
  const radius = DATA.radius;
  const target = spot.target.type === "npc"
    ? nearestNpc(spot.anchor, spot.target.names, spot.target.option, radius)
    : nearestObject(spot.anchor, spot.target.names, radius);
  const tile = (target && besideTarget(target, spot.anchor)) ?? freeAnchor(spot.anchor);
  if (spot.target.type === "object" && target) objectTiles.set(key, tile);
  request.tile = tile;
}

function init(pluginApi) {
  api = pluginApi;
  core = pluginApi.core;
  pluginApi.persistAttribute(UNLOCKED_ATTRIBUTE, []);
}

module.exports = {
  LIVE_EVENT, UNLOCKED_ATTRIBUTE, skillingDestinations, init, landing, isUnlocked, unlockLine, questLock, questLine, describe, offerUnlock, formatCoins,
  byKey: (key) => BY_KEY.get(key),
  _test: { nearestObject },
};
