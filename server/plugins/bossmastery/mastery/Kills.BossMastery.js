/**
 * Kills and their rewards. Counts are the boss log's (Combat Achievements counts every kill, NPC
 * deaths and event-counted ones; "combat-achievements:kill-added" tells us of each). A kill of a
 * tiered boss may drop its tier's core and can cross a milestone. Against a boss you have
 * milestones on, your hits deal more damage and its drops roll likelier. A harder variant picked
 * for a boss (Hard, Elite) makes it last longer and hit harder, and pays more tokens, cores and drops.
 */
const Data = require("./Data.BossMastery");
const IdleWorld = require("../../idleworld/IdleWorld");
const EchoAccess = require("../../modes/echobosses/Access.EchoBosses");
const { celebrate } = require("../../interface/celebrate");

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
  return bossOfName(npc?.getCurrentDefinition?.()?.getName?.() ?? npc?.getDefinition?.()?.getName?.());
}

/**
 * The boss log name an NPC name counts for, or null. In the Idle World a tiered boss whose plugin
 * counts its own kills (Zulrah, Cerberus: no kill-count NPCs) is also found by its own name, so
 * its stars count against it.
 */
function bossOfName(npcName) {
  if (!npcName) return null;
  const request = { npcName, monster: null };
  api.emitCustomEvent("combat-achievements:monster-for-npc", request);
  if (request.monster || !IdleWorld.active()) return request.monster;
  const name = String(npcName);
  const swapped = /^The /.test(name) ? `${name.slice(4)}, The` : name;
  return [name, swapped].find((boss) => Data.tierOf(boss)) ?? null;
}

const VARIANT_ATTRIBUTE = "boss-mastery:variants"; // { boss log name: variant index }

/** The Combat prestige set's rank ("prestige:set-rank"): Ascended needs it at 3. */
function combatSetRank(player) {
  const request = { player, set: "combat", rank: 0 };
  api.emitCustomEvent("prestige:set-rank", request);
  return Number(request.rank) || 0;
}

/** The variants this player has unlocked for `boss`: kills, and the prestige set for Ascended. */
function unlockedFor(player, boss) {
  return Data.unlockedVariants(killsOf(player, boss), combatSetRank(player), boss);
}

/** The variant this player has picked for `boss`, held to what they have unlocked. */
function variantOf(player, boss) {
  const picked = Math.max(0, Math.floor(Number((player.getAttribute(VARIANT_ATTRIBUTE) ?? {})[boss]) || 0));
  const unlocked = unlockedFor(player, boss).length;
  return Data.VARIANTS[Math.min(picked, unlocked - 1)];
}

/** Picks the next unlocked variant for `boss` (back to Normal after the last); returns it. */
function cycleVariant(player, boss) {
  const unlocked = unlockedFor(player, boss);
  const index = (unlocked.indexOf(variantOf(player, boss)) + 1) % unlocked.length;
  player.setAttribute(VARIANT_ATTRIBUTE, { ...(player.getAttribute(VARIANT_ATTRIBUTE) ?? {}), [boss]: index });
  return unlocked[index];
}

/** What fighting the boss an NPC belongs to means for this player: milestone bonuses and the variant. */
function against(player, npc) {
  if (EchoAccess.isEcho(npc)) return null; // no stars or harder variant: an Echo is a fight of its own
  return againstBoss(player, bossOfNpc(npc));
}

/**
 * What fighting `boss` (a boss log name) means for this player: { boss, damage, dropRate, veteran,
 * variant }. `dropRate` includes Veteran's Mark (`veteran`, Idle World).
 */
function againstBoss(player, boss) {
  if (!boss || !Data.tierOf(boss)) return null;
  const kills = killsOf(player, boss);
  const { damage, dropRate } = Data.bonuses(Data.reached(kills, boss));
  const veteran = Data.veteranMark(kills, boss);
  return { boss, damage, dropRate: dropRate + veteran, veteran, variant: variantOf(player, boss) };
}

