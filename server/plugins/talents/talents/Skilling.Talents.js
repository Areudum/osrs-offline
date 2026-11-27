/**
 * The Skilling tree's effects (August's Skilling talents) and the XP boosts from every tree:
 * gathering (doubles, banking, processing, speed, success, persistence, the Spirit of Seren),
 * production (speed, batches, level requirements), food, boosts, farming, herblore, slayer and
 * runecrafting; and the hitpoint/prayer regeneration of the PvM tree's Heart Rate and Renewal.
 */
const T = require("./Common.Talents");

const REGEN_INTERVAL_TICKS = 10; // 6 seconds
const GATHER_KINDS = new Set(["mine", "chop"]);
const GATHERING = ["MINING", "WOODCUTTING", "FISHING", "HUNTER"];
const PRODUCTION = ["COOKING", "CRAFTING", "FLETCHING", "SMITHING", "HERBLORE"];
const COMBAT = ["ATTACK", "STRENGTH", "DEFENCE", "RANGED", "MAGIC", "HITPOINTS", "PRAYER"];
const PERSISTENCE_BASE = 28;
const BATCH_ALL = 28;
const SEREN_GIFT = 10;
const SEREN_COOLDOWN_MS = 60_000;
const BONE_PRAYER_EXTRA = "boner_boost";

let api;
let groups;
const regen = new WeakMap(); // player -> { hp: tenths owed, prayer: ticks counted }
const serenAt = new WeakMap(); // player -> Date.now() of the last Spirit of Seren

function skillGroups() {
  if (groups) return groups;
  const set = (names) => new Set(names.map((name) => T.core.Skill[name]).filter(Boolean));
  groups = { gathering: set(GATHERING), production: set(PRODUCTION), combat: set(COMBAT) };
  return groups;
}

function xpBonus(event) {
  const player = event.player;
  if (player?.isPlayer?.() !== true || player.isPlayerBot?.() === true) return;
  const bonus = skillGroups().combat.has(event.skill) ? T.value(player, "combat_xp") : T.value(player, "skilling_xp");
  if (bonus > 0) event.multiplier *= 1 + bonus / 100;
}

function toBank(player, itemId, amount) {
  if (amount <= 0) return false;
  const { Bank, Item } = T.core;
  const tab = Bank.getTabForItem(player, itemId);
  const bank = player.getBank(tab);
  if (bank.getFreeSlots() <= 0 && !bank.contains(itemId)) return false;
  bank.add(new Item(itemId, amount), true);
  return true;
}

function toInventory(player, itemId, amount) {
  const inventory = player.getInventory();
  const fits = Math.min(amount, inventory.getAddableAmount?.(new T.core.Item(itemId, amount)) ?? 0);
  if (fits > 0) inventory.adds(itemId, fits);
  return fits;
}

function giveXp(player, skill, xp) {
  if (skill && xp > 0) player.getSkillManager().addExperiences(skill, xp);
}

/** What a gathered item becomes with Infernal Gatherer: a bar, a cooked fish, or burnt logs (nothing). */
function processed(skill, itemId) {
  const { Skill } = T.core;
  if (skill === Skill.MINING) {
    const bar = { oreId: itemId, barId: null, xp: null };
    api.emitCustomEvent("smithing:bar-for-ore", bar);
    return bar.barId ? { itemId: bar.barId, skill: Skill.SMITHING, xp: Number(bar.xp) || 0 } : null;
  }
  if (skill === Skill.FISHING) {
    const cook = { rawId: itemId, cookedId: null, xp: null };
    api.emitCustomEvent("cooking:cooked", cook);
    return cook.cookedId ? { itemId: cook.cookedId, skill: Skill.COOKING, xp: Number(cook.xp) || 0 } : null;
  }
  if (skill === Skill.WOODCUTTING) {
    const log = { logId: itemId, xp: null };
    api.emitCustomEvent("firemaking:log-xp", log);
    return log.xp ? { itemId: null, skill: Skill.FIREMAKING, xp: Number(log.xp) || 0 } : null;
  }
  return null;
}

