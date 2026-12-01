/**
 * Prestige perks (custom): every prestige rank keeps paying, up to rank 7, beyond the talent
 * points (data/prestige.json `perks`, `per` a rank):
 * - Attack and Strength: melee damage; Ranged and Magic: their own damage.
 * - Defence: less damage taken. Hitpoints: hitpoints regenerated a minute. Prayer: slower drain.
 * - Every other skill: extra resources when gathering in it, and more of its skilling tokens.
 * - Every combat prestige rank: a little drop rate ("Prestige" in the Bonuses panel, capped).
 * - Each prestige pays a mystery box that climbs the rarity scale with the new rank.
 */
const DATA = require("./data/prestige.json");

const RANKS_ATTRIBUTE = "prestige:ranks";
const COMBAT = ["ATTACK", "STRENGTH", "DEFENCE", "RANGED", "MAGIC", "HITPOINTS", "PRAYER"];
const REGEN_TICKS = 10; // 6 seconds
const MAX_RANK = 7;

let api;
let core;
const regen = new WeakMap(); // player -> tenths of a hitpoint owed

const isReal = (player) => player?.isPlayer?.() === true && player.isPlayerBot?.() !== true;
const ranks = (player) => player?.getAttribute?.(RANKS_ATTRIBUTE) ?? {};
const rankOf = (player, skill) => Math.min(MAX_RANK, Math.max(0, Math.floor(Number(ranks(player)[skill?.getName?.()]) || 0)));
const perkKey = (skill) => COMBAT.find((name) => core.Skill[name] === skill) ?? "skilling";
const perkOf = (skill) => DATA.perks[perkKey(skill)];

/** The perk's total at a rank, e.g. 6 for Strength at rank 3. */
const totalAt = (skill, rank) => Math.round((perkOf(skill)?.per ?? 0) * rank * 100) / 100;

/** "+6% melee damage", the perk at `rank` (the window's line). */
function describe(skill, rank) {
  const perk = perkOf(skill);
  return perk ? perk.text.replace("{total}", String(totalAt(skill, rank))) : "";
}

/** The summed perk of every skill of a type (damage in a style, reduction, regen, prayerDrain). */
function sumOf(player, type, style = null) {
  let total = 0;
  for (const name of COMBAT) {
    const perk = DATA.perks[name];
    if (perk?.type !== type || (style && perk.style !== style)) continue;
    total += perk.per * rankOf(player, core.Skill[name]);
  }
  return total;
}

function styleOf(combatType) {
  const { CombatType } = core;
  if (combatType === CombatType.MELEE) return "MELEE";
  if (combatType === CombatType.RANGED) return "RANGED";
  if (combatType === CombatType.MAGIC) return "MAGIC";
  return null;
}

function damageDealt(event) {
  const player = event.attacker;
  if (!isReal(player) || !event.damage) return;
  const style = styleOf(event.combatType);
  const bonus = style ? sumOf(player, "damage", style) : 0;
  const damage = event.damage.getDamage();
  if (bonus > 0 && damage > 0) event.damage.setDamage(Math.floor(damage * (1 + bonus / 100)));
}

function damageTaken({ player, hit }) {
  if (!isReal(player) || !hit) return;
  const reduction = sumOf(player, "reduction");
  const total = hit.getTotalDamage();
  if (reduction > 0 && total > 0) hit.setTotalDamage(Math.max(0, Math.round(total * (1 - reduction / 100))));
}

function prayerDrain(entity, drainEffect) {
  if (!isReal(entity)) return drainEffect;
  const slower = Math.min(90, sumOf(entity, "prayerDrain"));
  return slower > 0 ? drainEffect * (1 - slower / 100) : drainEffect;
}

/** Every 6 seconds: Hitpoints prestige regeneration, paid in tenths. */
function regenerate() {
  for (const player of core.World.getPlayers()) {
    if (!isReal(player) || player.getHitpoints?.() <= 0) continue;
    const perMinute = sumOf(player, "regen");
    if (!(perMinute > 0)) continue;
    const owed = (regen.get(player) ?? 0) + perMinute;
    const heal = Math.floor(owed / 10);
    regen.set(player, owed - heal * 10);
    if (heal > 0) player.heal(heal);
  }
}

/** Gathering: a chance of one more of the resource in a prestiged non-combat skill. */
function gathered(request) {
  const { player, skill, itemId, amount } = request ?? {};
  if (!isReal(player) || !skill || perkKey(skill) !== "skilling" || !(amount > 0) || request.prestigeExtra) return;
  const chance = totalAt(skill, rankOf(player, skill));
  if (!(chance > 0) || Math.random() * 100 >= chance) return;
  queueMicrotask(() => {
    const item = new core.Item(itemId, amount);
    if (player.getInventory().getAddableAmount(item) >= amount) player.getInventory().add(item, true);
    else core.ItemOnGroundManager?.registers?.(player, item);
  });
}

function tokenMultiplier(request) {
  if (!isReal(request?.player) || request.kind !== "skilling" || !request.skill) return;
  const bonus = totalAt(request.skill, rankOf(request.player, request.skill));
  if (!(perkKey(request.skill) === "skilling" && bonus > 0)) return;
  request.multiplier = (request.multiplier ?? 1) * (1 + bonus / 100);
  (request.bonuses ??= []).push({ name: "Prestige", multiplier: 1 + bonus / 100 });
}

/** Combat prestige ranks over all seven skills. */
const combatRanks = (player) => COMBAT.reduce((sum, name) => sum + rankOf(player, core.Skill[name]), 0);

function dropChance(request) {
  if (!isReal(request?.player)) return;
  const percent = combatRanks(request.player) * DATA.dropRatePerCombatRank;
  if (percent > 0) request.rules.push({ pattern: /./, multiplier: 1 + percent / 100, bonus: "Prestige" });
}

/** The mystery box a prestige to `rank` pays. */
const boxFor = (rank) => DATA.boxByRank[Math.max(0, Math.min(DATA.boxByRank.length, rank) - 1)];

function prestiged({ player, rank }) {
  if (!isReal(player)) return;
  const box = boxFor(rank);
  if (!Number.isInteger(box)) return;
  const item = new core.Item(box, 1);
  if (player.getInventory().getAddableAmount(item) >= 1) player.getInventory().add(item, true);
  else player.getBank(core.Bank.getTabForItem(player, box)).add(item, true);
  player.sendMessage(`<col=ff981f>Your prestige pays a ${core.ItemDefinition.forId(box).getName()}.</col>`);
}

function attach(pluginApi) {
  api = pluginApi;
  core = pluginApi.core;
  pluginApi.onCombatHitDamage(damageDealt);
  pluginApi.onPlayerHitModify(damageTaken);
  pluginApi.registerPrayerDrainRateModifier(prayerDrain);
  pluginApi.onCustomEvent("storage:gather", gathered);
  pluginApi.onCustomEvent("rewards:token-multiplier", tokenMultiplier);
  pluginApi.onCustomEvent("npc-drops:chance", dropChance);
  pluginApi.onCustomEvent("prestige:done", prestiged);
  const task = new core.Task(REGEN_TICKS);
  task.execute = regenerate;
  api.getTaskManager().submit(task);
}

module.exports = { attach, describe, totalAt, sumOf, boxFor, combatRanks, _test: { damageDealt, damageTaken, prayerDrain, gathered, tokenMultiplier, dropChance, prestiged } };
