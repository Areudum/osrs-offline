/**
 * The idle recap ("Welcome back"): what your character did while you were away, in the progress
 * window style the other custom windows share (plugins/interface/progressWindow.js), not a plain
 * scroll.
 *
 * Tabs:
 * - Summary: time away and what it was worth, the Slayer task(s) with their kills and Slayer XP,
 *   tokens (icons), achievements and collection log slots, and whether it kept going the whole time.
 * - Skills: a row per skill with its cape, the XP gained, and a bar to the next level.
 * - Items: what was banked and what was used, as item icons with amounts.
 *
 * While it is open (and 10 seconds after, a minute at most), monsters can't attack you: being hit closes windows, and
 * logging in next to a monster used to close it at once (holdAttacks).
 *
 * While it is open, clicks on the game world are ignored ("player:world-input"), so it closes only
 * with Close or its X: the payout is worked out as you log in, taps made meanwhile wait, and they
 * used to walk the player the moment the recap opened, which closed it straight away.
 */
const { createProgressWindow } = require("../interface/progressWindow");

const GROUP_ID = 30074;
const TOKEN_ICONS = { pvm: 50015, boss: 50014, skilling: 50016 };
const CAPES = {
  Attack: 9747, Strength: 9750, Defence: 9753, Ranged: 9756, Prayer: 9759, Magic: 9762, Runecraft: 9765,
  Hitpoints: 9768, Agility: 9771, Herblore: 9774, Thieving: 9777, Crafting: 9780, Fletching: 9783,
  Slayer: 9786, Construction: 9789, Mining: 9792, Smithing: 9795, Fishing: 9798, Cooking: 9801,
  Firemaking: 9804, Woodcutting: 9807, Farming: 9810, Hunter: 9948,
};
const ITEMS_PER_ROW = 3;

let deps; // { core, hours, itemName, skillByName }
const fmt = (value) => Math.floor(Number(value) || 0).toLocaleString("en-US");
const reports = new WeakMap(); // player -> the recap shown (for the window's rows)

/** The recap as plain data (kept on the player for ::inbox): Maps become arrays. */
function toData(result) {
  return {
    away: result.away, elapsed: result.elapsed, effective: result.effective, activity: result.activity,
    levels: result.levels, made: [...(result.made ?? [])], used: [...(result.used ?? [])],
    tokens: result.tokens ?? 0, killTokens: result.killTokens ?? {}, slayer: result.slayer ?? null,
    stopped: result.stopped ?? null, extras: result.extras ?? [], hoard: result.hoard ?? null, second: result.second ?? null,
    farm: result.farm ?? null, companion: result.companion ?? null,
  };
}

/**
 * Second Self's own section (plugins/relics): its activity, the XP it paid (its skill, then any
 * other: a relic's processing), and why it paused or stopped. Its catch is on the Items tab.
 */
function secondRows(data) {
  const second = data.second;
  if (!second) return [];
  const header = { name: `Second Self: ${second.name}`, have: 1, need: 1, done: !second.paused && !second.stopped, rewards: CAPES[second.skill] ? [[CAPES[second.skill], 1]] : [] };
  if (second.paused) return [{ ...header, about: `Paused: ${second.paused}.`, barText: "Paused" }];
  const xp = [[second.skill, second.xp], ...(second.otherXp ?? [])].filter(([, amount]) => amount > 0);
  const rows = [{ ...header, about: xp.length ? xp.map(([skill, amount]) => `+${fmt(amount)} ${skill} XP`).join(", ") : "Nothing yet", barText: "Half speed, beside your run" }];
  const made = (second.made ?? []).reduce((sum, [, amount]) => sum + amount, 0);
  if (made > 0) rows.push({ name: "Second Self: catch", about: `${fmt(made)} items to your bank (see Items)`, have: 1, need: 1, done: true, barText: "In your bank" });
  if (second.stopped) rows.push({ name: "Second Self stopped", about: second.stopped, have: 0, need: 1, done: false, barText: "Choose again in Relics" });
  return rows;
}

/**
 * The companion (plugins/companion): its own trip (kills, the best drops, supplies used, why it ended),
 * and what it dealt beside you. What a trip banked and used is on the Items tab.
 */
