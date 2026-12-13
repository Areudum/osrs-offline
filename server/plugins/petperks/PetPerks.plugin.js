/**
 * Pet perks (custom, not OSRS): every pet the player has ever obtained gives a permanent bonus,
 * always on (it need not follow you), doubled when the pet is shiny (plugins/shinypets):
 * - Boss pets: against their boss, more damage, a higher drop rate and more boss tokens.
 * - Skilling pets: more XP in their skill and extra resources when gathering in it.
 * - Activity pets: more of that activity's points, likelier unique rolls (raids, clues).
 * - Collection: every few pets owned add a little drop rate on everything.
 * ::petperks (or Pet perks in the hub menu) lists them all. Data: data/pet-perks.json.
 */
const DATA = require("./data/pet-perks.json");
const { createProgressWindow } = require("../interface/progressWindow");

const OWNED_ATTRIBUTE = "pets.owned"; // Pets.plugin.js: item ids of pets obtained
const SHINY_ATTRIBUTE = "shiny-pets:pets"; // ShinyPets.plugin.js: shiny pet item ids
const GROUP_ID = 30054;
const TABS = ["Bosses", "Skilling", "Activities"];
const IdleWorld = require("../idleworld/IdleWorld");
// The Idle World's own, smaller values (bonuses add together there).
const V = IdleWorld.active() ? DATA.idleWorldValues : DATA.values;

let api;
let core;
let catalogue = null; // [{ key, kind, name, itemIds: Set, iconId, skill?, bossNames?, npcIds?, minigames?, sources? }]
const delivering = new WeakSet();

const isRealPlayer = (player) => player?.isPlayer?.() === true && player.isPlayerBot?.() !== true;
const itemName = (id) => core.ItemDefinition.forId(id)?.getName?.() ?? `Pet ${id}`;

/** The perk table, built once from the pet definitions and the drop tables. */
function perks() {
  if (catalogue) return catalogue;
  const request = { pets: [] };
  api.emitCustomEvent("pets:definitions", request);
  const pets = request.pets ?? [];
  const idsOf = (match) => new Set(pets.filter(match).flatMap((pet) => [pet.itemId, pet.familyItemId]).filter(Number.isInteger));
  const list = [];
  for (const [key, names] of Object.entries(DATA.boss)) {
    const itemIds = idsOf((pet) => pet.enumName === key);
    if (itemIds.size) list.push({ key, kind: "boss", itemIds, bossNames: names.map((name) => name.toLowerCase()) });
  }
  for (const [key, skill] of Object.entries(DATA.skilling)) {
    const itemIds = idsOf((pet) => pet.enumName === key || (["RIFT_GUARDIAN", "CHINCHOMPA"].includes(key) && pet.enumName.endsWith(`_${key}`)));
    if (itemIds.size && core.Skill[skill]) list.push({ key, kind: "skilling", itemIds, skill: core.Skill[skill] });
  }
  for (const [key, activity] of Object.entries(DATA.activity)) {
    const itemIds = idsOf((pet) => pet.enumName === key);
    if (itemIds.size) list.push({ key, kind: "activity", itemIds, activity: activity.name, minigames: activity.minigames ?? [], sources: activity.sources ?? [] });
  }
  // Each boss pet's bosses: the npcs whose own drop table has it.
  const sources = { itemIds: list.filter((perk) => perk.kind === "boss").flatMap((perk) => [...perk.itemIds]), sources: {} };
  api.emitCustomEvent("npc-drops:sources-of", sources);
  for (const perk of list) {
    perk.iconId = [...perk.itemIds][0];
    perk.name = itemName(perk.iconId);
    if (perk.kind !== "boss") continue;
    perk.npcIds = new Set([...perk.itemIds].flatMap((id) => sources.sources[id] ?? []));
    const names = new Set([...perk.npcIds].map((id) => core.NpcDefinition.forId(id)?.getName?.()).filter(Boolean));
    perk.bossLabel = [...names, ...perk.bossNames.map((name) => name.replace(/\b\w/g, (c) => c.toUpperCase()))]
      .filter((name, index, all) => all.indexOf(name) === index).slice(0, 2).join(" / ") || perk.name;
  }
  catalogue = list;
  return list;
}

