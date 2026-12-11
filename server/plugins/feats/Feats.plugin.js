/**
 * Feats (custom, not OSRS): themed sets of tasks in three steps, Bronze, Silver and Gold, four
 * tasks each. Finishing a step's four tasks unlocks its perk for good: unique effects and quality
 * of life (dragonfire immunity, kills on task counting twice, never burning food...), not items.
 * Progress is checked as you play; ::feats (Feats in the hub menu, the Progress tab) shows them.
 *
 * Task types (data/feats.json): kills {match} (npc name regex, counted here from now on),
 * boss {bosses} (boss log kill counts, so past kills count), level {skill, level},
 * totalLevel {level}, counter {counter} (counted here: slayerTasks, taskKills, superiors,
 * gathered, laps, marks, chests, key-<id>, chest-<tier>, clue-<tier>, clues, boardTasks),
 * clogSlots, clogPages, clogCategory {category}, pets, bossPets, achievements, bossKills,
 * bossesKilled, milestones, prestige, talents.
 *
 * Effect types: dragonfireImmune, damage {match | task}, drops {match | task, items?},
 * sourceDrops {source}, taskKills {extra}, superiorChance {divide}, gatherSuccess,
 * doubleResources {percent}, xp {skills | all}, clueDrops, casketRolls {extra}, chestPity {pity},
 * chestOdds {tier, multiplier}, keyChance {divide}, noBurn, productionSpeed,
 * materialSaver {percent}, runDrain {multiplier}, markChance {multiplier}, dropRate {percent},
 * tokens {percent}, petChance {percent}, barrowsSet {percent}. Percentages add up across steps,
 * except dropRate and all-skill xp, where the best step counts (they say "replaces").
 */
const DATA = require("./data/feats.json");
const { celebrate } = require("../interface/celebrate");
const { createProgressWindow } = require("../interface/progressWindow");
const IdleWorld = require("../idleworld/IdleWorld");

const COUNTERS_ATTRIBUTE = "feats:counters"; // { counter or task key: amount }
const DONE_ATTRIBUTE = "feats:done"; // ["<set>:<step>"]
/** Progress points a finished step pays (Points.Achievements.js counts them; this is for the chat line). */
const FEAT_STEP_POINTS = [25, 75, 200];
const SET_GROUP = 30055;
const STEP_GROUP = 30056;
const BARROWS = ["ahrim", "dharok", "guthan", "karil", "torag", "verac"];

let api;
let core;
const delivering = new WeakSet();
const superiors = new WeakSet(); // superior npcs spawned for a player, counted when they die
const regexes = new Map();
const regex = (source) => {
  if (!regexes.has(source)) regexes.set(source, new RegExp(source, "i"));
  return regexes.get(source);
};
const isRealPlayer = (player) => player?.isPlayer?.() === true && player.isPlayerBot?.() !== true;
const fmt = (n) => Math.floor(n).toLocaleString("en-US");
const ask = (event, request) => { api.emitCustomEvent(event, request); return request; };

// ---------------------------------------------------------------- progress

function counters(player) {
  const saved = player.getAttribute(COUNTERS_ATTRIBUTE);
  return saved && typeof saved === "object" ? saved : {};
}

function bump(player, key, by = 1) {
  if (!(by > 0)) return;
  const saved = { ...counters(player) };
  saved[key] = (Number(saved[key]) || 0) + by;
  player.setAttribute(COUNTERS_ATTRIBUTE, saved);
}

function bossKills(player) {
  const kills = player.getAttribute("combat-achievements:kills");
  return kills && typeof kills === "object" ? kills : {};
}

const killsKey = (task) => `kills:${task.match}`;

