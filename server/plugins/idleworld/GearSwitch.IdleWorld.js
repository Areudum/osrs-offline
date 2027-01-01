"use strict";

/**
 * Gear switches from the inventory (Idle World, custom). The away fight maths (SlayerAway.estimate,
 * so Slayer chains, plain fights, bosses and each member of a set boss or raid) try the gear you
 * wear and the switches the inventory holds, and fight each monster with the fastest:
 * - each weapon carried that you can wield is a switch, with the shield, ammo and armour pieces of
 *   its style carried where they beat what you wear for that style (by strength, ranged strength
 *   or magic damage, then accuracy), and its attack styles (melee: one per stab/slash/crush, the
 *   aggressive one first; ranged: rapid);
 * - a switch has to work: its level requirements, a boss gear lock (gear-locks:is-locked: locked
 *   gear is never worn), ammo the weapon fires, a charged powered staff, or for a staff that
 *   autocasts the best combat spell your spellbook, Magic level and the runes in the inventory or
 *   rune pouch allow (the staff's own runes count);
 * - a switch is used when it kills at least `MIN_GAIN` faster than what's worn; what's worn wins ties.
 * Each fight carries `loadout` { switched, style, speed, label, items, ammo: { id, perAttack } | null,
 * runes: [{ id, perAttack }] }: the supplies count its ammo and runes, the Boss log and the check-in
 * card say which switch is used where (`switchLine`). The worn gear is tried on a still character:
 * slots, weapon, attack style and spell are put back at once, and nothing is sent to the client.
 * The live autopilot equips the same switch when it engages a monster (`apply`) and puts the worn
 * gear back at a bank trip or when it stops (`restore`).
 */
const IdleWorld = require("./IdleWorld");
const AwaySupplies = require("./AwaySupplies.IdleWorld");

/** A switch must kill this much faster than the worn gear to be used. */
const MIN_GAIN = 1.02;
/** Inventory weapons tried, at most (the best few by their own bonuses). */
const MAX_WEAPONS = 6;
/** Loadouts tried per fight, at most, the worn one included. */
const MAX_OPTIONS = 14;
/** How long a player's switch list is kept while nothing they hold changes. */
const CACHE_MS = 5_000;
/** How many setups' switches are kept: your own and the companion's (plugins/companion). */
const CACHED = 5;
/** Bonus indices in an item definition's bonuses (BonusManager.update's order). */
const B = { STAB: 0, SLASH: 1, CRUSH: 2, MAGIC: 3, RANGE: 4, STRENGTH: 10, RANGED_STRENGTH: 11, MAGIC_DAMAGE: 12 };

let api;
let core;

function bind(pluginApi) {
  api = pluginApi;
  core = pluginApi.core;
  AwaySupplies.bind(pluginApi);
}

const itemName = (id) => core.ItemDefinition.forId(Number(id))?.getName?.() ?? `item ${id}`;
const empty = () => new core.Item(-1, 0);
const idOf = (item) => item?.getId?.() ?? -1;

function styleOfType(type) {
  if (type === core.CombatType.RANGED) return "ranged";
  if (type === core.CombatType.MAGIC) return "magic";
  return "melee";
}

/** How good an item is for a style: its strength bonus first, then its accuracy. */
function score(id, style) {
  if (!(id > 0)) return 0;
  const b = core.ItemDefinition.forId(id)?.getBonuses?.() ?? [];
  const at = (index) => Number(b[index]) || 0;
  if (style === "ranged") return at(B.RANGED_STRENGTH) + at(B.RANGE) / 2;
  if (style === "magic") return at(B.MAGIC_DAMAGE) * 3 + at(B.MAGIC) / 2;
  return at(B.STRENGTH) + Math.max(at(B.STAB), at(B.SLASH), at(B.CRUSH)) / 2;
}

/** The slot an item is worn in, or -1. */
const slotOf = (id) => Number(core.ItemDefinition.forId(id)?.getEquipmentType?.()?.getSlot?.() ?? -1);

/** Whether the player may wear this item now: its levels, boss gear locks, a world's own rules. */
function wearable(player, item) {
  const id = idOf(item);
  if (!(id > 0) || slotOf(id) < 0) return false;
  const definition = core.ItemDefinition.forId(id);
  if (!core.EquipmentRequirements.meets(player, definition)) return false;
  const lock = { player, itemId: id, locked: false, boss: null };
  api?.emitCustomEvent("gear-locks:is-locked", lock);
  if (lock.locked) return false;
  return core.PluginManager?.emitCanUseItem?.(player, id, "bonus") !== false;
}

