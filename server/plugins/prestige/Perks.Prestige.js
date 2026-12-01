/**
 * Prestige rewards past the talent points (custom; data/prestige.json):
 * - Perks: every rank of a skill adds its perk again, up to rank 7 (`perks`): Attack and Strength
 *   melee damage, Ranged and Magic their own damage, Defence less damage taken, Hitpoints
 *   regeneration, Prayer slower drain; every other skill extra resources and skilling tokens.
 * - Re-climb: after a prestige the skill gains `reclimbXpPerRank`% more XP per rank until it is
 *   back at 99.
 * - Drop rate: `dropRatePerCombatRank`% for every combat prestige rank ("Prestige" in Bonuses).
 * - Sets (`sets`): every skill of a set at a rank (its lowest rank counts) unlocks that tier: boss
 *   tokens, the Ascended boss variant, boss cores, boss damage and drops; gathering tokens, bank
 *   anywhere, gathering XP and extra resources. Sets.Prestige.js is their window.
 * - The prestige moment: fireworks, a chat line, and a mystery box (`boxByRank`, rare at rank 1 up
 *   to two legendary at 7) opened at once on the reel.
 * - The skills tab shows each skill's rank ("prestigeRanks", client PrestigeRanksPlugin).
 */
const DATA = require("./data/prestige.json");

const RANKS_ATTRIBUTE = "prestige:ranks";
const COMBAT = ["ATTACK", "STRENGTH", "DEFENCE", "RANGED", "MAGIC", "HITPOINTS", "PRAYER"];
const REGEN_TICKS = 10; // 6 seconds
const MAX_RANK = 7;
const FIREWORKS = 1388; // the 99 fireworks (SkillLevelUp.plugin.js)
const GRAPHIC_HEIGHT = 124;
/** The skills tab (interface 320): each skill's cell component. */
const STATS_CHILD = {
  ATTACK: 1, STRENGTH: 2, DEFENCE: 3, RANGED: 4, PRAYER: 5, MAGIC: 6, RUNECRAFTING: 7, CONSTRUCTION: 8, HITPOINTS: 9,
  AGILITY: 10, HERBLORE: 11, THIEVING: 12, CRAFTING: 13, FLETCHING: 14, SLAYER: 15, HUNTER: 16, MINING: 17, SMITHING: 18,
  FISHING: 19, COOKING: 20, FIREMAKING: 21, WOODCUTTING: 22, FARMING: 23, SAILING: 24,
};

let api;
let core;
const regen = new WeakMap(); // player -> tenths of a hitpoint owed

const isReal = (player) => player?.isPlayer?.() === true && player.isPlayerBot?.() !== true;
const ranks = (player) => player?.getAttribute?.(RANKS_ATTRIBUTE) ?? {};
const rankOf = (player, skill) => Math.min(MAX_RANK, Math.max(0, Math.floor(Number(ranks(player)[skill?.getName?.()]) || 0)));
const nameOf = (skill) => Object.keys(core.Skill).find((key) => core.Skill[key] === skill);
const perkKey = (skill) => COMBAT.find((name) => core.Skill[name] === skill) ?? "skilling";
const perkOf = (skill) => DATA.perks[perkKey(skill)];

// ------------------------------------------------------------------ perks

/** The perk's total at a rank, e.g. 6 for Strength at rank 3. */
const totalAt = (skill, rank) => Math.round((perkOf(skill)?.per ?? 0) * rank * 100) / 100;

/** "+6% melee damage", the perk at `rank` (the window's line). */
function describe(skill, rank) {
  const perk = perkOf(skill);
  return perk ? perk.text.replace("{total}", String(totalAt(skill, rank))) : "";
}

/** The summed perk of every combat skill of a type (damage in a style, reduction, regen, prayerDrain). */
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

function isBoss(npc) {
  if (npc?.isNpc?.() !== true) return false;
  const request = { npc, tier: 0 };
  api.emitCustomEvent("boss-mastery:npc-tier", request);
  return request.tier > 0;
}

// ------------------------------------------------------------------ sets

/** A set's rank: the lowest prestige rank among its skills. */
function setRank(player, set) {
  return Math.min(...set.skills.map((name) => rankOf(player, core.Skill[name])));
}

/** The set's rank with one skill at another rank (what a prestige is about to make it). */
function setRankWith(player, set, skill, rank) {
  return Math.min(...set.skills.map((name) => (core.Skill[name] === skill ? rank : rankOf(player, core.Skill[name]))));
}