function companionRows(data) {
  const rows = [];
  for (const trip of data.companion?.trips ?? []) {
    rows.push({ name: `${trip.name}: ${trip.boss}`, about: trip.about, have: 1, need: 1, done: true, barText: trip.level, rewards: trip.best });
    if (trip.supplies) rows.push({ name: `${trip.name}'s supplies`, about: trip.supplies, have: 1, need: 1, done: true, barText: "From your bank" });
    if (trip.stopped) rows.push({ name: `${trip.name} came home`, about: trip.stopped, have: 0, need: 1, done: false, barText: "Back with you" });
  }
  for (const helper of data.companion?.beside ?? []) {
    rows.push({ name: `${helper.name} fought with you`, about: helper.about, have: 1, need: 1, done: true, barText: helper.level });
  }
  return rows;
}

function summaryRows(data) {
  const rows = [];
  // Only the companion had something to do.
  if (!data.activity && data.companion) return [{ name: `Away ${deps.hours(data.away)}`, about: "Your companion kept going without you.", have: 1, need: 1, done: true, barText: "Welcome back" }, ...companionRows(data)];
  // Sacrifice's Hoard: the recap opens on its coin flip for the run's most valuable drop.
  if (data.hoard) {
    rows.push(data.hoard.won
      ? { name: "Hoard: heads!", about: `Hoard doubled your ${data.hoard.name}`, have: 1, need: 1, done: true, barText: "Doubled", rewards: [[data.hoard.itemId, 2]] }
      : { name: "Hoard: tails", about: `The coin flip for your ${data.hoard.name} didn't land this time`, have: 0, need: 1, done: false, barText: "Not this time", rewards: [[995, 1]] });
  }
  const worth = data.effective || data.elapsed;
  rows.push({
    name: `Away ${deps.hours(data.away)}`,
    about: `Kept ${data.activity} for ${deps.hours(data.elapsed)}`,
    have: worth, need: Math.max(worth, data.elapsed), done: false,
    barText: `Worth ${deps.hours(worth)} of playing`,
  });
  // One number for the run: all the XP it paid over the time it ran.
  const xp = (data.levels ?? []).reduce((sum, [, amount]) => sum + (Number(amount) || 0), 0);
  if (xp > 0 && data.elapsed > 0) {
    const perHour = xp / (data.elapsed / 3_600_000);
    rows.push({ name: "XP per hour", about: `This activity gave ${fmt(perHour)} XP per hour`, have: 1, need: 1, done: true, barText: `${fmt(xp)} XP in all` });
  }
  // The Slayer XP the task kills paid: per task in a chain, else the run's (it's also on the Skills tab).
  const slayerXp = (amount) => (amount >= 1 ? `, +${fmt(amount)} Slayer XP` : "");
  if (data.slayer?.tasks?.length) {
    for (const entry of data.slayer.tasks) {
      rows.push({
        name: `Slayer: ${entry.name}`, about: `${entry.monster}: ${entry.completed ? "task complete!" : `${fmt(entry.total - entry.kills)} kills to go`}${slayerXp(entry.xp)}`,
        have: entry.kills, need: Math.max(1, entry.total), done: entry.completed === true,
        barText: `+${fmt(entry.kills)} kills`, rewards: [[CAPES.Slayer, 1]],
      });
    }
    if (data.slayer.offTask?.kills > 0) {
      rows.push({
        name: `Then: ${data.slayer.offTask.monster}`, about: "Kept fighting off task for the rest of the time (no Slayer XP)",
        have: 1, need: 1, done: true, barText: `+${fmt(data.slayer.offTask.kills)} kills`,
      });
    }
  } else if (data.slayer?.kills > 0) {
    const total = data.slayer.kills + Math.max(0, data.slayer.left ?? 0);
    rows.push({
      name: "Slayer task", about: `${data.slayer.completed ? "Task complete!" : `${fmt(data.slayer.left)} kills to go`}${slayerXp((data.levels ?? []).find(([name]) => name === "Slayer")?.[1])}`,
      have: data.slayer.kills, need: Math.max(1, total), done: data.slayer.completed === true,
      barText: `+${fmt(data.slayer.kills)} kills`, rewards: [[CAPES.Slayer, 1]],
    });
  }
  const tokens = [];
  if (data.killTokens?.boss) tokens.push(["boss", data.killTokens.boss]);
  if (data.killTokens?.pvm) tokens.push(["pvm", data.killTokens.pvm]);
  if (data.tokens) tokens.push(["skilling", data.tokens]);
  if (tokens.length) {
    rows.push({
      name: "Tokens", about: tokens.map(([kind, amount]) => `+${fmt(amount)} ${kind === "pvm" ? "PvM" : kind[0].toUpperCase() + kind.slice(1)}`).join(", "),
      have: 1, need: 1, done: true, barText: "Added to your pouch",
      rewards: tokens.map(([kind, amount]) => [TOKEN_ICONS[kind], amount]),
    });
  }
  for (const line of data.extras ?? []) {
    if (line.startsWith("Tokens:")) continue; // already in the Tokens row
    const [name, ...rest] = line.split(": ");
    rows.push({ name, about: rest.join(": "), have: 1, need: 1, done: true, barText: "New!" });
  }
  const chain = data.slayer?.tasks?.length > 0;
  const finished = data.slayer?.completed && !(chain && data.stopped);
  rows.push(chain && data.stopped && data.slayer.completed
    ? { name: "Done", about: data.stopped, have: 1, need: 1, done: true, barText: `${data.slayer.done} task${data.slayer.done === 1 ? "" : "s"} done` }
    : finished
    ? { name: "Done", about: "Your Slayer task is complete.", have: 1, need: 1, done: true, barText: "Task complete" }
    : data.stopped
      ? { name: "Stopped early", about: data.stopped, have: data.elapsed, need: Math.max(data.elapsed, data.away), done: false, barText: "Stopped" }
      : { name: "Kept going", about: "It kept going the whole time you were away.", have: 1, need: 1, done: true, barText: "The whole time" });
  // The farm manager's harvests (plugins/farmmanager): apart from the run, so not on the other tabs.
  if (data.farm) rows.push({ name: `Farm: +${fmt(data.farm.xp)} Farming XP`, about: data.farm.what, have: 1, need: 1, done: true, barText: "Harvested for you", rewards: data.farm.icons });
  rows.push(...secondRows(data), ...companionRows(data));
  return rows;
}

