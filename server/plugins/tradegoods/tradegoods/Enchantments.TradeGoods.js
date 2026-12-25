"use strict";
/**
 * Enchantments on forged weapons (tier III and up): Tide, Ember and Frost, one a weapon, two once a
 * Twin-soul gem is set in it.
 *
 * They're kept on the item itself, in its meta (as a blowpipe keeps its darts): `trade-goods:enchantments`
 * is the list of kinds and `trade-goods:slots` is 2 with a gem. Every container, the bank, ground items,
 * graves and saves already carry an item's meta and never stack items whose meta differs, so nothing else
 * has to know which weapon it is. Shops and alchemy refuse an enchanted item.
 *
 * What they do, live (`rolled`, `dealt`, `process`), in the autopilot's simulated boss fights (`simulate`)
 * and by the maths (`attacks`):
 * - Tide: every tenth hit that does damage strikes a second time for the same.
 * - Ember: each hit on the same enemy burns for 1% more of its damage than the last, up to 9%, as a burn
 *   splat every few ticks. A new enemy starts it over.
 * - Frost: the first normal attack on each new enemy lands its max hit. A special attack doesn't use it up.
 */
const Common = require("./Common.TradeGoods");

const DATA = Common.DATA.enchantments;
const KINDS = Object.keys(DATA.kinds);
const LIST_META = "trade-goods:enchantments";
const SLOTS_META = "trade-goods:slots";

const core = () => Common.state.core;
const forge = () => require("../../forge/forge/Items.Forge");

// ---------------------------------------------------------------- on the item

const listOf = (item) => {
  const list = item?.getMetaValue?.(LIST_META);
  return Array.isArray(list) ? list.filter((kind) => KINDS.includes(kind)) : [];
};
const slotsOf = (item) => (item?.getMetaValue?.(SLOTS_META) === 2 ? 2 : 1);
const isEnchanted = (item) => listOf(item).length > 0 || slotsOf(item) > 1;
const nameOf = (kind) => DATA.kinds[kind].name;

const slotOf = (id) => core().ItemDefinition.forId(id)?.getEquipmentType?.()?.getSlot?.() ?? -1;
/** Whether an item can hold enchantments: a forged weapon of tier III or higher. */
function canHold(item) {
  const info = item && item.getId?.() > 0 ? forge().tierOf(item.getId()) : null;
  return !!info && info.item.tab !== "Tools" && info.tier >= DATA.fromTier && slotOf(info.item.id) === core().Equipment.WEAPON_SLOT;
}

const forgedId = (id) => forge().tierOf(id)?.tier >= DATA.fromTier;
/** The kinds on the weapon worn now that work (Idle World only). */
function worn(player) {
  if (!Common.works(player)) return [];
  const weapon = player.getEquipment?.()?.getItems?.()?.[core().Equipment.WEAPON_SLOT];
  const list = listOf(weapon);
  return list.length && forgedId(weapon.getId()) ? list : [];
}

/** "Enchanted with Tide and Frost. ..." for the item's examine text, or null. */
function describe(item) {
  const list = listOf(item);
  if (!list.length) return slotsOf(item) > 1 ? "A Twin-soul gem is set in it: it can hold two enchantments." : null;
  return `${list.map((kind) => `${nameOf(kind)} enchantment: ${DATA.kinds[kind].effect}`).join(" ")}${slotsOf(item) > 1 && list.length < 2 ? " Room for one more." : ""}`;
}

/**
 * Puts `kind` on the weapon, in place of `replaced` when it's full. Takes one enchantment from the bag.
 * Returns a reason it can't, or null.
 */
function put(player, item, kind, replaced = null) {
  if (!Common.works(player) || !DATA.kinds[kind]) return "That does nothing here.";
  if (!canHold(item)) return "Only a forged weapon of tier III or higher can be enchanted.";
  const list = listOf(item);
  if (list.includes(kind)) return `It already has ${nameOf(kind)}.`;
  const full = list.length >= slotsOf(item);
  if (full && !list.includes(replaced)) return "It has no room for another enchantment.";
  const inventory = player.getInventory();
  const { item: id } = DATA.kinds[kind];
  if (inventory.getAmount(id) < 1) return `Carry a ${Common.itemName(id)} in your bag.`;
  inventory.delete(id, 1);
  item.setMetaValue(LIST_META, full ? list.map((each) => (each === replaced ? kind : each)) : [...list, kind]);
  changed(player);
  return null;
}