/** [have, need] for one task. */
function progress(player, task) {
  const saved = counters(player);
  const skills = player.getSkillManager();
  switch (task.type) {
    case "kills": return [Number(saved[killsKey(task)]) || 0, task.count];
    case "boss": {
      const request = (boss) => ask("combat-achievements:count", { player, monster: boss, total: null }).total;
      return [task.bosses.reduce((sum, boss) => sum + (Number(request(boss)) || Number(bossKills(player)[boss]) || 0), 0), task.count];
    }
    case "level": return [skills.getMaxLevel(core.Skill[task.skill]), task.level];
    case "totalLevel": return [skills.getTotalLevel(), task.level];
    case "counter": return [Number(saved[task.counter]) || 0, task.count];
    case "clogSlots": return [ask("collection-log:slots", { player, category: null, count: 0 }).count, task.count];
    case "clogCategory": return [ask("collection-log:slots", { player, category: task.category, count: 0 }).count, task.count];
    case "clogPages": return [(player.getAttribute("clog-rewards:categories") ?? []).length, task.count];
    case "pets": return [petCount(player, false), task.count];
    case "bossPets": return [petCount(player, true), task.count];
    case "achievements": return [(player.getAttribute("achievements:done") ?? []).length, task.count];
    case "bossKills": return [Object.values(bossKills(player)).reduce((sum, n) => sum + (Number(n) || 0), 0), task.count];
    case "bossesKilled": return [Object.values(bossKills(player)).filter((n) => Number(n) > 0).length, task.count];
    case "milestones": return [ask("boss-mastery:progress", { player, milestones: 0, total: 0 }).milestones, task.count];
    case "prestige": return [Object.values(ask("prestige:ranks", { player, ranks: {}, combat: [] }).ranks ?? {}).reduce((sum, n) => sum + (Number(n) || 0), 0), task.count];
    case "talents": return [["pvm", "skilling", "utility"].reduce((sum, tree) => sum + (ask("talents:spent", { player, tree, spent: 0 }).spent || 0), 0), task.count];
    default: return [0, 1];
  }
}

function petCount(player, bossOnly) {
  try {
    const owned = require("../petperks/PetPerks.plugin")._test.ownedPerks(player);
    return owned.filter(({ perk }) => !bossOnly || perk.kind === "boss").length;
  } catch {
    return 0;
  }
}

const doneSet = (player) => new Set(Array.isArray(player.getAttribute(DONE_ATTRIBUTE)) ? player.getAttribute(DONE_ATTRIBUTE) : []);
const stepKey = (set, step) => `${set.key}:${step}`;

/** The step a set is on (0-2), or 3 when Gold is done. */
function currentStep(player, set, done = doneSet(player)) {
  let step = 0;
  while (step < 3 && done.has(stepKey(set, step))) step++;
  return step;
}

/** Unlocks every step whose tasks are all done (in order). */
function check(player) {
  // Idle World: feat tasks are General tasks (plugins/tasks), which read these counters; no steps or perks here.
  if (!isRealPlayer(player) || IdleWorld.active()) return;
  const done = doneSet(player);
  let changed = false;
  for (const set of DATA.sets) {
    for (let step = currentStep(player, set, done); step < 3; step++) {
      if (!set.steps[step].tasks.every((task) => { const [have, need] = progress(player, task); return have >= need; })) break;
      done.add(stepKey(set, step));
      changed = true;
      player.sendMessage(`<col=ef1020>Feat unlocked: ${set.name} (${DATA.steps[step]}) - ${set.steps[step].perk.text}! +${FEAT_STEP_POINTS[step]} progress points.</col>`);
      celebrate(api, player, { title: `Feat unlocked: ${set.name} (${DATA.steps[step]})`, text: set.steps[step].perk.text, big: true });
    }
  }
  if (changed) {
    player.setAttribute(DONE_ATTRIBUTE, [...done]);
    effectCache.delete(player);
  }
}

// ---------------------------------------------------------------- effects

const effectCache = new WeakMap(); // player -> [effect] of unlocked steps

