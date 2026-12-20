/**
 * The Utility tree's effects (August's Utility talents): extra alchemy, lower gear requirements,
 * loot vaults that bank drops, charge saving, Guardian Angel, (Un)Equilibrium, and the drop-rate
 * gambles Is this thing on? and Greedy boi.
 */
const T = require("./Common.Talents");

const GUARDIAN_HEAL_SHARE = 0.5;
const GUARDIAN_ATTRIBUTE = "talents:guardian-angel-at";
const VAULTS = [
  { key: "natures_vault", test: (name) => /^grimy |seed$/i.test(name) },
  { key: "slayer_masters_vault", test: (name) => /(hide|leather|claw|claws|fang|tail|eye|heart|scale|tooth|horn|totem piece|shard|slayer box)s?$/i.test(name) && !/key/i.test(name) },
  { key: "key_masters_vault", test: (name) => /\bkey\b|half of key|key half/i.test(name) },
  { key: "treasure_goblins_vault", test: (name) => /^(coins|tokkul|platinum token|numulite|mark of grace)$/i.test(name) },
];

const granting = new WeakSet();
const TOLERANCE_TICKS = 1000; // OSRS's 10 minutes before aggressive monsters ignore you
const onslaught = new WeakMap(); // player -> { key: the tolerance regions, since: process cycle tolerance began } // players getting (Un)Equilibrium's XP, so it brings no more

/** Masterful Alchemist: the cast alchs this many more of the same item. */
function alchemy({ player, itemId, coins }) {
  const extra = T.value(player, "masterful_alchemist");
  if (extra <= 0 || !(coins > 0)) return;
  const inventory = player.getInventory();
  const more = Math.min(extra, inventory.getAmount(itemId));
  if (more <= 0) return;
  inventory.delete(itemId, more);
  inventory.adds(T.core.ItemIdentifiers.COINS, coins * more);
}

/** Armament, Armature and Jeweller's Prodigy: fewer levels needed for weapons, armour and jewellery. */
function requirement(request) {
  const { Equipment } = T.core;
  const slot = request.definition?.getEquipmentType?.()?.getSlot?.() ?? -1;
  if (slot < 0) return;
  let key = "armature_prodigy";
  if (slot === Equipment.WEAPON_SLOT) key = "armament_prodigy";
  else if (slot === Equipment.RING_SLOT || slot === Equipment.AMULET_SLOT) key = "jewellers_prodigy";
  else if (slot === Equipment.AMMUNITION_SLOT) return;
  request.reduction += T.value(request.player, key);
}

/** Greedy boi forbids rings. */
function canEquip(event) {
  if (event.slot === T.core.Equipment.RING_SLOT && T.value(event.player, "greedy_boi") > 0) {
    event.allow = false;
    event.player.sendMessage("Greedy boi: you can't wear a ring.");
  }
}

/** Loot: the vaults bank their kind of drop; Greedy boi may double the lot. */
function loot(request) {
  const player = request.player;
  const drops = request.drops;
  if (player?.isPlayer?.() !== true || !Array.isArray(drops) || drops.length === 0) return;
  if (T.chance(T.value(player, "greedy_boi"))) {
    drops.push(...drops.map((drop) => ({ ...drop })));
    player.sendMessage("<col=ff981f>Greedy boi: the drop is doubled!</col>");
  }
  const banked = [];
  for (let index = drops.length - 1; index >= 0; index--) {
    const drop = drops[index];
    const name = T.core.ItemDefinition.forId(drop.itemId)?.getName?.() ?? "";
    const vault = VAULTS.find((entry) => entry.test(name));
    if (!vault || !T.chance(T.value(player, vault.key))) continue;
    if (!bank(player, drop.itemId, drop.amount ?? 1)) continue;
    banked.push(name);
    drops.splice(index, 1);
  }
  if (banked.length) player.sendMessage(`<col=8fd1ff>Banked: ${banked.join(", ")}.</col>`);
}

function bank(player, itemId, amount) {
  const { Bank, Item, ItemDefinition } = T.core;
  const definition = ItemDefinition.forId(itemId);
  const id = definition?.isNoted?.() ? definition.getNoteId?.() ?? itemId : itemId;
  const container = player.getBank(Bank.getTabForItem(player, id));
  if (container.getFreeSlots() <= 0 && !container.contains(id)) return false;
  container.add(new Item(id, amount), true);
  return true;
}

let api;

function onTask(player, npc) {
  if (!npc) return false;
  const request = { player, npc, npcId: npc.getId?.(), onTask: false };
  api.emitCustomEvent("slayer:on-task", request);
  return request.onTask === true;
}

/** Is this thing on?: every drop is a little likelier. Task Treasure: more so from your task's monsters. */
function dropChance(request) {
  if (!Array.isArray(request.rules) || request.player?.isPlayer?.() !== true) return;
  let boost = T.value(request.player, "is_this_thing_on");
  const treasure = T.value(request.player, "task_treasure");
  if (treasure > 0 && onTask(request.player, request.npc)) boost += treasure;
  if (boost > 0) request.rules.push({ pattern: /./, multiplier: 1 + boost / 100, bonus: "Talents" });
}