/** A weapon's enchantments as one word, "" for none. */
const enchantedState = (item) => (item?.getMetaValue?.("trade-goods:enchantments") ?? []).join("+");

/** Pieces the inventory holds that could be worn, by slot (one of each item). */
function carried(player) {
  const bySlot = new Map();
  const seen = new Set();
  // Of two alike the enchanted one (plugins/tradegoods).
  const items = [...(player.getInventory?.()?.getItems?.() ?? [])].sort((a, b) => enchantedState(b).length - enchantedState(a).length);
  for (const item of items) {
    const id = idOf(item);
    if (!(id > 0) || seen.has(id) || !wearable(player, item)) continue;
    seen.add(id);
    const slot = slotOf(id);
    if (!bySlot.has(slot)) bySlot.set(slot, []);
    bySlot.get(slot).push(item);
  }
  return bySlot;
}

// ---------------------------------------------------------------- trying gear on

/**
 * Runs `fn` with the loadout worn (`loadout.slots`: [[slot, item]]; `fightType`; `autocast`; `spellbook`), then
 * puts everything back. Nothing is sent: the slots, weapon interface, attack style, spells and
 * bonuses are set directly and restored, and chat lines (a refused ammo check) are swallowed.
 */
function wearing(player, loadout, fn) {
  const equipment = player.getEquipment();
  const items = equipment.getItems();
  const combat = player.getCombat();
  const saved = {
    items: items.slice(), weapon: player.getWeapon(), fightType: player.getFightType(),
    autocast: combat.getAutocastSpell(), cast: combat.getCastSpell(), ammo: combat.getAmmunition(), ranged: combat.getRangedWeapon(),
    book: loadout?.spellbook ? player.getSpellbook() : null,
  };
  const ownMessage = Object.prototype.hasOwnProperty.call(player, "sendMessage") ? player.sendMessage : undefined;
  player.sendMessage = () => {};
  try {
    for (const [slot, item] of loadout?.slots ?? []) items[slot] = item ?? empty();
    const weaponChanged = idOf(items[core.Equipment.WEAPON_SLOT]) !== idOf(saved.items[core.Equipment.WEAPON_SLOT]);
    if (weaponChanged) {
      const weapon = items[core.Equipment.WEAPON_SLOT];
      const face = idOf(weapon) > 0 ? weapon.getDefinition?.()?.getWeaponInterface?.() : null;
      player.setWeapon(face && typeof face.getInterfaceId === "function" ? face : core.WeaponInterfaces.UNARMED);
      const types = fightTypesOf(player);
      player.setFightType(loadout?.fightType ?? types[0] ?? saved.fightType);
      combat.setAutocastSpell(loadout?.autocast ?? null);
    } else {
      if (loadout?.fightType) player.setFightType(loadout.fightType);
      if (loadout?.autocast !== undefined) combat.setAutocastSpell(loadout.autocast);
    }
    if (saved.book) player.setSpellbook(loadout.spellbook);
    combat.setCastSpell(null);
    core.BonusManager.update(player);
    // A powered staff casts its own spell (the maths read the selected one).
    const method = core.CombatFactory.getMethod(player);
    if (method?.poweredStaff && typeof method.builtInSpell === "function" && method.poweredStaffCharged?.(player)) {
      combat.setCastSpell(method.builtInSpell(player));
    }
    return fn(method);
  } finally {
    for (let slot = 0; slot < saved.items.length; slot++) items[slot] = saved.items[slot];
    player.setWeapon(saved.weapon);
    player.setFightType(saved.fightType);
    combat.setAutocastSpell(saved.autocast);
    combat.setCastSpell(saved.cast);
    combat.setAmmunition(saved.ammo);
    combat.setRangedWeapon(saved.ranged);
    if (saved.book) player.setSpellbook(saved.book);
    if (ownMessage === undefined) delete player.sendMessage; else player.sendMessage = ownMessage;
    core.BonusManager.update(player);
  }
}

/**
 * Runs `fn` with a worn, charged powered staff's built-in spell selected when no spell is (the
 * formulas read the selected spell: without it a trident's max hit would read 1), then puts it back.
 */