function effects(player) {
  // Idle World: no feat perks (they return as relics).
  if (IdleWorld.active()) return [];
  if (effectCache.has(player)) return effectCache.get(player);
  const done = doneSet(player);
  const list = [];
  for (const set of DATA.sets) {
    set.steps.forEach((step, index) => {
      if (done.has(stepKey(set, index))) list.push(...step.perk.effects);
    });
  }
  effectCache.set(player, list);
  return list;
}

const ofType = (player, type) => (isRealPlayer(player) ? effects(player).filter((effect) => effect.type === type) : []);
const sumOf = (list, field = "percent") => list.reduce((sum, effect) => sum + (Number(effect[field]) || 0), 0);
const bestOf = (list, field = "percent") => list.reduce((best, effect) => Math.max(best, Number(effect[field]) || 0), 0);
const npcName = (npc) => (npc?.getDefinition?.()?.getName?.() ?? "").toLowerCase();

function onTask(player, npc) {
  if (!npc) return false;
  const request = { player, npc, onTask: false };
  api.emitCustomEvent("slayer:on-task", request);
  return request.onTask === true;
}

function matches(effect, player, npc) {
  if (effect.task) return onTask(player, npc);
  if (effect.match) return regex(effect.match).test(npcName(npc));
  return !effect.items;
}

function wearsBarrowsSet(player) {
  const equipment = player.getEquipment?.();
  if (!equipment) return false;
  const names = (equipment.getItems?.() ?? []).filter(Boolean).map((item) => (core.ItemDefinition.forId(item.getId())?.getName?.() ?? "").toLowerCase());
  return BARROWS.some((brother) => names.filter((name) => name.startsWith(`${brother}'s`) || name.startsWith(brother)).length >= 4);
}

function damageDealt(event) {
  const player = event.attacker;
  if (!isRealPlayer(player) || !event.damage || event.target?.isNpc?.() !== true) return;
  const damage = event.damage.getDamage();
  if (!(damage > 0)) return;
  let percent = sumOf(ofType(player, "damage").filter((effect) => matches(effect, player, event.target)));
  if (wearsBarrowsSet(player)) percent += sumOf(ofType(player, "barrowsSet"));
  if (percent > 0) event.damage.setDamage(Math.max(1, Math.floor(damage * (1 + percent / 100))));
}

