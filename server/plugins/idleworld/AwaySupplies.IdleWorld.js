"use strict";

/**
 * What an attack uses while away (Idle World, custom): one model for every fight away, Slayer
 * chains and plain fights (FightSupplies.IdleWorld.js) and boss and raid runs (BossAway.IdleWorld.js).
 * Read while the fight's loadout is worn (GearSwitch.IdleWorld.js `usage`), from the same rules
 * live combat pays by:
 * - ranged: the ammo the weapon fires (the ammo slot, or the weapon slot for thrown weapons) times
 *   the arrows a shot fires, of which a share is kept: 20% of a shot breaks and (80 - recovery)%
 *   lands on the floor, where `recovery` is live's CombatFactory.ammoRecovery with the loadout on
 *   (Ava's attractor 60, accumulator 72, assembler 80; a Ranging or max cape as an accumulator, as
 *   an assembler after Vorkath's head; Dizana's quiver its own; none under a metal body). Content
 *   that saves a shot outright ("combat:ammo-saving", "ranged:ammo-saving": talents, relics) is
 *   taken at its average. Weapons whose ammo a plugin owns answer for themselves
 *   ("idle-world:supplies-per-attack", below): chinchompas (one a throw, never recovered), the
 *   toxic blowpipe (its darts and scales), Dizana's quiver, salamanders' tar, crystal bows and
 *   other charge bows (no ammo);
 * - magic: the autocast spell's runes (a staff's or tome's own already left out), less the average
 *   a cast saves ("magic:rune-saving": the Kodai wand, the Staff of the dead, talents, relics);
 *   a powered staff spends a charge a cast ("powered-staff:spell"), less what "combat:consume-charge"
 *   saves on average.
 * The saving events are asked in their average form: { expected: true, keep: 1 }, each listener
 * multiplying `keep` by the share it doesn't save instead of rolling.
 *
 * Supplies are taken from where the player keeps them: the inventory, the rune pouch (runes), the
 * bank, then what's worn (the ammo slot, a thrown weapon's stack); an entry a plugin answers for
 * (a blowpipe's darts) carries its own `have` and `take`.
 *
 * "idle-world:supplies-per-attack" { player, weaponId, style, recovery, kept(name, fields), handled,
 * ammo, items }: a plugin that owns the weapon's ammo sets `handled`, `ammo` (the main ammo: null for
 * none) and `items` (anything else an attack uses), each { key, id, label, perAttack, kind, have?,
 * take? } (`have(player)`, `take(player, amount)` -> taken, for supplies kept off the item lists).
 *
 * "idle-world:away-supplies" { player, npcId, fight, attacks, ticksPerKill, items }: emitted for each fight away
 * with the per-kill list (`perKill`), so more consumables can be added (a dwarf multicannon's
 * cannonballs, CannonAway.IdleWorld.js: { key, id, label, perKill, kind: "cannonballs", optional,
 * records, have, take }). An `optional` supply running out ends only its own part, never the run
 * (FightSupplies.consume `state.cannonOut`); `records`: its `take(player, amount, used)` notes what
 * it took in `used` itself; `unit`: how much of it is one item to look at (an overload is paid by the
 * tick, 3,000 a vial); `outNote`: what the recap says once it's out.
 */

let api;
let core;

function bind(pluginApi) {
  api = pluginApi;
  core = pluginApi.core;
}

const idOf = (item) => item?.getId?.() ?? -1;
const itemName = (id) => core.ItemDefinition.forId(Number(id))?.getName?.() ?? `item ${id}`;
const BREAK_PERCENT = 20;

/**
 * The share a chance-based saving event keeps on average: the event asked with `expected`, each
 * listener multiplying `keep` by what it doesn't save (1: nothing saved).
 */
function kept(player, name, fields = {}) {
  const request = { player, saved: false, skip: false, amount: 1, extra: 0, ...fields, expected: true, keep: 1 };
  try {
    api?.emitCustomEvent(name, request);
  } catch {
    return 1;
  }
  const keep = Number(request.keep);
  return Number.isFinite(keep) ? Math.max(0, Math.min(1, keep)) : 1;
}

function isRune(id) {
  const definition = core.ItemDefinition.forId(Number(id));
  return definition?.isStackable?.() === true && / rune$/i.test(definition?.getName?.() ?? "");
}

/**
 * What one attack uses with the worn gear (call inside GearSwitch's `wearing`): { ammo, runes,
 * extras, cannot } with `cannot` the reason the loadout can't attack ("ammo", "runes", "charges").
 */