/** "boss-mastery:against-npc" (see attach). */
function againstNpc(request) {
  if (!request?.player) return;
  const fight = againstBoss(request.player, bossOfName(request.npcName ?? request.boss));
  if (!fight) return;
  const kills = killsOf(request.player, fight.boss);
  Object.assign(request, fight, {
    kills, stars: Data.reached(kills, fight.boss), starLine: Data.milestonesOf(fight.boss),
    suppliesFactor: Data.suppliesFactor(kills, fight.boss),
  });
}

/** Into the inventory, or the bank when it's full. */
function give(player, itemId, amount) {
  const inventory = player.getInventory();
  const item = new core.Item(itemId, amount);
  if ((inventory.getAddableAmount?.(item) ?? 0) >= amount) inventory.adds(itemId, amount);
  else player.getBank(core.Bank.getTabForItem(player, itemId)).add(item, true);
}

/**
 * Rolls the tier's core once per kill (`kills` at once for kills made away), gives what dropped and
 * says so in one message. Returns how many cores dropped.
 */
function rollCore(player, tier, multiplier = 1, kills = 1, boss = null) {
  // "boss-mastery:core-chance" { player, multiplier }: content makes cores likelier (the Combat prestige set).
  const request = { player, multiplier };
  api.emitCustomEvent("boss-mastery:core-chance", request);
  multiplier = Number(request.multiplier) || multiplier;
  let found = 0;
  for (let kill = 0; kill < kills; kill++) if (Math.random() * tier.coreChance < multiplier) found++;
  if (found === 0) return 0;
  // "boss-mastery:cores-found" { player, boss, itemId, amount, handled }: a run made away banks them with its loot.
  const cores = { player, boss, itemId: tier.core.id, amount: found, handled: false };
  api.emitCustomEvent("boss-mastery:cores-found", cores);
  if (!cores.handled) give(player, tier.core.id, found);
  player.sendMessage(found === 1
    ? `<col=ef1020>You pull a ${tier.core.name} from the remains!</col>`
    : `<col=ef1020>You pulled ${found} x ${tier.core.name} from the remains.</col>`);
  return found;
}

function announceVariants(player, boss, previous, total) {
  for (const variant of Data.VARIANTS) {
    const unlockKills = Data.unlockKillsOf(variant, boss);
    if (unlockKills === 0 || previous >= unlockKills || total < unlockKills) continue;
    if ((variant.prestigeSet ?? 0) > combatSetRank(player)) continue; // Ascended: the prestige set announces it
    player.sendMessage(`<col=ef1020>${boss}: the ${variant.name} variant is unlocked! Pick it in Boss mastery (Variant button) to fight it.</col>`);
    celebrate(api, player, { title: `${variant.name} variant unlocked!`, text: `${boss}: pick it in Boss mastery`, big: true });
  }
}

function announceMilestones(player, boss, previous, total) {
  // Away kills can cross several lines at once: one message each, the celebration for the last.
  const crossed = Data.milestonesOf(boss).filter((milestone) => previous < milestone && total >= milestone);
  crossed.forEach((milestone, index) => {
    const { damage, dropRate } = Data.bonuses(Data.reached(milestone, boss));
    const count = Data.reached(milestone, boss);
    const star = IdleWorld.active() ? ` (star ${count} of ${Data.milestonesOf(boss).length})` : "";
    player.sendMessage(`<col=ff981f>${boss} mastery: ${milestone.toLocaleString("en-US")} kills${star}! Against it you now deal +${damage}% damage and have +${dropRate}% drop rate, and you gain a PvM talent point.</col>`);
    // "boss-mastery:star" { player, boss, star, kills }: star rewards (Rewards.BossMastery.js) and other systems.
    api.emitCustomEvent("boss-mastery:star", { player, boss, star: count, kills: milestone });
    if (index === crossed.length - 1) celebrate(api, player, { title: `${boss} mastery: ${milestone.toLocaleString("en-US")} kills`, text: `+${damage}% damage, +${dropRate}% drop rate<br>+1 PvM talent point`, big: true });
  });
  const before = Data.veteranMark(previous, boss);
  const after = Data.veteranMark(total, boss);
  if (after > before) player.sendMessage(`<col=a35400>${boss}: Veteran's Mark +${after}% drop rate against it.</col>`);
}

