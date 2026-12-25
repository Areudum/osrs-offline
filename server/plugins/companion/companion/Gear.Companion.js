/**
 * What the companion wears: real items out of the player's bank, in a set for each combat style.
 *
 * - `items` holds the things themselves, one of each at most; `sets` only name them, so one pair of
 *   Barrows gloves can be in all three sets and is still one pair. What no set names goes home.
 * - An item is in exactly one place. Each move takes it out of the bank first, checks it's gone, and
 *   then stores it (id, amount, charges and all), or the other way round; both are in the same player
 *   save, so a crash keeps both or neither. What the bank has no room for waits in `owed`.
 *   Moves run in the reward scope (idle/RewardScope.Idle.js): idle mode doesn't measure them.
 * - It wears what the player could: levels, quests ("quest:can-equip") and boss gear locks. Ammo and
 *   thrown weapons are one piece on it: what they fire comes from the bank.
 *
 * `dressed` puts a set on the player for a moment, unseen, so the Idle World's own fight maths work
 * out how it fights, with every attack style, and every spell the player could cast with the
 * bank's runes on any spellbook open to them.
 */
const State = require("./State.Companion");
const Power = require("./Power.Companion");
const GearSwitch = require("../../idleworld/GearSwitch.IdleWorld");
const SlayerAway = require("../../idleworld/SlayerAway.IdleWorld");
const RewardScope = require("../../idle/RewardScope.Idle");
const Drinks = require("../../tradegoods/tradegoods/Drinks.TradeGoods");
const Enchantments = require("../../tradegoods/tradegoods/Enchantments.TradeGoods");

const { STYLES } = State;
/** How long a fight against a monster is kept while nothing about it changes. */
const CACHE_MS = 15_000;
const CACHED = 600;
const RUNES = ["AIR_RUNE", "WATER_RUNE", "EARTH_RUNE", "FIRE_RUNE", "MIND_RUNE", "BODY_RUNE", "CHAOS_RUNE", "DEATH_RUNE", "BLOOD_RUNE", "SOUL_RUNE", "NATURE_RUNE", "LAW_RUNE", "ASTRAL_RUNE", "COSMIC_RUNE", "WRATH_RUNE"];

let core;
let slots; // the worn slots, in the order the window shows them
const bind = (pluginApi) => {
  core = pluginApi.core;
  Power.bind(pluginApi);
  const E = core.Equipment;
  slots = [
    { slot: E.HEAD_SLOT, name: "Head" }, { slot: E.CAPE_SLOT, name: "Cape" }, { slot: E.AMULET_SLOT, name: "Neck" }, { slot: E.AMMUNITION_SLOT, name: "Ammo" },
    { slot: E.WEAPON_SLOT, name: "Weapon" }, { slot: E.BODY_SLOT, name: "Body" }, { slot: E.SHIELD_SLOT, name: "Shield" }, { slot: E.LEG_SLOT, name: "Legs" },
    { slot: E.HANDS_SLOT, name: "Gloves" }, { slot: E.FEET_SLOT, name: "Boots" }, { slot: E.RING_SLOT, name: "Ring" },
  ];
};
const SLOTS = () => slots;
const weaponSlot = () => core.Equipment.WEAPON_SLOT;
const slotOf = (id) => Power.slotOf(id);
const { weaponStyle } = Power;
const itemName = (id) => core.ItemDefinition.forId(Number(id))?.getName?.() ?? `item ${id}`;
const emptyItem = () => new core.Item(-1, 0);
const { twoHanded } = Power;

// ---------------------------------------------------------------- the items themselves

/** The game item of a stored one, kept so its charges have one place; `keepItems` stores what changed. */
const live = new WeakMap(); // stored { id, amount, meta } -> Item
function itemOf(stored) {
  if (!(stored?.id > 0)) return null;
  if (!live.has(stored)) live.set(stored, new core.Item(stored.id, stored.amount ?? 1, stored.meta ?? null));
  return live.get(stored);
}
const store = (item) => ({ id: item.getId(), amount: item.getAmount(), meta: item.getMeta?.() ?? null });
/** Writes back what a fight did to its items (a staff's charges, a blowpipe's darts, an emptied staff). */
function keepItems(companion) {
  for (const [key, stored] of Object.entries(companion.items)) {
    const item = live.get(stored);
    if (!item) continue;
    stored.amount = item.getAmount();
    stored.meta = item.getMeta?.() ?? null;
    if (item.getId() === stored.id) continue;
    // It became another item: the sets follow it (unless it already has one of those: this one stays filed as it was).
    if (companion.items[item.getId()]) continue;
    stored.id = item.getId();
    delete companion.items[key];
    companion.items[stored.id] = stored;
    for (const style of STYLES) for (const [slot, id] of Object.entries(companion.sets[style])) if (id === Number(key)) companion.sets[style][slot] = stored.id;
  }
}
const allOf = (companion) => Object.values(companion.items);
/** The items of a set, by slot: { slot: Item }. */
const wornOf = (companion, style) => Object.fromEntries(Object.entries(companion.sets[style]).map(([slot, id]) => [slot, itemOf(companion.items[id])]).filter(([, item]) => item));
const idsOf = (companion, style) => Object.values(companion.sets[style]);
/** The sets that name an item. */
const usedBy = (companion, id) => STYLES.filter((style) => idsOf(companion, style).includes(id));
/** Stored items that no set names. */
const unused = (companion) => allOf(companion).filter(({ id }) => !usedBy(companion, id).length);

