/**
 * Skilling charms (custom, Idle World only): rare finds while training a gathering skill, three per
 * skill, worn in the ammo slot. The best charm a player owns for the skill they train gives extra
 * resources (no extra XP), live and away; spare ones are for the Grand Exchange.
 * - Finds go by XP earned, so a charm is as likely by 99 in a slow skill as in a fast one. Live: every
 *   XP drop of the skill (not lamps or quests). Away: "idle:paid-out", the run's XP at once.
 * - A charm counts from the bank or inventory too, so it can't be forgotten. Training puts it on by
 *   itself when the ammo slot is free (or holds another charm); arrows stay where they are.
 * - Resources: "storage:gather" live and "idle-world:gather-modifiers" away; Thieving live goes by
 *   "thieving:success", Runecrafting by "runecrafting:success" and "idle-world:production-modifiers".
 * - The Exchange sells a charm only to a player who has found that one ("ge:buy-lock").
 */
const DATA = require("./data/charms.json");
const IdleWorld = require("../idleworld/IdleWorld");
const RewardScope = require("../idle/RewardScope.Idle");

const FOUND_ATTRIBUTE = "charms:found"; // { item id: times found }
const LOG_PAGE = "Skilling Charms";
const COLOUR = "a35400";
const TIERS = DATA.tiers.length;

/** item id -> { id, skill, tier } */
const byId = new Map(Object.entries(DATA.charms).flatMap(([skill, ids]) => ids.map((id, tier) => [id, { id, skill, tier }])));

let api;
let core;
let random = Math.random;
const delivering = new WeakSet(); // players getting their extra resource, so it isn't counted again

const isRealPlayer = (player) => player?.isPlayer?.() === true && player.isPlayerBot?.() !== true;
const nameOf = (id) => core.ItemDefinition.forId(id)?.getName?.() ?? "charm";
const worn = (player) => player.getEquipment().get(core.Equipment.AMMUNITION_SLOT)?.getId?.() ?? -1;
const banksOf = (player) => Array.from({ length: (core.Bank.TOTAL_BANK_TABS ?? 11) - 1 }, (_v, tab) => player.getBank?.(tab)).filter(Boolean);

function owns(player, id) {
  return worn(player) === id || player.getInventory().contains(id) === true || banksOf(player).some((bank) => bank.contains(id) === true);
}

/** The best charm the player owns for a skill, or null. */
function bestFor(player, skillName) {
  const ids = DATA.charms[skillName];
  if (!ids || !isRealPlayer(player)) return null;
  for (let tier = ids.length - 1; tier >= 0; tier--) if (owns(player, ids[tier])) return byId.get(ids[tier]);
  return null;
}

/** The extra resources it gives, in percent. */
const extraOf = (player, skillName) => DATA.tiers[bestFor(player, skillName)?.tier]?.extra ?? 0;

// ---------------------------------------------------------------- finds

/** How many of something that comes once per `mean` turn up in `amount` (a Poisson roll). */
function finds(amount, mean) {
  let found = 0;
  for (let at = -Math.log(1 - random()) * mean; at < amount; at -= Math.log(1 - random()) * mean) found++;
  return found;
}

/** The charms `gained` XP of a skill finds, `total` the XP after it: [item id, ...]. */
function roll(skillName, gained, total) {
  const ids = DATA.charms[skillName];
  if (!ids || !(gained > 0)) return [];
  return DATA.tiers.flatMap(({ level, xpPerFind }, tier) => {
    // Only the XP earned at the charm's level or above it.
    const counted = Math.min(gained, total - core.SkillManager.getExperienceForLevel(level));
    return counted > 0 ? Array(finds(counted, xpPerFind)).fill(ids[tier]) : [];
  });
}

