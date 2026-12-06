"use strict";

/**
 * Autopilot (Idle World, custom): one click is enough. Attack a chicken and your character keeps
 * killing chickens; mine a rock and it keeps mining that ore; net a fishing spot and it keeps
 * fishing. While it runs it:
 * - fights the next monster of the same kind near where you started, picking up its loot;
 * - eats when hitpoints drop below half;
 * - when the inventory is full, or the food is gone and the bank has more, teleports to the
 *   hub's bank, banks everything but its supplies, takes the food it started with, and teleports
 *   back (in a private area such as a boss instance it banks where it stands instead);
 * - out of food with nothing in the bank and low on hitpoints, it teleports home and stops.
 * Walking, or clicking anything but the same kind of target, takes the controls back.
 * What it does is ordinary play, so the idle system measures it and keeps it going while you're away.
 */
const IdleWorld = require("./IdleWorld");
const Food = require("../items/Food.plugin");

const OFF_ATTRIBUTE = "autopilot:off";
const RADIUS = 12; // tiles from where the run started
const EAT_BELOW = 0.5; // of max hitpoints
const FLEE_BELOW = 0.3;
const EAT_COOLDOWN_TICKS = 3;
const STUCK_TICKS = 8; // gathering with no XP for this long: click again
const BANK_WAIT_TICKS = 2;
const GATHER_OBJECT = new Set(["mine", "chop down", "chop", "cut"]);
const GATHER_NPC = new Set(["net", "small net", "big net", "bait", "lure", "harpoon", "cage", "fish", "use-rod"]);

let api;
let core;
const runs = new Map(); // player -> run

const isReal = (player) => player?.isPlayer?.() === true && player.isPlayerBot?.() !== true;
const enabled = (player) => IdleWorld.active() && isReal(player) && player.getAttribute(OFF_ATTRIBUTE) !== true;
const live = (npc) => !!npc && npc.isRegistered?.() === true && npc.getHitpoints() > 0 && npc.isDyingFunction?.() !== true;
const near = (location, anchor, radius = RADIUS) => location.getZ() === anchor.z
  && Math.max(Math.abs(location.getX() - anchor.x), Math.abs(location.getY() - anchor.y)) <= radius;
const npcName = (npc, player) => (npc.getCurrentDefinition?.(player) ?? npc.getDefinition?.())?.getName?.() ?? "";
const where = (location) => ({ x: location.getX(), y: location.getY(), z: location.getZ() });

function message(player, text) {
  player.sendMessage(`<col=2f8f2f>${text}</col>`);
}

// ---------------------------------------------------------------- starting and stopping

function begin(player, run) {
  const previous = runs.get(player);
  runs.set(player, {
    ...run,
    area: player.getPrivateArea?.() ?? null,
    food: previous && previous.name === run.name ? previous.food : foodIn(player),
    lastXpTick: tick,
    lastClick: tick,
    lastEat: 0,
    phase: "run",
    issuing: false,
  });
  if (!previous || previous.name !== run.name) message(player, `Autopilot: ${run.kind === "combat" ? "fighting" : "gathering"} ${run.name}. Walk or click elsewhere to take over.`);
}

function stop(player, why) {
  const run = runs.get(player);
  if (!run) return;
  runs.delete(player);
  if (why) message(player, `Autopilot stopped: ${why}`);
}

function foodIn(player) {
  const food = new Map();
  for (const item of player.getInventory().getItems()) {
    const id = item?.getId?.() ?? -1;
    if (id >= 0 && Food.isFoodItem(id)) food.set(id, (food.get(id) ?? 0) + item.getAmount());
  }
  return food;
}

/** "Attack" clicked: fight this kind of monster until told otherwise. */
function attackClicked({ player, npc }) {
  if (!enabled(player) || !npc) return;
  const run = runs.get(player);
  if (run?.issuing) return;
  const location = player.getLocation();
  begin(player, { kind: "combat", npcId: npc.getId(), name: npcName(npc, player), anchor: where(location) });
}

function objectClicked(event) {
  const { player, object } = event;
  const run = runs.get(player);
  if (run?.issuing || !isReal(player)) return;
  const definition = event.definition ?? object?.getDefinition?.();
  const option = String(event.option ?? definition?.getActions?.()?.[event.clickType - 1] ?? "").toLowerCase();
  if (!enabled(player) || !GATHER_OBJECT.has(option)) {
    if (run) stop(player, null);
    return;
  }
  const name = definition?.getName?.() ?? definition?.name ?? "rocks";
  begin(player, { kind: "object", objectName: name, name, option: event.clickType, anchor: where(player.getLocation()), target: object });
}

