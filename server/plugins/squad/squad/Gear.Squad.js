/**
 * What the companions wear: real items, moved between the player's bank and the companion.
 *
 * An item is in exactly one place. Each move takes it out of the bank first, checks it's gone, and
 * then stores it (id, amount, charges and all) in the squad's saved object, or the other way round;
 * both are written by the same player save, so a crash keeps both or neither. Moves run in the reward
 * scope (idle/RewardScope.Idle.js): idle mode doesn't measure them.
 *
 * A companion wears what the player could: levels, quests ("quest:can-equip") and boss gear locks, as
 * GearSwitch checks them. Ammo and thrown weapons are one piece on the companion: what they fire
 * comes from the bank.
 *
 * `dressed` puts a companion's things on the player for a moment, unseen, so the Idle World's own
 * fight maths (GearSwitch, SlayerAway) work out how they fight: the best of the worn weapon and the
 * backpack's for each monster, with the runes the bank has.
 */
const Roster = require("./Roster.Squad");
const GearSwitch = require("../../idleworld/GearSwitch.IdleWorld");
const SlayerAway = require("../../idleworld/SlayerAway.IdleWorld");
const RewardScope = require("../../idle/RewardScope.Idle");

const { DATA } = Roster;
/** How long a companion's fight against a monster is kept while nothing about it changes. */
const CACHE_MS = 15_000;
const CACHED = 400;
const RUNES = ["AIR_RUNE", "WATER_RUNE", "EARTH_RUNE", "FIRE_RUNE", "MIND_RUNE", "BODY_RUNE", "CHAOS_RUNE", "DEATH_RUNE", "BLOOD_RUNE", "SOUL_RUNE", "NATURE_RUNE", "LAW_RUNE", "ASTRAL_RUNE", "COSMIC_RUNE", "WRATH_RUNE"];

let api;
let core;
let slots; // the worn slots, in the order the window shows them
const bind = (pluginApi) => {
  api = pluginApi;
  core = pluginApi.core;
  const E = core.Equipment;
  slots = [
    { slot: E.HEAD_SLOT, name: "Head" }, { slot: E.CAPE_SLOT, name: "Cape" }, { slot: E.AMULET_SLOT, name: "Neck" }, { slot: E.AMMUNITION_SLOT, name: "Ammo" },
    { slot: E.WEAPON_SLOT, name: "Weapon" }, { slot: E.BODY_SLOT, name: "Body" }, { slot: E.SHIELD_SLOT, name: "Shield" }, { slot: E.LEG_SLOT, name: "Legs" },
    { slot: E.HANDS_SLOT, name: "Hands" }, { slot: E.FEET_SLOT, name: "Feet" }, { slot: E.RING_SLOT, name: "Ring" },
  ];
};
const SLOTS = () => slots;
const itemName = (id) => core.ItemDefinition.forId(Number(id))?.getName?.() ?? `item ${id}`;
const emptyItem = () => new core.Item(-1, 0);
const twoHanded = (id) => core.ItemDefinition.forId(Number(id))?.isDoubleHanded?.() === true;

// ---------------------------------------------------------------- the items themselves

/** The game item of a stored one, kept so its charges have one place; `keepItem` stores what changed. */
const live = new WeakMap(); // stored { id, amount, meta } -> Item
function itemOf(stored) {
  if (!(stored?.id > 0)) return null;
  if (!live.has(stored)) live.set(stored, new core.Item(stored.id, stored.amount ?? 1, stored.meta ?? null));
  return live.get(stored);
}
const store = (item) => ({ id: item.getId(), amount: item.getAmount(), meta: item.getMeta?.() ?? null });
/** Writes back what a fight did to the companion's items (a staff's charges, a blowpipe's darts). */
function keepItems(member) {
  for (const stored of [...Object.values(member.worn), ...member.pack]) {
    const item = live.get(stored);
    if (!item) continue;
    stored.id = item.getId();
    stored.amount = item.getAmount();
    stored.meta = item.getMeta?.() ?? null;
  }
}
const allOf = (member) => [...Object.values(member.worn), ...member.pack].filter((stored) => stored?.id > 0);

/** The bank's tabs, without the search results. */
const tabs = (player) => (player.getBanks?.() ?? []).filter((tab, index) => tab && index !== core.Bank.BANK_SEARCH_TAB_INDEX);
const amountIn = (player, id) => tabs(player).reduce((sum, tab) => sum + tab.getAmount(id), 0);

