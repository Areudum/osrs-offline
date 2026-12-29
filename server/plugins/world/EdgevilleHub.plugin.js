/**
 * Edgeville home hub (custom, not OSRS), from data/edgeville-hub.json:
 *  - spawns the hub NPCs on tiles you can actually walk to (flood fill from the Amulet of glory
 *    Edgeville tile), moves the world spawn there and rescues players saved on a closed-in tile;
 *  - Hub Guide: teleports, a personal XP rate, the two hub shops;
 *  - Quest Broker: buy the key quests that unlock things, for coins, with their skill levels and earlier quests (hub/QuestBroker.Hub.js);
 *  - Starter box on a character's first login: coins and melee/ranged/magic starter gear;
 *  - every other quest is marked complete on login (quest points only, no rewards).
 * NPCs with role "native" keep their own OSRS behaviour; only this plugin's own guide/shop/broker
 * spawns are claimed, so the same NPCs elsewhere are untouched.
 */
const HUB = require("./data/edgeville-hub.json");
const IdleWorld = require("../idleworld/IdleWorld");

const MAX_OPTIONS = 5; // the chatbox option menu (script 58) shows at most five
const XP_RATE_ATTRIBUTE = "hub:xp-rate";
// Fighting has its own, lower rate: kills give XP far faster than skilling at the same rate, and
// Slayer rides on them.
const COMBAT_XP_RATE_ATTRIBUTE = "hub:combat-xp-rate";
const COMBAT_SKILLS = ["ATTACK", "STRENGTH", "DEFENCE", "RANGED", "MAGIC", "HITPOINTS", "SLAYER"];
const STARTER_ATTRIBUTE = "hub:starter-box-given";
const XP_RATE_V2_ATTRIBUTE = "hub:xp-rate-20x-default";
const QUEST_FILTER_ATTRIBUTE = "hub:quest-list-filter-set";
// The Settings plugin's saved values and its one-time rev 242 quest-list migration flag.
const SETTINGS_VALUES_ATTRIBUTE = "settings:values";
const SETTINGS_QUEST_LIST_MIGRATED_ATTRIBUTE = "settings:quest-list-show-242";
// "Show completed quests" (setting row 219, questlist_hide_completed): 2 = hide them.
const HIDE_COMPLETED_VARBIT = 13777;
const HIDE_COMPLETED_VALUE = 2;
const MOVED_ATTRIBUTE = "hub:moved-to-courtyard";
const SEARCH_RADIUS = 20; // tiles around the anchor the flood fill may visit (the whole walled courtyard)
const QuestBroker = require("./hub/QuestBroker.Hub");
const HUB_BOX = { minX: 4352, maxX: 4415, minY: 4992, maxY: 5055 }; // rescue area: the hub's map square

let api;
let core;
const roles = new WeakMap(); // hub NPC -> role, for this plugin's own spawns only
const shopIdByRole = new Map(HUB.shops.map((shop) => [shop.role, shop.id]));
let walkable = null; // Set of "x,y" reachable from the anchor, or null when the map wasn't readable
let spawnTile = null;

// ---------------------------------------------------------------- placement

const key = (x, y) => `${x},${y}`;

/** Every tile reachable on foot from the anchor within SEARCH_RADIUS (closed doors count as walls). */
function floodFill() {
  const { x: ax, y: ay, z = 0 } = HUB.anchor;
  const { RegionManager } = core;
  for (const dx of [-SEARCH_RADIUS, SEARCH_RADIUS]) {
    for (const dy of [-SEARCH_RADIUS, SEARCH_RADIUS]) RegionManager.loadMapFiles(ax + dx, ay + dy);
  }
  RegionManager.loadMapFiles(ax, ay);
  const seen = new Set([key(ax, ay)]);
  const queue = [[ax, ay]];
  while (queue.length > 0) {
    const [x, y] = queue.shift();
    for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const nx = x + dx;
      const ny = y + dy;
      if (Math.abs(nx - ax) > SEARCH_RADIUS || Math.abs(ny - ay) > SEARCH_RADIUS || seen.has(key(nx, ny))) continue;
      if (!RegionManager.canMove(x, y, nx, ny, z, 1, 1, null)) continue;
      seen.add(key(nx, ny));
      queue.push([nx, ny]);
    }
  }
  return seen;
}