function skillRows(player, data) {
  const SkillManager = deps.core.SkillManager;
  return (data.levels ?? []).map(([name, amount, before, after]) => {
    const skill = deps.skillByName(name);
    const xp = skill ? player.getSkillManager().getExperience(skill) : 0;
    const level = Math.max(1, Math.min(99, SkillManager.getLevelForExperience(xp)));
    const start = SkillManager.getExperienceForLevel(level);
    const next = level >= 99 ? start : SkillManager.getExperienceForLevel(level + 1);
    const span = Math.max(1, next - start);
    return {
      name: after > before ? `${name}: level ${before} to ${after}` : `${name}: level ${after}`,
      about: `+${fmt(amount)} XP`,
      have: level >= 99 ? 1 : xp - start, need: level >= 99 ? 1 : span, done: level >= 99,
      barText: level >= 99 ? "Level 99" : `${Math.floor(((xp - start) / span) * 100)}% to level ${level + 1}`,
      rewards: CAPES[name] ? [[CAPES[name], 1]] : [],
    };
  });
}

function itemRows(data) {
  const rows = [];
  const add = (label, list, verb) => {
    for (let i = 0; i < list.length; i += ITEMS_PER_ROW) {
      const chunk = list.slice(i, i + ITEMS_PER_ROW);
      rows.push({
        name: label, about: chunk.map(([id, amount]) => `${fmt(amount)} x ${deps.itemName(id)}`).join(", "),
        have: 1, need: 1, done: verb === "banked", barText: verb === "banked" ? "In your bank" : "Used up",
        rewards: chunk.map(([id, amount]) => [id, amount]),
      });
    }
  };
  add("Banked", data.made ?? [], "banked");
  add("Used", data.used ?? [], "used");
  // Second Self's catch, apart from the main run's.
  if (data.second) {
    add("Second Self banked", data.second.made ?? [], "banked");
    add("Second Self used", data.second.used ?? [], "used");
  }
  // The companion's own trips, apart from it too.
  for (const trip of data.companion?.trips ?? []) {
    add(`${trip.name} banked`, trip.made ?? [], "banked");
    add(`${trip.name} used`, trip.used ?? [], "used");
  }
  if (!rows.length) rows.push({ name: "No items", about: "Nothing was banked or used.", have: 0, need: 1, done: false, barText: "-" });
  return rows;
}