/** "luck:report": the talents' drop-rate boosts (sacrifice perks add to these values). */
function luckReport({ player, sources }) {
  if (!Array.isArray(sources)) return;
  const always = T.value(player, "is_this_thing_on");
  const treasure = T.value(player, "task_treasure");
  if (always > 0) sources.push({ name: "Is this thing on? (talent)", percent: always, when: "all drops" });
  if (treasure > 0) sources.push({ name: "Task Treasure (talent, sacrifice)", percent: treasure, when: "your slayer task's monsters" });
}

function charge(consume) {
  // Asked for the average (`expected`, away fights): `keep` takes the share saved off.
  if (consume.expected) { consume.keep *= 1 - Math.min(100, Math.max(0, T.value(consume.player, "charged_preservation"))) / 100; return; }
  if (!consume.skip && T.chance(T.value(consume.player, "charged_preservation"))) consume.skip = true;
}

/** Guardian Angel: instead of dying, back up at half hitpoints and prayer, once every few minutes. */
function guardianAngel(event) {
  const player = event.player;
  const minutes = T.value(player, "guardian_angel");
  if (event.preventDeath || minutes <= 0) return;
  const last = Number(player.getAttribute(GUARDIAN_ATTRIBUTE)) || 0;
  if (Date.now() - last < minutes * 60_000) return;
  player.setAttribute(GUARDIAN_ATTRIBUTE, Date.now());
  event.preventDeath = true;
  const skills = player.getSkillManager();
  const { Skill } = T.core;
  skills.setCurrentLevels(Skill.HITPOINTS, Math.max(1, Math.floor(skills.getMaxLevel(Skill.HITPOINTS) * GUARDIAN_HEAL_SHARE)));
  skills.setCurrentLevels(Skill.PRAYER, Math.max(skills.getCurrentLevel(Skill.PRAYER), Math.floor(skills.getMaxLevel(Skill.PRAYER) * GUARDIAN_HEAL_SHARE)));
  player.sendMessage("<col=ffffff>Your Guardian Angel saves you from death!</col>");
}

/** Equilibrium feeds your lowest-XP skill, Unequilibrium your highest, a share of every XP gain. */
function equilibrium({ player, skill, experience }) {
  if (player?.isPlayer?.() !== true || granting.has(player) || !(experience > 0)) return;
  const low = T.value(player, "equilibrium");
  const high = T.value(player, "unequilibrium");
  if (low <= 0 && high <= 0) return;
  const skills = player.getSkillManager();
  const all = T.core.Skill.values().filter((entry) => entry !== skill && skills.getExperience(entry) < 200_000_000);
  if (all.length === 0) return;
  const byXp = all.slice().sort((a, b) => skills.getExperience(a) - skills.getExperience(b));
  granting.add(player);
  try {
    // The gain is already multiplied (XP rate, boosts), so the share goes in as it is.
    if (low > 0) skills.addExperience(byXp[0], (experience * low) / 100, false);
    if (high > 0) skills.addExperience(byXp[byXp.length - 1], (experience * high) / 100, false);
  } finally {
    granting.delete(player);
  }
}

/** Endless Onslaught: aggressive monsters stay aggressive that much longer after the usual 10 minutes. */
function tolerance(event) {
  const player = event.player;
  const longer = T.value(player, "endless_onslaught");
  if (longer <= 0 || event.override !== null && event.override !== undefined) return;
  const state = player.getAggressionTolerance?.()?.state?.();
  if (!state) return;
  const key = JSON.stringify([state.older, state.newer]);
  const now = T.core.World.getProcessCycle();
  let entry = onslaught.get(player);
  if (!entry || entry.key !== key) {
    entry = { key, since: now };
    onslaught.set(player, entry);
  }
  if (now - entry.since < (TOLERANCE_TICKS * longer) / 100) event.override = true;
}

module.exports = function attachUtility(pluginApi) {
  api = pluginApi;
  pluginApi.onCustomEvent("luck:report", luckReport);
  pluginApi.persistAttribute(GUARDIAN_ATTRIBUTE, 0);
  pluginApi.onCustomEvent("magic:alchemy-completed", alchemy);
  pluginApi.onCustomEvent("equipment:requirement-reduction", requirement);
  pluginApi.onCanEquip(canEquip);
  pluginApi.onCustomEvent("npc-drops:roll", loot);
  pluginApi.onCustomEvent("npc-drops:chance", dropChance);
  pluginApi.onCustomEvent("drops:chance", dropChance);
  pluginApi.onCustomEvent("combat:consume-charge", charge);
  pluginApi.onPlayerBeforeDeath(guardianAngel);
  pluginApi.onExperienceGained(equilibrium);
  pluginApi.onNpcAggressionTolerance(tolerance);
};
