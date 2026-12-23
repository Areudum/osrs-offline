/**
 * Gear unlocks' combat drops (Idle World only): a kill of a source's monster rolls each of its
 * items at 1 in `chance`, as a tertiary drop beside the monster's own table.
 * - Live: "npc-drops:add" (before the loot is reported, logged in the collection log, counted for
 *   Pity and doubled by Sharp Eye), where the monster stands in the source's area.
 * - Away: "npc-drops:offline-add" { player, npcId, drops }, one call per kill the payout rolls
 *   (Idle.plugin.js rolledLoot): the loot is banked and logged with the rest.
 * - The drop-rate rules ("npc-drops:chance": relics such as The Collector, sacrifice's Pity and
 *   boons, pet perks) raise an item's chance by its name, as they do for the monster's own table.
 * - "npc-drops:describe-rows": the rows join the monster's described table, so the drop viewer and
 *   the simulator show them and Pity counts them as uniques.
 * An item with `requires` rolls only once that item is owned (bank, inventory or worn); one with
 * `once` only while it isn't.
 * - The Abyss's ordinary essence pouches keep OSRS's rule, live and away: a pouch drops only while
 *   it's missing and every smaller one is owned, and none once the colossal pouch is.
 */
const Common = require("./Common.GearUnlocks");
const Caps = require("../../bonuses/Caps.Bonuses");

const SECTION = "Unique (Idle World gear)";
const DROP_COLOUR = "ef1020";
/** Rolls are forced in tests: (entry) -> true drops it. */
let forced = null;

const where = (npc) => {
  const location = npc?.getLocation?.();
  return location ? { x: location.getX(), y: location.getY(), z: location.getZ() } : null;
};
const nameOf = (npc, npcId) => (npc?.getCurrentDefinition?.() ?? npc?.getDefinition?.())?.getName?.()
  ?? Common.core.NpcDefinition.forId(npcId)?.getName?.() ?? null;

/** The drop-rate rules for this kill, asked as NpcDrops asks them, and capped the same way. */
function chanceRules(player, npc, npcId) {
  const rules = [];
  Common.api.emitCustomEvent("npc-drops:chance", { player, npc: npc ?? null, npcId, source: nameOf(npc, npcId), rules });
  return Caps.capDropRules(rules);
}

/** Whether `entry` drops on this kill: 1 in its chance, made likelier by the rules matching its name. */
function rolls(entry, rules) {
  if (forced) return forced(entry) === true;
  const boost = Caps.rulesMultiplier(rules, (rule) => typeof rule.pattern?.test === "function" && rule.pattern.test(entry.item));
  return Math.random() * entry.chance < Math.max(0, boost);
}

/**
 * Items dropped in the last minute: an away run banks its loot only after rolling every kill, so a
 * top found early in the run must unlock the elite top for the kills after it.
 */
const recent = new WeakMap(); // player -> Map(item name -> time)
const RECENT_MS = 60_000;
function hasFound(player, name) {
  const at = recent.get(player)?.get(name);
  return at !== undefined && Date.now() - at < RECENT_MS;
}
function noteFound(player, name) {
  if (!recent.has(player)) recent.set(player, new Map());
  recent.get(player).set(name, Date.now());
}

const has = (player, name) => hasFound(player, name) || Common.owns(player, name);

const POUCHES = ["Small pouch", "Medium pouch", "Large pouch", "Giant pouch"];
const COLOSSAL = "Colossal pouch";
let pouchIds = null;
/** Takes the pouches this player wouldn't get off a kill's drops (the table rolls each one every time). */
function trimPouches(player, drops) {
  pouchIds ??= POUCHES.map((name) => Common.itemId(name));
  if (!drops.some((drop) => pouchIds.includes(drop?.itemId))) return;
  const kept = drops.filter((drop) => {
    const size = pouchIds.indexOf(drop?.itemId);
    if (size < 0) return true;
    if (has(player, COLOSSAL) || has(player, POUCHES[size]) || !POUCHES.slice(0, size).every((name) => has(player, name))) return false;
    noteFound(player, POUCHES[size]);
    return true;
  });
  drops.splice(0, drops.length, ...kept);
}

/** The items one kill of `npcId` drops for this player: [{ itemId, amount }]. */
function roll(player, npc, npcId, at) {
  const entries = Common.entriesFor(npcId, at).filter((entry) => Number.isInteger(entry.id)
    && (!entry.requires || has(player, entry.requires)) && !(entry.once && has(player, entry.item)));
  if (!entries.length) return [];
  const rules = chanceRules(player, npc, npcId);
  const dropped = entries.filter((entry) => rolls(entry, rules));
  for (const entry of dropped) noteFound(player, entry.item);
  return dropped.map((entry) => ({ itemId: entry.id, amount: 1, entry }));
}

/** "npc-drops:add": a live kill. */
function liveKill(event) {
  const { player, npc, drops } = event;
  const npcId = Number.isInteger(event.npcId) ? event.npcId : npc?.getId?.();
  if (!Common.isRealPlayer(player) || !Array.isArray(drops) || !Number.isInteger(npcId)) return;
  const at = where(npc);
  if (!at) return;
  trimPouches(player, drops);
  Common.addKills(player, Common.sourcesFor(npcId, at));
  for (const drop of roll(player, npc, npcId, at)) {
    drops.push({ itemId: drop.itemId, amount: 1 });
    player.sendMessage(`<col=${DROP_COLOUR}>Gear unlock: ${drop.entry.item} drops!</col>`);
    Common.refreshOwned(player);
  }
}

/** "npc-drops:offline-add": one kill made while away. */
function awayKill(request) {
  const { player, drops } = request;
  const npcId = Number(request.npcId);
  if (!Common.isRealPlayer(player) || !Array.isArray(drops) || !Number.isInteger(npcId)) return;
  trimPouches(player, drops);
  Common.addKills(player, Common.sourcesFor(npcId));
  for (const drop of roll(player, null, npcId, null)) drops.push({ itemId: drop.itemId, amount: 1 });
}

/** "npc-drops:describe-rows" { npcId, rows }: the monster's gear unlock rows, as tertiary drops. */
function describeRows(request) {
  const npcId = Number(request?.npcId);
  if (!Number.isInteger(npcId) || !Array.isArray(request.rows)) return;
  for (const entry of Common.entriesFor(npcId)) {
    if (!Number.isInteger(entry.id)) continue;
    request.rows.push({
      item_id: entry.id, name: entry.item, quantity: [1, 1], weight: 1, out_of: entry.chance, rarity: 1 / entry.chance,
      section: SECTION, notes: entry.requires ? [`Only once you own a ${entry.requires}.`] : entry.once ? ["Only while you don't own one."] : [],
    });
  }
}

function attach(pluginApi) {
  pluginApi.onCustomEvent("npc-drops:add", liveKill);
  pluginApi.onCustomEvent("npc-drops:offline-add", awayKill);
  pluginApi.onCustomEvent("npc-drops:describe-rows", describeRows);
}

module.exports = { attach, roll, liveKill, awayKill, describeRows, force: (fn) => { forced = fn; } };