/** Takes one of an item out of the bank, as itself (charges kept); returns the Item, or null when it isn't there. */
function takeOut(player, id) {
  for (const tab of tabs(player)) {
    const slot = tab.getItems().findIndex((item) => item?.getId?.() === id && item.getAmount() > 0);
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

/** A stored item goes home; only then does it leave the companion (`forget`). */
function giveBack(player, stored, forget) {
  const item = itemOf(stored);
  if (!item || !putBack(player, item)) return false;
  forget();
  live.delete(stored);
  return true;
}

/** Whether the player could wear it now: levels, boss gear locks, quests. */
function allowed(player, item) {
  if (!item || !GearSwitch.wearable(player, item)) return false;
  return Roster.ask("quest:can-equip", { player, item, allow: true, messages: [] }).allow !== false;
}

const FULL = "Your bank is full.";
const scope = (player, fn) => RewardScope.run(player, fn);

/** Takes a worn piece off, to the bank. Returns a reason it can't, or null. */
function takeOff(player, member, slot) {
  if (member.trip) return `${member.name} is on a trip.`;
  const stored = member.worn[slot];
  if (!stored) return null;
  return scope(player, () => (giveBack(player, stored, () => { delete member.worn[slot]; }) ? null : FULL));
}

/** Puts a bank item on (what it replaces goes to the bank). Returns a reason it can't, or null. */
function wear(player, member, id) {
  if (member.trip) return `${member.name} is on a trip.`;
  return scope(player, () => {
    const E = core.Equipment;
    const slot = GearSwitch.slotOf(id);
    if (!(slot >= 0) || !allowed(player, new core.Item(id, 1))) return "You can't wear that yourself.";
    if (!(amountIn(player, id) > 0)) return `There's no ${itemName(id)} in your bank.`;
    const off = [slot];
    if (slot === E.WEAPON_SLOT && twoHanded(id)) off.push(E.SHIELD_SLOT);
    if (slot === E.SHIELD_SLOT && twoHanded(member.worn[E.WEAPON_SLOT]?.id)) off.push(E.WEAPON_SLOT);
    for (const worn of off) {
      const stored = member.worn[worn];
      if (stored && !giveBack(player, stored, () => { delete member.worn[worn]; })) return FULL;
    }
    const item = takeOut(player, id);
    if (!item) return `There's no ${itemName(id)} in your bank.`;
    member.worn[slot] = store(item);
    return null;
  });
}

/** Puts a bank item in the backpack. Returns a reason it can't, or null. */
function pack(player, member, id) {
  if (member.trip) return `${member.name} is on a trip.`;
  if (member.pack.length >= DATA.pack) return `${member.name}'s backpack is full.`;
  return scope(player, () => {
    if (!(GearSwitch.slotOf(id) >= 0) || !allowed(player, new core.Item(id, 1))) return "You can't wear that yourself.";
    const item = takeOut(player, id);
    if (!item) return `There's no ${itemName(id)} in your bank.`;
    member.pack.push(store(item));
    return null;
  });
}

/** Takes the backpack's item back to the bank. Returns a reason it can't, or null. */
function unpack(player, member, index) {
  if (member.trip) return `${member.name} is on a trip.`;
  const stored = member.pack[index];
  if (!stored) return null;
  return scope(player, () => (giveBack(player, stored, () => { member.pack.splice(index, 1); }) ? null : FULL));
}

/** Everything back to the bank, as far as it has room. */
function strip(player, member) {
  for (const slot of Object.keys(member.worn)) {
    const why = takeOff(player, member, slot);
    if (why) return why;
  }
  while (member.pack.length) {
    const why = unpack(player, member, member.pack.length - 1);
    if (why) return why;
  }
  return null;
}

/** What the bank has for a slot (null: anything worn, for the backpack), best first: [{ id, amount, score }]. */
function optionsFor(player, member, slot) {
  const weapon = itemOf(member.worn[core.Equipment.WEAPON_SLOT]);
  const style = weapon ? styleOf(player, member) : null;
  const seen = new Map();
  for (const tab of tabs(player)) {
    for (const item of tab.getItems()) {
      const id = item?.getId?.() ?? -1;
      if (!(id > 0) || !(item.getAmount() > 0)) continue;
      if (seen.has(id)) { seen.get(id).amount += item.getAmount(); continue; }
      const itemSlot = GearSwitch.slotOf(id);
      if (itemSlot < 0 || (slot !== null && itemSlot !== slot) || !allowed(player, item)) continue;
      const by = ["melee", "ranged", "magic"].map((each) => GearSwitch.score(id, each));
      const best = Math.max(...by);
      const own = style && itemSlot !== core.Equipment.WEAPON_SLOT ? GearSwitch.score(id, style) : best;
      seen.set(id, { id, slot: itemSlot, amount: item.getAmount(), score: own, best });
    }
  }
  return [...seen.values()].sort((a, b) => b.score - a.score || b.best - a.best);
}

/** The player's own worn gear, from the bank: puts on what's there; returns the names it lacks and a reason it stopped. */
function copyMine(player, member) {
  const missing = [];
  const E = core.Equipment;
  const worn = player.getEquipment().getItems().map((item, slot) => ({ slot, id: item?.getId?.() ?? -1 })).filter(({ id }) => id > 0)
    .sort((a, b) => Number(b.slot === E.WEAPON_SLOT) - Number(a.slot === E.WEAPON_SLOT));
  for (const { slot, id } of worn) {
    if (member.worn[slot]?.id === id) continue;
    if (!(amountIn(player, id) > 0) || !allowed(player, new core.Item(id, 1))) { missing.push(itemName(id)); continue; }
    const why = wear(player, member, id);
    if (why) return { missing, why };
  }
  return { missing, why: null };
}

/** How many weapons a style brings to the comparison, and how much ammo. */
const TRY = { weapons: 3, ammo: 4 };

/**
 * The bank's best set against a monster: the strongest weapons of each style and the best pieces for
 * them, fought out by the same maths as everything else; the winner is put on. Returns a reason it
 * found nothing, or null.
 */
function bestFromBank(player, member, npcId, override = null) {
  if (member.trip) return `${member.name} is on a trip.`;
  const E = core.Equipment;
  const options = optionsFor(player, member, null);
  const mine = allOf(member).map((stored) => ({ id: stored.id, slot: GearSwitch.slotOf(stored.id), own: stored }));
  const all = [...mine, ...options.filter(({ id }) => !mine.some((own) => own.id === id))];
  let best = null;
  for (const style of ["melee", "ranged", "magic"]) {
    const ranked = (slot, most) => all.filter((entry) => entry.slot === slot && GearSwitch.score(entry.id, style) > 0)
      .sort((a, b) => GearSwitch.score(b.id, style) - GearSwitch.score(a.id, style)).slice(0, most);
    const weapons = ranked(E.WEAPON_SLOT, TRY.weapons);
    if (!weapons.length) continue;
    const things = [...weapons, ...(style === "ranged" ? ranked(E.AMMUNITION_SLOT, TRY.ammo) : [])];
    for (const { slot } of slots) if (slot !== E.WEAPON_SLOT && slot !== E.AMMUNITION_SLOT) things.push(...ranked(slot, 1));
    const items = things.map((entry) => (entry.own ? itemOf(entry.own) : bankItem(player, entry.id)) ?? new core.Item(entry.id, 1));
    const fight = dressed(player, { worn: {}, items }, () => SlayerAway.estimate(player, npcId, override));
    if (fight.killsPerHour > 0 && fight.loadout?.option && (!best || fight.killsPerHour > best.killsPerHour)) best = fight;
  }
  if (!best) return "Nothing in your bank can hurt it.";
  const chosen = best.loadout.option.slots.filter(([, item]) => (item?.getId?.() ?? -1) > 0).map(([slot, item]) => [slot, item.getId()]);
  chosen.sort(([a], [b]) => Number(b === E.WEAPON_SLOT) - Number(a === E.WEAPON_SLOT));
  for (const [slot, id] of chosen) {
    if (member.worn[slot]?.id === id) continue;
    // One of the backpack's goes by way of the bank.
    const packed = member.pack.findIndex((stored) => stored.id === id);
    const why = (packed >= 0 && !(amountIn(player, id) > 0) ? unpack(player, member, packed) : null) ?? wear(player, member, id);
    if (why) return why;
  }
  return null;
}
const bankItem = (player, id) => tabs(player).flatMap((tab) => tab.getItems()).find((item) => item?.getId?.() === id && item.getAmount() > 0)?.clone().setAmount(1) ?? null;

// ---------------------------------------------------------------- how they fight

/**
 * Runs `fn` with a companion's things on the player: the worn pieces but the weapon, which waits in the
 * backpack with the switches, so the maths pick it and its attack style themselves (`armed` keeps it in
 * hand: for what the gear itself does, not a fight). Everything is put back, and nothing is sent.
 */
function dressed(player, { worn, items }, fn, { armed = false } = {}) {
  const E = core.Equipment;
  const inventory = player.getInventory();
  const carried = inventory.getItems();
  const weapon = worn[E.WEAPON_SLOT] ?? null;
  const set = player.getEquipment().getItems().map((_, slot) => [slot, slot === E.WEAPON_SLOT && !armed ? null : worn[slot] ?? null]);
  const runes = RUNES.map((name) => core.ItemIdentifiers[name]).filter((id) => id > 0 && amountIn(player, id) > 0).map((id) => new core.Item(id, 1_000_000));
  const bag = [...runes, ...(armed || !weapon ? [] : [weapon]), ...items];
  while (bag.length < carried.length) bag.push(emptyItem());
  inventory.setItems(bag);
  try {
    return GearSwitch.wearing(player, { slots: set }, fn);
  } finally {
    inventory.setItems(carried);
  }
}
function kitOf(member) {
  const worn = {};
  for (const [slot, stored] of Object.entries(member.worn)) worn[slot] = itemOf(stored);
  return { worn, items: member.pack.map(itemOf).filter(Boolean) };
}
const inKit = (player, member, fn, options) => dressed(player, kitOf(member), fn, options);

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
/** How the companion fights this monster at the full damage of its gear (SlayerAway.estimate's result). */
function fightOf(player, member, npcId, override = null, extra = "") {
  if (!fights.has(player)) fights.set(player, new Map());
  const kept = fights.get(player);
  const levels = ["ATTACK", "STRENGTH", "DEFENCE", "RANGED", "MAGIC"].map((skill) => player.getSkillManager().getCurrentLevel(core.Skill[skill])).join(".");
  const prayers = player.getPrayerActive().flatMap((on, id) => (on ? [id] : [])).join(".");
  const gear = allOf(member).map(({ id, meta }) => `${id}${meta ? JSON.stringify(meta) : ""}`).join(",");
  const key = [member.key, npcId, override?.hitpoints ?? "", extra, levels, prayers, gear].join("|");
  const known = kept.get(key);
  if (known && Date.now() - known.at < CACHE_MS) return known.fight;
  const fight = Roster.armed(member) ? fought(player, member, npcId, override) : { killsPerHour: 0, name: core.NpcDefinition.forId(npcId)?.getName?.() };
  kept.delete(key);
  kept.set(key, { at: Date.now(), fight });
  if (kept.size > CACHED) kept.delete(kept.keys().next().value);
  return fight;
}
function fought(player, member, npcId, override) {
  const best = inKit(player, member, () => SlayerAway.estimate(player, npcId, override));
  if (best.loadout?.switched) return best;
  // Bare hands won: its weapon can't attack (no arrows, no charges). Nobody goes punching bosses.
  const held = inKit(player, member, () => SlayerAway.estimate(player, npcId, override), { armed: true });
  if (held.killsPerHour > 0 && !held.loadout?.cannot) return held;
  return { ...held, killsPerHour: 0, loadout: { ...(held.loadout ?? {}), cannot: held.loadout?.cannot ?? held.cannot ?? null } };
}
const forgetFights = (player) => fights.delete(player);

/** The worn weapon's style: "melee", "ranged" or "magic". */
function styleOf(player, member) {
  try {
    return inKit(player, member, (method) => (player.getEquipment().hasStaffEquipped?.() ? "magic" : GearSwitch.styleOfType(method?.type?.())), { armed: true });
  } catch {
    return "melee";
  }
}

/** The worn pieces' bonuses added up, in an item's own order (BonusManager's). */
function bonuses(member) {
  const total = new Array(14).fill(0);
  for (const stored of Object.values(member.worn)) {
    const own = core.ItemDefinition.forId(stored.id)?.getBonuses?.() ?? [];
    for (let index = 0; index < total.length; index++) total[index] += Number(own[index]) || 0;
  }
  return total;
}

module.exports = {
  bind, SLOTS, itemName, itemOf, keepItems, allOf, tabs, amountIn, allowed, wear, takeOff, pack, unpack, strip, optionsFor, copyMine, bestFromBank,
  dressed, inKit, fightOf, forgetFights, steady, styleOf, bonuses,
};