function withBuiltInSpell(player, fn) {
  const combat = player?.getCombat?.();
  if (!core || !combat || combat.getCastSpell() != null) return fn();
  let method = null;
  try { method = core.CombatFactory.getMethod(player); } catch { method = null; }
  if (!method?.poweredStaff || typeof method.builtInSpell !== "function" || !method.poweredStaffCharged?.(player)) return fn();
  combat.setCastSpell(method.builtInSpell(player));
  try {
    return fn();
  } finally {
    combat.setCastSpell(null);
  }
}

/** The worn weapon's attack styles (FightType). */
function fightTypesOf(player) {
  return Object.values(player.getWeapon?.()?.getFightType?.() ?? {}).filter((type) => type instanceof core.FightType);
}

/** The attack styles worth trying with a melee weapon: per bonus type, aggressive, then controlled, then accurate. */
function meleeTypes(player) {
  const order = [core.FightStyle.AGGRESSIVE, core.FightStyle.CONTROLLED, core.FightStyle.ACCURATE];
  const byBonus = new Map();
  for (const type of fightTypesOf(player)) {
    const rank = order.indexOf(type.getStyle());
    if (rank < 0) continue;
    const kept = byBonus.get(type.getBonusType());
    if (!kept || rank < order.indexOf(kept.getStyle())) byBonus.set(type.getBonusType(), type);
  }
  return [...byBonus.values()];
}

/** The combat spells a staff can autocast now from the spellbook in use, with the runes held: [{ spell, hit }]. */
function spellsNow(player) {
  const list = [];
  const magic = player.getSkillManager().getCurrentLevel(core.Skill.MAGIC);
  for (let index = 1; index <= 60; index++) {
    const spell = core.Autocasting.autocastSpell(index);
    if (!spell || typeof spell.maximumHit !== "function") continue;
    if (spell.getSpellbook?.() !== player.getSpellbook?.() || magic < spell.levelRequired()) continue;
    if (!core.Autocasting.canAutocast(player, spell) || !castable(player, spell)) continue;
    const hit = Number(spell.maximumHit()) || 0;
    if (hit > 0) list.push({ spell, hit });
  }
  return list;
}

/** The strongest of them; null when none. */
function bestSpell(player) {
  let best = null;
  for (const entry of spellsNow(player)) if (!best || entry.hit > best.hit) best = entry;
  return best?.spell ?? null;
}

/** An element's spells differ in what they're good against: the strongest of each few are tried. */
const SPELLS_TRIED = 4;

/**
 * Every way to attack in the gear worn now: [{ fightType?, autocast?, spellbook? }], to try inside
 * `wearing`. A staff that needs a spell gets the strongest ones of each spellbook open to the player
 * (`books`; else the one in use), as far as the inventory's runes go; [] when it has none to cast.
 */
function attacks(player, { books = false } = {}) {
  const method = core.CombatFactory.getMethod(player);
  if (method?.poweredStaff) return [{}];
  if (player.getEquipment().hasStaffEquipped()) {
    const Books = core.MagicSpellbook;
    const own = player.getSpellbook();
    const open = books ? [Books.NORMAL, Books.ANCIENT, Books.ARCEUUS].filter((book) => book && core.SpellbookLocks.spellbookLockedRefusal(player, book) === null) : [own];
    const list = [];
    for (const spellbook of open) {
      player.setSpellbook(spellbook);
      try {
        for (const { spell } of spellsNow(player).sort((a, b) => b.hit - a.hit).slice(0, SPELLS_TRIED)) list.push({ autocast: spell, spellbook });
      } finally {
        player.setSpellbook(own);
      }
    }
    return list;
  }
  const types = styleOfType(method?.type?.()) === "melee" ? meleeTypes(player) : fightTypesOf(player).filter((type) => type.isRapid()).slice(0, 1);
  return types.length ? types.map((fightType) => ({ fightType })) : [{}];
}

/** Whether the inventory (or the rune pouch) holds a cast's runes, and the spell's worn items are on. */
function castable(player, spell) {
  try {
    const required = spell.itemsRequired(player);
    if (Array.isArray(required) && required.length) {
      const consume = spell.itemsToConsume(player, required);
      const short = core.Spell.inventoryShortfall(player, consume);
      if (short.length && !core.PluginManager.checkSpellRuneSource(player, short)) return false;
    }
    const worn = spell.equipmentRequired(player);
    return !(Array.isArray(worn) && worn.length && !player.getEquipment().containsAllItem(worn));
  } catch {
    return false;
  }
}