/**
 * Gathered resources: Resource Gatherer doubles, Grace of the Elves (with Bounty or Wisdom of Seren)
 * adds a gift, Infernal Gatherer processes, and Resource Banker banks what is left.
 */
function gather(request) {
  const { player, itemId, amount, skill, xp } = request;
  if (player?.isPlayer?.() !== true || !(amount > 0) || !skillGroups().gathering.has(skill)) return;
  if (T.chance(T.value(player, "resource_gatherer"))) {
    const extra = toInventory(player, itemId, amount);
    giveXp(player, skill, (xp * extra) / amount);
  }
  seren(player, itemId, amount, skill, xp);
  const left = amount - (request.stored ?? 0);
  if (left <= 0) return;
  if (T.chance(T.value(player, "infernal_gatherer"))) {
    const result = processed(skill, itemId);
    if (result) {
      if (result.itemId) {
        if (!toBank(player, result.itemId, left) || !T.chance(T.value(player, "resource_banker"))) {
          if (toInventory(player, result.itemId, left) < left) return;
        }
      }
      giveXp(player, result.skill, result.xp * left);
      request.stored = amount;
      return;
    }
  }
  if (T.chance(T.value(player, "resource_banker")) && toBank(player, itemId, left)) request.stored = amount;
}

function seren(player, itemId, amount, skill, xp) {
  const odds = T.value(player, "grace_of_the_elves");
  if (odds <= 0 || Math.random() * odds >= amount) return;
  if (Date.now() - (serenAt.get(player) ?? 0) < SEREN_COOLDOWN_MS) return;
  serenAt.set(player, Date.now());
  const wisdom = T.value(player, "wisdom_of_seren");
  const gift = Math.round(SEREN_GIFT * (1 + T.value(player, "bounty_of_seren") / 100));
  if (wisdom > 0) {
    giveXp(player, skill, (xp / amount) * gift * (wisdom / 100));
    player.sendMessage("<col=8fd1ff>The Spirit of Seren shares her wisdom with you.</col>");
    return;
  }
  if (!toBank(player, itemId, gift)) toInventory(player, itemId, gift);
  player.sendMessage(`<col=8fd1ff>The Spirit of Seren blesses you with ${gift} more.</col>`);
}

/** Speedy Gatherer (mining, woodcutting) and Speedy Crafter (production) shave ticks off each action. */
function actionInterval(request) {
  const player = request.player;
  if (player?.isPlayer?.() !== true) return;
  if (GATHER_KINDS.has(request.kind)) {
    if (T.chance(T.value(player, "speedy_gatherer"))) request.ticks = Math.max(1, request.ticks - 1);
    return;
  }
  if (!skillGroups().production.has(request.skill)) return;
  const speed = T.value(player, "speedy_crafter");
  if (speed <= 0) return;
  let saved = T.chance(Math.min(100, speed)) ? 1 : 0;
  if (saved && T.chance(speed - 100)) saved = 2;
  request.ticks = Math.max(1, request.ticks - saved);
}

function fishingInterval(request) {
  if (T.chance(T.value(request.player, "speedy_gatherer"))) request.ticks = Math.max(1, request.ticks - 1);
}

/** Masterful Gatherer: a likelier catch, and a second try at a failed swing. */
function catchChance(request) {
  const boost = T.value(request.player, "masterful_gatherer");
  if (boost > 0 && Number.isFinite(request.chance)) request.chance = Math.min(1, request.chance * (1 + boost / 100));
}

function gatherAttempt(request) {
  const boost = T.value(request.player, "masterful_gatherer");
  if (!request.success && boost > 0 && T.chance(boost / 2)) request.success = true;
}

/** Persistent Gatherer: a resource lasts as if it took `value` actions instead of 28. */
function persist(request) {
  const actions = T.value(request.player, "persistent_gatherer");
  if (!request.handled && actions > PERSISTENCE_BASE && T.chance(100 * (1 - PERSISTENCE_BASE / actions))) request.handled = true;
}