/** Every effect of every set tier this player has reached, merged: { bossTokens: 10, ... }. */
function effects(player) {
  const merged = {};
  for (const set of DATA.sets) {
    const rank = setRank(player, set);
    for (const tier of set.tiers) if (rank >= tier.rank) Object.assign(merged, tier.effect);
  }
  return merged;
}

const inSet = (key, skill) => DATA.sets.find((set) => set.key === key)?.skills.some((name) => core.Skill[name] === skill) === true;

// ------------------------------------------------------------------ hooks

function damageDealt(event) {
  const player = event.attacker;
  if (!isReal(player) || !event.damage) return;
  const style = styleOf(event.combatType);
  let bonus = style ? sumOf(player, "damage", style) : 0;
  const boss = effects(player).bossDamage;
  if (boss && isBoss(event.target)) bonus += boss;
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

/** The re-climb boost a skill has now: percent more XP until it is back at 99. */
function reclimbOf(player, skill) {
  const rank = rankOf(player, skill);
  if (rank <= 0 || player.getSkillManager().getMaxLevel(skill) >= 99) return 0;
  return rank * DATA.reclimbXpPerRank;
}

/** XP: the re-climb boost, and the Gathering set's XP in gathering skills. */
function experience(event) {
  const player = event.player;
  if (!isReal(player) || !event.skill) return;
  let bonus = reclimbOf(player, event.skill);
  const gatherXp = effects(player).gatherXp;
  if (gatherXp && inSet("gathering", event.skill)) bonus += gatherXp;
  if (bonus > 0) event.multiplier = (Number(event.multiplier) || 1) * (1 + bonus / 100);
}

function giveTo(player, itemId, amount) {
  const item = new core.Item(itemId, amount);
  if (player.getInventory().getAddableAmount(item) >= amount) player.getInventory().add(item, true);
  else core.ItemOnGroundManager?.registers?.(player, item);
}

/** Gathering: extra resources (perk and Gathering set), and the set's bank-anywhere. */
function gathered(request) {
  const { player, skill, itemId, amount } = request ?? {};
  if (!isReal(player) || !skill || !(amount > 0) || !Number.isInteger(itemId)) return;
  const set = effects(player);
  let chance = perkKey(skill) === "skilling" ? totalAt(skill, rankOf(player, skill)) : 0;
  if (set.gatherExtra && inSet("gathering", skill)) chance += set.gatherExtra;
  const extra = chance > 0 && Math.random() * 100 < chance ? amount : 0;
  if (set.bankAnywhere && inSet("gathering", skill)) {
    // Banker's reach: what nothing else stored goes to the bank, extra included.
    const left = amount - Math.max(0, Math.min(amount, Number(request.stored) || 0));
    const total = left + extra;
    if (total > 0) {
      const bank = player.getBank(core.Bank.getTabForItem(player, itemId));
      if (bank.contains(itemId) || bank.getFreeSlots() > 0) {
        bank.add(new core.Item(itemId, total), true);
        request.stored = amount;
        return;
      }
    }
  }
  if (extra > 0) queueMicrotask(() => giveTo(player, itemId, extra));
}

function addBonus(request, name, multiplier) {
  request.multiplier = (request.multiplier ?? 1) * multiplier;
  (request.bonuses ??= []).push({ name, multiplier });
}

function tokenMultiplier(request) {
  const player = request?.player;
  if (!isReal(player)) return;
  const set = effects(player);
  if (request.kind === "boss" && set.bossTokens) addBonus(request, "Prestige set", 1 + set.bossTokens / 100);
  if (request.kind !== "skilling" || !request.skill) return;
  const perk = perkKey(request.skill) === "skilling" ? totalAt(request.skill, rankOf(player, request.skill)) : 0;
  if (perk > 0) addBonus(request, "Prestige", 1 + perk / 100);
  if (set.gatherTokens && inSet("gathering", request.skill)) addBonus(request, "Prestige set", 1 + set.gatherTokens / 100);
}

/** Combat prestige ranks over all seven skills. */
const combatRanks = (player) => COMBAT.reduce((sum, name) => sum + rankOf(player, core.Skill[name]), 0);

function dropChance(request) {
  if (!isReal(request?.player)) return;
  const percent = combatRanks(request.player) * DATA.dropRatePerCombatRank;
  if (percent > 0) request.rules.push({ pattern: /./, multiplier: 1 + percent / 100, bonus: "Prestige" });
  const boss = effects(request.player).bossDropRate;
  if (boss && request.npc && isBoss(request.npc)) request.rules.push({ pattern: /./, multiplier: 1 + boss / 100, bonus: "Prestige set" });
}

/** "boss-mastery:core-chance" { player, multiplier }: the Combat set's core seeker. */
function coreChance(request) {
  const times = effects(request?.player).coreChance;
  if (times > 1) request.multiplier = (Number(request.multiplier) || 1) * times;
}

/** "prestige:set-rank" { player, set } -> rank: a set's rank (boss mastery's Ascended variant). */
function answerSetRank(request) {
  const set = DATA.sets.find((entry) => entry.key === request?.set);
  if (set && request.player) request.rank = setRank(request.player, set);
}

// ------------------------------------------------------------------ the prestige moment

/** The box a prestige to `rank` pays: [itemId, amount]. */
const boxFor = (rank) => DATA.boxByRank[Math.max(0, Math.min(DATA.boxByRank.length, rank) - 1)];

/** Progress points a prestige to `rank` pays. */
const progressFor = (rank) => rank * DATA.progressPointsPerRank;

/** Sends each skill's prestige rank to the skills tab ("prestigeRanks"). */
function sendRanks(player) {
  if (!isReal(player)) return;
  const rows = Object.entries(STATS_CHILD)
    .map(([name, child]) => ({ child, rank: core.Skill[name] ? rankOf(player, core.Skill[name]) : 0 }))
    .filter((row) => row.rank > 0);
  player.getPacketSender?.()?.sendContentData?.("server", [{ key: "prestigeRanks", rows }]);
}

function prestiged({ player, skill, rank }) {
  if (!isReal(player)) return;
  player.performGraphic?.(new core.Graphic(FIREWORKS, 0, GRAPHIC_HEIGHT));
  player.sendMessage(`<col=ff981f>Congratulations, you are now prestige ${rank} in ${skill.getName()}!</col>`);
  player.sendMessage(`<col=ffd27a>+${progressFor(rank)} progress points.</col>`);
  // Set tiers this prestige just reached.
  for (const set of DATA.sets) {
    const before = setRankWith(player, set, skill, rank - 1);
    const after = setRank(player, set);
    for (const tier of set.tiers) {
      if (before < tier.rank && after >= tier.rank) {
        player.sendMessage(`<col=ff981f>${set.name} rank ${tier.rank}: ${tier.name}! ${tier.text}.</col>`);
        api.emitCustomEvent("notification:show", {
          player, title: `${set.name}: ${tier.name}`, text: `<col=ffffff>${tier.text}</col>`, colour: 0xffb83f,
        });
      }
    }
  }
  sendRanks(player);
  const [box, amount] = boxFor(rank) ?? [];
  if (!Number.isInteger(box)) return;
  const item = new core.Item(box, amount);
  if (player.getInventory().getAddableAmount(item) >= amount) player.getInventory().add(item, true);
  else player.getBank(core.Bank.getTabForItem(player, box)).add(item, true);
  player.sendMessage(`<col=ff981f>Your prestige pays ${amount > 1 ? `${amount} x ` : "a "}${core.ItemDefinition.forId(box).getName()}${amount > 1 ? "es" : ""}.</col>`);
  // Opened at once on the reel, once the prestige window has closed.
  api.getTaskManager().submit(new core.CountdownTask(player, 2, () => api.emitCustomEvent("mystery-box:open", { player, itemId: box })));
}

function attach(pluginApi) {
  api = pluginApi;
  core = pluginApi.core;
  pluginApi.onCombatHitDamage(damageDealt);
  pluginApi.onPlayerHitModify(damageTaken);
  pluginApi.registerPrayerDrainRateModifier(prayerDrain);
  pluginApi.onCanGainExperience(experience);
  pluginApi.onCustomEvent("xp:preview", experience);
  pluginApi.onCustomEvent("storage:gather", gathered);
  pluginApi.onCustomEvent("rewards:token-multiplier", tokenMultiplier);
  pluginApi.onCustomEvent("npc-drops:chance", dropChance);
  pluginApi.onCustomEvent("boss-mastery:core-chance", coreChance);
  pluginApi.onCustomEvent("prestige:set-rank", answerSetRank);
  pluginApi.onCustomEvent("prestige:done", prestiged);
  pluginApi.onPlayerLogin(({ player }) => {
    if (isReal(player)) api.getTaskManager().submit(new core.CountdownTask(player, 3, () => sendRanks(player)));
  });
  const task = new core.Task(REGEN_TICKS);
  task.execute = regenerate;
  api.getTaskManager().submit(task);
}

module.exports = {
  attach, describe, totalAt, sumOf, boxFor, progressFor, combatRanks, reclimbOf, setRank, setRankWith, effects, sendRanks, nameOf,
  _test: { damageDealt, damageTaken, prayerDrain, gathered, tokenMultiplier, dropChance, prestiged, experience, coreChance },
};