/**
 * What the worn loadout fights with: its style, speed and what an attack uses (AwaySupplies.perAttack:
 * ammo, runes, charges, a blowpipe's scales), and `cannot` when it can't attack (no ammo or runes).
 */
function usage(player, method) {
  const style = styleOfType(method?.type?.());
  const out = { style, speed: Math.max(1, Number(player.getBaseAttackSpeed?.()) || 4), ammo: null, runes: [], extras: [], cannot: null };
  try {
    Object.assign(out, AwaySupplies.perAttack(player, method, style));
  } catch {
    // The worn gear's supplies can't be read: the fight is still worked out, using none.
  }
  return out;
}

/** What the worn gear fights with (usage), or null when it can't be read. */
function worn(player) {
  try {
    return usage(player, core.CombatFactory.getMethod(player));
  } catch {
    return null;
  }
}

// ---------------------------------------------------------------- the switches

/** The pieces of a style the switch wears: for each armour slot (and the shield), the best of worn and carried. */
function styleSlots(player, style, bySlot, twoHanded) {
  const E = core.Equipment;
  const worn = player.getEquipment().getItems();
  const slots = [];
  for (const slot of [E.HEAD_SLOT, E.CAPE_SLOT, E.AMULET_SLOT, E.BODY_SLOT, E.SHIELD_SLOT, E.LEG_SLOT, E.HANDS_SLOT, E.FEET_SLOT, E.RING_SLOT]) {
    if (slot === E.SHIELD_SLOT && twoHanded) { slots.push([slot, null]); continue; }
    let best = worn[slot];
    let bestScore = score(idOf(best), style);
    for (const item of bySlot.get(slot) ?? []) {
      const value = score(idOf(item), style);
      if (value > bestScore) { best = item; bestScore = value; }
    }
    if (best !== worn[slot]) slots.push([slot, best]);
  }
  return slots;
}

/** The ammo a ranged switch fires: the worn ammo or one carried, the best it can fire. */
function ammoFor(player, slots, bySlot) {
  const E = core.Equipment;
  const choices = [player.getEquipment().getItems()[E.AMMUNITION_SLOT], ...(bySlot.get(E.AMMUNITION_SLOT) ?? [])]
    .filter((item) => idOf(item) > 0)
    .sort((a, b) => score(idOf(b), "ranged") - score(idOf(a), "ranged"));
  for (const ammo of [null, ...choices]) {
    // null: the weapon fires itself (thrown, self-ammo, a loaded blowpipe), no ammo slot needed.
    const tried = ammo ? [...slots, [E.AMMUNITION_SLOT, ammo]] : slots;
    const fires = wearing(player, { slots: tried }, (method) => styleOfType(method?.type?.()) === "ranged" && core.CombatFactory.checkAmmo(player, 1, true));
    if (fires) return ammo ? [[E.AMMUNITION_SLOT, ammo]] : [];
  }
  return null;
}

/**
 * The switches the inventory makes: [{ key, slots, fightType, autocast, label, items }], each one
 * that can attack. Kept a few seconds while the worn and carried items stay the same.
 */
const cache = new WeakMap();
function switches(player) {
  const signature = [
    ...player.getEquipment().getItems().map((item) => `${idOf(item)}${enchantedState(item)}`),
    "|", ...(player.getInventory().getItems() ?? []).map((item) => `${idOf(item)}${enchantedState(item)}x${item?.getAmount?.() ?? 0}`),
    "|", ...["ATTACK", "STRENGTH", "RANGED", "MAGIC"].map((skill) => player.getSkillManager().getCurrentLevel(core.Skill[skill])),
    player.getSpellbook?.()?.toString?.() ?? "",
  ].join(",");
  if (!cache.has(player)) cache.set(player, new Map());
  const kept = cache.get(player);
  const hit = kept.get(signature);
  if (hit && Date.now() - hit.at < CACHE_MS) return hit.list;
  const list = build(player);
  kept.delete(signature);
  kept.set(signature, { at: Date.now(), list });
  if (kept.size > CACHED) kept.delete(kept.keys().next().value);
  return list;
}

