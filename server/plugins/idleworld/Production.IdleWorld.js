"use strict";

/**
 * The autopilot for production skills (Idle World, custom): Fletching, Herblore, Cooking, Crafting,
 * Smithing, Firemaking, Prayer, Magic (spells on items), Runecraft. Do the action once by hand (use
 * an item on another, pick the product in the make menu, click the anvil, bury a bone, alch an
 * item) and the autopilot learns those clicks (the "player:client-input" packets that led to the
 * XP) and keeps going:
 * - when the action stops, it clicks the same way again, on the next slot that holds the same item
 *   (one bone, one alch at a time) or through the same make menu (make-all);
 * - when an input runs out, it banks in place with the teleport's look: the products go to the
 *   bank and the inventory is set back to what it held when you started (inputs and tools);
 * - with an input gone from the bank too, or a click that no longer gives XP, it stops and says why.
 * Walking, or a click of your own on something else, takes the controls back.
 * The run is ordinary play, bank trips included, so the idle system measures it as is and keeps
 * it going while you're away (plugins/idle).
 */
const PRODUCTION = new Set(["Fletching", "Herblore", "Cooking", "Crafting", "Smithing", "Firemaking", "Prayer", "Magic", "Runecrafting"]);
/** Clicks that start an action: on an inventory item, with one, or on a loc (range, anvil, altar, furnace). */
const STARTERS = new Set(["inventory_use_on", "widget_target", "item_on_object", "object_option", "inventory_action", "spell_on_object"]);
/** Follow-up clicks of the same action: the make menu, an anvil or furnace window, an amount typed in. */
const FOLLOW_UPS = new Set(["widget_action", "dialogue_amount", "dialogue_continue", "dialogue_input"]);
/** Bank windows (bank, its inventory side, the deposit box): banking isn't part of the action. */
const BANK_GROUPS = new Set([12, 15, 192]);
const LEARN_WINDOW_TICKS = 40; // the action's clicks must come at most this long before its first XP
const PRODUCING_TICKS = 6; // an input used up this recently: still making (smithing is 5 ticks an item)
const GIVE_UP_TICKS = 24; // no XP this long after clicking again: stop

let api;
let core;
let hooks; // { runs, begin, stop, bankTrip, message, tick: () => number, contents }
const learning = new WeakMap(); // player -> { starter, followUps, tick, inventory }
const injected = new WeakSet(); // packets the autopilot sent itself

const skillName = (skill) => skill?.getName?.() ?? String(skill);
const nameOf = (id) => core.ItemDefinition.forId(id).getName?.() ?? `item ${id}`;
const clone = (packet) => JSON.parse(JSON.stringify(packet));

/** Records the clicks of an action as they happen (not the autopilot's own). */
function clientInput({ player, packet }) {
  if (!player || !packet || injected.has(packet)) return;
  const run = hooks.runs.get(player);
  if (packet.type === "move" || packet.type.startsWith("bank_") || (packet.type === "widget_action" && BANK_GROUPS.has(packet.groupId))) {
    learning.delete(player);
    if (packet.type === "move" && run?.kind === "craft") hooks.stop(player, null);
    return;
  }
  if (STARTERS.has(packet.type)) {
    // A new action of your own replaces the run's: the next XP learns it.
    if (run?.kind === "craft") hooks.stop(player, null);
    learning.set(player, { starter: clone(packet), followUps: [], tick: hooks.tick(), inventory: hooks.contents(player) });
    return;
  }
  const learned = learning.get(player);
  if (learned && FOLLOW_UPS.has(packet.type) && learned.followUps.length < 4) learned.followUps.push(clone(packet));
}

/** XP in a production skill right after learned clicks starts a run (when nothing else runs). */
function experienceGained({ player, skill }) {
  if (!PRODUCTION.has(skillName(skill)) || hooks.runs.has(player) || !hooks.enabled(player)) return;
  const learned = learning.get(player);
  if (!learned || hooks.tick() - learned.tick > LEARN_WINDOW_TICKS) return;
  learning.delete(player);
  const setup = new Map([...learned.inventory].filter(([, amount]) => amount > 0));
  if (setup.size === 0) return;
  hooks.begin(player, {
    kind: "craft", name: `${skillName(skill)}`, skill: skillName(skill), anchor: hooks.where(player.getLocation()),
    macro: [learned.starter, ...learned.followUps], setup, pending: [], lastReplay: hooks.tick(), lastUsed: hooks.tick(),
    held: inputCount(player, setup), lastXp: [hooks.tick()], banked: false,
  });
  hooks.message(player, "It repeats the action, banks the products and restocks the inputs from your bank until they run out.");
}

/** How many of the setup's items the inventory holds now (falls while the action uses them up). */
function inputCount(player, setup) {
  const inventory = player.getInventory();
  let total = 0;
  for (const id of setup.keys()) total += inventory.getAmount(id);
  return total;
}