/** Leaf Blower (herbs cleaned per click) and Expedited Production (the whole queue at once). */
function actionsPerCycle(request) {
  const player = request.player;
  if (player?.isPlayer?.() !== true) return;
  if (request.kind === "clean") {
    const herbs = T.value(player, "leaf_blower");
    if (herbs > 0) request.actions = Math.max(request.actions, herbs);
    return;
  }
  if (T.chance(T.value(player, "expedited_production"))) request.actions = Math.max(request.actions, BATCH_ALL);
}

function productionLevel(request) {
  if (skillGroups().production.has(request.skill)) request.boost = (request.boost | 0) + T.value(request.player, "production_prodigy");
}

/** Food Seasoning I/II heal more; Small Mouth keeps the food; Fast Eater skips the eating delay. */
function eaten(event) {
  const player = event.player;
  if (player?.isPlayer?.() !== true) return;
  const restores = Number(event.restores) || 0;
  const flat = T.value(player, "food_seasoning_1");
  const percent = T.value(player, "food_seasoning_2");
  if (restores > 0 && (flat > 0 || percent > 0)) {
    const extra = Math.floor((restores + flat) * (1 + percent / 100)) - restores;
    if (extra > 0) player.heal(extra);
  }
  if (T.chance(T.value(player, "small_mouth")) && toInventory(player, event.itemId, 1) > 0) {
    player.sendMessage("<col=ff981f>Small Mouth: you save your food.</col>");
  }
  if (T.chance(T.value(player, "fast_eater"))) player.getTimers?.()?.cancel?.(T.core.TimerKey.FOOD);
}

function holdBoosts(pause) {
  if (pause.allowed && T.chance(T.value(pause.player, "buff_bolsterer"))) pause.allowed = false;
}

function seedSaved({ player, seedId }) {
  if (Number.isInteger(seedId) && T.chance(T.value(player, "seed_saver")) && toInventory(player, seedId, 1) > 0) {
    player.sendMessage("<col=ff981f>Seed Saver: you keep the seed.</col>");
  }
}

/** Meaty Mixer: a 3-dose potion brewed from an unfinished one comes out 4-dose. */
function mix(request) {
  if (!T.chance(T.value(request.player, "meaty_mixer"))) return;
  const name = (id) => T.core.ItemDefinition.forId(id)?.getName?.() ?? "";
  if (request.consume?.some((item) => /\(\d\)$/.test(name(item.id)))) return;
  const four = fourDoseOf(request.recipe?.product, request.productId, name);
  if (Number.isInteger(four)) request.productId = four;
}

function fourDoseOf(product, productId, name) {
  const current = name(productId);
  if (!/\(3\)$/.test(current) || typeof product !== "string") return null;
  const wanted = current.replace(/\(3\)$/, "(4)");
  const candidates = [
    product.startsWith("3dose") ? `4dose${product.slice(5)}` : null,
    /_3$/.test(product) ? product.replace(/_3$/, "_4") : null,
    /3$/.test(product) ? product.replace(/3$/, "4") : null,
  ];
  for (const candidate of candidates) {
    const id = candidate && T.core.CacheDefinitions.getObjId(candidate);
    if (Number.isInteger(id) && name(id) === wanted) return id;
  }
  return null;
}

function superiorChance(rule) {
  const boost = T.value(rule.player, "superior_spawner");
  if (boost > 0 && Number.isFinite(rule.chance)) rule.chance = Math.max(1, Math.round(rule.chance / (1 + boost / 100)));
}

function slayerPoints(reward) {
  const boost = T.value(reward.player, "point_prowess");
  if (boost > 0) reward.multiplier *= 1 + boost / 100;
}

function braceletProc(proc) {
  const boost = T.value(proc.player, "bracelet_boost");
  if (boost > 0 && Number.isFinite(proc.chance)) proc.chance = Math.min(1, proc.chance * (1 + boost / 100));
}

function runes({ player, runeId, rolls, skill }) {
  const extra = T.value(player, "runic_empowerment");
  if (extra > 0 && Number.isInteger(runeId) && rolls > 0 && skill === T.core.Skill.RUNECRAFTING) toInventory(player, runeId, extra * rolls);
}