/** The free reachable tile nearest (x, y); the preferred tile itself when the map couldn't be read. */
function nearestFree(x, y, taken) {
  if (!walkable) return { x, y };
  let best = null;
  let bestDistance = Infinity;
  for (const tile of walkable) {
    if (taken.has(tile)) continue;
    const [tx, ty] = tile.split(",").map(Number);
    const distance = (tx - x) ** 2 + (ty - y) ** 2;
    if (distance < bestDistance) {
      best = { x: tx, y: ty };
      bestDistance = distance;
    }
  }
  return best ?? { x, y };
}

function setupHub() {
  try {
    walkable = floodFill();
    const area = (2 * SEARCH_RADIUS + 1) ** 2;
    console.log(`[EdgevilleHub] walkable tiles near the hub: ${walkable.size} of ${area}`);
    // Too few means the map wasn't read; nearly all means no clipping was loaded (Edgeville has
    // buildings, walls and a river in this square). Either way the result can't be trusted.
    if (walkable.size < 40 || walkable.size > area * 0.97) {
      console.log("[EdgevilleHub] walkable-tile search looks wrong; using the preferred tiles as they are");
      walkable = null;
    }
  } catch (error) {
    api.log?.(`EdgevilleHub: walkable-tile search failed (${error?.message ?? error}); using the preferred tiles`);
    walkable = null;
  }
  const taken = new Set();
  const z = HUB.spawn.z ?? 0;
  spawnTile = walkable ? nearestFree(HUB.spawn.x, HUB.spawn.y, taken) : { x: HUB.anchor.x, y: HUB.anchor.y };
  taken.add(key(spawnTile.x, spawnTile.y));
  core.WorldDefinition.WORLD_SPAWN.set(spawnTile.x, spawnTile.y, z);

  const removed = removedRoles();
  for (const entry of HUB.npcs) {
    if (removed.has(entry.role) || (entry.idleWorld && !IdleWorld.active())) continue;
    // "exact": the tile was placed by hand (the AFK zone's gate), outside the flood fill's reach.
    const tile = entry.exact ? { x: entry.x, y: entry.y } : nearestFree(entry.x, entry.y, taken);
    taken.add(key(tile.x, tile.y));
    const npc = api.spawnNpc({ id: entry.id, x: tile.x, y: tile.y, z: entry.z ?? 0, wanderRadius: 0, ...(Number.isInteger(entry.face) ? { face: entry.face } : {}) });
    if (!npc) {
      api.log?.(`EdgevilleHub: could not spawn ${entry.name} (${entry.id})`);
      continue;
    }
    if (entry.role !== "native") roles.set(npc, entry.role);
  }
  for (const entry of HUB.objects ?? []) placeObject(entry, taken);
}

/** Gear presets would hand out gear and stats for free: off on this server ("presets:account-barred"). */
function barPresets(request) {
  request.barred = true;
  request.message = "Presets are turned off on this server.";
}

/** Every tile an object of this size covers from its south-west corner. */
function footprint(x, y, sizeX, sizeY) {
  const tiles = [];
  for (let dx = 0; dx < sizeX; dx++) for (let dy = 0; dy < sizeY; dy++) tiles.push(key(x + dx, y + dy));
  return tiles;
}

/**
 * A hub object (the altars) on the free ground nearest its preferred tile, where its whole
 * footprint is walkable and clear, with a free tile left beside it to stand on. An `idleWorld`
 * object (the Bounty chest) is placed only in the Idle World.
 */