/** Sets a Twin-soul gem from the bag in the weapon: it can hold two from then on. */
function setGem(player, item) {
  if (!Common.works(player)) return "That does nothing here.";
  if (!canHold(item)) return "Only a forged weapon of tier III or higher can hold a gem.";
  if (slotsOf(item) > 1) return "It already has a Twin-soul gem.";
  const inventory = player.getInventory();
  if (inventory.getAmount(DATA.gem) < 1) return `Carry a ${Common.itemName(DATA.gem)} in your bag.`;
  inventory.delete(DATA.gem, 1);
  item.setMetaValue(SLOTS_META, 2);
  changed(player);
  return null;
}

function changed(player) {
  player.getInventory().refreshItems();
  player.getEquipment().refreshItems?.();
}

/** The weapons that can be enchanted, wherever they are: [{ item, where }], the carried and worn first. */
function weapons(player) {
  const found = [];
  const scan = (container, where) => { for (const item of container?.getItems?.() ?? []) if (item?.getAmount?.() > 0 && canHold(item)) found.push({ item, where }); };
  scan(player.getInventory(), "bag");
  scan(player.getEquipment(), "worn");
  for (const tab of Common.banks(player)) scan(tab, "bank");
  return found;
}

// ---------------------------------------------------------------- the maths

/** The share of its damage the hits on one enemy burn for on average, over `hits` of them. */
function burnShare(hits) {
  const { perHit, most } = DATA.ember;
  const top = Math.round(most / perHit);
  if (!(hits > 0)) return 0;
  if (hits <= top) return (perHit * (hits + 1)) / 2;
  return ((perHit * top * (top + 1)) / 2 + (hits - top) * most) / hits;
}

/**
 * The attacks an enemy of `hitpoints` lasts at `perHit` damage an attack (misses counted in), with what
 * the worn weapon's enchantments add. `single`: the first hit's part of `perHit`, for a weapon that
 * strikes more than once a swing.
 */
function attacks(player, { hitpoints, perHit, chance, single = perHit }) {
  const plain = hitpoints / perHit;
  const list = worn(player);
  if (!list.length) return plain;
  let left = hitpoints;
  if (list.includes("frost")) left -= Math.max(0, Math.min(hitpoints, (2 * single) / Math.max(0.01, chance)) - Math.min(hitpoints, single));
  const each = perHit * (list.includes("tide") ? 1 + 1 / DATA.tideEvery : 1);
  if (!list.includes("ember")) return Math.max(0, left / each);
  let count = left / each;
  for (let round = 0; round < 12; round++) count = left / (each * (1 + burnShare(Math.max(1, count * chance))));
  return Math.max(0, count);
}

// ---------------------------------------------------------------- live

/** player -> { hits (towards Tide), frosted: enemies Frost was used on, target, stacks, pool, nextAt } */
const fights = new WeakMap();
function fightOf(player) {
  if (!fights.has(player)) fights.set(player, { hits: 0, frosted: new WeakSet(), target: null, stacks: 0, pool: 0, nextAt: 0 });
  return fights.get(player);
}
const isNpc = (target) => target?.isNpc?.() === true;

/** Frost, as the hit is rolled: the enemy you're fighting, not the ones a blast also catches. */
function rolled(event) {
  const player = event.attacker;
  if (!Common.isReal(player) || !isNpc(event.target) || !worn(player).includes("frost")) return;
  if (player.isSpecialActivated?.() === true) return;
  const main = player.getCombat?.()?.getTarget?.();
  if (main && main !== event.target) return;
  const { frosted } = fightOf(player);
  if (frosted.has(event.target)) return;
  frosted.add(event.target);
  event.forceAccurate = true;
  event.forceMaxHit = true;
}

/** The burn an Ember hit adds, and the second strike of every tenth Tide hit, for `damage` just dealt to `target`. */
function extras(fight, list, target, damage) {
  const out = { again: 0, burn: 0 };
  if (list.includes("tide") && ++fight.hits >= DATA.tideEvery) {
    fight.hits = 0;
    out.again = damage;
  }
  if (list.includes("ember")) {
    if (fight.target !== target) Object.assign(fight, { target, stacks: 0, pool: 0 });
    fight.stacks = Math.min(Math.round(DATA.ember.most / DATA.ember.perHit), fight.stacks + 1);
    out.burn = (damage + out.again) * fight.stacks * DATA.ember.perHit;
  }
  return out;
}