/** A setup item the inventory has run out of (an input: tools are never used up), or null. */
function missingInput(player, run) {
  const inventory = player.getInventory();
  for (const id of run.setup.keys()) if (inventory.getAmount(id) === 0) return id;
  return null;
}

function slotOf(player, itemId, not = -1) {
  const items = player.getInventory().getItems();
  for (let slot = 0; slot < items.length; slot += 1) if (slot !== not && items[slot]?.getId?.() === itemId) return slot;
  return -1;
}

/** The learned click again, pointed at slots that hold its items now; null when an item is gone. */
function retarget(player, packet) {
  const next = clone(packet);
  const items = player.getInventory().getItems();
  /** `holder[slotKey]` onto a slot holding `holder[itemKey]` (not slot `not`); false when there's none. */
  const fix = (holder, slotKey, itemKey, not = -1) => {
    const itemId = holder[itemKey];
    if (!(itemId >= 0)) return true;
    if (holder[slotKey] !== not && items[holder[slotKey]]?.getId?.() === itemId) return true;
    const slot = slotOf(player, itemId, not);
    if (slot < 0) return false;
    holder[slotKey] = slot;
    return true;
  };
  const INVENTORY = 149;
  switch (next.type) {
    case "inventory_use_on":
      if (!fix(next, "slot", "itemId")) return null;
      if (next.target?.kind === "inventory" && !fix(next.target, "slot", "itemId", next.slot)) return null;
      return next;
    case "widget_target": {
      const fromInventory = (next.sourceWidgetId >>> 16) === INVENTORY;
      if (fromInventory && !fix(next, "sourceSlot", "sourceItemId")) return null;
      if ((next.targetWidgetId >>> 16) === INVENTORY && !fix(next, "targetSlot", "targetItemId", fromInventory ? next.sourceSlot : -1)) return null;
      return next;
    }
    case "item_on_object":
    case "inventory_action":
      return fix(next, "slot", "itemId") ? next : null;
    default:
      return next;
  }
}

/** The wait before clicking again; content shortens a Runecraft lap ("idle-world:runecraft-lap", as away). */
function producingTicks(player, run) {
  if (run.skill !== "Runecrafting") return PRODUCING_TICKS;
  const lap = { player, seconds: PRODUCING_TICKS };
  api.emitCustomEvent("idle-world:runecraft-lap", lap);
  return Math.max(1, Math.round(lap.seconds));
}

/** Each tick of a production run: wait while it makes, click again when it stops, bank when an input is out. */
function craft(player, run) {
  const now = hooks.tick();
  if (run.pending.length) {
    const packet = retarget(player, run.pending.shift());
    if (!packet) { run.pending = []; return; }
    injected.add(packet);
    core.dispatchClientMessages?.(player, [packet]);
    return;
  }
  const held = inputCount(player, run.setup);
  if (held !== run.held) { run.held = held; run.lastUsed = now; }
  const lastXp = run.lastXp.at(-1);
  const oneClick = run.macro.length === 1;
  const producing = producingTicks(player, run);
  if (oneClick) {
    // One click, one action (bury a bone, alch, light a log): click again once it gave its XP,
    // or after a while if the click went nowhere.
    const answered = lastXp >= run.lastReplay;
    if (answered ? now - lastXp < 1 || now - run.lastReplay < 2 : now - run.lastReplay < producing) return;
  } else if (now - Math.max(run.lastUsed, lastXp) < producing) return;
  const missing = missingInput(player, run);
  if (missing !== null) {
    if (run.banked) return hooks.stop(player, `you're out of ${nameOf(missing)}.`);
    run.banked = true;
    return hooks.bankTrip(player, run, `out of ${nameOf(missing)}`);
  }
  if (now - lastXp > GIVE_UP_TICKS && now - run.lastReplay > GIVE_UP_TICKS / 2) {
    return hooks.stop(player, "the action stopped giving XP (it can't be repeated here).");
  }
  if (!oneClick && now - run.lastReplay < 2) return;
  run.lastReplay = now;
  run.pending = run.macro.slice();
}

/** XP of the run's skill: the action is going. */
function xpTick(player, skill) {
  const run = hooks.runs.get(player);
  if (run?.kind !== "craft" || skillName(skill) !== run.skill) return;
  const now = hooks.tick();
  run.lastXp = [...run.lastXp.slice(-3), now];
  run.banked = false;
}

function attach(pluginApi, autopilotHooks) {
  api = pluginApi;
  core = pluginApi.core;
  hooks = autopilotHooks;
  api.onCustomEvent("player:client-input", clientInput);
  api.onExperienceGained((event) => { xpTick(event.player, event.skill); experienceGained(event); });
}

module.exports = { attach, craft, PRODUCTION, _test: { retarget, missingInput, clientInput, experienceGained, learning, injected } };
