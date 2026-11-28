/**
 * Kills and their rewards. Counts are the boss log's (Combat Achievements counts every kill, NPC
 * deaths and event-counted ones; "combat-achievements:kill-added" tells us of each). A kill of a
 * tiered boss may drop its tier's core and can cross a milestone. Against a boss you have
 * milestones on, your hits deal more damage and its drops roll likelier.
 */
const Data = require("./Data.BossMastery");

let api;
let core;

const isRealPlayer = (player) => player?.isPlayer?.() === true && player.isPlayerBot?.() !== true;

/** The boss log count of `boss` for this player. */
function killsOf(player, boss) {
  const request = { player, monster: boss, total: null };
  api.emitCustomEvent("combat-achievements:count", request);
  return Number.isInteger(request.total) ? request.total : 0;
}

/** The boss log name an NPC counts for, or null. */
function bossOfNpc(npc) {
  const npcName = npc?.getCurrentDefinition?.()?.getName?.() ?? npc?.getDefinition?.()?.getName?.();
  if (!npcName) return null;
  const request = { npcName, monster: null };
  api.emitCustomEvent("combat-achievements:monster-for-npc", request);
  return request.monster;
}

/** The milestone bonuses this player has against the boss an NPC belongs to. */
function bonusesAgainst(player, npc) {
  const boss = bossOfNpc(npc);
  if (!boss || !Data.tierOf(boss)) return null;
  return Data.bonuses(Data.reached(killsOf(player, boss)));
}

/** Into the inventory, or the bank when it's full. */
function give(player, itemId, amount) {
  const inventory = player.getInventory();
  const item = new core.Item(itemId, amount);
  if ((inventory.getAddableAmount?.(item) ?? 0) >= amount) inventory.adds(itemId, amount);
  else player.getBank(core.Bank.getTabForItem(player, itemId)).add(item, true);
}

function rollCore(player, tier) {
  if (Math.random() * tier.coreChance >= 1) return;
  give(player, tier.core.id, 1);
  player.sendMessage(`<col=ef1020>You pull a ${tier.core.name} from the remains!</col>`);
}

function announceMilestones(player, boss, previous, total) {
  for (const milestone of Data.MILESTONES) {
    if (previous >= milestone || total < milestone) continue;
    const { damage, dropRate } = Data.bonuses(Data.reached(total));
    player.sendMessage(`<col=ff981f>${boss} mastery: ${milestone} kills! Against it you now deal +${damage}% damage and have +${dropRate}% drop rate.</col>`);
  }
}

/** "combat-achievements:kill-added" { player, monster, previous, total }. */
function killAdded({ player, monster, previous, total }) {
  if (!isRealPlayer(player)) return;
  const tier = Data.tierOf(monster);
  if (!tier) return;
  for (let kill = previous; kill < total; kill++) rollCore(player, tier);
  announceMilestones(player, monster, previous, total);
}

/** Your hits on a boss you have milestones on. */
function damageDealt(event) {
  const player = event.attacker;
  if (!isRealPlayer(player) || !event.damage || event.target?.isNpc?.() !== true) return;
  const damage = event.damage.getDamage();
  if (!(damage > 0)) return;
  const bonus = bonusesAgainst(player, event.target);
  if (bonus?.damage > 0) event.damage.setDamage(Math.floor(damage * (1 + bonus.damage / 100)));
}

/** Its drops ("npc-drops:chance"): every roll a little likelier. */
function dropChance(request) {
  if (!isRealPlayer(request.player) || !request.npc || !Array.isArray(request.rules)) return;
  const bonus = bonusesAgainst(request.player, request.npc);
  if (bonus?.dropRate > 0) request.rules.push({ pattern: /./, multiplier: 1 + bonus.dropRate / 100 });
}

/** "luck:report": the best drop-rate bonus boss mastery gives, and on how many bosses. */
function luckReport({ player, sources }) {
  if (!Array.isArray(sources) || !isRealPlayer(player)) return;
  let best = 0;
  let bosses = 0;
  for (const tier of Data.TIERS) {
    for (const boss of tier.bosses) {
      const { dropRate } = Data.bonuses(Data.reached(killsOf(player, boss)));
      if (dropRate > 0) bosses++;
      best = Math.max(best, dropRate);
    }
  }
  if (best > 0) sources.push({ name: "Boss mastery", percent: best, when: `up to, on ${bosses} boss${bosses === 1 ? "" : "es"} with milestones` });
}

function attach(pluginApi) {
  api = pluginApi;
  core = pluginApi.core;
  pluginApi.registerDefinitionSource("custom-items", { name: "boss-mastery", load: Data.coreRows });
  pluginApi.onCustomEvent("combat-achievements:kill-added", killAdded);
  pluginApi.onCombatHitDamage(damageDealt);
  pluginApi.onCustomEvent("npc-drops:chance", dropChance);
  pluginApi.onCustomEvent("luck:report", luckReport);
  // "boss-mastery:tier-of" { boss } -> tier (1-3) and numeral, for a boss log name.
  pluginApi.onCustomEvent("boss-mastery:tier-of", (request) => {
    const tier = Data.tierOf(String(request?.boss ?? ""));
    if (tier) Object.assign(request, { tier: tier.index + 1, numeral: tier.numeral });
  });
}

module.exports = { attach, killsOf };