function npcClicked(event) {
  const { player, npc } = event;
  const run = runs.get(player);
  if (run?.issuing || !isReal(player)) return;
  const definition = event.definition ?? npc?.getCurrentDefinition?.(player);
  const option = String(definition?.getActions?.()?.[event.clickType - 1] ?? "").toLowerCase();
  if (!enabled(player) || !GATHER_NPC.has(option)) {
    if (run) stop(player, null);
    return;
  }
  begin(player, { kind: "spot", npcId: npc.getId(), name: npcName(npc, player), option: event.clickType, anchor: where(player.getLocation()), target: npc });
}

function walked({ player }) {
  const run = runs.get(player);
  if (run && !run.issuing && run.phase === "run") stop(player, null);
}

// ---------------------------------------------------------------- each tick

let tick = 0;

function process({ player }) {
  const run = runs.get(player);
  if (!run || run.phase !== "run") return;
  if (player.getHitpoints() <= 0 || player.isDyingReturn?.()) return stop(player, null);
  if (player.isTeleportingReturn?.()) return;
  if (eat(player, run)) return;
  if (run.kind === "combat") return fight(player, run);
  return gather(player, run);
}

/** Below half hitpoints: eat. No food left: restock at the bank, or go home when that's empty too. */
function eat(player, run) {
  const hp = player.getHitpoints();
  const max = player.getSkillManager().getMaxLevel(core.Skill.HITPOINTS);
  if (hp >= max * EAT_BELOW) return false;
  if (tick - run.lastEat >= EAT_COOLDOWN_TICKS) {
    const items = player.getInventory().getItems();
    const slot = items.findIndex((item) => item && Food.isFoodItem(item.getId()));
    if (slot >= 0) {
      run.lastEat = tick;
      Food.eatSlot(player, slot);
      return false; // keep fighting: eating has its own delay
    }
  }
  if (foodInBank(player, run)) {
    bankTrip(player, run, "restocking food");
    return true;
  }
  if (hp < max * FLEE_BELOW && run.kind === "combat") {
    runs.delete(player);
    message(player, "Autopilot: out of food, so your character teleported home.");
    teleport(player, core.WorldDefinition.WORLD_SPAWN, null);
    return true;
  }
  return false;
}

function fight(player, run) {
  const combat = player.getCombat();
  const target = combat.getTarget();
  if (target && live(target)) return;
  if (loot(player, run)) return;
  if (inventoryFull(player)) return bankTrip(player, run, "the inventory is full");
  const next = nextNpc(player, run);
  if (!next) return;
  run.issuing = true;
  try {
    combat.attack(next);
  } finally {
    run.issuing = false;
  }
}

function nextNpc(player, run) {
  const location = player.getLocation();
  const { CombatFactory, CanAttackResponse } = core;
  const candidates = core.World.getNpcsNear(location, RADIUS * 2, run.area)
    .filter((npc) => live(npc) && npc.getId() === run.npcId && near(npc.getLocation(), run.anchor))
    .filter((npc) => {
      const fight = npc.getCombat();
      return (!fight.getTarget() || fight.getTarget() === player) && (!fight.getAttacker() || fight.getAttacker() === player);
    })
    .sort((a, b) => location.getDistance(a.getLocation()) - location.getDistance(b.getLocation()));
  return candidates.find((npc) => CombatFactory.canAttackPermission(player, npc, false, CombatFactory.getMethod(player))
    === CanAttackResponse.CAN_ATTACK) ?? null;
}

/** Picks up this player's drops around the fight, nearest first. True while it's busy looting. */
function loot(player, run) {
  const manager = api.getItemOnGroundManager();
  const location = player.getLocation();
  const piles = manager.ownedBy(player.getUsername())
    .filter((item) => item.getPrivateArea?.() === run.area && near(item.getPosition(), run.anchor, RADIUS + 2))
    .filter((item) => manager.inventoryCapacity(player, item.getItem()) > 0)
    .sort((a, b) => location.getDistance(a.getPosition()) - location.getDistance(b.getPosition()));
  if (piles.length === 0) return false;
  const pile = piles[0];
  const at = pile.getPosition();
  if (at.getX() === location.getX() && at.getY() === location.getY()) {
    // Everything on this tile in one go.
    for (const item of piles.filter((other) => other.getPosition().getX() === at.getX() && other.getPosition().getY() === at.getY())) {
      manager.pickup(player, item);
    }
    return true;
  }
  if (player.getMovementQueue().size() === 0) walkTo(player, run, at);
  return true;
}