/** "combat-achievements:kill-added" { player, monster, previous, total }. */
function killAdded({ player, monster, previous, total }) {
  if (!isRealPlayer(player)) return;
  const tier = Data.tierOf(monster);
  if (!tier) return;
  const variant = variantOf(player, monster);
  rollCore(player, tier, variant.coreChance, Math.max(0, total - previous), monster);
  announceMilestones(player, monster, previous, total);
  announceVariants(player, monster, previous, total);
}

/** Your hits on a tiered boss: milestones raise them, a harder variant lowers them (it lasts longer). */
function damageDealt(event) {
  const player = event.attacker;
  if (!isRealPlayer(player) || !event.damage || event.target?.isNpc?.() !== true) return;
  const damage = event.damage.getDamage();
  if (!(damage > 0)) return;
  const fight = against(player, event.target);
  if (!fight) return;
  const scaled = Math.floor(damage * (1 + fight.damage / 100) * fight.variant.damageDealt);
  if (scaled !== damage) event.damage.setDamage(Math.max(1, scaled));
}

/** A harder variant's boss hits you harder. */
function damageTaken({ player, hit }) {
  if (!isRealPlayer(player) || !hit) return;
  const attacker = hit.getAttacker?.();
  if (attacker?.isNpc?.() !== true) return;
  const total = hit.getTotalDamage();
  if (!(total > 0)) return;
  const multiplier = against(player, attacker)?.variant.damageTaken ?? 1;
  if (multiplier !== 1) hit.setTotalDamage(Math.round(total * multiplier));
}

/** "rewards:token-multiplier": harder tiers and harder variants pay more boss tokens. */
function tokenMultiplier(request) {
  if (request.kind !== "boss" || !isRealPlayer(request.player) || !request.npc) return;
  const fight = against(request.player, request.npc);
  if (!fight) return;
  const tier = Data.tierOf(fight.boss);
  const multiplier = (Data.DATA.tokenMultiplier?.[tier.index] ?? 1) * (fight.variant.tokens ?? 1);
  if (multiplier !== 1) request.multiplier *= multiplier;
}

/** Its drops ("npc-drops:chance"): every roll a little likelier. */
function dropChance(request) {
  if (!isRealPlayer(request.player) || !Array.isArray(request.rules)) return;
  // Away kills roll without an NPC (Idle World): the roll's source names the boss.
  const fight = request.npc ? against(request.player, request.npc)
    : IdleWorld.active() && request.source ? againstBoss(request.player, bossOfName(request.source)) : null;
  const rate = fight ? fight.dropRate + fight.variant.dropRate : 0;
  if (rate > 0) request.rules.push({ pattern: /./, multiplier: 1 + rate / 100, bonus: "Boss mastery" });
}

/** "luck:report": the best drop-rate bonus boss mastery gives, and on how many bosses. */
function luckReport({ player, sources }) {
  if (!Array.isArray(sources) || !isRealPlayer(player)) return;
  let best = 0;
  let bosses = 0;
  for (const tier of Data.TIERS) {
    for (const boss of tier.bosses) {
      const kills = killsOf(player, boss);
      const dropRate = Data.bonuses(Data.reached(kills, boss)).dropRate + Data.veteranMark(kills, boss);
      if (dropRate > 0) bosses++;
      best = Math.max(best, dropRate);
    }
  }
  if (best > 0) sources.push({ name: "Boss mastery", percent: best, when: `at most, on ${bosses} boss${bosses === 1 ? "" : "es"}` });
}