/** The bank's tabs, without the search results. */
const tabs = (player) => (player.getBanks?.() ?? []).filter((tab, index) => tab && index !== core.Bank.BANK_SEARCH_TAB_INDEX);
const amountIn = (player, id) => tabs(player).reduce((sum, tab) => sum + tab.getAmount(id), 0);

/** Takes one of an item out of the bank, as itself (charges kept); returns the Item, or null when it isn't there. */
function takeOut(player, id) {
  for (const tab of tabs(player)) {
    const has = (item) => item?.getId?.() === id && item.getAmount() > 0;
    // Of two alike the enchanted one (plugins/tradegoods).
    const enchanted = tab.getItems().findIndex((item) => has(item) && Enchantments.isEnchanted(item));
    const slot = enchanted >= 0 ? enchanted : tab.getItems().findIndex(has);
    if (slot < 0) continue;
    const item = tab.getItems()[slot].clone().setAmount(1);
    const before = tab.getAmount(id);
    tab.deleteAtSlot(slot, 1);
    return before - tab.getAmount(id) === 1 ? item : null;
  }
  return null;
}

/** Puts an item in the bank; false (and nothing moved) when it has no room. */
function putBack(player, item) {
  const bank = player.getBank(core.Bank.getTabForItem(player, item.getId()));
  if (bank.getAddableAmount(item) < item.getAmount()) return false;
  const before = bank.getAmount(item.getId());
  bank.add(item.clone(), true);
  return bank.getAmount(item.getId()) - before === item.getAmount();
}

/** Whether the player could wear it now: levels, boss gear locks, quests. */
function allowed(player, item) {
  if (!item || !GearSwitch.wearable(player, item)) return false;
  return State.ask("quest:can-equip", { player, item, allow: true, messages: [] }).allow !== false;
}

const scope = (player, fn) => RewardScope.run(player, fn);

/** Tries `owed` again: what the bank has room for now goes in. Returns how many still wait. */
function returnOwed(player) {
  const state = State.stateOf(player);
  if (!state.owed.length) return 0;
  scope(player, () => {
    // From the end, each leaving the list the moment it's in the bank.
    for (let index = state.owed.length - 1; index >= 0; index--) {
      const item = itemOf(state.owed[index]);
      if (item && putBack(player, item)) state.owed.splice(index, 1);
    }
  });
  return state.owed.length;
}
function owedLine(player) {
  const { owed } = State.stateOf(player);
  if (!owed.length) return null;
  const names = [...new Set(owed.map(({ id }) => itemName(id)))];
  return `Your bank is full: ${owed.length} item${owed.length === 1 ? "" : "s"} wait for you (${names.slice(0, 3).join(", ")}${names.length > 3 ? "..." : ""}). Make room and they go in.`;
}

/** Sends home what no set names any more. */
function tidy(player, companion) {
  const state = State.stateOf(player);
  for (const stored of unused(companion)) {
    keepItems(companion);
    delete companion.items[stored.id];
    state.owed.push(stored);
  }
  if (returnOwed(player)) State.say(player, owedLine(player));
}

/** Whether the bank could take one of each of these (`taken`: once the last of this one has left it). */
function roomFor(player, ids, taken = null) {
  const need = ids.filter((id) => !(amountIn(player, id) > 0)).length;
  return need <= core.Bank.freeSlots(player) + (taken && amountIn(player, taken) === 1 ? 1 : 0);
}

// ---------------------------------------------------------------- the sets

const FULL = "Your bank is full.";
const away = (companion) => (companion.trip ? `${companion.name} is away. Call them back first.` : null);

