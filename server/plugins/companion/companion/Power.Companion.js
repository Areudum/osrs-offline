/**
 * Gear power: the share of its gear's damage the companion deals, by the gear alone (never its
 * level). Every piece adds a part of its own (data/gear-power.json): its slot's weight times how good
 * it is for the set's style, so a better piece always raises the set it goes in.
 */
const DATA = require("../data/gear-power.json");
const { isPoweredStaffItem } = require("../../items/PoweredStaff");

const STYLES = ["melee", "ranged", "magic"];
/** Bonus indices of an item definition (BonusManager's order). */
const B = { STAB: 0, SLASH: 1, CRUSH: 2, MAGIC: 3, RANGE: 4, STRENGTH: 10, RANGED_STRENGTH: 11, MAGIC_DAMAGE: 12 };
/** The accuracy and strength a player's levels bring, added to a weapon's own. */
const BASE = { accuracy: 104, strength: 114 };

let core;
let slotNames; // equipment slot -> its name in the data
let entries; // weapon names in the data, longest first: [[lower case name, quality]]
const bases = new Map(); // weapon name in the data -> its raw strength
const known = new Map(); // `${style}|${id}` -> quality

function bind(pluginApi) {
  core = pluginApi.core;
  const E = core.Equipment;
  slotNames = new Map([
    [E.WEAPON_SLOT, "weapon"], [E.SHIELD_SLOT, "shield"], [E.HEAD_SLOT, "head"], [E.BODY_SLOT, "body"], [E.LEG_SLOT, "legs"], [E.AMULET_SLOT, "neck"],
    [E.HANDS_SLOT, "hands"], [E.FEET_SLOT, "feet"], [E.CAPE_SLOT, "cape"], [E.RING_SLOT, "ring"], [E.AMMUNITION_SLOT, "ammo"],
  ]);
  entries = Object.entries(DATA.weapons).map(([name, quality]) => [name.toLowerCase(), quality]).sort((a, b) => b[0].length - a[0].length);
  known.clear();
  bases.clear();
}

const definitionOf = (id) => core.ItemDefinition.forId(Number(id));
const bonusesOf = (id) => {
  const own = definitionOf(id)?.getBonuses?.() ?? [];
  return (index) => Number(own[index]) || 0;
};
const slotOf = (id) => Number(definitionOf(id)?.getEquipmentType?.()?.getSlot?.() ?? -1);
/** The set a weapon belongs in: "melee", "ranged" or "magic". */
function weaponStyle(id) {
  if (isPoweredStaffItem(Number(id)) || core.Equipment.canAutocastWith(definitionOf(id)?.getWeaponInterface?.())) return "magic";
  const at = bonusesOf(id);
  return at(B.RANGE) > Math.max(at(B.STAB), at(B.SLASH), at(B.CRUSH), 0) ? "ranged" : "melee";
}
const twoHanded = (id) => definitionOf(id)?.isDoubleHanded?.() === true;

/** How good a piece's bonuses are for a style. */
function score(id, style) {
  const at = bonusesOf(id);
  if (style === "ranged") return at(B.RANGED_STRENGTH) + at(B.RANGE) / 4;
  if (style === "magic") return at(B.MAGIC_DAMAGE) * 3 + at(B.MAGIC) / 4;
  return at(B.STRENGTH) + Math.max(at(B.STAB), at(B.SLASH), at(B.CRUSH)) / 4;
}

