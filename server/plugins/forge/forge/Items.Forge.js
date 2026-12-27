/**
 * The forge's items (data/forge.json): every forgeable OSRS item and its five forged tiers, as
 * custom items the item loader registers ("custom-items" definition source, read once the base
 * items' stats are loaded). A forged item copies its base (model, animations, requirements,
 * weapon interface) with raised bonuses, the metal of its tier (Look.Forge.js) and its numeral in the name.
 * It stands in for its base wherever the game keys behaviour by item id (ItemAliases: weapon
 * profiles, specials, ammunition, autocasting), and a forged Barrows piece is a variant of its
 * base whose every stage is itself, so it counts for set effects and never degrades.
 */
const DATA = require("../data/forge.json");
const Look = require("./Look.Forge");
const IdleWorld = require("../../idleworld/IdleWorld");

/** Tiers I-V, and in the Idle World a sixth made with Echo shards (plugins/echogate). */
const BASE_TIERS = DATA.tiers.length;
const TIERS = IdleWorld.active() ? [...DATA.tiers, DATA.echoTier] : DATA.tiers;
const MAX_TIER = TIERS.length;
// getBonuses() order: attack 0-4, defence 5-9, melee strength 10, ranged strength 11, magic damage 12, prayer 13.
const OFFENCE = [0, 1, 2, 3, 4, 10, 11, 12];
const DEFENCE = [5, 6, 7, 8, 9];
const PRAYER = 13;
const BONUS_COUNT = 14;

let core;

const ITEMS = DATA.items.map((item, index) => ({ ...item, index, key: index + 1 }));
const idOf = (item, tier) => (tier > BASE_TIERS ? DATA.echoBaseId + item.index : DATA.baseId + item.index * BASE_TIERS + (tier - 1));
const byBase = new Map(ITEMS.map((item) => [item.id, item]));
const byForged = new Map(ITEMS.flatMap((item) => TIERS.map((_, i) => [idOf(item, i + 1), { item, tier: i + 1 }])));
const byKey = (key) => ITEMS.find((item) => item.key === key);

/** { item, tier } for a base (tier 0) or forged id, or null. */
function tierOf(id) {
  const base = byBase.get(id);
  if (base) return { item: base, tier: 0 };
  return byForged.get(id) ?? null;
}

/** The id of `item` at `tier` (0 = the OSRS item itself). */
const itemId = (item, tier) => (tier === 0 ? item.id : idOf(item, tier));
const nameOf = (item, tier) => (tier === 0 ? item.name : `${item.name} ${TIERS[tier - 1].numeral}`);

/** A positive bonus raised by `percent`, by at least `minStep`; zero and negative bonuses stay. */
function raise(value, percent, minStep) {
  if (!(value > 0)) return value ?? 0;
  return value + Math.max(minStep, Math.round(value * percent / 100));
}

/** The item's bonuses at `tier`. */
function bonusesAt(item, tier) {
  const base = core.ItemDefinition.forId(item.id).getBonuses() ?? [];
  const bonuses = Array.from({ length: BONUS_COUNT }, (_, i) => Number(base[i]) || 0);
  if (tier === 0) return bonuses;
  const { offence, defence, prayer, minStep = tier } = TIERS[tier - 1];
  for (const i of OFFENCE) bonuses[i] = raise(bonuses[i], offence, minStep);
  for (const i of DEFENCE) bonuses[i] = raise(bonuses[i], defence, minStep);
  bonuses[PRAYER] += prayer;
  return bonuses;
}

/** The "custom-items" rows: one per forgeable item and tier. */
function customRows() {
  const rows = [];
  for (const item of ITEMS) {
    const special = core.CombatSpecial.getForWeaponId(item.id) != null;
    TIERS.forEach((tier, i) => {
      rows.push({
        id: idOf(item, i + 1),
        baseItemId: item.id,
        objType: { name: nameOf(item, i + 1), ...Look.lookOf(item, i + 1) },
        itemDef: { bonuses: bonusesAt(item, i + 1), tradeable: false },
        ...(special ? { specialAttack: { from: item.id } } : {}),
      });
    });
  }
  return rows;
}

/** Forged ids behave as their base wherever behaviour is keyed by id. */
function registerStandIns() {
  for (const item of ITEMS) {
    const barrows = core.Barrows.isBarrowsItem(item.id);
    for (let tier = 1; tier <= MAX_TIER; tier++) {
      const id = idOf(item, tier);
      core.ItemAliases.register(id, item.id);
      if (barrows) core.Barrows.registerVariantStages(item.id, [id, id, id, id, id], id);
    }
  }
}

/** "forge:tier-of" { itemId } -> baseId, tier: what a forged (or forgeable) id is, for other plugins. */
function answerTierOf(request) {
  const info = tierOf(Number(request?.itemId));
  if (!info) return;
  request.baseId = info.item.id;
  request.tier = info.tier;
}

function attach(api) {
  core = api.core;
  api.registerDefinitionSource("custom-items", { name: "forge", load: customRows });
  api.registerDefinitionSource("custom-models", { name: "forge", load: Look.modelRows });
  registerStandIns();
  api.onCustomEvent("forge:tier-of", answerTierOf);
}

module.exports = { DATA, TIERS, MAX_TIER, ITEMS, attach, tierOf, itemId, nameOf, bonusesAt, byKey };