const plain = (name) => String(name ?? "").toLowerCase().replace(/^dk:\s*/, "dagannoth ").replace(/[^a-z0-9]/g, "");

/**
 * "pet-perks:boss-pet" { name } -> itemId: the pet of the boss with that name (boss mastery's
 * card icons), from the npcs whose drop table has the pet and the data's extra boss names.
 */
function bossPet(request) {
  const wanted = plain(request?.name);
  if (!wanted) return;
  const perk = perks().find((entry) => entry.kind === "boss" &&
    [...String(entry.bossLabel ?? "").split(" / "), ...entry.bossNames].some((name) => plain(name) === wanted));
  if (perk) request.itemId = perk.iconId;
}

/** perk -> multiplier (1 when not owned, 1 owned, shinyMultiplier when shiny), for this player. */
function strength(player, perk) {
  const owned = player.getAttribute(OWNED_ATTRIBUTE);
  if (!Array.isArray(owned) || !owned.some((id) => perk.itemIds.has(id))) return 0;
  const shiny = player.getAttribute(SHINY_ATTRIBUTE);
  return Array.isArray(shiny) && shiny.some((id) => perk.itemIds.has(id)) ? V.shinyMultiplier : 1;
}

function ownedPerks(player) {
  return perks().map((perk) => ({ perk, strength: strength(player, perk) })).filter((entry) => entry.strength > 0);
}

function collectionBonus(player) {
  const count = ownedPerks(player).length;
  return Math.min(V.collection.cap, Math.floor(count / V.collection.every) * V.collection.dropRate);
}

/** The boss pet perks that apply against `npc`: summed strength. */
function bossStrength(player, npc) {
  if (!npc?.getId) return 0;
  const id = npc.getId();
  const name = (npc.getDefinition?.()?.getName?.() ?? "").toLowerCase();
  return ownedPerks(player)
    .filter(({ perk }) => perk.kind === "boss" && (perk.npcIds?.has(id) || perk.bossNames.includes(name)))
    .reduce((sum, { strength: value }) => sum + value, 0);
}

// ---------------------------------------------------------------- effects

function damageDealt(event) {
  if (IdleWorld.active()) return; // added to the other damage bonuses instead (damageBonus)
  const player = event.attacker;
  if (!isRealPlayer(player) || !event.damage || event.target?.isNpc?.() !== true) return;
  const damage = event.damage.getDamage();
  const power = damage > 0 ? bossStrength(player, event.target) : 0;
  if (power > 0) event.damage.setDamage(Math.max(1, Math.floor(damage * (1 + (V.boss.damage * power) / 100))));
}

/** "combat:damage-bonus" (Idle World): a boss pet's damage against its boss, added to the other bonuses. */
function damageBonus(request) {
  if (!isRealPlayer(request?.player) || !Array.isArray(request.bonuses) || request.target?.isNpc?.() !== true) return;
  const power = bossStrength(request.player, request.target);
  if (power > 0) request.bonuses.push({ name: "Pet perks", percent: V.boss.damage * power });
}

/**
 * "idle-world:gather-modifiers" { player, skill, extra: [{ name, percent }] }: a skilling pet's
 * extra resources while away, added to the rest (GatherAway.IdleWorld.js).
 */
function awayExtra(request) {
  if (!isRealPlayer(request?.player) || !request.skill || !Array.isArray(request.extra)) return;
  const power = skillPower(request.player, request.skill);
  if (power > 0) request.extra.push({ name: "Pet perks", percent: V.skilling.extra * power });
}