/** Every 6 seconds: Heart Rate hitpoints and Renewal prayer points. */
function regenerate() {
  for (const player of T.core.World.getPlayers()) {
    if (!player || player.isPlayerBot?.() === true) continue;
    const heartRate = T.value(player, "heart_rate");
    const renewal = T.value(player, "renewal");
    if (heartRate === 0 && renewal === 0) continue;
    const state = regen.get(player) ?? { hp: 0, prayer: 0 };
    const skills = player.getSkillManager();
    if (heartRate > 0) {
      // heartRate hitpoints a minute, paid out every 6 seconds as tenths.
      state.hp += heartRate;
      const heal = Math.floor(state.hp / 10);
      state.hp -= heal * 10;
      if (heal > 0) player.heal(heal);
    }
    if (renewal > 0) {
      state.prayer += REGEN_INTERVAL_TICKS;
      const prayer = T.core.Skill.PRAYER;
      while (state.prayer >= renewal) {
        state.prayer -= renewal;
        const current = skills.getCurrentLevel(prayer);
        if (current < skills.getMaxLevel(prayer)) skills.setCurrentLevels(prayer, current + 1);
      }
    }
    regen.set(player, state);
  }
}

function startRegeneration() {
  const task = new T.core.Task(REGEN_INTERVAL_TICKS);
  task.execute = regenerate;
  api.getTaskManager().submit(task);
}

/** Boner Boost: more XP from burying bones by hand; Bone Crusher++: more from the bonecrusher. */
function buried(request) {
  const { player, itemId } = request;
  if (!request.handled || player?.isPlayer?.() !== true) return;
  const bonus = request.crushed ? T.value(player, "bone_crusher_plus") - 100 : T.value(player, BONE_PRAYER_EXTRA);
  if (bonus <= 0) return;
  const lookup = { itemId, bone: null };
  api.emitCustomEvent("prayer:bone", lookup);
  const xp = Number(lookup.bone?.xp) || 0;
  giveXp(player, T.core.Skill.PRAYER, xp * (Number(request.scale) || 1) * (bonus / 100));
}

function boneRestore(event) {
  const extra = T.value(event.player, BONE_PRAYER_EXTRA, "prayer");
  if (extra > 0 && !event.crushed) event.restore = Math.max(0, Number(event.restore) || 0) + extra;
}

module.exports = function attachSkilling(pluginApi) {
  api = pluginApi;
  pluginApi.onCanGainExperience(xpBonus);
  pluginApi.onCustomEvent("storage:gather", gather);
  pluginApi.onCustomEvent("skills:action-interval", actionInterval);
  pluginApi.onCustomEvent("fishing:interval", fishingInterval);
  pluginApi.onCustomEvent("fishing:catch-chance", catchChance);
  pluginApi.onCustomEvent("hunter:catch-chance", catchChance);
  pluginApi.onCustomEvent("mining:attempt", gatherAttempt);
  pluginApi.onCustomEvent("woodcutting:attempt", gatherAttempt);
  pluginApi.onCustomEvent("mining:deplete-rock", persist);
  pluginApi.onCustomEvent("woodcutting:deplete-tree", persist);
  pluginApi.onCustomEvent("fishing:continue", persist);
  pluginApi.onCustomEvent("thieving:deplete-stall", persist);
  pluginApi.onCustomEvent("skills:actions-per-cycle", actionsPerCycle);
  pluginApi.onCustomEvent("skills:level-boost", productionLevel);
  pluginApi.onCustomEvent("food:eaten", eaten);
  pluginApi.onCustomEvent("stats:boost-decay", holdBoosts);
  pluginApi.onCustomEvent("farming:planted", seedSaved);
  pluginApi.onCustomEvent("herblore:mix", mix);
  pluginApi.onCustomEvent("slayer:superior-spawn", superiorChance);
  pluginApi.onCustomEvent("slayer:task-reward", slayerPoints);
  pluginApi.onCustomEvent("slayer:bracelet", braceletProc);
  pluginApi.onCustomEvent("runecrafting:success", runes);
  pluginApi.onCustomEvent("prayer:bury", buried);
  pluginApi.onCustomEvent("prayer:bone-restore", boneRestore);
  pluginApi.onServerStartup(startRegeneration);
};
