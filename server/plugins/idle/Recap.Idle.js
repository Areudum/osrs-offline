/**
 * The idle recap ("Welcome back"): what your character did while you were away, on the design
 * kit (plugins/interface/designKit.js).
 *
 * Tabs:
 * - Summary: time away, its XP and what it was worth, and whether it kept going; then a row for each
 *   thing that happened (Slayer, tokens, the farm, companions), the best items and the skills.
 * - Loot: a section per monster killed, with its kills, what the loot is worth and pictures of it, as a
 *   loot tracker shows it; then what else was banked and the supplies used. A fight opens on it.
 * - Skills: a card per skill, the XP gained, and a bar to the next level.
 *
 * While it is open (and 10 seconds after, a minute at most), monsters can't attack you: being hit closes windows, and
 * logging in next to a monster used to close it at once (holdAttacks).
 *
 * While it is open, clicks on the game world are ignored ("player:world-input"), so it closes only
 * with Close or its X: the payout is worked out as you log in, taps made meanwhile wait, and they
 * used to walk the player the moment the recap opened, which closed it straight away.
 */
const { createKitWindow, skillSprite, tint } = require("../interface/designKit");
const { drawRow } = require("../interface/progressWindow");
const Loot = require("./Loot.Idle");
const Values = require("../economy/Values");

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
    loot: result.made ? Loot.of(result.made) : [],
    stopped: result.stopped ?? null, extras: result.extras ?? [], hoard: result.hoard ?? null, second: result.second ?? null,
    farm: result.farm ?? null, charms: result.charms ?? null, trade: result.trade ?? null, companion: result.companion ?? null,
  };
}

/**
 * Second Self's own section (plugins/relics): its activity, the XP it paid (its skill, then any
 * other: a relic's processing), and why it paused or stopped. Its catch is on the Loot tab.
 */
function secondRows(data) {
  const second = data.second;
  if (!second) return [];
  const header = { name: `Second Self: ${second.name}`, have: 1, need: 1, done: !second.paused && !second.stopped, rewards: CAPES[second.skill] ? [[CAPES[second.skill], 1]] : [] };
  if (second.paused) return [{ ...header, about: `Paused: ${second.paused}.`, barText: "Paused" }];
  const xp = [[second.skill, second.xp], ...(second.otherXp ?? [])].filter(([, amount]) => amount > 0);
  const rows = [{ ...header, about: xp.length ? xp.map(([skill, amount]) => `+${fmt(amount)} ${skill} XP`).join(", ") : "Nothing yet", barText: "Half speed, beside your run" }];
  const made = (second.made ?? []).reduce((sum, [, amount]) => sum + amount, 0);
  if (made > 0) rows.push({ name: "Second Self: catch", about: `${fmt(made)} items to your bank (see Loot)`, have: 1, need: 1, done: true, barText: "In your bank" });
  if (second.stopped) rows.push({ name: "Second Self stopped", about: second.stopped, have: 0, need: 1, done: false, barText: "Choose again in Perk web" });
  return rows;
}

/**
 * The companion (plugins/companion): its own trip (kills, the best drops, supplies used, why it ended),
 * and what it dealt beside you. What a trip banked and used is on the Loot tab.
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
  const comment = data.companion?.comment;
  if (comment) rows.push({ name: `${comment.name} says`, about: comment.words, have: 1, need: 1, done: true, barText: "" });
  return rows;
}

function summaryRows(data) {
  const rows = [];
  // Only the companion had something to do.
  if (!data.activity && data.companion) return [{ name: `Away ${deps.hours(data.away)}`, about: "Your companion kept going without you.", have: 1, need: 1, done: true, barText: "Welcome back" }, ...companionRows(data)];
  // A skilling charm found (plugins/charms) comes before everything else.
  if (data.charms) rows.push({ name: data.charms.name, about: data.charms.about, have: 1, need: 1, done: true, barText: "In your bank", rewards: data.charms.icons });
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
  // Caravans and machines (plugins/trading).
  if (data.trade) rows.push({ name: data.trade.name, about: data.trade.about, have: 1, need: 1, done: true, barText: "In your bank", rewards: data.trade.icons });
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

// ---------------------------------------------------------------- the window

const TABS = ["Summary", "Loot", "Skills"];
const LOOT = 1;
/** Rows the top of the summary already tells. */
const TOLD = /^(Away |XP per hour$|Kept going$|Stopped early$)/;
const dataOf = (player) => reports.get(player)?.data ?? null;
const short = (value) => (value >= 1e6 ? `${(value / 1e6).toFixed(value >= 1e7 ? 0 : 1)}M` : value >= 1e4 ? `${Math.floor(value / 1e3)}k` : fmt(value));