/** What putting an item in a set takes off it: the slots emptied. */
function displaces(set, id) {
  const E = core.Equipment;
  const slot = slotOf(id);
  const off = [slot];
  if (slot === E.WEAPON_SLOT && twoHanded(id)) off.push(E.SHIELD_SLOT);
  if (slot === E.SHIELD_SLOT && twoHanded(set[E.WEAPON_SLOT])) off.push(E.WEAPON_SLOT);
  return off.filter((each) => set[each]);
}
/** The power a set gains when an item goes in, what it takes off counted. */
function gainOf(set, id, style) {
  if (set[slotOf(id)] === id) return 0;
  return Power.partOf(id, style) - displaces(set, id).reduce((sum, slot) => sum + Power.partOf(set[slot], style), 0);
}
function place(set, id) {
  for (const slot of displaces(set, id)) delete set[slot];
  set[slotOf(id)] = id;
}
/** Puts these items (already the companion's) in every set they add power to, `except` one. */
function spread(companion, ids, except = null) {
  const E = core.Equipment;
  // Weapons first: a shield only counts beside a one-handed one.
  const order = [...ids].sort((a, b) => Number(slotOf(b) === E.WEAPON_SLOT) - Number(slotOf(a) === E.WEAPON_SLOT));
  for (const style of STYLES) {
    if (style === except) continue;
    for (const id of order) if (gainOf(companion.sets[style], id, style) > 1e-9) place(companion.sets[style], id);
  }
}

/** Gives an item to a set (from the bank, or shared with another set). Returns a reason it can't, or null. */
function give(player, companion, style, id) {
  const why = away(companion);
  if (why) return why;
  return scope(player, () => {
    const E = core.Equipment;
    const slot = slotOf(id);
    const own = !!companion.items[id];
    if (!(slot >= 0) || !allowed(player, itemOf(companion.items[id]) ?? new core.Item(id, 1))) return "You can't wear that yourself.";
    if (slot === E.WEAPON_SLOT && weaponStyle(id) !== style) return `That weapon goes in the ${weaponStyle(id)} set.`;
    if (slot === E.AMMUNITION_SLOT && style !== "ranged") return "Ammo goes in the ranged set.";
    if (!own && !(amountIn(player, id) > 0)) return `There's no ${itemName(id)} in your bank.`;
    // Tried on a copy: what would have to go home needs room there first (the item itself may leave some).
    const sets = structuredClone(companion.sets);
    const trial = { sets, items: { ...companion.items, [id]: companion.items[id] ?? { id, amount: 1 } } };
    place(sets[style], id);
    spread(trial, [id], style);
    const home = unused(trial).map((stored) => stored.id);
    if (home.length && !roomFor(player, home, own ? null : id)) return FULL;
    if (!own) {
      const item = takeOut(player, id);
      if (!item) return `There's no ${itemName(id)} in your bank.`;
      companion.items[id] = store(item);
    }
    companion.sets = sets;
    tidy(player, companion);
    return null;
  });
}

/** Takes a piece out of one set; it goes to the bank when no other set wears it. Returns a reason it can't, or null. */
function takeOff(player, companion, style, slot) {
  const why = away(companion);
  if (why) return why;
  const id = companion.sets[style][slot];
  if (!id) return null;
  return scope(player, () => {
    if (usedBy(companion, id).length === 1 && !roomFor(player, [id])) return FULL;
    delete companion.sets[style][slot];
    tidy(player, companion);
    return null;
  });
}

/** Everything back to the bank, as far as it has room. Returns a reason it stopped, or null. */
function strip(player, companion) {
  const why = away(companion);
  if (why) return why;
  for (const { id } of allOf(companion)) {
    const stopped = scope(player, () => {
      if (!roomFor(player, [id])) return FULL;
      for (const style of STYLES) for (const [slot, each] of Object.entries(companion.sets[style])) if (each === id) delete companion.sets[style][slot];
      tidy(player, companion);
      return null;
    });
    if (stopped) return stopped;
  }
  return null;
}

/** What the bank has that could be worn, by id: Map(id -> amount). */
function wearables(player) {
  const seen = new Map();
  for (const tab of tabs(player)) {
    for (const item of tab.getItems()) {
      const id = item?.getId?.() ?? -1;
      if (!(id > 0) || !(item.getAmount() > 0)) continue;
      if (seen.has(id)) seen.set(id, seen.get(id) && seen.get(id) + item.getAmount());
      else seen.set(id, slotOf(id) >= 0 && allowed(player, item) ? item.getAmount() : 0);
    }
  }
  return new Map([...seen].filter(([, amount]) => amount > 0));
}
/** The styles a piece adds power to: "Melee only", "Works for every set". */
function stylesOf(id) {
  return STYLES.filter((style) => Power.partOf(id, style) >= 0.004);
}