function placeObject(entry, taken) {
  if (entry.idleWorld && !IdleWorld.active()) return;
  const definition = core.ObjectDefinition.forId(entry.id);
  const turned = (entry.face ?? 0) % 2 === 1;
  const sizeX = Math.max(1, (turned ? definition?.getSizeY?.() : definition?.getSizeX?.()) ?? 1);
  const sizeY = Math.max(1, (turned ? definition?.getSizeX?.() : definition?.getSizeY?.()) ?? 1);
  let tile = { x: entry.x, y: entry.y };
  if (entry.exact) {
    // Placed by hand (the bank booth row, the pool): keep the tile, keep NPCs off it.
    for (const tileKey of footprint(tile.x, tile.y, sizeX, sizeY)) {
      taken.add(tileKey);
      walkable?.delete(tileKey);
    }
  } else if (walkable) {
    const fits = (x, y) => footprint(x, y, sizeX, sizeY).every((tileKey) => walkable.has(tileKey) && !taken.has(tileKey));
    const candidates = [...walkable].map((tileKey) => tileKey.split(",").map(Number))
      .filter(([x, y]) => fits(x, y) && walkable.has(key(x - 1, y)) && !taken.has(key(x - 1, y)))
      .sort((a, b) => (a[0] - entry.x) ** 2 + (a[1] - entry.y) ** 2 - ((b[0] - entry.x) ** 2 + (b[1] - entry.y) ** 2));
    if (!candidates.length) {
      api.log?.(`EdgevilleHub: no free ground for the ${entry.name}`);
      return;
    }
    tile = { x: candidates[0][0], y: candidates[0][1] };
    for (const tileKey of footprint(tile.x, tile.y, sizeX, sizeY)) {
      taken.add(tileKey);
      walkable.delete(tileKey);
    }
    taken.add(key(tile.x - 1, tile.y));
  }
  const location = new core.Location(tile.x, tile.y, entry.z ?? 0);
  core.ObjectManager.register(new core.GameObject(entry.id, location, 10, entry.face ?? 0, null), true);
}

function hubLocation() {
  const tile = spawnTile ?? HUB.anchor;
  return new core.Location(tile.x, tile.y, HUB.spawn.z ?? 0);
}

// ---------------------------------------------------------------- login

/** True when no step in any direction is possible from the player's tile. */
function cannotStep(location) {
  const x = location.getX();
  const y = location.getY();
  const z = location.getZ();
  return [[1, 0], [-1, 0], [0, 1], [0, -1]].every(([dx, dy]) => !core.RegionManager.canMove(x, y, x + dx, y + dy, z, 1, 1, null));
}

/** Stuck in the hub area: boxed in where you stand, or on a tile the walk-check can't reach. */
function isStuckInHub(location) {
  const x = location.getX();
  const y = location.getY();
  if (location.getZ() !== 0 || x < HUB_BOX.minX || x > HUB_BOX.maxX || y < HUB_BOX.minY || y > HUB_BOX.maxY) return false;
  if (cannotStep(location)) return true;
  const { x: ax, y: ay } = HUB.anchor;
  const checked = Math.abs(x - ax) <= SEARCH_RADIUS && Math.abs(y - ay) <= SEARCH_RADIUS;
  return !!walkable && checked && !walkable.has(key(x, y));
}

/**
 * A character saved on a closed-in hub tile (before tiles were checked) is moved out. Checked
 * again two ticks after login, once the login has finished placing the player.
 */
/** Logged out in the old Edgeville hub, before the hub moved to its own courtyard. */
function inOldHub(location) {
  const box = HUB.oldHub;
  const x = location.getX();
  const y = location.getY();
  return !!box && location.getZ() === 0 && x >= box.minX && x <= box.maxX && y >= box.minY && y <= box.maxY;
}

function rescueStuckPlayer(player) {
  const check = () => {
    if (player.getAttribute(MOVED_ATTRIBUTE) !== true) {
      player.setAttribute(MOVED_ATTRIBUTE, true);
      if (inOldHub(player.getLocation())) {
        player.moveTo(hubLocation());
        player.sendMessage("<col=ff981f>The hub has moved to its own walled courtyard. Welcome home!</col>");
        return;
      }
    }
    if (!isStuckInHub(player.getLocation())) return;
    // The glory teleport tile always works; the computed spawn only when the walk-check did.
    player.moveTo(walkable ? hubLocation() : new core.Location(HUB.anchor.x, HUB.anchor.y, HUB.anchor.z ?? 0));
    player.sendMessage("You were stuck, so you've been moved to the hub.");
  };
  check();
  const task = new core.Task(2);
  task.execute = () => {
    task.stop();
    check();
  };
  api.getTaskManager().submit(task);
}

function giveStarterBox(player) {
  if (player.getAttribute(STARTER_ATTRIBUTE) === true) return;
  const box = new core.Item(HUB.starterBox.itemId, 1);
  if (player.getInventory().getFreeSlots() > 0) player.getInventory().add(box);
  else player.getBank(0).add(box);
  player.setAttribute(STARTER_ATTRIBUTE, true);
  player.sendMessage(IdleWorld.active()
    ? "<col=0000ff>Welcome to the Idle World! A Starter box has been added to your inventory: the tools and gear every new adventurer starts with.</col>"
    : "<col=0000ff>Welcome! A Starter box has been added to your inventory. Open it for coins and gear.</col>");
}