function build(player) {
  const E = core.Equipment;
  const bySlot = carried(player);
  const weapons = (bySlot.get(E.WEAPON_SLOT) ?? [])
    .filter((item) => idOf(item) !== idOf(player.getEquipment().getItems()[E.WEAPON_SLOT]))
    .slice(0, MAX_WEAPONS);
  const list = [];
  for (const weapon of weapons) {
    const twoHanded = core.ItemDefinition.forId(idOf(weapon))?.isDoubleHanded?.() === true;
    const base = [[E.WEAPON_SLOT, weapon], ...(twoHanded ? [[E.SHIELD_SLOT, null]] : [])];
    // What the weapon is: a charged powered staff, a staff that autocasts, a ranged weapon, or melee.
    const kind = wearing(player, { slots: base }, (method) => {
      if (method?.poweredStaff) return method.poweredStaffCharged?.(player) ? { style: "magic" } : null;
      if (player.getEquipment().hasStaffEquipped()) {
        const spell = bestSpell(player);
        return spell ? { style: "magic", autocast: spell } : null;
      }
      const style = styleOfType(method?.type?.());
      return { style, types: style === "melee" ? meleeTypes(player) : fightTypesOf(player).filter((type) => type.isRapid()).slice(0, 1) };
    });
    if (!kind) continue;
    let slots = [...base, ...styleSlots(player, kind.style, bySlot, twoHanded).filter(([slot]) => !(twoHanded && slot === E.SHIELD_SLOT))];
    if (kind.style === "ranged") {
      const ammo = ammoFor(player, slots, bySlot);
      if (!ammo) continue;
      slots = [...slots, ...ammo];
    }
    const label = itemName(idOf(weapon));
    const items = slots.filter(([, item]) => idOf(item) > 0).map(([, item]) => idOf(item));
    const types = kind.types?.length ? kind.types : [undefined];
    for (const fightType of types) {
      list.push({ key: `${idOf(weapon)}:${fightType?.getChildId?.() ?? "-"}`, slots, fightType, autocast: kind.autocast, style: kind.style, label, items });
    }
  }
  return list.slice(0, MAX_OPTIONS - 1);
}

/**
 * The fastest way to fight, worn gear or a switch: `run()` is the fight maths for the monster,
 * worked out while the loadout is on. Returns its result with `loadout` (see the file comment).
 */
function best(player, run) {
  if (!core || typeof player?.getEquipment !== "function" || typeof player.getCombat !== "function") return run();
  let fight;
  try {
    fight = wearing(player, null, (method) => ({ ...run(), loadout: { switched: false, label: null, items: [], ...usage(player, method) } }));
  } catch {
    return run();
  }
  if (!IdleWorld.active() || typeof player.getInventory !== "function") return fight;
  // Worn gear with nothing to fire or cast (its ammo, runes or charges used up) can't attack.
  if (fight.loadout?.cannot) fight = { ...fight, killsPerHour: 0 };
  let options;
  try { options = switches(player); } catch { return fight; }
  for (const option of options) {
    let tried;
    try {
      tried = wearing(player, option, (method) => {
        const result = run();
        const used = usage(player, method);
        return result.killsPerHour > 0 && !used.cannot ? { ...result, loadout: { switched: true, key: option.key, label: option.label, items: option.items, ...used } } : null;
      });
    } catch {
      tried = null;
    }
    if (tried && tried.killsPerHour > (fight.killsPerHour > 0 ? fight.killsPerHour * MIN_GAIN : 0)
        && (!fight.loadout?.switched || tried.killsPerHour > fight.killsPerHour)) fight = tried;
  }
  if (fight.loadout?.switched) fight.loadout.option = options.find((option) => option.key === fight.loadout.key) ?? null;
  return fight;
}

/**
 * The fastest of these outfits ([{ slots, spell(player)? }]: everything worn, and a built-in spell),
 * in each of its weapon's attack styles. `run(style)` is the fight maths, worked out while it's on.
 */
function among(player, outfits, run) {
  let fastest = null;
  for (const { slots, spell } of outfits) {
    const ways = spell ? [{}] : wearing(player, { slots }, () => attacks(player));
    for (const way of ways) {
      const fight = wearing(player, { slots, ...way }, (method) => {
        if (spell) player.getCombat().setCastSpell(spell(player));
        const style = spell ? "magic" : styleOfType(method?.type?.());
        return { ...run(style), loadout: { switched: false, label: null, items: [], ...usage(player, method) } };
      });
      if (!fastest || fight.killsPerHour > fastest.killsPerHour) fastest = fight;
    }
  }
  return fastest;
}

// ---------------------------------------------------------------- saying so