function give(player, id) {
  RewardScope.run(player, () => {
    const item = new core.Item(id, 1);
    const bank = player.getBank?.(core.Bank.getTabForItem(player, id));
    if (bank && (bank.getFreeSlots() > 0 || bank.contains(id))) bank.add(item, true);
    else if (player.getInventory().getAddableAmount(item) > 0) player.getInventory().add(item, true);
    else core.ItemOnGroundManager.registers(player, item);
  });
  const found = { ...(player.getAttribute(FOUND_ATTRIBUTE) ?? {}) };
  found[id] = (found[id] ?? 0) + 1;
  player.setAttribute(FOUND_ATTRIBUTE, found);
  api.emitCustomEvent("collection-log:obtain", { player, itemId: id, amount: 1 });
  api.emitCustomEvent("collection-log:count", { player, category: LOG_PAGE });
}

const hasFound = (player, id) => (player.getAttribute(FOUND_ATTRIBUTE)?.[id] ?? 0) > 0;

/** Puts the skill's best charm on when the ammo slot is free or holds another charm. */
function wear(player, skillName) {
  const on = worn(player);
  if (on > 0 && !byId.has(on)) return false;
  const best = bestFor(player, skillName);
  if (!best || best.id === on) return false;
  const from = player.getInventory().contains(best.id) ? player.getInventory() : banksOf(player).find((bank) => bank.contains(best.id));
  if (!from) return false;
  const bank = on > 0 ? player.getBank(core.Bank.getTabForItem(player, on)) : null;
  // Somewhere for the charm that comes off.
  if (on > 0 && !(bank?.getFreeSlots() > 0 || bank?.contains(on))) return false;
  RewardScope.run(player, () => {
    from.deleteNumber(best.id, 1);
    if (on > 0) bank.add(new core.Item(on, 1), false);
    player.getEquipment().setItem(core.Equipment.AMMUNITION_SLOT, new core.Item(best.id, 1));
  });
  player.getEquipment().refreshItems();
  player.getInventory().refreshItems();
  return true;
}

function experienceGained({ player, skill, experience }) {
  const name = skill?.getName?.();
  if (!DATA.charms[name] || !(experience > 0) || !isRealPlayer(player) || RewardScope.active()) return;
  const lamp = { player, lamp: false };
  api.emitCustomEvent("rewards:lamp-xp", lamp);
  if (lamp.lamp) return;
  for (const id of roll(name, experience, player.getSkillManager().getExperience(skill))) {
    give(player, id);
    const graphic = core.CacheDefinitions.getSpotanimId?.(DATA.graphic);
    if (graphic > 0) player.performGraphic(new core.Graphic(graphic));
    player.sendMessage(`<col=${COLOUR}>Rare find: ${nameOf(id)}! ${DATA.tiers[byId.get(id).tier].extra}% extra from ${name} while worn. It's in your bank.</col>`);
  }
  wear(player, name);
}

/** "idle:paid-out" { player, result }: the charms an away run found, at the top of Welcome back. */
function paidOut({ player, result }) {
  if (!isRealPlayer(player) || !result) return;
  const trained = (result.levels ?? []).map(([name, xp]) => [name, xp]);
  if (result.second?.xp > 0) trained.push([result.second.skill, result.second.xp]);
  const found = [];
  for (const [name, xp] of trained) {
    if (!DATA.charms[name]) continue;
    const skill = core.Skill.values().find((entry) => entry.getName() === name);
    found.push(...roll(name, xp, player.getSkillManager().getExperience(skill)));
  }
  if (!found.length) return;
  for (const id of found) {
    give(player, id);
    if (result.made instanceof Map) result.made.set(id, (result.made.get(id) ?? 0) + 1);
  }
  const counts = [...new Set(found)].map((id) => [id, found.filter((other) => other === id).length]);
  result.charms = {
    name: found.length === 1 ? `Rare find: ${nameOf(found[0])}!` : `${found.length} rare finds!`,
    about: counts.map(([id, amount]) => `${amount > 1 ? `${amount} x ` : ""}${nameOf(id)} (${byId.get(id).skill})`).join(", "),
    icons: counts.map(([id, amount]) => [id, amount]),
  };
}

// ---------------------------------------------------------------- extra resources