/**
 * Every quest that isn't one of the Quest Broker's key quests counts as done: marked complete
 * with its quest points only (no items, XP or scroll), so its unlocks and requirements are met.
 */
function completeOtherQuests(player) {
  if (IdleWorld.active()) {
    undoSilentQuestsOnce(player);
    return;
  }
  const keyQuests = new Set(HUB.quests.map((quest) => quest.name));
  const others = [...questStates(player).values()].filter((quest) => !quest.complete && !keyQuests.has(quest.name));
  if (others.length === 0) return;
  api.emitCustomEvent("quests:admin", { player, action: "complete-silent", keys: others.map((quest) => quest.key) });
}

/**
 * The Idle World sells every quest at the Quest Broker instead (hub/QuestCatalog.Hub.js). Older
 * Idle World saves had every quest outside the key list marked complete on login, with only its
 * quest points; once per character those go back to not started (their quest points too), so they
 * can be bought with their rewards. Key quests were only ever bought, so they stay.
 */
const IDLE_QUESTS_UNDONE_ATTRIBUTE = "hub:idle-quests-undone";
function undoSilentQuestsOnce(player) {
  if (player.getAttribute(IDLE_QUESTS_UNDONE_ATTRIBUTE) === true) return;
  player.setAttribute(IDLE_QUESTS_UNDONE_ATTRIBUTE, true);
  const keyQuests = new Set(HUB.quests.map((quest) => quest.name));
  const done = [...questStates(player).values()].filter((quest) => quest.complete && !keyQuests.has(quest.name));
  for (const quest of done) api.emitCustomEvent("quests:admin", { player, action: "reset", key: quest.key });
  if (done.length) player.sendMessage(`<col=0000ff>Quests are bought at the Quest Broker in the Idle World now: ${done.length} quests that were marked done for free are open again.</col>`);
}

/**
 * Once per character, the quest list starts with completed quests hidden, so it shows just the
 * key quests still to buy (every other quest is complete). Players can change it back in the
 * quest list's settings; this never overrides their choice afterwards.
 */
function hideCompletedQuestsOnce(player) {
  if (player.getAttribute(QUEST_FILTER_ATTRIBUTE) === true) return;
  player.setAttribute(QUEST_FILTER_ATTRIBUTE, true);
  const saved = player.getAttribute(SETTINGS_VALUES_ATTRIBUTE);
  const values = saved && typeof saved === "object" ? { ...saved } : {};
  values[`varbit:${HIDE_COMPLETED_VARBIT}`] = HIDE_COMPLETED_VALUE;
  player.setAttribute(SETTINGS_VALUES_ATTRIBUTE, values);
  // The migration clears 241-style values from older saves; this value is already 242-style.
  player.setAttribute(SETTINGS_QUEST_LIST_MIGRATED_ATTRIBUTE, true);
  player.getPacketSender().sendVarbit(HIDE_COMPLETED_VARBIT, HIDE_COMPLETED_VALUE);
}

function onLogin({ player }) {
  if (!player || player.isPlayerBot?.() === true) return;
  rescueStuckPlayer(player);
  giveStarterBox(player);
  completeOtherQuests(player);
  hideCompletedQuestsOnce(player);
  moveOldDefaultRateTo20(player);
}

/** 20x replaced 15x as the default: a player still on the old default moves up once. */
function moveOldDefaultRateTo20(player) {
  if (player.getAttribute(XP_RATE_V2_ATTRIBUTE) === true) return;
  player.setAttribute(XP_RATE_V2_ATTRIBUTE, true);
  const stored = Number(player.getAttribute(XP_RATE_ATTRIBUTE));
  if (!Number.isFinite(stored) || stored === 15) player.setAttribute(XP_RATE_ATTRIBUTE, HUB.xpRates.default);
}

// ---------------------------------------------------------------- starter box