let petPattern = null;
function pets() {
  if (petPattern) return petPattern;
  const request = { pets: [] };
  api.emitCustomEvent("pets:definitions", request);
  const names = (request.pets ?? []).map((pet) => core.ItemDefinition.forId(pet.itemId)?.getName?.()).filter(Boolean)
    .map((name) => name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
  petPattern = new RegExp(`^(${names.join("|")})$`, "i");
  return petPattern;
}

/** "npc-drops:chance": drop-rate perks (whole table or matching items) and pet chance. */
function dropChance(request) {
  const player = request.player;
  if (!isRealPlayer(player) || !Array.isArray(request.rules)) return;
  const all = bestOf(ofType(player, "dropRate"));
  const whole = sumOf(ofType(player, "drops").filter((effect) => !effect.items && matches(effect, player, request.npc)));
  if (all + whole > 0) request.rules.push({ pattern: /./, multiplier: 1 + (all + whole) / 100, bonus: "Feats" });
  for (const effect of ofType(player, "drops").filter((entry) => entry.items && (!entry.match && !entry.task || matches(entry, player, request.npc)))) {
    request.rules.push({ pattern: regex(effect.items), multiplier: 1 + effect.percent / 100 });
  }
  const petBoost = sumOf(ofType(player, "petChance"));
  if (petBoost > 0) request.rules.push({ pattern: pets(), multiplier: 1 + petBoost / 100 });
}

function sourceChance(request) {
  if (!isRealPlayer(request.player) || !Array.isArray(request.rules)) return;
  const percent = sumOf(ofType(request.player, "sourceDrops").filter((effect) => effect.source === request.source));
  if (percent > 0) request.rules.push({ pattern: /./, multiplier: 1 + percent / 100, bonus: "Feats" });
}

function tertiaryChance(request) {
  const percent = sumOf(ofType(request.player, "clueDrops"));
  if (percent > 0 && Array.isArray(request.rules)) request.rules.push({ pattern: /clue/i, multiplier: 1 + percent / 100 });
}

function dragonfire(request) {
  if (ofType(request.player, "dragonfireImmune").length) request.damage = 0;
}

function statusImmunity(status) {
  if (status.kind === "dragonfire" && ofType(status.target, "dragonfireImmune").length) status.allow = false;
}

/** Kills on task count more: credited after the kill through the slayer plugin's idle-kills hook. */
function taskKill({ player }) {
  if (!isRealPlayer(player)) return;
  bump(player, "taskKills");
  const extra = sumOf(ofType(player, "taskKills"), "extra");
  if (extra > 0) queueMicrotask(() => api.emitCustomEvent("slayer:idle-kills", { player, kills: extra }));
}

function superiorSpawn(rule) {
  const divide = ofType(rule.player, "superiorChance").reduce((product, effect) => product * (effect.divide || 1), 1);
  if (divide > 1 && rule.chance > 0) rule.chance = Math.max(1, Math.round(rule.chance / divide));
}

function gatherAttempt(request) {
  if (ofType(request.player, "gatherSuccess").length) request.success = true;
}

function catchChance(request) {
  if (ofType(request.player, "gatherSuccess").length && Number.isFinite(request.chance)) request.chance = 1;
}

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

function gathered(request) {
  const player = request.player;
  if (!isRealPlayer(player) || delivering.has(player) || !request.skill || !(request.amount > 0)) return;
  bump(player, "gathered", request.amount);
  const percent = sumOf(ofType(player, "doubleResources"));
  const copies = Math.floor(percent / 100) + (Math.random() * 100 < percent % 100 ? 1 : 0);
  if (copies > 0) {
    const { itemId, amount } = request;
    queueMicrotask(() => deliverExtra(player, itemId, amount * copies));
  }
}

function xpBonus(event) {
  if (!isRealPlayer(event.player)) return;
  const list = ofType(event.player, "xp");
  const name = Object.keys(core.Skill).find((key) => core.Skill[key] === event.skill);
  const percent = bestOf(list.filter((effect) => effect.all)) + sumOf(list.filter((effect) => effect.skills?.includes(name)));
  if (percent > 0) event.multiplier *= 1 + percent / 100;
}

function casket(request) {
  if (!request || request.handled) return;
  const player = request.player;
  if (isRealPlayer(player)) {
    bump(player, "clues");
    if (request.tier) bump(player, `clue-${String(request.tier).toLowerCase()}`);
  }
  const extra = sumOf(ofType(player, "casketRolls"), "extra");
  if (extra > 0 && Number.isFinite(request.rolls)) request.rolls += extra;
}

function chestPity(request) {
  const list = ofType(request.player, "chestPity");
  if (list.length) request.pity = Math.min(request.pity, ...list.map((effect) => effect.pity));
}

function chestOdds(request) {
  for (const effect of ofType(request.player, "chestOdds")) {
    if (request.odds[effect.tier] > 0) request.odds[effect.tier] *= effect.multiplier;
  }
}

function keyChance(request) {
  const divide = ofType(request.player, "keyChance").reduce((product, effect) => product * (effect.divide || 1), 1);
  if (divide > 1 && request.chance > 0) {
    request.chance = Math.max(1, request.chance / divide);
    (request.bonuses ??= []).push({ name: "Feats", multiplier: divide });
  }
}

function chestOpened({ player, key, tier }) {
  if (!isRealPlayer(player)) return;
  bump(player, "chests");
  bump(player, `key-${key}`);
  bump(player, `chest-${tier}`);
  check(player);
}

function burn(request) {
  if (ofType(request.player, "noBurn").length) request.burn = false;
}

const PRODUCTION = new Set(["COOKING", "SMITHING", "CRAFTING", "FLETCHING", "HERBLORE"]);
function actionInterval(request) {
  if (!ofType(request.player, "productionSpeed").length || request.kind && /gather|chop|mine|fish/.test(request.kind)) return;
  const name = Object.keys(core.Skill).find((key) => core.Skill[key] === request.skill);
  if (PRODUCTION.has(name) && request.ticks > 1) request.ticks = Math.max(1, Math.ceil(request.ticks / 2));
}

function produced(event) {
  const player = event.player;
  const percent = sumOf(ofType(player, "materialSaver"));
  if (!(percent > 0)) return;
  const inputs = Array.isArray(event.inputs) ? event.inputs.map((input) => [input.itemId, input.amount])
    : Array.isArray(event.materials) ? event.materials.map((pair) => (Array.isArray(pair) ? pair : [pair.id, pair.amount])) : [];
  for (const [itemId, amount] of inputs) {
    const exact = (Number(amount) || 0) * (percent / 100);
    const back = Math.floor(exact) + (Math.random() < exact - Math.floor(exact) ? 1 : 0);
    if (back > 0 && Number.isInteger(itemId)) {
      const item = new core.Item(itemId, back);
      const fits = Math.min(player.getInventory().getAddableAmount(item), back);
      if (fits > 0) player.getInventory().add(new core.Item(itemId, fits), true);
    }
  }
}

function runDrain(entity, amount) {
  const list = ofType(entity, "runDrain");
  return list.length ? amount * Math.min(...list.map((effect) => effect.multiplier)) : amount;
}

function markChance(request) {
  const multiplier = ofType(request.player, "markChance").reduce((product, effect) => product * effect.multiplier, 1);
  if (multiplier !== 1 && Number.isFinite(request.chance)) request.chance = Math.min(1, request.chance * multiplier);
}

/** A bonus to a token request: its multiplier, recorded by name for the cap (plugins/bonuses). */
function addBonus(request, name, multiplier) {
  request.multiplier = (request.multiplier ?? 1) * multiplier;
  (request.bonuses ??= []).push({ name, multiplier });
}

function tokenMultiplier(request) {
  if (request.kind !== "boss") return;
  const percent = sumOf(ofType(request.player, "tokens"));
  if (percent > 0) addBonus(request, "Feats", 1 + percent / 100);
}

// ---------------------------------------------------------------- tracking

function npcKilled({ killer, npc }) {
  if (!isRealPlayer(killer)) return;
  const name = npcName(npc);
  const saved = { ...counters(killer) };
  let changed = false;
  for (const set of DATA.sets) {
    for (const step of set.steps) {
      for (const task of step.tasks) {
        if (task.type !== "kills" || !regex(task.match).test(name)) continue;
        const key = killsKey(task);
        if (changed && saved[`${key}#`] === true) continue;
        saved[key] = (Number(saved[key]) || 0) + 1;
        saved[`${key}#`] = true; // counted once per kill even when several tasks share a pattern
        changed = true;
      }
    }
  }
  if (superiors.has(npc)) {
    saved.superiors = (Number(saved.superiors) || 0) + 1;
    changed = true;
  }
  if (!changed) return;
  for (const key of Object.keys(saved)) if (key.endsWith("#")) delete saved[key];
  killer.setAttribute(COUNTERS_ATTRIBUTE, saved);
  check(killer);
}

// ---------------------------------------------------------------- windows

function setRow(player, set) {
  const step = currentStep(player, set);
  const shown = Math.min(step, 2);
  const tasks = set.steps[shown].tasks;
  const finished = tasks.filter((task) => { const [have, need] = progress(player, task); return have >= need; }).length;
  const medal = step >= 3 ? "Gold - complete" : `${DATA.steps[step]} step`;
  return {
    name: `${set.name}  -  ${medal}`,
    about: step >= 3 ? `All perks unlocked` : `Unlocks: ${set.steps[step].perk.text}`,
    have: step >= 3 ? 4 : finished, need: 4, done: step >= 3,
    rewards: [[set.icon, 1]], button: "Tasks",
  };
}

const groupSets = (tab) => DATA.sets.filter((set) => set.group === tab);
const selected = new WeakMap(); // player -> set key shown in the step window

const SET_WINDOW = createProgressWindow(SET_GROUP, {
  title: "Feats",
  tabs: DATA.groups,
  footer: null,
  rows: (player, tab) => groupSets(tab).map((set) => setRow(player, set)),
  summary: (player) => {
    const done = doneSet(player).size;
    return `${done}/${DATA.sets.length * 3} steps unlocked`;
  },
  onButton(player, tab, index) {
    const set = groupSets(tab)[index];
    if (!set) return;
    selected.set(player, set.key);
    queueMicrotask(() => STEP_WINDOW.open(player, Math.min(2, currentStep(player, set))));
  },
});

const STEP_WINDOW = createProgressWindow(STEP_GROUP, {
  title: (player) => `Feat: ${(DATA.sets.find((entry) => entry.key === selected.get(player)) ?? DATA.sets[0]).name}`,
  tabs: DATA.steps,
  footer: "All feats",
  rows: (player, tab) => {
    const set = DATA.sets.find((entry) => entry.key === selected.get(player)) ?? DATA.sets[0];
    const unlocked = doneSet(player).has(stepKey(set, tab));
    return set.steps[tab].tasks.map((task) => {
      const [have, need] = progress(player, task);
      return { name: task.label, about: unlocked ? "Done" : "", have, need, done: unlocked || have >= need, rewards: [], button: null };
    });
  },
  summary: (player, tab) => {
    const set = DATA.sets.find((entry) => entry.key === selected.get(player)) ?? DATA.sets[0];
    const unlocked = doneSet(player).has(stepKey(set, tab));
    return `${set.name} ${DATA.steps[tab]}: ${set.steps[tab].perk.text}${unlocked ? " (unlocked)" : ""}`;
  },
  onFooter(player) {
    queueMicrotask(() => SET_WINDOW.open(player));
  },
});

/** One set's step window (the progress window's feat rows open it). */
function openSet(player, key) {
  const set = DATA.sets.find((entry) => entry.key === key);
  if (!set) return;
  selected.set(player, set.key);
  STEP_WINDOW.open(player, Math.min(2, currentStep(player, set)));
}

function openCommand({ player }) {
  if (IdleWorld.active()) {
    api.emitCustomEvent("tasks:open", { player });
    return true;
  }
  check(player);
  SET_WINDOW.open(player, 0);
  return true;
}

/** The Progress tab's bar: steps unlocked of all. */
function summaryRequest(request) {
  request.done = doneSet(request.player).size;
  request.total = DATA.sets.length * 3;
}

/** "Next up": the unfinished feat task nearest to done. */
function nextTask(request) {
  const player = request.player;
  let best = null;
  for (const set of DATA.sets) {
    const step = currentStep(player, set);
    if (step >= 3) continue;
    for (const task of set.steps[step].tasks) {
      const [have, need] = progress(player, task);
      if (have >= need) continue;
      const fraction = have / need;
      if (!best || fraction > best.fraction) best = { set, step, task, have, need, fraction };
    }
  }
  if (best) request.goal = { title: best.task.label, detail: `${best.set.name} ${DATA.steps[best.step]}  ${fmt(best.have)}/${fmt(best.need)}` };
}

module.exports = {
  name: "Feats",
  description: "Themed task sets (Bronze, Silver, Gold) that unlock permanent perks (::feats).",
  DATA, setRow, currentStep, progress,
  _test: { progress, check, effects, currentStep, setRow, counters, COUNTERS_ATTRIBUTE, DONE_ATTRIBUTE },
  register(pluginApi) {
    api = pluginApi;
    core = pluginApi.core;
    pluginApi.persistAttribute(COUNTERS_ATTRIBUTE, {});
    pluginApi.persistAttribute(DONE_ATTRIBUTE, []);
    SET_WINDOW.attach(pluginApi);
    STEP_WINDOW.attach(pluginApi);
    pluginApi.registerCommand("feats", openCommand, undefined, "Open your feats: task sets that unlock perks");
    pluginApi.onCustomEvent("feats:open", openCommand);
    pluginApi.onCustomEvent("feats:open-set", ({ player, key }) => openSet(player, key));
    pluginApi.onCustomEvent("feats:summary", summaryRequest);
    pluginApi.onCustomEvent("feats:next-task", nextTask);
    // tracking
    pluginApi.onNpcDeath(npcKilled);
    pluginApi.onCustomEvent("slayer:superior-spawned", ({ superior }) => superior && superiors.add(superior));
    pluginApi.onCustomEvent("slayer:task-completed", ({ player }) => { if (isRealPlayer(player)) { bump(player, "slayerTasks"); check(player); } });
    pluginApi.onCustomEvent("slayer:on-task-kill", taskKill);
    pluginApi.onCustomEvent("agility:lap", ({ player, count }) => isRealPlayer(player) && bump(player, "laps", Math.max(1, count | 0)));
    pluginApi.onCustomEvent("agility:mark-taken", ({ player, amount }) => isRealPlayer(player) && bump(player, "marks", Math.max(1, amount | 0)));
    pluginApi.onCustomEvent("task-board:task-done", ({ player }) => { if (isRealPlayer(player)) { bump(player, "boardTasks"); check(player); } });
    pluginApi.onCustomEvent("loot-chest:opened", chestOpened);
    pluginApi.onPlayerLogin(({ player }) => check(player));
    pluginApi.onPlayerLevelUp?.(({ player }) => check(player));
    // effects
    pluginApi.onCombatHitDamage(damageDealt);
    pluginApi.onCustomEvent("npc-drops:chance", dropChance);
    pluginApi.onCustomEvent("drops:chance", sourceChance);
    pluginApi.onCustomEvent("npc-drops:tertiary-chance", tertiaryChance);
    pluginApi.onCustomEvent("combat:dragonfire-damage", dragonfire);
    pluginApi.onCustomEvent("combat:status-apply", statusImmunity);
    pluginApi.onCustomEvent("slayer:superior-spawn", superiorSpawn);
    pluginApi.onCustomEvent("mining:attempt", gatherAttempt);
    pluginApi.onCustomEvent("woodcutting:attempt", gatherAttempt);
    pluginApi.onCustomEvent("fishing:catch-chance", catchChance);
    pluginApi.onCustomEvent("hunter:catch-chance", catchChance);
    pluginApi.onCustomEvent("storage:gather", gathered);
    pluginApi.onCanGainExperience(xpBonus);
    // "xp:preview" { player, skill, multiplier }: the same bonus, with no XP gained (the XP lamp shows its real amount).
    pluginApi.onCustomEvent("xp:preview", xpBonus);
    pluginApi.onCustomEvent("treasure-trails:roll-casket", casket);
    pluginApi.onCustomEvent("loot-chest:pity", chestPity);
    pluginApi.onCustomEvent("loot-chest:odds", chestOdds);
    pluginApi.onCustomEvent("loot-chest:key-chance", keyChance);
    pluginApi.onCustomEvent("cooking:burn", burn);
    pluginApi.onCustomEvent("skills:action-interval", actionInterval);
    pluginApi.onCustomEvent("skills:produced", produced);
    pluginApi.registerRunEnergyDrainModifier(runDrain);
    pluginApi.onCustomEvent("agility:mark-chance", markChance);
    pluginApi.onCustomEvent("rewards:token-multiplier", tokenMultiplier);
  },
};