/** ::setkc <count> <boss name> (owner only, for testing): sets a boss log count without kill rewards. */
function setKillCount({ player, parts = [] }) {
  const count = Math.max(0, Math.floor(Number(parts[1])));
  const boss = parts.slice(2).join(" ");
  const tier = Data.tierOf(boss);
  if (!Number.isFinite(count) || !tier) {
    player.sendMessage("Usage: ::setkc <count> <boss log name>, e.g. ::setkc 120 Vorkath");
    return true;
  }
  player.setAttribute("combat-achievements:kills", { ...(player.getAttribute("combat-achievements:kills") ?? {}), [boss]: count });
  player.sendMessage(`${boss} kill count set to ${count}.`);
  return true;
}

/**
 * "boss-mastery:milestones" { player } -> reached: milestones reached over every tiered boss (each
 * is a PvM talent point, plugins/talents). Read straight from the boss log's saved counts: the
 * talent window asks often.
 */
function milestonesReached(request) {
  const player = request?.player;
  if (!player?.getAttribute) return;
  const counts = player.getAttribute("combat-achievements:kills") ?? {};
  let reached = 0;
  for (const tier of Data.TIERS) for (const boss of tier.bosses) reached += Data.reached(Number(counts[boss]) || 0, boss);
  request.reached = reached;
}

/** "boss-mastery:stars" { player, boss } -> stars: the milestones (stars) reached on one boss. */
function starsOf(request) {
  const boss = String(request?.boss ?? "");
  if (!request?.player || !Data.tierOf(boss)) return;
  request.stars = Data.reached(killsOf(request.player, boss), boss);
}

function attach(pluginApi) {
  api = pluginApi;
  core = pluginApi.core;
  pluginApi.registerDefinitionSource("custom-items", { name: "boss-mastery", load: Data.coreRows });
  pluginApi.onCustomEvent("combat-achievements:kill-added", killAdded);
  pluginApi.onCustomEvent("boss-mastery:milestones", milestonesReached);
  pluginApi.onCustomEvent("boss-mastery:stars", starsOf);
  pluginApi.onCombatHitDamage(damageDealt);
  pluginApi.onPlayerHitModify(damageTaken);
  pluginApi.onCustomEvent("rewards:token-multiplier", tokenMultiplier);
  pluginApi.persistAttribute(VARIANT_ATTRIBUTE, {});
  pluginApi.registerCommand("setkc", setKillCount, core.PlayerRights?.OWNER, "Set a boss log kill count (testing)");
  pluginApi.onCustomEvent("npc-drops:chance", dropChance);
  pluginApi.onCustomEvent("luck:report", luckReport);
  // "boss-mastery:npc-tier" { npc } -> boss, tier: whether an NPC is a tiered boss (token rewards, task board).
  pluginApi.onCustomEvent("boss-mastery:npc-tier", (request) => {
    const boss = bossOfNpc(request?.npc);
    const tier = boss ? Data.tierOf(boss) : null;
    if (tier) Object.assign(request, { boss, tier: tier.index + 1 });
  });
  // "boss-mastery:against-npc" { player, npcName } -> boss, kills, stars, damage, dropRate, veteran,
  // variant, suppliesFactor: what this player's mastery of the boss an NPC name belongs to gives.
  pluginApi.onCustomEvent("boss-mastery:against-npc", againstNpc);
  // "boss-mastery:bosses" -> bosses: every tiered boss's boss log name.
  pluginApi.onCustomEvent("boss-mastery:bosses", (request) => {
    if (request) request.bosses = Data.TIERS.flatMap((tier) => tier.bosses);
  });
  // "boss-mastery:tier-of" { boss } -> tier (1-3) and numeral, for a boss log name.
  pluginApi.onCustomEvent("boss-mastery:tier-of", (request) => {
    const tier = Data.tierOf(String(request?.boss ?? ""));
    if (tier) Object.assign(request, { tier: tier.index + 1, numeral: tier.numeral });
  });
}

module.exports = {
  milestonesReached, attach, killsOf, variantOf, cycleVariant, unlockedFor, combatSetRank, againstBoss, bossOfName };