/** Time away, how much of it paid, and the run's numbers. */
function drawTop(pen, data) {
  const xp = (data.levels ?? []).reduce((sum, [, amount]) => sum + (Number(amount) || 0), 0);
  const worth = data.effective || data.elapsed || 0;
  const whole = !data.stopped;
  pen.card({ look: "on", pad: 12 }, (c) => {
    c.line(`Away ${deps.hours(data.away)}`, { font: "bold", color: "yellow", gap: 4 });
    c.line(data.activity ? `Kept ${data.activity}` : "Someone kept going without you", { lines: 2, gap: 6 });
    if (data.activity) {
      c.progress(whole ? 1 : data.elapsed / Math.max(1, data.away), { height: 18, gap: 6, tone: whole ? "green" : "gold", words: whole ? "The whole time" : `Stopped after ${deps.hours(data.elapsed)}` });
      if (data.stopped) c.line(data.stopped, { color: "yellow", lines: 3, gap: 6 });
      const numbers = [["XP", short(xp)], ["XP an hour", short(data.elapsed > 0 ? xp / (data.elapsed / 3_600_000) : 0)]];
      // Only when the time away paid more or less than playing it would have.
      if (deps.hours(worth) !== deps.hours(data.elapsed)) numbers.push(["Worth in play time", deps.hours(worth)]);
      c.grid(numbers, { columns: numbers.length, height: 40 }, (cell, [label, value]) => {
        cell.box(0, 0, cell.width, cell.height, "face");
        cell.text(value, 2, 4, cell.width - 4, 18, { font: "bold", align: "centre" });
        cell.text(label, 2, 22, cell.width - 4, 14, { font: "small", align: "centre", color: "muted" });
      });
    }
  });
}

/** What an item is worth: the Exchange's price, or its own (custom and untradeable items). */
const worthOf = (id, amount) => amount * (Values.DATA.items[String(id)]?.value ?? (Number(deps.core.ItemDefinition.forId(id)?.getGrandExchangeValue?.()) || Values.unitValue(id) || 0));

/**
 * The Loot tab's sections: [{ name, kills, items: [[id, amount]], worth, used }]. A section per
 * monster, dearest first, then what else the run made, Second Self's and the companion's, and the
 * supplies used. Items are dearest first.
 */
function lootGroups(data) {
  const groups = [];
  const add = (name, list, more = {}) => {
    const items = [...(list ?? [])].filter(([, amount]) => amount > 0).sort((a, b) => worthOf(...b) - worthOf(...a));
    if (items.length || more.kills) groups.push({ name, kills: null, used: false, ...more, items, worth: items.reduce((sum, item) => sum + worthOf(...item), 0) });
  };
  for (const { name, kills, items } of data.loot ?? []) add(name, items, { kills });
  groups.sort((a, b) => b.worth - a.worth);
  const rest = new Map(data.made ?? []);
  for (const { items } of data.loot ?? []) for (const [id, amount] of items) rest.set(id, (rest.get(id) ?? 0) - amount);
  const activity = data.activity ?? "";
  add(groups.length ? "Also banked" : activity ? activity[0].toUpperCase() + activity.slice(1) : "Banked", rest);
  add(`Second Self: ${data.second?.name}`, data.second?.made);
  for (const trip of tripsOf(data)) add(`${trip.name}: ${trip.boss}`, trip.made, { kills: trip.kills ?? null });
  add("Supplies used", data.used, { used: true });
  add("Second Self's supplies", data.second?.used, { used: true });
  for (const trip of tripsOf(data)) add(`${trip.name}'s supplies`, trip.used, { used: true });
  return groups;
}
const tripsOf = (data) => data.companion?.trips ?? [];

function drawSummary(pen, player, data, ctx) {
  drawTop(pen, data);
  for (const row of summaryRows(data).filter(({ name }) => !TOLD.test(name))) drawRow(pen, row);
  const best = lootGroups(data).filter((group) => !group.used).flatMap(({ items }) => items.map(([id, amount]) => ({ id, amount }))).sort((a, b) => worthOf(b.id, b.amount) - worthOf(a.id, a.amount));
  if (best.length) {
    pen.heading("Best items", best.length > 9 ? `${best.length} kinds` : null);
    const columns = Math.floor((pen.width + 4) / 50);
    pen.grid(best.slice(0, columns), { columns, height: 42, gap: 4 }, (cell, entry) => cell.slot(0, 0, cell.width, cell.height, { item: entry.id, amount: entry.amount, fn: () => ctx.show({ tab: LOOT }), go: true }));
  }
  if (data.levels?.length) {
    pen.heading("Skills");
    pen.grid(data.levels.slice(0, 12), { minWidth: 150, height: 34, gap: 4 }, (cell, [name, amount, before, after]) => {
      cell.panel(0, 0, cell.width, cell.height, after > before ? "done" : "card");
      cell.sprite(skillSprite(name), 6, 5, 25, 25);
      cell.text(`+${short(amount)} XP`, 38, 0, cell.width - 44, cell.height);
      if (after > before) cell.text(`Level ${after}`, 38, 0, cell.width - 46, cell.height, { color: "lime", align: "right" });
    });
  }
}