function gather(player, run) {
  if (inventoryFull(player)) return bankTrip(player, run, "the inventory is full");
  if (player.getMovementQueue().size() > 0 || tick - run.lastClick < 2) return;
  // Straight on when the rock is mined out, the tree fell or the spot moved; after a while with no XP otherwise.
  if (!targetGone(run) && tick - run.lastXpTick < STUCK_TICKS) return;
  const target = run.kind === "object" ? nextObject(player, run) : nextSpot(player, run);
  run.lastXpTick = tick;
  run.lastClick = tick;
  if (!target) return;
  run.target = target;
  run.issuing = true;
  try {
    if (run.kind === "object") clickObject(player, target, run.option);
    else clickNpc(player, target, run.option);
  } finally {
    run.issuing = false;
  }
}

function targetGone(run) {
  const target = run.target;
  if (!target) return true;
  if (run.kind === "spot") return !target.isRegistered?.() || !near(target.getLocation(), run.anchor);
  return core.MapObjects.get(target.getId(), target.getLocation(), run.area) !== target;
}

function nextObject(player, run) {
  const location = player.getLocation();
  const { MapObjects } = core;
  let best = null;
  let bestDistance = Infinity;
  for (let dx = -RADIUS; dx <= RADIUS; dx += 1) {
    for (let dy = -RADIUS; dy <= RADIUS; dy += 1) {
      const tile = new core.Location(run.anchor.x + dx, run.anchor.y + dy, run.anchor.z);
      for (const object of MapObjects.getObjectsAt(tile, run.area) ?? []) {
        const definition = object.getDefinition?.();
        if ((definition?.getName?.() ?? definition?.name) !== run.objectName) continue;
        const action = String(definition.getActions?.()?.[run.option - 1] ?? "").toLowerCase();
        if (!GATHER_OBJECT.has(action)) continue;
        const distance = location.getDistance(tile) + (object === run.target ? 0.5 : 0); // spread over the rocks
        if (distance < bestDistance) { best = object; bestDistance = distance; }
      }
    }
  }
  return best;
}

function nextSpot(player, run) {
  const location = player.getLocation();
  return core.World.getNpcsNear(location, RADIUS * 2, run.area)
    .filter((npc) => npc.isRegistered?.() && npc.getId() === run.npcId && near(npc.getLocation(), run.anchor))
    .sort((a, b) => location.getDistance(a.getLocation()) - location.getDistance(b.getLocation()))[0] ?? null;
}

function clickObject(player, object, clickType) {
  const at = object.getLocation();
  player.getMovementQueue().walkToObject(object, {
    execute: () => api.emitObjectInteraction({
      player, object, objectId: object.getId(), clickType,
      location: where(at), sourceLocation: where(player.getLocation()), handled: false,
    }),
  });
}

function clickNpc(player, npc, clickType) {
  player.setMobileInteraction?.(npc);
  api.emitNpcInteraction({
    player, npc, npcId: npc.getId(), npcIndex: npc.getIndex(), clickType, location: where(npc.getLocation()), handled: false,
  });
}

function walkTo(player, run, location) {
  run.issuing = true;
  try {
    player.getMovementQueue().requestWalk(location);
  } finally {
    run.issuing = false;
  }
}

// ---------------------------------------------------------------- the bank trip

function inventoryFull(player) {
  return player.getInventory().getFreeSlots() === 0;
}

function bankTotal(player, id) {
  return (player.getBanks?.() ?? []).reduce((sum, tab) => sum + (tab?.getAmount?.(id) ?? 0), 0);
}

function foodInBank(player, run) {
  for (const id of run.food.keys()) if (bankTotal(player, id) > 0) return true;
  return false;
}