/** "npc-drops:chance": a boss pet's drop rate against its boss, and the collection bonus on everything. */
function dropChance(request) {
  if (!isRealPlayer(request.player) || !Array.isArray(request.rules)) return;
  const percent = collectionBonus(request.player) + V.boss.dropRate * bossStrength(request.player, request.npc);
  if (percent > 0) request.rules.push({ pattern: /./, multiplier: 1 + percent / 100, bonus: "Pet perks" });
}

/** "drops:chance" (raids' uniques, clue caskets): an activity pet doubles them. */
function sourceChance(request) {
  if (!isRealPlayer(request.player) || !Array.isArray(request.rules)) return;
  const power = ownedPerks(request.player).filter(({ perk }) => perk.kind === "activity" && perk.sources.includes(request.source))
    .reduce((sum, { strength: value }) => sum + value, 0);
  if (power > 0) request.rules.push({ pattern: /./, multiplier: 1 + (V.activity.reward * power) / 100, bonus: "Pet perks" });
}

/** A bonus to a token request: its multiplier, recorded by name for the cap (plugins/bonuses). */
function addBonus(request, name, multiplier) {
  request.multiplier = (request.multiplier ?? 1) * multiplier;
  (request.bonuses ??= []).push({ name, multiplier });
}

function tokenMultiplier(request) {
  if (request.kind !== "boss" || !isRealPlayer(request.player)) return;
  const power = bossStrength(request.player, request.npc);
  if (power > 0) addBonus(request, "Pet perks", 1 + (V.boss.tokens * power) / 100);
}

/** "minigame:points": an activity pet doubles that activity's points. */
function minigamePoints(request) {
  if (!isRealPlayer(request?.player) || !(request.points > 0)) return;
  const power = ownedPerks(request.player).filter(({ perk }) => perk.kind === "activity" && perk.minigames.includes(request.minigame))
    .reduce((sum, { strength: value }) => sum + value, 0);
  if (power > 0) request.points = Math.floor(request.points * (1 + (V.activity.reward * power) / 100));
}

function skillPower(player, skill) {
  return ownedPerks(player).filter(({ perk }) => perk.kind === "skilling" && perk.skill === skill)
    .reduce((sum, { strength: value }) => sum + value, 0);
}

function xpBonus(event) {
  if (!isRealPlayer(event.player)) return;
  const power = skillPower(event.player, event.skill);
  if (power > 0) event.multiplier *= 1 + (V.skilling.xp * power) / 100;
}

/** Extra resources go the gathered item's way: storage (containers, the AFK zone's bank), then the inventory. */
function deliverExtra(player, itemId, amount) {
  delivering.add(player);
  try {
    const request = { player, itemId, amount, stored: 0 };
    api.emitCustomEvent("storage:gather", request);
    const left = amount - Math.max(0, Math.min(amount, Number(request.stored) || 0));
    if (left <= 0) return;
    const item = new core.Item(itemId, left);
    const fits = Math.min(player.getInventory().getAddableAmount(item), left);
    if (fits > 0) player.getInventory().add(new core.Item(itemId, fits), true);
    if (fits < left) core.ItemOnGroundManager?.registers?.(player, new core.Item(itemId, left - fits));
  } finally {
    delivering.delete(player);
  }
}

/** Whole extra copies for `percent` (100 = one more, 200 = two more; the rest is a chance). */
function extraCopies(percent) {
  const whole = Math.floor(percent / 100);
  return whole + (Math.random() * 100 < percent % 100 ? 1 : 0);
}

function gathered(request) {
  const player = request.player;
  if (!isRealPlayer(player) || delivering.has(player) || !request.skill || !(request.amount > 0)) return;
  const copies = extraCopies(V.skilling.extra * skillPower(player, request.skill));
  if (copies <= 0) return;
  const { itemId, amount } = request;
  queueMicrotask(() => deliverExtra(player, itemId, amount * copies));
}

/** Runecrafting has no gather event: extra runes on each craft. */
function runesCrafted(request) {
  const player = request.player;
  if (!isRealPlayer(player) || !Number.isInteger(request.runeId) || !(request.runeAmount > 0)) return;
  const copies = extraCopies(V.skilling.extra * skillPower(player, core.Skill.RUNECRAFTING));
  if (copies > 0) queueMicrotask(() => deliverExtra(player, request.runeId, request.runeAmount * copies));
}