function perAttack(player, method, style) {
  const out = { ammo: null, runes: [], extras: [], cannot: null };
  if (!core) return out;
  const equipment = player.getEquipment();
  const items = equipment.getItems();
  const E = core.Equipment;
  const weapon = items[E.WEAPON_SLOT];
  const weaponId = idOf(weapon);
  const recovery = style === "ranged" ? Math.max(0, Math.min(100, Number(core.CombatFactory.ammoRecovery(player)) || 0)) : 0;
  const request = { player, weaponId, style, recovery, kept: (name, fields) => kept(player, name, fields), handled: false, ammo: null, items: [] };
  api?.emitCustomEvent("idle-world:supplies-per-attack", request);
  if (request.handled) {
    out.ammo = request.ammo ?? null;
    out.extras = request.items ?? [];
    if (request.cannot) out.cannot = request.cannot;
    return out;
  }
  // Anything else an attack uses, answered without taking the weapon over (a tome's charges).
  out.extras = request.items ?? [];
  if (style === "melee") return out;
  if (style === "ranged") return rangedUse(player, out, weapon, recovery);
  if (method?.poweredStaff) return staffUse(player, out);
  return runeUse(player, out);
}

/** Core ranged weapons: ammo from the ammo slot or a thrown weapon's own stack. */
function rangedUse(player, out, weapon, recovery) {
  const E = core.Equipment;
  const items = player.getEquipment().getItems();
  const ranged = player.getCombat().getRangedWeapon?.();
  const R = core.RangedWeapon;
  // Bows that spend charges, not ammo (the crystal bow's are on the bow; Webweaver and Craw's ether).
  if (R && [R.CRYSTAL_BOW, R.WEBWEAVER_BOW, R.CRAWS_BOW].includes(ranged)) return out;
  if (!core.CombatFactory.checkAmmo(player, 1, true)) {
    out.cannot = "ammo";
    return out;
  }
  const thrown = idOf(weapon) > 0 && weapon.getDefinition?.()?.isStackable?.() === true;
  const ammoItem = thrown ? weapon : items[E.AMMUNITION_SLOT];
  const id = idOf(ammoItem);
  if (!(id > 0)) return out;
  let shots = 1;
  try { shots = Math.max(1, Number(core.RangedCombatMethod.arrowsPerShot(player)) || 1); } catch { shots = 1; }
  // A shot saved outright, then each arrow rolled: 20% breaks, (80 - recovery)% lands on the floor.
  const lost = (BREAK_PERCENT + Math.max(0, 80 - recovery)) / 100;
  const perAttack = shots * kept(player, "combat:ammo-saving", { weaponId: idOf(weapon) })
    * kept(player, "ranged:ammo-saving", { itemId: id, amount: shots }) * lost;
  out.ammo = { id, perAttack };
  return out;
}

/** A powered staff: a charge a cast, kept on the staff. */
function staffUse(player, out) {
  const request = { player, spell: null };
  api?.emitCustomEvent("powered-staff:spell", request);
  const item = request.item;
  if (!request.spell || !item || typeof request.setCharges !== "function") return out;
  const staffId = idOf(item);
  out.extras.push({
    key: `charges-${staffId}`, id: null, label: `${itemName(staffId)} charges`, kind: "charges",
    perAttack: kept(player, "combat:consume-charge", { itemId: staffId }),
    have: () => Math.max(0, Number(request.chargesOf?.()) || 0),
    take: (_player, amount) => {
      const before = Math.max(0, Number(request.chargesOf?.()) || 0);
      const taken = Math.min(before, Math.max(0, Math.floor(amount)));
      if (taken > 0) request.setCharges(before - taken);
      return taken;
    },
  });
  if (!(Number(request.chargesOf?.()) > 0)) out.cannot = "charges";
  return out;
}

/** The autocast spell's runes, less what a cast saves on average. */
function runeUse(player, out) {
  const spell = player.getCombat().getAutocastSpell?.();
  if (!spell) return out;
  let runes = [];
  try { runes = spell.itemsToConsume?.(player) ?? []; } catch { runes = []; }
  const keep = runes.length ? kept(player, "magic:rune-saving", { offensive: true, spell }) : 1;
  for (const rune of runes) {
    const id = rune?.getId?.() ?? rune?.id;
    const amount = Number(rune?.getAmount?.() ?? rune?.amount) || 0;
    if (id > 0 && amount > 0) out.runes.push({ id, perAttack: amount * keep });
  }
  return out;
}

// ---------------------------------------------------------------- per kill

/**
 * A loadout's supplies for `attacks` attacks: [{ key, id, label, kind, perKill, have?, take? }],
 * one per supply (the same item from two loadouts added up).
 */
function forAttacks(loadout, attacks, into = new Map()) {
  if (!loadout || !(attacks > 0)) return into;
  const add = (entry, kind) => {
    if (!entry || !(entry.perAttack > 0)) return;
    const key = entry.key ?? `item-${entry.id}`;
    const kept = into.get(key);
    if (kept) kept.perKill += entry.perAttack * attacks;
    else into.set(key, { ...entry, key, kind: entry.kind ?? kind, label: entry.label ?? itemName(entry.id), perKill: entry.perAttack * attacks });
  };
  add(loadout.ammo, "ammo");
  for (const rune of loadout.runes ?? []) add(rune, "runes");
  for (const extra of loadout.extras ?? []) add(extra, "ammo");
  return into;
}