/**
 * What could go in a slot of a set, best first: [{ id, gain (power, 0 to 1), styles, own (the companion has it in another set) }].
 * Ammo only when the set's weapon fires it.
 */
function optionsFor(player, companion, style, slot) {
  const E = core.Equipment;
  const set = companion.sets[style];
  const fits = (id) => slotOf(id) === slot && set[slot] !== id
    && (slot !== E.WEAPON_SLOT || weaponStyle(id) === style)
    && (slot !== E.AMMUNITION_SLOT || !set[E.WEAPON_SLOT] || fires(player, set[E.WEAPON_SLOT], id));
  const own = allOf(companion).filter(({ id }) => fits(id)).map(({ id }) => ({ id, own: true }));
  const banked = [...wearables(player).keys()].filter((id) => fits(id) && !companion.items[id]).map((id) => ({ id, own: false }));
  return [...own, ...banked].map((entry) => ({ ...entry, gain: gainOf(set, entry.id, style), styles: stylesOf(entry.id) }))
    .sort((a, b) => b.gain - a.gain || b.styles.length - a.styles.length);
}

/** Whether a weapon fires this ammo (`ammo` null: whether it needs none). */
const firing = new Map();
function fires(player, weapon, ammo) {
  const key = `${weapon}|${ammo ?? ""}`;
  if (!firing.has(key)) {
    const E = core.Equipment;
    const at = [[E.WEAPON_SLOT, new core.Item(weapon, 1)], [E.SHIELD_SLOT, null], [E.AMMUNITION_SLOT, ammo ? new core.Item(ammo, 100) : null]];
    let does = false;
    try { does = GearSwitch.wearing(player, { slots: at }, () => core.CombatFactory.checkAmmo(player, 1, true)); } catch { does = false; }
    firing.set(key, does);
  }
  return firing.get(key);
}

/**
 * Fills a set with the best pieces the bank (and the companion's other sets) have: the weapon, with a
 * shield or without and with ammo it can fire, that adds the most, then the best of every other slot.
 * Returns a reason nothing changed, or null.
 */
function bestFromBank(player, companion, style) {
  const why = away(companion);
  if (why) return why;
  const E = core.Equipment;
  const banked = [...wearables(player).keys()];
  const all = [...new Set([...allOf(companion).map(({ id }) => id), ...banked])];
  const part = (id) => Power.partOf(id, style);
  const bySlot = (slot) => all.filter((id) => slotOf(id) === slot && part(id) > 0).sort((a, b) => part(b) - part(a) || Number(idsOf(companion, style).includes(b)) - Number(idsOf(companion, style).includes(a)));
  const shield = bySlot(E.SHIELD_SLOT)[0] ?? null;
  const ammo = style === "ranged" ? bySlot(E.AMMUNITION_SLOT) : [];
  let best = null;
  for (const weapon of bySlot(E.WEAPON_SLOT)) {
    const fired = style === "ranged" && !fires(player, weapon, null) ? ammo.find((id) => fires(player, weapon, id)) : null;
    // A bow with nothing to fire is no weapon; a blowpipe may be empty now and still is.
    if (style === "ranged" && !fired && !fires(player, weapon, null) && !needsNone(weapon)) continue;
    const with2 = twoHanded(weapon) ? null : shield;
    const power = part(weapon) + (with2 ? part(with2) : 0) + (fired ? part(fired) : 0);
    if (!best || power > best.power + 1e-9) best = { power, wear: [weapon, with2, fired].filter(Boolean) };
  }
  const wanted = [...(best?.wear ?? (shield ? [shield] : []))];
  for (const { slot } of slots) if (![E.WEAPON_SLOT, E.SHIELD_SLOT, E.AMMUNITION_SLOT].includes(slot)) wanted.push(...bySlot(slot).slice(0, 1));
  if (!wanted.length) return "Your bank has nothing for this set.";
  let changed = false;
  for (const id of wanted) {
    if (idsOf(companion, style).includes(id)) continue;
    const stopped = give(player, companion, style, id);
    if (stopped) return stopped;
    changed = true;
  }
  return changed ? null : "This is the best your bank has.";
}
const needsNone = (id) => Power.DATA.ownAmmo.some((name) => itemName(id).toLowerCase().includes(name));

