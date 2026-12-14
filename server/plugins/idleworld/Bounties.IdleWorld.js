"use strict";

/**
 * Weekly bounties (Idle World, custom; data/weekly-bounties.json, the window in
 * BountyWindow.IdleWorld.js, the hub menu's "Weekly bounties", ::bounties).
 *
 * Each week three bosses get a bounty (four with Sacrifice's Bounty Hunter). The week starts Monday
 * 00:00 in the player's own time where the game runs on their device (the browser and iPhone
 * builds), in UTC elsewhere. The bosses come from those you can idle (a Boss trial won, or unlocked
 * before trials), not raids or waves, none of last week's where there are enough others, picked
 * the same way every time for the same account and week; short of unlocked bosses, tier I bosses
 * fill the list (their kill is their trial). The list is kept for the week once picked.
 *
 * Five kills of a bounty boss you make yourself (Momentum.IdleWorld.js "idleworld:own-boss-kill":
 * not the autopilot's simulated fights, not kills paid while away) finish it and put a Bounty chest
 * aside; all of them put a Grand bounty chest aside too. Chests wait, past the week's end, until
 * opened at the Bounty chest in the hub (BountyChest.IdleWorld.js), each with the roll window's
 * reveal (interface/rollWindow.js):
 * - Bounty chest: a loot key, relic points and favour by the boss's tier, and one roll for one of
 *   the boss's uniques (pets aside): the unique is picked by the boss's own drop weights, then
 *   lands with chance min(20%, 3M gp / its value). The window shows that chance before opening.
 * - Grand bounty chest: two gold loot keys and more relic points and favour, and the same roll with
 *   5x the budget, min(50%, 15M / value), on the bounty boss you pick, and if you like on one unique
 *   of it you don't own yet (else by its drop weights).
 * - Streak: each unbroken week before this one with every bounty done adds 10% to the relic points
 *   of this week's chests, up to +50%.
 */
const IdleWorld = require("./IdleWorld");
const DATA = require("./data/weekly-bounties.json");

const ATTRIBUTE = "idleworld:weekly-bounties";
const DAY_MS = 86_400_000;

let api;
let core;
const BossLog = () => require("../bossmastery/mastery/BossLog.BossMastery");
const MasteryData = () => require("../bossmastery/mastery/Data.BossMastery");
const Loot = () => require("../bossmastery/mastery/Loot.BossMastery");
const Values = () => require("../economy/Values");
const Trial = () => require("./Trial.IdleWorld");
const { celebrate } = require("../interface/celebrate");

const isReal = (player) => player?.isPlayer?.() === true && player.isPlayerBot?.() !== true;
const fmt = (value) => Math.round(Number(value) || 0).toLocaleString("en-US");
const ask = (name, request) => {
  api.emitCustomEvent(name, request);
  return request;
};

// ---------------------------------------------------------------- weeks

/** Whether weeks follow the player's own clock: the server runs on their device (web/idle). */
const localClock = () => typeof globalThis.__idleWorldHost === "function";