/** The away hook for more consumables (cannonballs, overloads): "idle-world:away-supplies". `ticksPerKill`: a kill's whole time. */
function hooked(player, npcId, fight, attacks, list, ticksPerKill = 0) {
  const request = { player, npcId, fight, attacks, ticksPerKill, items: list };
  api?.emitCustomEvent("idle-world:away-supplies", request);
  return (request.items ?? list).filter((entry) => entry && entry.perKill > 0);
}

// ---------------------------------------------------------------- holding and taking

/** The rune pouch's count of a rune ("rune-pouch:supply"), 0 without a pouch. */
function pouchHas(player, id) {
  const request = { player, runeIds: [id], available: null };
  api?.emitCustomEvent("rune-pouch:supply", request);
  return Math.max(0, Number(request.available?.[id]) || 0);
}

function pouchTake(player, id, amount) {
  if (!(amount > 0) || pouchHas(player, id) < amount) return 0;
  const request = { player, runeIds: [id], costs: [{ id, amount }], consumed: false };
  api?.emitCustomEvent("rune-pouch:supply", request);
  return request.consumed ? amount : 0;
}

const containers = (player) => [player.getInventory(), ...(player.getBanks?.() ?? [])];

/** How much of an entry the player holds: inventory, rune pouch, bank and worn (or the entry's own `have`). */
function have(player, entry, counts = null) {
  if (typeof entry.have === "function") return Math.max(0, Number(entry.have(player)) || 0);
  const id = Number(entry.id);
  if (!(id > 0)) return 0;
  let total = 0;
  if (counts) total = counts.get(id) ?? 0;
  else {
    for (const container of [...containers(player), player.getEquipment?.()]) total += container?.getAmount?.(id) ?? 0;
  }
  if (isRune(id)) total += pouchHas(player, id);
  return total;
}

/** Charges used, by label, per payout (`used` Map): they're no items, so they're kept beside it. */
const charges = new WeakMap();
function record(used, entry, amount) {
  if (!(amount > 0) || !used) return;
  if (Number(entry.id) > 0) used.set(Number(entry.id), (used.get(Number(entry.id)) ?? 0) + amount);
  else {
    if (!charges.has(used)) charges.set(used, new Map());
    const map = charges.get(used);
    map.set(entry.label, (map.get(entry.label) ?? 0) + amount);
  }
}

/** The charges a payout used: [[label, amount]]. */
const chargesUsed = (used) => [...(charges.get(used) ?? new Map())];

/**
 * Takes `amount` (whole) of an entry: the inventory, the rune pouch (runes), the bank, then what's
 * worn (the ammo slot, a thrown weapon's stack); or the entry's own `take`. Returns what it took.
 */
function take(player, entry, amount, used) {
  const wanted = Math.max(0, Math.floor(amount));
  if (!(wanted > 0)) return 0;
  if (typeof entry.take === "function") {
    // `records`: the entry notes what it took itself (cannonballs: granite and steel apart).
    const taken = Math.max(0, Math.floor(Number(entry.take(player, wanted, entry.records ? used : undefined)) || 0));
    if (!entry.records) record(used, entry, taken);
    return taken;
  }
  const id = Number(entry.id);
  if (!(id > 0)) return 0;
  let left = wanted;
  const [inventory, ...banks] = containers(player);
  const fromContainer = (container) => {
    if (left <= 0 || !container) return;
    const taken = Math.min(left, container.getAmount?.(id) ?? 0);
    if (taken > 0) {
      container.delete(id, taken);
      left -= taken;
    }
  };
  fromContainer(inventory);
  if (left > 0 && isRune(id)) left -= pouchTake(player, id, Math.min(left, pouchHas(player, id)));
  for (const bank of banks) fromContainer(bank);
  if (left > 0) left -= takeWorn(player, id, left);
  record(used, entry, wanted - left);
  return wanted - left;
}

/** Takes worn ammo (the ammo slot, a thrown weapon's stack); an emptied weapon slot leaves you unarmed. */
function takeWorn(player, id, amount) {
  const equipment = player.getEquipment?.();
  const items = equipment?.getItems?.() ?? [];
  let left = amount;
  let weaponGone = false;
  for (let slot = 0; slot < items.length && left > 0; slot++) {
    const item = items[slot];
    if (item?.getId?.() !== id) continue;
    const taken = Math.min(left, item.getAmount());
    const rest = item.getAmount() - taken;
    equipment.setItem(slot, new core.Item(rest > 0 ? id : -1, rest));
    if (rest <= 0 && slot === core.Equipment.WEAPON_SLOT) weaponGone = true;
    left -= taken;
  }
  if (left < amount) {
    if (weaponGone) {
      try { core.WeaponInterfaceManager.assign(player); } catch { /* no interface off-line */ }
    }
    equipment.refreshItems?.();
    try { core.BonusManager.update(player); } catch { /* bonuses recomputed at the next fight */ }
  }
  return amount - left;
}

/** A supply in words for "You ran out of ...": "rune knives", "Trident of the seas charges". */
const label = (entry) => entry.label ?? itemName(entry.id);

module.exports = { bind, kept, perAttack, forAttacks, hooked, have, take, chargesUsed, label, isRune };