const powerOf = (companion, style) => Power.powerOf(idsOf(companion, style), style);
const armed = (companion, style) => companion.sets[style][core.Equipment.WEAPON_SLOT] > 0;
const armedStyles = (companion) => STYLES.filter((style) => armed(companion, style));

// ---------------------------------------------------------------- how it fights

/**
 * Runs `fn` with a set on the player and the bank's runes in the backpack. Everything is put back, and
 * nothing is sent.
 */
function dressed(player, companion, style, fn) {
  const inventory = player.getInventory();
  const carried = inventory.getItems();
  const worn = wornOf(companion, style);
  const set = player.getEquipment().getItems().map((_, slot) => [slot, worn[slot] ?? null]);
  const bag = RUNES.map((name) => core.ItemIdentifiers[name]).filter((id) => id > 0 && amountIn(player, id) > 0).map((id) => new core.Item(id, 1_000_000));
  while (bag.length < carried.length) bag.push(emptyItem());
  inventory.setItems(bag);
  try {
    // Your overloads (plugins/tradegoods) are yours alone.
    return Drinks.suspended(() => GearSwitch.wearing(player, { slots: set }, fn));
  } finally {
    inventory.setItems(carried);
  }
}

/**
 * Runs `fn` with the player's own levels, neither boosted nor drained, and with these prayers on (none
 * otherwise): a trip goes by what the companion does for hours, not by the moment it's worked out.
 */
function steady(player, prayers, fn) {
  const skills = player.getSkillManager().getSkills();
  const { level } = skills;
  const active = player.getPrayerActive();
  skills.level = level.map((current, index) => (index === core.Skill.HITPOINTS.getIndex() ? current : skills.maxLevel[index]));
  const on = new Array(active.length).fill(false);
  for (const name of prayers) {
    const id = core.PrayerHandler?.[name.toUpperCase().replace(/ /g, "_")];
    if (Number.isInteger(id)) on[id] = true;
  }
  player.setPrayerActives(on);
  try { return fn(); } finally {
    skills.level = level;
    player.setPrayerActives(active);
  }
}

const fights = new WeakMap(); // player -> Map(key -> { at, fight })
/** How the companion fights this monster in a set at the full damage of its gear (SlayerAway.estimate's result). */
function fightOf(player, companion, style, npcId, override = null, extra = "") {
  if (!fights.has(player)) fights.set(player, new Map());
  const kept = fights.get(player);
  const levels = ["ATTACK", "STRENGTH", "DEFENCE", "RANGED", "MAGIC"].map((skill) => player.getSkillManager().getCurrentLevel(core.Skill[skill])).join(".");
  const prayers = player.getPrayerActive().flatMap((on, id) => (on ? [id] : [])).join(".");
  const gear = idsOf(companion, style).map((id) => `${id}${companion.items[id]?.meta ? JSON.stringify(companion.items[id].meta) : ""}`).join(",");
  const key = [style, npcId, override?.hitpoints ?? "", extra, levels, prayers, gear].join("|");
  const known = kept.get(key);
  if (known && Date.now() - known.at < CACHE_MS) return known.fight;
  const fight = armed(companion, style) ? fought(player, companion, style, npcId, override) : { killsPerHour: 0, name: core.NpcDefinition.forId(npcId)?.getName?.() };
  kept.delete(key);
  kept.set(key, { at: Date.now(), fight });
  if (kept.size > CACHED) kept.delete(kept.keys().next().value);
  return fight;
}
/** The best of its attack styles, or of the spells it could cast. */
function fought(player, companion, style, npcId, override) {
  return dressed(player, companion, style, () => {
    const ways = GearSwitch.attacks(player, { books: true });
    let best = null;
    for (const way of ways) {
      const fight = GearSwitch.wearing(player, way, () => SlayerAway.estimate(player, npcId, override));
      if (fight.loadout?.cannot) fight.killsPerHour = 0;
      if (!best || fight.killsPerHour > best.killsPerHour) best = { ...fight, way };
    }
    // A staff with no spell it could cast: it doesn't go hitting things with it.
    return best ?? { killsPerHour: 0, name: core.NpcDefinition.forId(npcId)?.getName?.(), loadout: { cannot: "runes" } };
  });
}
const forgetFights = (player) => fights.delete(player);

module.exports = {
  bind, Power, SLOTS, weaponSlot, slotOf, weaponStyle, itemName, itemOf, keepItems, allOf, idsOf, usedBy, unused, tabs, amountIn, allowed, returnOwed, owedLine, spread, give, takeOff, strip,
  optionsFor, stylesOf, gainOf, bestFromBank, powerOf, armed, armedStyles, dressed, steady, fightOf, forgetFights,
};