/** The week `now` falls in: { key: "YYYY-MM-DD" of its Monday, start, end } (ms). */
function weekOf(now = Date.now(), local = localClock()) {
  const date = new Date(now);
  if (local) {
    date.setHours(0, 0, 0, 0);
    date.setDate(date.getDate() - ((date.getDay() + 6) % 7));
    const end = new Date(date);
    end.setDate(end.getDate() + 7);
    const key = `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
    return { key, start: date.getTime(), end: end.getTime() };
  }
  date.setUTCHours(0, 0, 0, 0);
  date.setUTCDate(date.getUTCDate() - ((date.getUTCDay() + 6) % 7));
  return { key: date.toISOString().slice(0, 10), start: date.getTime(), end: date.getTime() + 7 * DAY_MS };
}

/** The week before the one starting at `start`. */
const previousWeek = (week, local = localClock()) => weekOf(week.start - DAY_MS / 2, local);

/** "3d 4h", "5h 12m" */
function timeLeft(ms) {
  const minutes = Math.max(0, Math.floor(ms / 60_000));
  const days = Math.floor(minutes / 1440);
  const hours = Math.floor((minutes % 1440) / 60);
  if (days > 0) return `${days}d ${hours}h`;
  return `${hours}h ${minutes % 60}m`;
}

// ---------------------------------------------------------------- picking

/** A 32-bit hash of a string (FNV-1a). */
function hash(text) {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h >>> 0;
}

/** A seeded random number generator (mulberry32): the same seed, the same numbers. */
function seeded(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function shuffled(list, random) {
  const out = [...list];
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

/** Bosses a bounty can name: on the Boss log, not a raid or wave, with a monster to kill, and one
 *  a teleport can start a fight with (DATA.exclude: the Mimic needs a casket). */
function candidates() {
  const exclude = new Set((DATA.exclude ?? []).map((name) => name.toLowerCase()));
  return BossLog().BOSSES.map((boss) => boss.name)
    .filter((name) => !exclude.has(name.toLowerCase()) && !MasteryData().isRaid(name) && Number.isInteger(BossLog().npcOf(name)));
}

/** How many bounties a week the player gets: 3, 4 with Bounty Hunter. */
function countFor(player) {
  const query = ask("sacrifice:query", { player, boons: {} });
  return DATA.count + (Number(query.boons?.["bounty-hunter"]) > 0 ? DATA.bountyHunterExtra : 0);
}

/**
 * The bosses for `weekKey`: `count` of the unlocked ones (none of `previous` while enough others
 * are left), then tier I bosses if short; `keep` stays first (bosses already on this week's list).
 * Deterministic for the account and week.
 */
function pick(player, weekKey, count, previous = [], keep = [], unlocked = null) {
  const all = candidates();
  const isUnlocked = unlocked ?? ((boss) => Trial().isUnlocked(player, boss));
  const random = seeded(hash(`${String(player.getUsername?.() ?? "").toLowerCase()}|${weekKey}`));
  const chosen = [...keep];
  const take = (list) => {
    for (const boss of list) if (chosen.length < count && !chosen.includes(boss)) chosen.push(boss);
  };
  const open = shuffled(all.filter((boss) => isUnlocked(boss)), random);
  const fresh = open.filter((boss) => !previous.includes(boss));
  take(fresh.length >= count - chosen.length ? fresh : [...fresh, ...open]);
  const tierOne = shuffled(all.filter((boss) => MasteryData().tierOf(boss)?.index === 0), random);
  take(tierOne.filter((boss) => !previous.includes(boss)));
  take(tierOne);
  return chosen;
}

// ---------------------------------------------------------------- state

function load(player) {
  const saved = player.getAttribute(ATTRIBUTE);
  if (!saved || typeof saved !== "object" || Array.isArray(saved)) return null;
  return {
    week: typeof saved.week === "string" ? saved.week : null,
    bosses: Array.isArray(saved.bosses) ? saved.bosses.filter((entry) => entry?.boss).map((entry) => ({ boss: String(entry.boss), kills: Math.max(0, Math.floor(Number(entry.kills) || 0)) })) : [],
    streak: Math.max(0, Math.floor(Number(saved.streak) || 0)),
    grandGiven: saved.grandGiven === true,
    previous: Array.isArray(saved.previous) ? saved.previous.map(String) : [],
    chests: Array.isArray(saved.chests) ? saved.chests.filter((chest) => chest?.kind).map((chest) => ({ ...chest })) : [],
  };
}

const save = (player, state) => player.setAttribute(ATTRIBUTE, state);
const allDone = (state) => state.bosses.length > 0 && state.bosses.every((entry) => entry.kills >= DATA.kills);
const streakBonus = (streak) => Math.min(DATA.streakMax, Math.max(0, streak) * DATA.streakStep);

/**
 * This week's bounties, rolled over first if a new week began: the streak carries on when the
 * week before had every bounty done, and is 0 otherwise. Waiting chests stay.
 */
function refresh(player, now = Date.now(), { local = localClock(), unlocked = null } = {}) {
  const week = weekOf(now, local);
  let state = load(player);
  if (!state || state.week !== week.key) {
    const old = state;
    const continued = old && old.week === previousWeek(week, local).key && allDone(old);
    state = {
      week: week.key,
      bosses: [],
      streak: continued ? old.streak + 1 : 0,
      grandGiven: false,
      previous: old?.bosses.map((entry) => entry.boss) ?? [],
      chests: old?.chests ?? [],
    };
    state.bosses = pick(player, week.key, countFor(player), state.previous, [], unlocked).map((boss) => ({ boss, kills: 0 }));
    save(player, state);
  } else if (!state.grandGiven && state.bosses.length < countFor(player)) {
    // Bounty Hunter bought this week: its extra boss joins at once.
    const names = pick(player, week.key, countFor(player), state.previous, state.bosses.map((entry) => entry.boss), unlocked);
    for (const boss of names) if (!state.bosses.some((entry) => entry.boss === boss)) state.bosses.push({ boss, kills: 0 });
    save(player, state);
  }
  return { ...state, weekEnd: week.end, bonus: streakBonus(state.streak) };
}

const tierOf = (boss) => MasteryData().tierOf(boss)?.index ?? 0;

/** A kill of `boss` you made yourself: counts toward its bounty, and may finish it and the week. */
function ownKill({ player, boss }, now = Date.now()) {
  if (!IdleWorld.active() || !isReal(player) || !boss) return null;
  const state = refresh(player, now);
  const entry = state.bosses.find((each) => each.boss === boss);
  if (!entry || entry.kills >= DATA.kills) return null;
  entry.kills += 1;
  const name = BossLog().shortName(boss);
  if (entry.kills < DATA.kills) {
    player.sendMessage(`<col=a35400>Weekly bounty: ${name} ${entry.kills}/${DATA.kills}.</col>`);
  } else {
    state.chests.push({ kind: "bounty", boss, tier: tierOf(boss), bonus: state.bonus, week: state.week });
    player.sendMessage(`<col=2f8f2f>Weekly bounty done! Your ${name} Bounty chest is waiting at the hub.</col>`);
    celebrate(api, player, { title: "Weekly bounty done!", text: `${name}<br>Its Bounty chest waits at the hub` });
  }
  if (allDone(state) && !state.grandGiven) {
    state.grandGiven = true;
    state.chests.push({ kind: "grand", bosses: state.bosses.map((each) => each.boss), bonus: state.bonus, week: state.week });
    player.sendMessage(`<col=2f8f2f>Every weekly bounty done! Your Grand bounty chest is waiting at the hub, and your streak goes on.</col>`);
    celebrate(api, player, { title: "Grand bounty chest!", text: "Every weekly bounty done", big: true });
  }
  const { weekEnd, bonus, ...saved } = state;
  save(player, saved);
  api.emitCustomEvent("idleworld:bounty-progress", { player, boss, kills: entry.kills });
  return entry.kills;
}

// ---------------------------------------------------------------- the unique roll

/** What a unique is worth for its chance: its GE price, an untradeable `untradeableValue`. */
function valueOf(itemId) {
  const definition = core.ItemDefinition.forId(Number(itemId));
  const quoted = Values().unitValue(itemId);
  if (definition?.isTradeable?.() !== false && quoted > 0) return quoted;
  return Math.max(DATA.untradeableValue, quoted ?? 0);
}

/** The chance a unique worth `value` lands: min(cap, budget / value). */
const chanceFor = (value, budget, cap) => Math.min(cap, budget / Math.max(1, value));

/** "1 in 400" (or "1 in 5" at 20%). */
const oneIn = (chance) => `1 in ${fmt(Math.max(1, Math.round(1 / Math.max(chance, 1e-9))))}`;

/**
 * The boss's uniques for a chest: [{ itemId, weight, value, chance, owned }], pets left out. The
 * weight is its drop rate on the boss's own table (an equal share when it has none).
 */
function uniquesOf(player, boss, { budget = DATA.uniqueBudget, cap = DATA.uniqueCap } = {}) {
  const loot = Loot().lootOf(api, boss, BossLog().npcOf(boss));
  const pet = ask("pet-perks:boss-pet", { name: boss, itemId: null }).itemId;
  const list = (loot?.uniques ?? []).filter((drop) => drop.itemId !== pet && !/^pet\b/i.test(core.ItemDefinition.forId(drop.itemId)?.getName?.() ?? ""));
  const rates = list.map((drop) => drop.rate).filter((rate) => rate > 0);
  const fallback = rates.length ? rates.reduce((sum, rate) => sum + rate, 0) / rates.length : 1;
  return list.map((drop) => {
    const value = valueOf(drop.itemId);
    return {
      itemId: drop.itemId, weight: drop.rate > 0 ? drop.rate : fallback, value,
      chance: chanceFor(value, budget, cap), owned: owned(player, drop.itemId),
    };
  });
}

const owned = (player, itemId) => (Number(ask("collection-log:obtained", { player, itemId, count: 0 }).count) || 0) > 0;

/** The chance any unique lands from the list: each one's share of the weight times its chance. */
function overallChance(list) {
  const total = list.reduce((sum, drop) => sum + drop.weight, 0);
  return total > 0 ? list.reduce((sum, drop) => sum + (drop.weight / total) * drop.chance, 0) : 0;
}

/** One roll: a unique picked by weight, then its chance. Returns the drop won, or null. */
function rollUnique(list, random = Math.random) {
  const total = list.reduce((sum, drop) => sum + drop.weight, 0);
  if (!(total > 0)) return null;
  let pickAt = random() * total;
  let drop = list[list.length - 1];
  for (const each of list) {
    if ((pickAt -= each.weight) < 0) { drop = each; break; }
  }
  return random() < drop.chance ? drop : null;
}

// ---------------------------------------------------------------- chests

/** What a chest pays besides its roll: { keys: [[id, amount]], points, favour }. */
function payOf(chest) {
  const grand = chest.kind === "grand";
  const keys = grand ? DATA.grand.lootKeys : DATA.lootKeys[chest.tier] ?? DATA.lootKeys[0];
  const base = grand ? DATA.grand.relicPoints : DATA.relicPoints[chest.tier] ?? DATA.relicPoints[0];
  return {
    keys, favour: grand ? DATA.grand.favour : DATA.favour[chest.tier] ?? DATA.favour[0],
    points: Math.round(base * (1 + (Number(chest.bonus) || 0))), basePoints: base,
  };
}

/**
 * What the roll of `chest` would be, with `choice` { boss, itemId } for a Grand chest:
 * { boss, list (the uniques it can land), chance (any of them) } or null while a Grand chest has no boss picked.
 */
function rollOf(player, chest, choice = null) {
  if (chest.kind === "bounty") {
    const list = uniquesOf(player, chest.boss);
    return { boss: chest.boss, list, chance: overallChance(list) };
  }
  const boss = choice?.boss && chest.bosses.includes(choice.boss) ? choice.boss : null;
  if (!boss) return null;
  const all = uniquesOf(player, boss, { budget: DATA.grand.uniqueBudget, cap: DATA.grand.uniqueCap });
  const aimed = Number.isInteger(choice.itemId) ? all.find((drop) => drop.itemId === choice.itemId && !drop.owned) : null;
  const list = aimed ? [aimed] : all;
  return { boss, list, chance: overallChance(list), aimed: aimed ?? null };
}

/** The chests waiting: [{ index, ...chest }]. */
function chests(player) {
  return (load(player)?.chests ?? []).map((chest, index) => ({ index, ...chest }));
}

/** Puts an item in the inventory, else the bank. */
function give(player, itemId, amount) {
  const inventory = player.getInventory();
  if ((inventory.getAddableAmount?.(new core.Item(itemId, amount)) ?? 0) >= amount) inventory.adds(itemId, amount);
  else player.getBank(core.Bank.getTabForItem(player, itemId)).add(new core.Item(itemId, amount), true);
}

/**
 * Opens waiting chest `index` (a Grand chest needs `choice` { boss, itemId? }). Takes it off the
 * list, rolls, and returns { chest, pay, roll, won, deliver(player) }; deliver pays it all (the roll
 * window calls it at the reveal). A reason string when it can't.
 */
function open(player, index, choice = null, random = Math.random) {
  const state = load(player);
  const chest = state?.chests?.[index];
  if (!chest) return "There's no chest there.";
  const roll = rollOf(player, chest, choice);
  if (!roll) return "Pick the bounty boss the Grand chest rolls for first.";
  const won = rollUnique(roll.list, random);
  state.chests.splice(index, 1);
  save(player, state);
  const pay = payOf(chest);
  const deliver = (who) => {
    for (const [itemId, amount] of pay.keys) give(who, itemId, amount);
    ask("tasks:grant-points", { player: who, points: pay.points, added: 0 });
    ask("sacrifice:grant-favour", { player: who, favour: pay.favour, added: 0 });
    if (won) {
      give(who, won.itemId, 1);
      api.emitCustomEvent("collection-log:obtain", { player: who, itemId: won.itemId, amount: 1 });
    }
    const name = chest.kind === "grand" ? "Grand bounty chest" : `Bounty chest (${BossLog().shortName(chest.boss)})`;
    who.sendMessage(`<col=2f8f2f>${name}: +${fmt(pay.points)} relic points, +${fmt(pay.favour)} favour${won ? `, and ${itemName(won.itemId)}!` : "."}</col>`);
  };
  return { chest, pay, roll, won, deliver };
}

const itemName = (itemId) => core.ItemDefinition.forId(Number(itemId))?.getName?.() ?? `item ${itemId}`;

function attach(pluginApi) {
  api = pluginApi;
  core = pluginApi.core;
  pluginApi.persistAttribute(ATTRIBUTE);
  pluginApi.onCustomEvent("idleworld:own-boss-kill", (kill) => ownKill(kill));
  pluginApi.onPlayerLogin(({ player }) => isReal(player) && refresh(player));
}

module.exports = {
  attach, weekOf, previousWeek, timeLeft, pick, candidates, refresh, ownKill, countFor, uniquesOf, overallChance, rollUnique,
  chanceFor, oneIn, valueOf, payOf, rollOf, chests, open, streakBonus, itemName, load, DATA, ATTRIBUTE, _test: { hash, seeded },
};