function luckReport({ player, sources }) {
  if (!Array.isArray(sources) || !isRealPlayer(player)) return;
  const bonus = collectionBonus(player);
  if (bonus > 0) sources.push({ name: "Pet collection", percent: bonus, when: "all drops" });
}

// ---------------------------------------------------------------- window

/** Where the perk applies (the row's title) and what it gives (its line). */
function perkWhere(perk) {
  if (perk.kind === "boss") return perk.bossLabel;
  if (perk.kind === "skilling") return perk.skill.getName();
  return perk.activity;
}

function perkText(perk, power) {
  const p = Math.max(1, power);
  // The Idle World has no tokens.
  if (perk.kind === "boss") return `+${V.boss.damage * p}% damage, +${V.boss.dropRate * p}% drops${IdleWorld.active() ? "" : `, +${V.boss.tokens * p}% tokens`}`;
  if (perk.kind === "skilling") return `+${V.skilling.xp * p}% XP, +${V.skilling.extra * p}% extra resources`;
  return `+${V.activity.reward * p}% ${perk.minigames.length ? "points" : "unique chance"}`;
}

function rows(player, tab) {
  const kind = ["boss", "skilling", "activity"][tab];
  return perks().filter((perk) => perk.kind === kind).map((perk) => {
    const power = strength(player, perk);
    return {
      name: `${perk.name}${power === V.shinyMultiplier ? " (shiny)" : ""}  -  ${perkWhere(perk)}`,
      about: perkText(perk, power || 1),
      have: power > 0 ? 1 : 0, need: 1, done: power > 0,
      rewards: [[perk.iconId, 1]], button: null,
    };
  }).sort((a, b) => Number(b.done) - Number(a.done));
}

function summary(player) {
  const owned = ownedPerks(player).length;
  return `${owned}/${perks().length} pets  -  collection +${collectionBonus(player)}% drops`;
}

const WINDOW = createProgressWindow(GROUP_ID, { title: "Pet perks", tabs: TABS, footer: null, rows, summary });

function openCommand({ player }) {
  WINDOW.open(player, 0);
  return true;
}

module.exports = {
  name: "PetPerks",
  description: "Every pet you own gives a permanent bonus (::petperks); shiny pets double it.",
  DATA,
  _test: { perks, ownedPerks, collectionBonus, bossStrength, skillPower, rows, extraCopies },
  register(pluginApi) {
    api = pluginApi;
    core = pluginApi.core;
    pluginApi.onCustomEvent("pet-perks:boss-pet", bossPet);
    WINDOW.attach(pluginApi);
    pluginApi.registerCommand("petperks", openCommand, undefined, "Your pets' permanent perks");
    pluginApi.onCustomEvent("pet-perks:open", openCommand);
    pluginApi.onCombatHitDamage(damageDealt);
    pluginApi.onCustomEvent("combat:damage-bonus", damageBonus);
    pluginApi.onCustomEvent("idle-world:gather-modifiers", awayExtra);
    pluginApi.onCustomEvent("npc-drops:chance", dropChance);
    pluginApi.onCustomEvent("drops:chance", sourceChance);
    pluginApi.onCustomEvent("rewards:token-multiplier", tokenMultiplier);
    pluginApi.onCustomEvent("minigame:points", minigamePoints);
    pluginApi.onCanGainExperience(xpBonus);
    // "xp:preview" { player, skill, multiplier }: the same bonus, with no XP gained (the XP lamp shows its real amount).
    pluginApi.onCustomEvent("xp:preview", xpBonus);
    pluginApi.onCustomEvent("storage:gather", gathered);
    pluginApi.onCustomEvent("runecrafting:success", runesCrafted);
    pluginApi.onCustomEvent("luck:report", luckReport);
  },
};