const leftOf = (target) => Math.max(0, target.getHitpointsAfterPendingDamage?.() ?? target.getHitpoints?.() ?? 0);
/** Another splat on the enemy, with the combat XP its damage is worth. */
function strike(player, target, damage, type, left = leftOf(target)) {
  const dealt = Math.min(Math.floor(damage), left);
  if (!(dealt > 0) || !(target.getHitpoints() > 0)) return;
  target.getCombat().getHitQueue().addPendingDamage([new (core().HitDamage)(dealt, core().HitMask.RED).setSource(player)]);
  require("../../idleworld/BossFight.IdleWorld").payXp(player, type, dealt);
}

function dealt({ player, target, hit }) {
  if (!Common.isReal(player) || !isNpc(target)) return;
  const damage = hit?.getTotalDamage?.() ?? 0;
  const list = damage > 0 ? worn(player) : [];
  if (!list.length) return;
  const fight = fightOf(player);
  const type = hit.getCombatType?.() ?? core().CombatType.MELEE;
  const { again, burn } = extras(fight, list, target, damage);
  if (again > 0) strike(player, target, again, type, leftOf(target) - damage);
  if (burn > 0) {
    fight.pool += burn;
    fight.type = type;
  }
}

function process({ player }) {
  const fight = fights.get(player);
  if (!fight || !(fight.pool >= 1)) return;
  const now = core().World.getProcessCycle();
  if (now < fight.nextAt) return;
  const { target } = fight;
  if (!target?.isRegistered?.() || !(target.getHitpoints() > 0)) {
    Object.assign(fight, { target: null, stacks: 0, pool: 0 });
    return;
  }
  fight.nextAt = now + DATA.ember.everyTicks;
  const burn = Math.floor(fight.pool);
  fight.pool -= burn;
  strike(player, target, burn, fight.type);
}

/**
 * The autopilot's simulated boss fights (BossFight.IdleWorld.js), which roll their own hits. `state` is
 * the fight's own, emptied as the boss comes back. `first`: whether this attack is Frost's.
 */
const simulate = {
  first(player, state) {
    if (state.frosted || !worn(player).includes("frost")) return false;
    state.frosted = true;
    return true;
  },
  /** What `damage` just dealt adds at once: [damage, ...]. */
  more(player, state, damage) {
    const list = damage > 0 ? worn(player) : [];
    if (!list.length) return [];
    const { again, burn } = extras(Object.assign(state, { hits: state.hits ?? 0, stacks: state.stacks ?? 0, pool: state.pool ?? 0, target: state.target ?? null }), list, state, damage);
    state.pool += burn;
    const whole = Math.floor(state.pool);
    state.pool -= whole;
    return [again, whole].filter((each) => each > 0);
  },
  respawn(state) { Object.assign(state, { frosted: false, stacks: 0, pool: 0 }); },
};

// ---------------------------------------------------------------- keeping it

const KEEP = "It's enchanted: you'd lose the enchantment.";
function sell(request) {
  if (request.item && isEnchanted(request.item)) request.sellable = false;
}
function alchemy(policy) {
  if (!policy.item || !isEnchanted(policy.item)) return;
  policy.allowed = false;
  policy.message = KEEP;
}
function destroying(prompt) {
  if (prompt.item && isEnchanted(prompt.item)) prompt.warning = `${KEEP}<br>${prompt.warning ?? ""}`;
}
/** "item:examined" { player, item }: what's on it, after the examine text. */
function examined({ player, item }) {
  const words = Common.works(player) ? describe(item) : null;
  if (words) player.sendMessage(`<col=8fd1ff>${words}</col>`);
}

function attach(api) {
  api.onCombatHitRoll(rolled);
  api.onPlayerDealtDamage(dealt);
  api.onPlayerProcess(process);
  api.onCustomEvent("shop:can-sell", sell);
  api.onCustomEvent("magic:alchemy-policy", alchemy);
  api.onCustomEvent("destroy-item:prompt", destroying);
  api.onCustomEvent("item:examined", examined);
}

module.exports = {
  DATA, KINDS, LIST_META, SLOTS_META, attach, listOf, slotsOf, isEnchanted, canHold, worn, describe, nameOf, put, setGem, weapons, burnShare, attacks, simulate,
};