function teleport(player, location, onArrival) {
  const target = location.clone?.() ?? new core.Location(location.x, location.y, location.z);
  player.getCombat().reset?.();
  core.TeleportHandler.teleport(player, target, core.TeleportType.NORMAL, false, onArrival ?? undefined);
}

/**
 * Banks everything but the run's supplies (tools, runes, ammunition and food stay) and takes food
 * back up to what the run started with.
 */
function bank(player, run) {
  const inventory = player.getInventory();
  const keep = (id) => run.food.has(id) || isSupply(id) || isTool(id);
  for (const item of [...inventory.getItems()]) {
    const id = item?.getId?.() ?? -1;
    if (id < 0 || keep(id)) continue;
    const amount = inventory.getAmount(id);
    const tab = player.getBank(core.Bank.getTabForItem(player, id));
    if (!tab.contains(id) && tab.getFreeSlots() === 0) continue;
    inventory.delete(id, amount);
    tab.add(new core.Item(id, amount), true);
  }
  for (const [id, wanted] of run.food) {
    const missing = wanted - inventory.getAmount(id);
    let taken = 0;
    for (const tab of player.getBanks?.() ?? []) {
      if (taken >= missing || !tab) break;
      const have = Math.min(tab.getAmount(id), missing - taken, inventory.getFreeSlots());
      if (have <= 0) continue;
      tab.delete(id, have);
      inventory.adds(id, have);
      taken += have;
    }
  }
  inventory.refreshItems();
}

const SUPPLY_WORDS = /rune$|arrows?$|bolts$|dart$|javelin$|thrownaxe$|chinchompa$|fishing bait|sandworms/i;
function isSupply(id) {
  return SUPPLY_WORDS.test(core.ItemDefinition.forId(id).getName?.() ?? "");
}

const TOOL_WORDS = /pickaxe|axe$|harpoon|fishing rod|fly fishing rod|small fishing net|big fishing net|lobster pot|karambwan vessel|tinderbox|hammer|chisel|knife$/i;
function isTool(id) {
  return TOOL_WORDS.test(core.ItemDefinition.forId(id).getName?.() ?? "");
}

function bankTrip(player, run, why) {
  if (run.area) {
    // A boss instance: leaving would end it, so bank on the spot.
    player.performGraphic?.(new core.Graphic(111));
    bank(player, run);
    message(player, `Autopilot banked your loot (${why}).`);
    return;
  }
  run.phase = "bank";
  const back = new core.Location(run.anchor.x, run.anchor.y, run.anchor.z);
  teleport(player, core.WorldDefinition.WORLD_SPAWN, () => {
    const task = new core.Task(BANK_WAIT_TICKS, player.getIndex(), false);
    task.execute = () => {
      task.stop();
      if (runs.get(player) !== run || !player.isRegistered()) return;
      bank(player, run);
      teleport(player, back, () => {
        if (runs.get(player) !== run) return;
        run.phase = "run";
        run.lastXpTick = tick;
      });
    };
    api.getTaskManager().submit(task);
  });
}

// ---------------------------------------------------------------- wiring

function toggle({ player }) {
  const off = player.getAttribute(OFF_ATTRIBUTE) !== true;
  player.setAttribute(OFF_ATTRIBUTE, off);
  if (off) runs.delete(player);
  message(player, off ? "Autopilot is off: every action is one click." : "Autopilot is on: one click keeps it going.");
  return true;
}

function attach(pluginApi) {
  if (!IdleWorld.active()) return;
  api = pluginApi;
  core = pluginApi.core;
  api.persistAttribute(OFF_ATTRIBUTE, false);
  api.onNpcAttackOption(attackClicked);
  api.onBeforeObjectInteraction(objectClicked);
  api.onBeforeNpcInteraction(npcClicked);
  api.onWalkRoute(walked);
  api.onPlayerProcess(process);
  api.onExperienceGained(({ player }) => { const run = runs.get(player); if (run) run.lastXpTick = tick; });
  api.onPlayerDeath(({ player }) => stop(player, null));
  api.onPlayerLogout(({ player }) => runs.delete(player));
  const ticker = new core.Task(1, "idle-world-autopilot", false);
  ticker.execute = () => { tick += 1; };
  api.getTaskManager().submit(ticker);
  api.registerCommand("autopilot", toggle, undefined, "Turn the Idle World autopilot on or off");
}

module.exports = { attach, _test: { runs, bank, foodIn, nextNpc, loot } };