/** What a weapon's own bonuses and speed are worth for a style. */
function weaponRaw(id, style) {
  const at = bonusesOf(id);
  const speed = Math.max(2, Number(definitionOf(id)?.getAttackSpeed?.()) || 4);
  if (style === "ranged") return ((Math.max(at(B.RANGED_STRENGTH), 60) + BASE.strength) * (Math.max(0, at(B.RANGE)) + BASE.accuracy)) / speed;
  if (style === "magic") return (100 + at(B.MAGIC_DAMAGE) * 3) * (Math.max(0, at(B.MAGIC)) + BASE.accuracy);
  return ((Math.max(0, at(B.STRENGTH)) + BASE.strength) * (Math.max(0, at(B.STAB), at(B.SLASH), at(B.CRUSH)) + BASE.accuracy)) / speed;
}
/** The raw worth of the weapon of this name (its plain form), once found. */
function baseRaw(name, style) {
  const key = `${style}|${name}`;
  if (!bases.has(key)) {
    let raw = 0;
    for (let id = 0; id < core.CacheDefinitions.getCounts().items; id++) {
      if (core.CacheDefinitions.getItem(id)?.name?.toLowerCase() !== name) continue;
      raw = weaponRaw(id, style);
      if (raw > 0 && definitionOf(id)?.getEquipmentType?.()?.getSlot?.() === core.Equipment.WEAPON_SLOT) break;
    }
    bases.set(key, raw);
  }
  return bases.get(key);
}
function weaponQuality(id, style) {
  const name = String(definitionOf(id)?.getName?.() ?? "").toLowerCase();
  const entry = entries.find(([known]) => name === known || name.startsWith(`${known} `) || name.startsWith(`${known}(`) || name.endsWith(` ${known}`));
  const raw = weaponRaw(id, style);
  if (entry) {
    const base = baseRaw(entry[0], style);
    // A forged one a little above its own; a broken or uncharged name counts as the weapon.
    return entry[1] * (base > 0 ? Math.min(DATA.most, Math.max(1, raw / base)) : 1);
  }
  const reference = baseRaw(DATA.reference[style].toLowerCase(), style);
  const worth = DATA.weapons[DATA.reference[style]];
  return Math.min(DATA.top, worth * (reference > 0 ? raw / reference : 0) ** DATA.weaponCurve);
}

/** How good a piece is in its slot for a style: 0 to `most`. */
function quality(id, style) {
  const key = `${style}|${id}`;
  if (!known.has(key)) known.set(key, Math.max(0, Math.min(DATA.most, worked(Number(id), style))));
  return known.get(key);
}
function worked(id, style) {
  const slot = slotNames.get(slotOf(id));
  if (!slot) return 0;
  if (slot === "weapon") return weaponQuality(id, style);
  const best = DATA.best[style][slot];
  if (!best) return 0;
  const name = definitionOf(id).getName();
  const plain = name.replace(/ (I|II|III|IV|V|VI)$/, "");
  const value = Math.max(0, score(id, style)) / best;
  // The defence part: armour that doesn't get in the style's way.
  const full = DATA.defence[slot];
  const at = bonusesOf(id);
  const own = style === "magic" ? at(B.MAGIC) : style === "ranged" ? at(B.RANGE) : Math.max(at(B.STAB), at(B.SLASH), at(B.CRUSH));
  const guard = full && own >= 0 ? Math.min(1, Math.max(0, (at(5) + at(6) + at(7)) / 3) / full) * DATA.defence.share : 0;
  const special = DATA.pieces[plain] ?? DATA.pieces[plain.replace(/ \((l|or)\)$/, "")] ?? (/slayer helmet \(i\)/i.test(plain) ? DATA.pieces["Slayer helmet (i)"] : /black mask/i.test(plain) ? DATA.pieces["Black mask"] : 0);
  return Math.max(special, guard + (full ? 1 - DATA.defence.share : 1) * value ** DATA.curve);
}

/** A ranged weapon that needs nothing in the ammo slot. */
const ownAmmo = (id) => definitionOf(id)?.isStackable?.() === true || DATA.ownAmmo.some((part) => String(definitionOf(id)?.getName?.()).toLowerCase().includes(part));

/** The part of the power a piece adds in a set of this style. A weapon takes the shield's and the ammo's when it uses neither. */
function partOf(id, style) {
  if (!(id > 0)) return 0;
  const slot = slotNames.get(slotOf(id));
  if (!slot) return 0;
  const { weights } = DATA;
  if (slot === "ammo" && style !== "ranged") return 0;
  let weight = weights[slot];
  if (slot === "weapon") {
    if (weaponStyle(id) !== style) return 0;
    if (twoHanded(id)) weight += weights.shield;
    if (style === "ranged" && ownAmmo(id)) weight += weights.ammo;
  }
  return weight * quality(id, style);
}

/** A set's power: `ids` its item ids. */
const powerOf = (ids, style) => Math.min(1, ids.reduce((sum, id) => sum + partOf(id, style), 0));

module.exports = { bind, DATA, STYLES, score, quality, partOf, powerOf, twoHanded, weaponStyle, slotOf };