function drawSkills(pen, player, data) {
  const rows = skillRows(player, data);
  if (!rows.length) pen.empty("No XP this time.");
  pen.grid(rows, { minWidth: 220, height: 62, gap: 5 }, (cell, row, index) => {
    const [name, , before, after] = data.levels[index];
    cell.panel(0, 0, cell.width, cell.height, after > before ? "done" : "card");
    cell.sprite(skillSprite(name), 10, 9, 25, 25);
    cell.text(name, 44, 6, cell.width - 52, 16, { font: "bold", color: "orange" });
    cell.text(after > before ? `${before} to ${after}` : `Level ${after}`, 44, 6, cell.width - 52, 16, { align: "right", color: after > before ? "lime" : "muted" });
    cell.text(row.about, 44, 23, cell.width - 52, 15);
    cell.bar(8, 42, cell.width - 16, 14, row.have / row.need, { words: row.barText });
  });
}

/** Square cells: five across on a phone. */
const LOOT_CELL = { minWidth: 88 };
/** How large a picture (36 by 32) a cell takes, in quarters: drawn for that size, so sharp, but without an amount of its own. */
const lootIcon = (cell) => Math.max(1.25, Math.floor((cell / 46) * 4) / 4);
/** Near black behind the pictures, as in a loot tracker, for them to stand out. */
const LOOT_COLOR = { bar: 0x12100e, slot: 0x1d1b19, line: 0x2e2b27, picked: 0x4a3a18, amount: 0xffff00, thousands: 0xffffff, millions: 0x00ff80 };
/** An amount as an item stack writes it: 4618, 308K, 12M, each in its colour. */
const stackText = (amount) => (amount >= 1e7 ? [`${Math.floor(amount / 1e6)}M`, LOOT_COLOR.millions] : amount >= 1e5 ? [`${Math.floor(amount / 1e3)}K`, LOOT_COLOR.thousands] : [String(amount), LOOT_COLOR.amount]);
/** 57.8M gp, 574K gp. */
const worthText = (value) => `${value >= 1e9 ? `${(value / 1e9).toFixed(2)}B` : value >= 1e6 ? `${(value / 1e6).toFixed(1)}M` : value >= 1e4 ? `${Math.floor(value / 1e3)}K` : fmt(value)} gp`;
/** Pictures on a page of the Loot tab, at most (the window's item pool). */
const LOOT_PAGE = 96;

/** The sections in pages: [[{ ...group, items, more }]]; a section too long for one goes on over the next. */
function lootPages(groups, columns) {
  const size = LOOT_PAGE - (LOOT_PAGE % columns);
  const pages = [[]];
  let left = size;
  for (const group of groups) {
    let from = 0;
    do {
      if (left < columns) { pages.push([]); left = size; }
      const items = group.items.slice(from, from + left);
      pages.at(-1).push({ ...group, items, more: from > 0 });
      from += items.length;
      left -= Math.ceil(Math.max(1, items.length) / columns) * columns;
    } while (from < group.items.length);
  }
  return pages;
}

/** As a loot tracker shows it: a bar per monster (its kills, what the loot is worth) over a table of pictures. */
function drawLoot(pen, data, view) {
  const groups = lootGroups(data);
  if (!groups.length) return pen.empty("Nothing was banked or used.");
  const columns = Math.max(4, Math.min(10, Math.floor(pen.width / LOOT_CELL.minWidth)));
  const side = Math.floor((pen.width - (columns - 1)) / columns), size = lootIcon(side);
  const pages = lootPages(groups, columns);
  view.pages = pages.length;
  view.page = Math.min(view.page ?? 0, pages.length - 1);
  for (const group of pages[view.page]) {
    const { name, kills, items, worth, used, more } = group;
    const height = 30;
    pen.box(0, pen.y, pen.width, height, LOOT_COLOR.bar, "card");
    const right = worth > 0 ? `${used ? "-" : ""}${worthText(worth)}` : "";
    const about = more ? "(more)" : kills ? `x ${fmt(kills)}` : "";
    const room = pen.width - 16 - (right ? 86 : 0);
    pen.text(`${name}${about ? ` ${tint("muted", about)}` : ""}`, 8, pen.y, room, height, { font: "bold", color: used ? "muted" : "white", cut: true });
    if (right) pen.text(right, pen.width - 94, pen.y, 86, height, { align: "right", color: used ? "red" : "muted" });
    pen._down(height, 1);
    // One dark back under the pictures, with thin lines between them.
    const rows = Math.ceil(items.length / columns);
    if (rows) {
      pen.box(0, pen.y, pen.width, rows * (side + 1) - 1, LOOT_COLOR.line, "card");
      pen.grid(Array.from({ length: rows * columns }, (_, index) => items[index] ?? null), { columns, height: side, gap: 1 }, (cell, item) => {
        const on = item && view.pick?.group === name && view.pick.id === item[0] && view.pick.used === used;
        cell.box(0, 0, cell.width, cell.height, on ? LOOT_COLOR.picked : LOOT_COLOR.slot);
        if (!item) return;
        const [id, amount] = item;
        // OSRS puts an item in the middle of the first 32 of its 36 wide.
        cell.item(id, Math.round((cell.width - 32 * size) / 2), Math.round((cell.height - 32 * size) / 2) + 3, { amount, size });
        const [words, color] = stackText(amount);
        if (amount > 1) cell.text(words, 5, 3, cell.width - 8, 14, { color, valign: "top" });
        cell.hit(0, 0, cell.width, cell.height, () => { view.pick = { group: name, id, amount, used }; });
      });
    }
    pen._down(0, 8);
  }
  return pen;
}