const shortName = (name) => String(name ?? "").replace(/^Great Olm \((.*)\)$/, "the Olm's $1").replace(/^(.*) \((.*)\)$/, "$1 ($2)");

/** At most this many switch lines are shown (the Boss log on a phone, the check-in card). */
const MAX_LINES = 2;

/**
 * The switches a fight uses: [{ label, names, all }], one per switch weapon, `names` the members it
 * fights (a set boss's, the longest fights first; empty for a single monster), `all` when it fights
 * every one. [] in the worn gear.
 */
function switchEntries(fight) {
  if (!fight) return [];
  const members = fight.members ?? [{ name: null, loadout: fight.loadout }];
  const byLabel = new Map();
  // The longest fights first: where the switch matters most.
  for (const member of [...members].sort((a, b) => (b.fightTicks ?? 0) - (a.fightTicks ?? 0))) {
    if (!member.loadout?.switched) continue;
    if (!byLabel.has(member.loadout.label)) byLabel.set(member.loadout.label, []);
    if (member.name) byLabel.get(member.loadout.label).push(shortName(member.name));
  }
  return [...byLabel.entries()].slice(0, MAX_LINES)
    .map(([label, names]) => ({ label, names, all: !names.length || names.length === members.length }));
}

/** An entry in words, at most `most` names: "Trident of the swamp for the Olm's right claw and Tekton (+1 more)". */
function entryText({ label, names, all }, most = 2) {
  if (all) return label;
  const shown = names.slice(0, most).join(" and ");
  return `${label} for ${shown}${names.length > most ? ` (+${names.length - most} more)` : ""}`;
}

/** The switches a fight uses, short: ["Trident of the swamp for the Olm's right claw"]; [] in the worn gear. */
const switchTexts = (fight) => switchEntries(fight).map((entry) => entryText(entry));

/** switchTexts as lines: "Switch: Trident of the swamp for the Olm's right claw". */
const switchLines = (fight) => switchTexts(fight).map((text) => `Switch: ${text}`);

// ---------------------------------------------------------------- the live autopilot

/**
 * Puts on the switch the maths pick for `npcId` (the autopilot engaging a monster), from the
 * inventory, as equipping does by hand. `state` (the run's) remembers what was worn first, for
 * `restore`. Returns the switch's label, or null when the worn gear stays.
 */
function apply(player, npcId, state, estimate) {
  if (!IdleWorld.active()) return null;
  const fight = estimate(player, npcId);
  const option = fight?.loadout?.switched ? fight.loadout.option : null;
  if (!option) return null;
  if (!state.worn) state.worn = player.getEquipment().getItems().map(idOf);
  const wanted = option.slots.filter(([, item]) => idOf(item) > 0).map(([, item]) => idOf(item));
  // The weapon first (a two-handed one takes the shield off), then the rest.
  for (const id of wanted) equipFromInventory(player, id);
  if (option.autocast) core.Autocasting.setAutocast(player, option.autocast);
  if (option.fightType && fightTypesOf(player).includes(option.fightType)) {
    core.WeaponInterfaceManager.changeCombatStyle(player, option.fightType.getChildId());
  }
  return option.label;
}

/** Puts back what was worn before the autopilot's first switch (a bank trip, the run's end). */
function restore(player, state) {
  if (!state?.worn) return false;
  const worn = state.worn;
  state.worn = null;
  const now = player.getEquipment().getItems().map(idOf);
  let changed = false;
  const E = core.Equipment;
  // The weapon first, so a shield after a two-hander goes back on.
  const order = [E.WEAPON_SLOT, ...worn.map((_, slot) => slot).filter((slot) => slot !== E.WEAPON_SLOT)];
  for (const slot of order) {
    if (worn[slot] > 0 && now[slot] !== worn[slot] && equipFromInventory(player, worn[slot])) changed = true;
  }
  return changed;
}

function equipFromInventory(player, id) {
  const inventory = player.getInventory();
  const slot = inventory.getItems().findIndex((item) => idOf(item) === id);
  if (slot < 0) return false;
  core.EquipPacketListener.equip(player, id, slot, core.Inventory.INTERFACE_ID);
  return idOf(player.getEquipment().getItems()[slotOf(id)]) === id;
}

module.exports = { bind, best, among, worn, wearing, attacks, wearable, score, slotOf, styleOfType, usage, withBuiltInSpell, switchEntries, entryText, switchTexts, switchLines, apply, restore, MIN_GAIN, _test: { switches, wearing, cache } };
