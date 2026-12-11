/**
 * The task board's state and progress: each player's daily and weekly tasks (one per kind), drawn
 * when the day or week turns over, advanced by what they track, and paid on completion.
 * Data: data/task-board.json.
 */
const DATA = require("../data/task-board.json");
const { celebrate } = require("../../interface/celebrate");
const IdleWorld = require("../../idleworld/IdleWorld");

const ATTRIBUTE = "task-board:state";
const PERIODS = ["daily", "weekly"];
const KINDS = ["skilling", "slayer", "bossing"];
const BOSS_HITPOINTS = 250; // as the token rewards tell a boss (plugins/rewards/data/rewards.json)

let api;
let core;

const isRealPlayer = (player) => player?.isPlayer?.() === true && player.isPlayerBot?.() !== true;
const pad = (value) => String(value).padStart(2, "0");
const dayKey = (date) => `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;

/** The current period's key: the date, or the date of this week's Monday. */
function periodKey(period, now = new Date()) {
  if (period === "daily") return dayKey(now);
  const monday = new Date(now);
  monday.setDate(now.getDate() - ((now.getDay() + 6) % 7));
  return dayKey(monday);
}

const skillLabel = (name) => name.charAt(0) + name.slice(1).toLowerCase();

/** A fresh task of `kind` from the period's pool. */
function draw(period, kind, random = Math.random) {
  const choices = DATA.pool[period].filter((entry) => entry.kind === kind);
  const entry = choices[Math.floor(random() * choices.length)];
  const skill = entry.skill === "pick" ? DATA.skills[Math.floor(random() * DATA.skills.length)] : entry.skill ?? null;
  return {
    kind, track: entry.track, skill, minTier: entry.minTier ?? 0, amount: entry.amount,
    name: entry.name.replace("{skill}", skill ? skillLabel(skill) : ""), progress: 0, done: false,
  };
}

/** The player's board, redrawn where a period has turned over. */
function board(player) {
  const state = { ...(player.getAttribute(ATTRIBUTE) ?? {}) };
  let changed = false;
  for (const period of PERIODS) {
    const key = periodKey(period);
    if (state[period]?.key === key && Array.isArray(state[period].tasks)) continue;
    state[period] = { key, tasks: KINDS.map((kind) => draw(period, kind)) };
    changed = true;
  }
  if (changed) player.setAttribute(ATTRIBUTE, state);
  return state;
}

function save(player, state) {
  player.setAttribute(ATTRIBUTE, { ...state });
}

/** Into the inventory, or the bank when it's full. */
function give(player, itemId, amount) {
  const token = { player, itemId, amount, handled: false };
  api.emitCustomEvent("rewards:give-token", token);
  if (token.handled) return;
  if (!(amount > 0)) return;
  const inventory = player.getInventory();
  const item = new core.Item(itemId, amount);
  if ((inventory.getAddableAmount?.(item) ?? 0) >= amount) inventory.adds(itemId, amount);
  else player.getBank(core.Bank.getTabForItem(player, itemId)).add(item, true);
}

/** What finishing a task pays: { tokens: [[itemId, amount]] (its own token, then the loot key) }; progress points come with it (Points.Achievements.js). */
function rewardOf(period, task) {
  const pay = DATA.periods[period];
  // The Idle World pays tokens at its own rates (IdleWorld.tokenAmount), shown and paid alike.
  const tokens = [[DATA.tokens[task.kind], require("../../idleworld/IdleWorld").tokenAmount(DATA.tokens[task.kind], pay.reward)]];
  if (pay.key) tokens.push([pay.key, 1]);
  return { tokens };
}

function complete(player, period, task) {
  task.done = true;
  task.progress = task.amount;
  const { tokens } = rewardOf(period, task);
  for (const [itemId, amount] of tokens) give(player, itemId, amount);
  player.sendMessage(`<col=ff981f>Task board: "${task.name}" complete! Rewards paid.</col>`);
  celebrate(api, player, { title: "Task complete!", text: task.name });
  api.emitCustomEvent("task-board:task-done", { player, period, kind: task.kind });
}

/** Adds `amount` to every unfinished task `matches` accepts. */
function advance(player, amount, matches) {
  // Idle World: the Rested bounty (plugins/tasks) replaces the board.
  if (!isRealPlayer(player) || !(amount > 0) || IdleWorld.active()) return;
  const state = board(player);
  let changed = false;
  for (const period of PERIODS) {
    for (const task of state[period].tasks) {
      if (task.done || !matches(task)) continue;
      task.progress = Math.min(task.amount, task.progress + amount);
      if (task.progress >= task.amount) complete(player, period, task);
      changed = true;
    }
  }
  if (changed) save(player, state);
}

function isCombatSkill(skill) {
  const { Skill } = core;
  return [Skill.ATTACK, Skill.DEFENCE, Skill.STRENGTH, Skill.HITPOINTS, Skill.RANGED, Skill.PRAYER, Skill.MAGIC, Skill.SLAYER].includes(skill);
}

/** Base XP (before the XP rate), lamps left out. */
function experience(event) {
  const player = event.player;
  if (!isRealPlayer(player) || event.allow === false || !(event.experience > 0) || isCombatSkill(event.skill)) return;
  const lamp = { player, lamp: false };
  api.emitCustomEvent("rewards:lamp-xp", lamp);
  if (lamp.lamp) return;
  advance(player, event.experience, (task) => task.track === "xp" && (task.skill === "any" || core.Skill[task.skill] === event.skill));
}

function bossKill({ player, monster, previous, total }) {
  const request = { boss: monster, tier: 0 };
  api.emitCustomEvent("boss-mastery:tier-of", request);
  if (!(request.tier > 0)) return;
  advance(player, total - previous, (task) => task.track === "boss" && request.tier >= task.minTier);
}

function monsterKill({ killer, npc }) {
  if (!npc || (npc.getMaxHitpoints?.() ?? 0) >= BOSS_HITPOINTS) return;
  const tiered = { npc, tier: 0 };
  api.emitCustomEvent("boss-mastery:npc-tier", tiered);
  if (tiered.tier > 0) return;
  advance(killer, 1, (task) => task.track === "monster");
}

/** Rerolls an unfinished task for coins; returns the message to show. */
function reroll(player, period, index) {
  const state = board(player);
  const task = state[period]?.tasks?.[index];
  if (!task) return "Pick a task first.";
  if (task.done) return "That task is already done.";
  const inventory = player.getInventory();
  if (inventory.getAmount(core.ItemIdentifiers.COINS) < DATA.rerollCost) return `A reroll costs ${DATA.rerollCost.toLocaleString("en-US")} coins.`;
  inventory.delete(core.ItemIdentifiers.COINS, DATA.rerollCost);
  state[period].tasks[index] = draw(period, task.kind);
  save(player, state);
  return `New task: ${state[period].tasks[index].name}.`;
}

function attach(pluginApi) {
  api = pluginApi;
  core = pluginApi.core;
  pluginApi.persistAttribute(ATTRIBUTE, {});
  pluginApi.onCanGainExperience(experience);
  pluginApi.onCustomEvent("combat-achievements:kill-added", bossKill);
  pluginApi.onCustomEvent("slayer:task-completed", ({ player }) => advance(player, 1, (task) => task.track === "slayer-task"));
  pluginApi.onCustomEvent("slayer:superior-killed", ({ player }) => advance(player, 1, (task) => task.track === "superior"));
  pluginApi.onNpcDeath(monsterKill);
}

module.exports = { DATA, PERIODS, KINDS, attach, board, rewardOf, reroll, periodKey, draw };