function deliver(player, itemId, amount) {
  const request = { player, itemId, amount, stored: 0 }; // no skill: an extra isn't a gather
  delivering.add(player);
  try {
    api.emitCustomEvent("storage:gather", request);
  } finally {
    delivering.delete(player);
  }
  const left = amount - request.stored;
  if (left <= 0) return;
  const item = new core.Item(itemId, left);
  const room = Math.min(left, player.getInventory().getAddableAmount(item));
  if (room > 0) player.getInventory().add(new core.Item(itemId, room), true);
  if (left > room) core.ItemOnGroundManager.registers(player, new core.Item(itemId, left - room));
}

/** One gather's extra: the same again, as often as the charm's percentage. */
function extra(player, skillName, items) {
  if (!items.length || random() * 100 >= extraOf(player, skillName)) return;
  queueMicrotask(() => items.forEach(([id, amount]) => deliver(player, id, amount)));
}

function gathered({ player, itemId, amount, skill }) {
  const name = skill?.getName?.();
  if (!DATA.charms[name] || name === "Thieving" || !(itemId > 0) || !(amount > 0) || delivering.has(player)) return;
  extra(player, name, [[itemId, amount]]);
}

/** Stalls say what was taken, pickpockets their `loot` [[item id, amount]] (a coin pouch as its coins). */
function stolen({ player, itemId, amount, loot }) {
  extra(player, "Thieving", loot ?? (itemId > 0 && amount > 0 ? [[itemId, amount]] : []));
}

/** A whole load of runes at once: a share of them, not all or nothing. */
function crafted({ player, runeId, runeAmount }) {
  if (!Number.isInteger(runeId) || !(runeAmount > 0)) return;
  const share = (runeAmount * extraOf(player, "Runecrafting")) / 100;
  const runes = Math.floor(share) + (random() < share % 1 ? 1 : 0);
  if (runes > 0) queueMicrotask(() => deliver(player, runeId, runes));
}

function gatherModifiers(request) {
  const percent = request.skillName === "Runecrafting" ? 0 : extraOf(request.player, request.skillName);
  if (percent > 0) request.extra.push({ name: nameOf(bestFor(request.player, request.skillName).id), percent });
}

function productionModifiers(request) {
  const percent = extraOf(request.player, "Runecrafting");
  if (percent > 0) request.extra.Runecrafting = (request.extra.Runecrafting ?? 0) + percent / 100;
}

// ---------------------------------------------------------------- the Exchange

function buyRefusal(player, id) {
  return byId.has(id) && !hasFound(player, id) ? `You can't buy this until you've found one yourself, training ${byId.get(id).skill}.` : null;
}

function offerConfirmed(offer) {
  if (offer.sell || offer.accepted === false) return;
  const reason = buyRefusal(offer.player, core.ItemDefinition.forId(offer.itemId).unNote());
  if (!reason) return;
  offer.accepted = false;
  offer.player.sendMessage(`<col=ef1020>${reason}</col>`);
}

module.exports = {
  name: "Charms",
  description: "The Idle World's skilling charms: rare finds worn in the ammo slot for extra resources.",
  register(pluginApi) {
    if (!IdleWorld.active()) return;
    api = pluginApi;
    core = api.core;
    api.persistAttribute(FOUND_ATTRIBUTE, null);
    require("../achievements/collectionlog/Data.CollectionLog").addPage({ tab: "Other", number: 2, name: LOG_PAGE, items: [...byId.keys()] });
    api.onExperienceGained(experienceGained);
    api.onCustomEvent("idle:paid-out", paidOut);
    api.onCustomEvent("storage:gather", gathered);
    api.onCustomEvent("thieving:success", stolen);
    api.onCustomEvent("runecrafting:success", crafted);
    api.onCustomEvent("idle-world:gather-modifiers", gatherModifiers);
    api.onCustomEvent("idle-world:production-modifiers", productionModifiers);
    api.onCustomEvent("ge:buy-lock", (request) => { request.reason ??= buyRefusal(request.player, request.itemId); });
    api.onCustomEvent("ge:offer-confirmed", offerConfirmed);
  },
  test: { DATA, TIERS, FOUND_ATTRIBUTE, byId, bestFor, extraOf, roll, wear, give, paidOut, experienceGained, buyRefusal, setRandom: (fn) => { random = fn ?? Math.random; } },
};