/** The line under the Loot tab: the item tapped, else what the whole trip's loot is worth. */
function lootLine(data, pick) {
  if (pick) {
    const worth = worthOf(pick.id, pick.amount);
    return `${fmt(pick.amount)} x ${tint("orange", deps.itemName(pick.id))}${worth > 0 ? ` - ${worthText(worth)}` : ""}`;
  }
  const total = lootGroups(data).reduce((sum, group) => sum + (group.used ? 0 : group.worth), 0);
  return `Loot worth ${tint("yellow", `${worthText(total)}`)}, in your bank. Tap an item for its name.`;
}

const WINDOW = createKitWindow({
  action: "Name",
  groupId: GROUP_ID,
  title: (player) => (reports.get(player)?.inbox ? "Your last payout" : "Welcome back"),
  desktop: { maxWidth: 600, maxHeight: 640 },
  // A monster hitting you, or your character fighting on, doesn't close it: only Play, Close or the X.
  lifecycle: { persistOnWorldInteraction: true, blocksGameplay: false },
  pools: { view: { card: 100, box: 130, sprite: 24, item: 100, text: 170, hit: 100, go: 14, well: 0, model: 0, shade: 0, over: 0 }, fixed: { item: 0, sprite: 2 } },
  tabs: () => TABS.map((label, key) => ({ key, label })),
  draw(pen, ctx) {
    const { player, view } = ctx;
    const data = dataOf(player);
    if (!data) pen.empty("Nothing yet.");
    else if (view.tab === LOOT) drawLoot(pen, data, view);
    else if (view.tab === 2) drawSkills(pen, player, data);
    else drawSummary(pen, player, data, ctx);
  },
  footHeight: (player, { view }) => (view.tab === LOOT ? 62 : 38),
  foot(pen, { player, view }) {
    const data = dataOf(player);
    const loot = view.tab === LOOT && data;
    if (loot) pen.text(lootLine(data, view.pick), 0, 0, pen.width, 18, { align: "centre", cut: true });
    const y = loot ? 24 : 0;
    const used = loot ? pen.pager(view.page ?? 0, view.pages ?? 1, (page) => { view.page = page; view.pick = null; }, { y, height: 38 }) : 0;
    const wide = pen.width - (used ? used + 8 : 0);
    pen.button(reports.get(player)?.inbox ? "Close" : "Play", 0, y, wide, 38, () => leave(player), { tone: "primary" });
  },
});

function close(player) {
  if (!WINDOW.isOpen(player)) return;
  player.getPacketSender().sendInterfaceRemoval();
}

/** Play or Close: not in the first moment, when a second tap on the login screen's Play lands here. */
const SETTLE_MS = 1_000;
function leave(player) {
  const { inbox = true, at = 0 } = reports.get(player) ?? {};
  if (!inbox && Date.now() - at < SETTLE_MS) return;
  close(player);
}

/** Opens the recap for a payout result (or saved data, for ::inbox). */
function show(player, data, { inbox = false } = {}) {
  reports.set(player, { data, inbox, at: Date.now() });
  // On the loot after a fight, unless Hoard's coin flip (the Summary's first row) comes first.
  const fought = (data.loot ?? []).length > 0 && (inbox || !data.hoard);
  WINDOW.open(player, fought ? { tab: LOOT } : {});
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

module.exports = { attach, show, toData, close, GROUP_ID, WINDOW, summaryRows, secondRows, companionRows, skillRows, itemRows, lootGroups, lootPages, leave, holdWorldInput, holdAttacks, shielded, isShowing };