function openStarterBox(event) {
  if (event.itemId !== HUB.starterBox.itemId || (event.option ? event.option !== "Open" : event.clickType !== 1)) return;
  event.handled = true;
  const { player } = event;
  const inventory = player.getInventory();
  const rows = IdleWorld.setting("starterBox", HUB.starterBox.items).map(([id, amount, , noted]) => {
    const definition = core.ItemDefinition.forId(id);
    const noteId = noted ? definition.getNoteId?.() : -1;
    const itemId = Number.isInteger(noteId) && noteId > 0 ? noteId : id;
    return { itemId, amount, stackable: amount > 1 || core.ItemDefinition.forId(itemId).isStackable() };
  });
  const slotsNeeded = rows.filter((row) => !(row.stackable && inventory.contains(row.itemId))).length - 1; // the box frees one
  if (inventory.getFreeSlots() < slotsNeeded) {
    player.sendMessage(`You need ${slotsNeeded} free inventory spaces to open the Starter box.`);
    return;
  }
  inventory.delete(HUB.starterBox.itemId, 1);
  for (const row of rows) inventory.add(new core.Item(row.itemId, row.amount));
  player.sendMessage(IdleWorld.active()
    ? "You open the Starter box: bronze tools and weapons, runes, bread and shrimps. Good luck!"
    : "You open the Starter box: coins, iron armour, ranged and magic starter gear. Good luck!");
}

// ---------------------------------------------------------------- shared helpers

function teleportTo(player, [label, x, y, z = 0]) {
  const destination = new core.Location(x, y, z);
  if (!core.TeleportHandler.checkReqs(player, destination)) return;
  // Through the shared confirm, as every chosen teleport (dangerous items, the Wilderness).
  core.TeleportHandler.confirm(player, destination, () => core.TeleportHandler.teleport(player, destination, core.TeleportType.NORMAL, false,
    () => player.sendMessage(`Welcome to ${label}.`)));
}

/** A paged chatbox menu: four entries a page plus More.../Back, since the menu holds five. */
function pagedMenu(player, title, entries, onPick, onBack, page = 0) {
  const perPage = MAX_OPTIONS - 1;
  const start = page * perPage;
  const pairs = [];
  for (const entry of entries.slice(start, start + perPage)) pairs.push(entry.label, () => onPick(entry));
  if (start + perPage < entries.length) {
    pairs.push("More...", () => pagedMenu(player, title, entries, onPick, onBack, page + 1));
  } else if (page > 0) {
    pairs.push("Back to start", () => pagedMenu(player, title, entries, onPick, onBack, 0));
  } else {
    pairs.push("Back", () => onBack());
  }
  api.sendMultiChatboxPrompt(player, title, ...pairs);
}

function formatCoins(amount) {
  if (amount >= 1_000_000) return `${amount / 1_000_000}m`;
  if (amount >= 1_000) return `${amount / 1_000}k`;
  return String(amount);
}

function openShop(player, role) {
  const shopId = shopIdByRole.get(role);
  if (shopId === undefined || !core.ShopManager.open(player, shopId)) {
    player.sendMessage("That shop isn't available right now.");
  }
}

// ---------------------------------------------------------------- Hub Guide

function teleportMenu(player) {
  const categories = Object.keys(HUB.teleports).map((name) => ({ label: name }));
  pagedMenu(player, "Where would you like to go?", categories,
    ({ label }) => destinationMenu(player, label), () => guideMenu(player));
}

function destinationMenu(player, category) {
  const entries = HUB.teleports[category].map((row) => ({ label: row[0], row }));
  pagedMenu(player, category, entries, ({ row }) => teleportTo(player, row), () => teleportMenu(player));
}

function xpRate(player) {
  const rate = Number(player.getAttribute(XP_RATE_ATTRIBUTE));
  return Number.isFinite(rate) && rate > 0 ? rate : HUB.xpRates.default;
}

function combatXpRate(player) {
  const rate = Number(player.getAttribute(COMBAT_XP_RATE_ATTRIBUTE));
  return Number.isFinite(rate) && rate > 0 ? rate : HUB.combatXpRates.default;
}

let combatSkills;
function isCombatSkill(skill) {
  combatSkills ??= new Set(COMBAT_SKILLS.map((name) => core.Skill[name]).filter((value) => value !== undefined));
  return combatSkills.has(skill);
}

const ratesLabel = (player) => `${xpRate(player)}x skills, ${combatXpRate(player)}x combat`;