const WINDOW = createProgressWindow(GROUP_ID, {
  title: (player) => (reports.get(player)?.inbox ? "Inbox: last idle payout" : "Welcome back"),
  tabs: ["Summary", "Skills", "Items"],
  footer: "Close",
  rows: (player, tab) => {
    const data = reports.get(player)?.data;
    if (!data) return [];
    return tab === 0 ? summaryRows(data) : tab === 1 ? skillRows(player, data) : itemRows(data);
  },
  summary: (player, tab) => {
    const data = reports.get(player)?.data;
    if (!data) return "";
    if (tab === 1) return `${(data.levels ?? []).length} skills trained while away.`;
    if (tab === 2) return "Items from your bank and what it made.";
    return "Close this to play.";
  },
  onFooter: (player) => close(player),
});

function close(player) {
  if (!WINDOW.isOpen(player)) return;
  player.getPacketSender().sendInterfaceRemoval();
}

/** Opens the recap for a payout result (or saved data, for ::inbox). */
function show(player, data, { inbox = false } = {}) {
  reports.set(player, { data, inbox });
  WINDOW.open(player, 0);
  if (!inbox) {
    // Hoard's coin flip (plugins/sacrifice): a gold flash as the recap opens on it.
    const gold = data.hoard ? core().CacheDefinitions.getSpotanimId?.("premier_club_emote_spotanim_gold") : null;
    if (Number.isInteger(gold)) player.performGraphic(new (core().Graphic)(gold));
    shields.set(player, { until: Date.now() + SHIELD_MS, cap: Date.now() + SHIELD_MAX_MS });
    // Monsters already on you stop: their attacks are refused from now on (holdAttacks).
    for (const npc of core().World.getNpcs?.() ?? []) {
      if (npc?.getCombat?.()?.getTarget?.() === player) npc.getCombat().reset?.();
    }
  }
}

/**
 * Safe while you read: from the moment the Welcome back recap opens until SHIELD_MS after it
 * closes, monsters can't attack you, so one standing next to you on login can't hit you and
 * close it (being hit closes windows). Never longer than SHIELD_MAX_MS from the recap opening (a
 * window the game thinks is still open must not leave you untouchable), and it ends as soon as
 * you attack something yourself. Only the payout recap shields, not the inbox reopened later.
 */
const SHIELD_MS = 10_000;
const SHIELD_MAX_MS = 60_000;
const shields = new WeakMap(); // player -> { until, cap }
function shielded(player) {
  const shield = shields.get(player);
  if (!shield) return false;
  const now = Date.now();
  if (now >= shield.cap || player.getCombat?.()?.getTarget?.()?.isNpc?.() === true) {
    shields.delete(player);
    return false;
  }
  if (WINDOW.isOpen(player) && reports.get(player)?.inbox === false) shield.until = Math.min(shield.cap, now + SHIELD_MS);
  if (now < shield.until) return true;
  shields.delete(player);
  return false;
}

/** onCanAttack: a monster can't start or keep attacking a shielded player. */
function holdAttacks(event) {
  const target = event?.target;
  if (event?.attacker?.isNpc?.() !== true || target?.isPlayer?.() !== true) return;
  if (shielded(target)) event.allow = false;
}

/** The Welcome back recap (not the inbox) is on screen. */
const isShowing = (player) => WINDOW.isOpen(player) && reports.get(player)?.inbox === false;

/** "player:world-input": while the recap is open, a click on the world does nothing. */
function holdWorldInput(input) {
  if (input?.player && WINDOW.isOpen(input.player)) input.handled = true;
}

function attach(api, dependencies) {
  deps = dependencies;
  WINDOW.attach(api);
  api.onCustomEvent("player:world-input", holdWorldInput);
  api.onCanAttack(holdAttacks);
}
const core = () => deps.core;

module.exports = { attach, show, toData, close, GROUP_ID, WINDOW, summaryRows, secondRows, companionRows, skillRows, itemRows, holdWorldInput, holdAttacks, shielded, isShowing };