function xpRateMenu(player) {
  api.sendMultiChatboxPrompt(player, `XP rates: ${ratesLabel(player)}`,
    `Skilling rate (${xpRate(player)}x)`, () => rateMenu(player, "skilling"),
    `Combat and Slayer rate (${combatXpRate(player)}x)`, () => rateMenu(player, "combat"),
    "Back", () => guideMenu(player));
}

function rateMenu(player, kind) {
  const combat = kind === "combat";
  const current = combat ? combatXpRate(player) : xpRate(player);
  const options = combat ? HUB.combatXpRates.options : HUB.xpRates.options;
  const entries = options.map((rate) => ({ label: rate === current ? `${rate}x (current)` : `${rate}x`, rate }));
  pagedMenu(player, `${combat ? "Combat" : "Skilling"} XP rate: ${current}x`, entries, ({ rate }) => {
    player.setAttribute(combat ? COMBAT_XP_RATE_ATTRIBUTE : XP_RATE_ATTRIBUTE, rate);
    player.sendMessage(combat
      ? `Your combat and Slayer XP rate is now ${rate}x.`
      : `Your skilling XP rate is now ${rate}x.`);
    api.emitCustomEvent("xp:rate-changed", { player, rate });
  }, () => xpRateMenu(player));
}

/** Your own XP rate, on top of the world's (world.local.json keeps that at 1). */
function applyXpRate(event) {
  if (!event.player || event.player.isPlayerBot?.() === true) return;
  if (IdleWorld.active()) return; // always 1x
  event.multiplier *= isCombatSkill(event.skill) ? combatXpRate(event.player) : xpRate(event.player);
}

function shopsMenu(player) {
  // The token stores have their own NPCs in the hub; the guide lists the rest.
  const OWN_NPC = new Set(["store-boss", "store-pvm", "store-skilling"]);
  const hidden = new Set([...IdleWorld.setting("hiddenShopRoles", []), ...removedRoles()]);
  const entries = HUB.shops.filter((shop) => !OWN_NPC.has(shop.role) && !hidden.has(shop.role)).map((shop) => ({ label: shop.name, role: shop.role }));
  pagedMenu(player, "Hub shops", entries, ({ role }) => openShop(player, role), () => guideMenu(player));
}

function guideMenu(player) {
  if (IdleWorld.active()) {
    api.sendMultiChatboxPrompt(player, "Hub Guide",
      "Teleports", () => teleportMenu(player),
      "Tasks, bosses and perks", () => progressMenu(player),
      "Shops", () => shopsMenu(player),
      "Nothing, thanks.", () => {});
    return;
  }
  api.sendMultiChatboxPrompt(player, "Hub Guide",
    "Teleports", () => teleportMenu(player),
    "Talents, tasks, bosses and perks", () => progressMenu(player),
    `Change my XP rates (${ratesLabel(player)})`, () => xpRateMenu(player),
    "Shops", () => shopsMenu(player),
    "Nothing, thanks.", () => {});
}

/** The custom progression windows (each plugin opens its own on "<feature>:open"). */
function progressMenu(player) {
  api.sendMultiChatboxPrompt(player, "Progress",
    // The Idle World's relics replaced talents (plugins/relics).
    IdleWorld.active() ? "Perk web" : "Talents", () => api.emitCustomEvent(IdleWorld.active() ? "relics:open" : "talents:open", { player }),
    "Achievements, feats and tasks", () => api.emitCustomEvent("progress:open", { player }),
    "Sacrifice altar", () => api.emitCustomEvent("sacrifice:open", { player }),
    "Prestige", () => api.emitCustomEvent("prestige:open", { player }),
    "More...", () => moreProgressMenu(player));
}

function moreProgressMenu(player) {
  api.sendMultiChatboxPrompt(player, "Progress",
    "Boss mastery", () => api.emitCustomEvent("boss-mastery:open", { player }),
    "The forge", () => api.emitCustomEvent("forge:open", { player }),
    "Take me to the AFK zone", () => api.emitCustomEvent("afk-zone:teleport", { player }));
}

// ---------------------------------------------------------------- Quest Broker

/** Registered quests by display name, from the quest plugin: { key, name, complete }. */
function questStates(player) {
  const request = { player };
  api.emitCustomEvent("quests:admin", request);
  return new Map((request.quests ?? []).map((quest) => [quest.name, quest]));
}

/** The Quest Broker's window (hub/QuestBroker.Hub.js): buy key quests you have the levels for. */
function questMenu(player) {
  QuestBroker.open(player);
}

// ---------------------------------------------------------------- wiring

/** Claims every option on this plugin's guide, shop and broker spawns before their native handlers. */
function claimHubNpc(event) {
  const role = roles.get(event.npc);
  if (!role) return;
  event.handled = true;
  if (role === "guide") api.emitCustomEvent("hub-menu:open", { player: event.player });
  else if (role === "quests") questMenu(event.player);
  else if (role === "prestige") api.emitCustomEvent("prestige:open", { player: event.player });
  else if (role.startsWith("open:")) api.emitCustomEvent(`${role.slice(5)}:open`, { player: event.player });
  else openShop(event.player, role);
}

/** An item used on an "open:<feature>" hub NPC goes to "<feature>:item-on" (item sacrifice). */
function itemOnHubNpc(event) {
  const role = roles.get(event.target);
  if (!role?.startsWith("open:")) return;
  event.handled = true;
  api.emitCustomEvent(`${role.slice(5)}:item-on`, { player: event.player, slot: event.slot, itemId: event.itemId });
}

/** The shop loader's own name key (ShopDefinitionLoader.normalizeItemName), so both pick the same item. */
const nameKey = (name) => String(name).toLowerCase().replace(/[’']/g, "").replace(/\b([a-z]+)s\b/g, "$1").replace(/[^a-z0-9+]+/g, "");
let itemIdsByName = null;

/** An item listed by name (or id) as the shop loader resolves it: the first cache item of that name. */
function itemIdOf(entry) {
  if (Number.isInteger(entry)) return entry;
  if (!itemIdsByName) {
    itemIdsByName = new Map();
    const { CacheDefinitions } = api.core;
    const count = CacheDefinitions.getCounts().items;
    for (let id = 0; id < count; id++) {
      const name = CacheDefinitions.getItem(id)?.name;
      if (name && !itemIdsByName.has(nameKey(name))) itemIdsByName.set(nameKey(name), id);
    }
  }
  return itemIdsByName.get(nameKey(entry)) ?? null;
}

/**
 * `"pricing": "ge"` shops charge each item's Grand Exchange buy price (the higher of its two quotes in
 * data/definitions/item-prices.json, as the GE plugin buys), so nothing bought here sells on the GE for
 * a profit. Items with no quote keep the shop's own price; an explicit `prices` entry wins.
 */
function gePrices(items, explicit = {}) {
  const quotes = readQuotes();
  const prices = {};
  for (const entry of items) {
    const id = itemIdOf(entry);
    const quote = id === null ? null : quotes[id];
    const values = [quote?.high, quote?.low].filter((value) => Number.isSafeInteger(value) && value > 0);
    if (values.length) prices[String(entry)] = Math.max(...values);
  }
  return { ...prices, ...explicit };
}

let quotesCache = null;
function readQuotes() {
  if (!quotesCache) {
    try {
      const file = require("node:path").resolve(process.cwd(), api.core.GameConstants.DEFINITIONS_DIRECTORY, "item-prices.json");
      quotesCache = JSON.parse(require("node:fs").readFileSync(file, "utf8")).data ?? {};
    } catch {
      quotesCache = {};
    }
  }
  return quotesCache;
}

/** Shops a world goes without, with their NPCs (the Idle World's token stores: plugins/gearunlocks). */
const removedRoles = () => new Set(IdleWorld.setting("removedShopRoles", []));

function hubShops() {
  const idleShops = IdleWorld.setting("shops", {});
  const removed = removedRoles();
  return HUB.shops.filter((shop) => !removed.has(shop.role)).map((shop) => ({ ...shop, ...(idleShops[shop.id] ?? {}) })).map(({ id, name, items, prices, stockAmount, currency, pricing }) => ({
    id, name, items, stockAmount, currency: currency ?? "COINS",
    prices: pricing === "ge" ? gePrices(items, prices) : prices,
  }));
}

/**
 * The portal nexus (custom): god portals on the courtyard's north side, each opening the teleport
 * window on one tab. Castle Wars keeps its own (it only answers inside its lobby).
 */
const PORTAL_TABS = { 4387: "bosses", 4408: "skilling", 4388: "wilderness", 4389: "minigames" };

function usePortal(event) {
  const { x, y } = event.location ?? {};
  if (!(x >= HUB_BOX.minX && x <= HUB_BOX.maxX && y >= HUB_BOX.minY && y <= HUB_BOX.maxY)) return false;
  const tab = PORTAL_TABS[event.objectId];
  if (!tab) return false;
  event.player.setAttribute("teleports:tab", tab);
  api.emitCustomEvent("teleports:open", { player: event.player, parts: [] });
  return true;
}

/** The notice board by the Hub Guide: Read opens the task board. */
const NOTICE_BOARD = 24098;

function readNoticeBoard(event) {
  const { x, y } = event.location ?? {};
  if (!(x >= HUB_BOX.minX && x <= HUB_BOX.maxX && y >= HUB_BOX.minY && y <= HUB_BOX.maxY)) return false;
  api.emitCustomEvent("task-board:open", { player: event.player });
  return true;
}

function hubCommand({ player }) {
  const location = hubLocation();
  teleportTo(player, ["Home", location.getX(), location.getY(), location.getZ()]);
  return true;
}

function xpCommand({ player }) {
  if (IdleWorld.active()) {
    player.sendMessage("The Idle World is always 1x.");
    return true;
  }
  xpRateMenu(player);
  return true;
}

function initialize(pluginApi) {
  api = pluginApi;
  core = pluginApi.core;
}

module.exports = {
  name: "EdgevilleHub",
  description: "Edgeville home hub: GE, bank, slayer masters, shops, Hub Guide (teleports, personal XP rate), Quest Broker and a starter box.",
  _test: { applyXpRate, hubShops, setCore: (value) => { core = value; } },
  register(pluginApi) {
    initialize(pluginApi);
    pluginApi.persistAttribute(XP_RATE_ATTRIBUTE, HUB.xpRates.default);
    pluginApi.persistAttribute(COMBAT_XP_RATE_ATTRIBUTE, HUB.combatXpRates.default);
    pluginApi.persistAttribute(STARTER_ATTRIBUTE, false);
    pluginApi.persistAttribute(XP_RATE_V2_ATTRIBUTE, false);
    pluginApi.persistAttribute(QUEST_FILTER_ATTRIBUTE, false);
    pluginApi.persistAttribute(IDLE_QUESTS_UNDONE_ATTRIBUTE, false);
    pluginApi.persistAttribute(MOVED_ATTRIBUTE, false);
    // "home:destination" { location }: every spellbook's Home Teleport lands in the hub.
    pluginApi.onCustomEvent("home:destination", (request) => { request.location = hubLocation(); });
    pluginApi.onCustomEvent("hub:shops", ({ player }) => shopsMenu(player));
    pluginApi.onCustomEvent("hub:xp-rate", ({ player }) => (IdleWorld.active() ? player.sendMessage("The Idle World is always 1x.") : xpRateMenu(player)));
    pluginApi.onCustomEvent("hub:guide-menu", ({ player }) => guideMenu(player));
    pluginApi.registerDefinitionSource("shops", { name: "edgeville-hub", load: hubShops });
    QuestBroker.attach(pluginApi, HUB.quests);
    pluginApi.onServerStartup(setupHub);
    pluginApi.onCustomEvent("presets:account-barred", barPresets);
    pluginApi.onObjectClick(Object.keys(PORTAL_TABS).map(Number), 1, usePortal);
    pluginApi.onObjectClick(NOTICE_BOARD, 1, readNoticeBoard);
    pluginApi.onPlayerLogin(onLogin);
    pluginApi.onBeforeNpcInteraction(claimHubNpc);
    pluginApi.onItemOnNpc(itemOnHubNpc);
    pluginApi.onItemAction(openStarterBox);
    pluginApi.onCanGainExperience(applyXpRate);
    // "xp:preview" { player, skill, multiplier }: the same bonus, with no XP gained (the XP lamp shows its real amount).
    pluginApi.onCustomEvent("xp:preview", applyXpRate);
    pluginApi.registerCommand("hub", hubCommand, undefined, "Teleport to the home hub");
    pluginApi.registerCommand("xp", xpCommand, undefined, "Change your XP rate");
  },
};
