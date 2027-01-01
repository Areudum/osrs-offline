"use strict";

/**
 * The gear guide's window: sets for each boss, sets by level (and for tanking and Prayer), what to
 * buy next for the gear you wear, and weapons by Slayer task and by special attack. A set shows as on the Worn Equipment tab (green: you own it; the
 * client puts a padlock on what a boss still locks), with a card about the item you tap and a "Gear up" button.
 */
const { createKitWindow } = require("../interface/designKit");
const Guide = require("./Guide.GearGuide");
const Measure = require("./Measure.GearGuide");
const GearUp = require("./GearUp.GearGuide");
const Upgrades = require("./Upgrades.GearGuide");

const GROUP_ID = 30189;
const SLOT = 40;
const GAP = 4;
const ROWS = 5;
const SET_WIDTH = 3 * SLOT + 2 * GAP;
const SET_HEIGHT = ROWS * SLOT + (ROWS - 1) * GAP;

const TABS = [{ key: "boss", label: "Bosses" }, { key: "level", label: "Gear sets" }, { key: "upgrades", label: "Upgrades" }, { key: "slayer", label: "Slayer" }, { key: "specials", label: "Specials" }];
const TIERS = ["Easier", "Hard", "Hardest and raids"];
const NO_SET = "You fight this one with gear you make inside. Your own gear stays outside.";
/** Sets without a level: { key, label, words }. */
const OUTFITS = [{ key: "tank", label: "Tank", words: "Armour that keeps you alive the longest. It hits less hard." }, { key: "prayer", label: "Prayer", words: "Armour that makes your prayers last longer." }];

let api = null;
let core = null;

/** "850K", "12.9M", "1.47B". */
function short(coins) {
  const cut = (value) => value.toFixed(value < 10 ? 2 : value < 100 ? 1 : 0).replace(/\.0+$|(\.\d*?)0+$/, "$1");
  if (coins >= 999.5e6) return `${cut(coins / 1e9)}B`;
  if (coins >= 999.5e3) return `${cut(coins / 1e6)}M`;
  return coins >= 1000 ? `${Math.round(coins / 1000)}K` : String(Math.round(coins));
}

/** Lines `words` takes at `width` in the body font, counted generously. */
const linesOf = (words, width) => Math.max(1, Math.ceil((words.length * 6.4) / width));

/**
 * The open set: { boss (or null), style, level, sets (that level's, cheapest first), budget (which of them), set, others, item }.
 * Without a choice of the player's: the boss's fastest style (a raid's, or one fought by hand: its first), their level, the dearest set no boss locks.
 */
function viewed(player, view) {
  const boss = view.tab === "level" ? null : Guide.bossOf(view.boss) ?? null;
  const of = (style, level) => (boss ? boss.sets[style][level] : Guide.SETS.general[style][level].sets);
  const styles = Guide.STYLES.filter(({ key }) => !boss || boss.sets[key]);
  // Fought with what is made inside (the Gauntlet): a page without sets.
  if (!styles.length) return { boss, styles, set: null, others: [], budget: 0 };
  const guess = (style) => { const level = view.level ?? Guide.levelFor(player, style); const sets = of(style, level); return { style, level, sets, budget: view.coins == null ? Guide.budgetFor(player, sets) : Math.max(0, sets.findLastIndex(({ cost }) => cost <= view.coins)) }; };
  const speed = ({ sets, budget }) => sets[budget]?.ticks ?? Infinity;
  const all = styles.map(({ key }) => guess(key));
  const chosen = all.find(({ style }) => style === view.style) ?? (boss?.run || boss?.byHand ? all.find(({ style }) => style === boss.bring[0]) : boss ? [...all].sort((a, b) => speed(a) - speed(b))[0] : null) ?? all[0];
  const set = chosen.sets[chosen.budget] ?? null;
  const others = set ? [...(set.switches ?? []).map((entry) => ({ ...entry, why: `Switch for ${entry.for}` })), ...set.others.map((entry) => ({ ...entry, why: `${entry.share}% of the damage` })), ...(boss ? [] : Guide.SETS.general[chosen.style][chosen.level].weapons.map((entry) => ({ ...entry, why: `Better against: ${entry.why.toLowerCase()}` })))].filter(({ id }, index, all) => all.findIndex((entry) => entry.id === id) === index) : [];
  const items = set ? [...Object.values(set.gear), ...others.map(({ id }) => id)] : [];
  return { boss, styles, ...chosen, set, others, item: items.includes(view.item) ? view.item : set?.gear.weapon ?? null };
}

/** What the worn gear deals against the set, 0 to 1 and up; null when they can't be compared (another style, no runes). */
function compared(player, style, gear) {
  const best = Measure.measure(player, style, gear);
  const own = Measure.measureSlots(player, style, []);
  return best > 0 && own > 0 ? own / best : null;
}

function drawSlots(pen, ctx, gear, item) {
  const { player, view } = ctx;
  for (const { key, at } of Guide.SLOTS) {
    const itemId = gear[key];
    const x = at[0] * (SLOT + GAP);
    const y = at[1] * (SLOT + GAP);
    if (!itemId) { pen.slot(x, y, SLOT, SLOT); continue; }
    pen.slot(x, y, SLOT, SLOT, { item: itemId, on: itemId === item, look: Guide.owns(player, itemId) ? "done" : null, fn: () => ctx.show({ ...view, item: itemId }) });
  }
}

/** The set's numbers beside it, and the button that puts on what you own of it. */
function drawSummary(pen, ctx, { gear, boss = null, set = null, style = null }) {
  const { player } = ctx;
  const items = Object.values(gear);
  const missing = items.filter((itemId) => !Guide.owns(player, itemId));
  const cost = missing.reduce((sum, itemId) => sum + Guide.price(itemId), 0);
  if (boss) {
    pen.line(boss.byHand ? "Fought by hand" : `${set.kph} ${boss.run ? "runs" : "kills"} an hour`, { font: "bold", color: "white", gap: 1 });
    pen.line(boss.byHand ? "can't be idled" : "while you idle", { font: "small", color: "muted", gap: 8 });
  } else if (style) {
    const share = compared(player, style, gear);
    pen.line("Your damage", { color: "muted", gap: 2 });
    if (share === null) pen.line(`Wear ${style} gear to compare.`, { font: "small", lines: 2, gap: 8 });
    else pen.progress(Math.min(1, share), { height: 18, gap: 8, tone: "gold", words: `${Math.round(share * 100)}% of this set` });
  }
  pen.line("You own", { color: "muted", gap: 2 });
  pen.progress((items.length - missing.length) / items.length, { height: 18, gap: 8, words: `${items.length - missing.length} of ${items.length}` });
  pen.line("Still to buy", { color: "muted", gap: 1 });
  pen.line(cost > 0 ? short(cost) : "Nothing", { font: "bold", color: "white" });
  pen.button("Gear up", 0, SET_HEIGHT - 36, pen.width, 36, () => { GearUp.gearUp(player, gear); ctx.show(ctx.view); }, { tone: "primary", dim: missing.length === items.length });
}

function drawSet(pen, ctx, entry) {
  pen.card({}, (c) => {
    drawSlots(c.at(0, 0, SET_WIDTH), ctx, entry.gear, entry.item);
    const x = SET_WIDTH + 16;
    drawSummary(c.at(x, 0, c.width - x), ctx, entry);
    return SET_HEIGHT;
  });
}

/** The way to an item: its boss, or its monsters in the Armoury. */
function wayTo(player, source) {
  const go = (event, data) => () => { WINDOW.close(player); api.emitCustomEvent(event, { player, ...data }); };
  if (source.armoury) return { words: "Armoury", fn: go("gear-unlocks:open", { tab: 1 }) };
  if (source.boss) return { words: "Teleport", fn: go("boss-log:teleport", { boss: source.boss.key, found: false }) };
  return null;
}

/** `swaps`: what else fits the slot, [[id, the set's speed with it in percent]]. `bare`: under the item's own row. */
function drawItem(pen, ctx, item, swaps = [], bare = false) {
  const { player } = ctx;
  const source = Guide.source(player, item);
  const way = wayTo(player, source);
  const owned = Guide.owns(player, item);
  pen.card({}, (c) => {
    c.item(item, 0, 2);
    const wide = c.width - 46 - (way ? 88 : 0);
    c.text(bare ? "To wear it" : Guide.nameOf(item), 46, 0, wide, 18, { font: "bold", color: "orange", cut: true });
    const needs = Guide.requirements(player, item);
    c.text(needs.length ? needs.slice(0, 2).map(({ skill, level }) => `${level} ${skill}`).join(", ") : "No level needed", 46, 19, wide, 16, { color: needs.some(({ met }) => !met) ? "red" : "text" });
    if (way) c.button(way.words, c.width - 80, 1, 80, 34, way.fn, { font: "body" });
    c.y = 42;
    const costs = source.price > 0 ? `Grand Exchange: ${short(source.price)}` : null;
    c.line(owned ? "You own it" : costs ?? (source.boss && source.text ? `Drops from ${source.text}` : source.text ?? ""), { color: owned ? "lime" : "white", lines: 2 });
    if (!owned && costs && source.text && !source.locked) c.line(`Or: ${source.text}`, { color: "muted", lines: 2 });
    if (source.locked) c.line(`Beat ${source.boss.name} once to wear it.`, { color: "red", lines: 2 });
    if (!swaps.length) return;
    c.space(8);
    c.line("You can also wear", { font: "small", color: "muted", gap: 3 });
    for (const [id, share] of swaps) {
      const y = c.y;
      const cost = Guide.price(id);
      c.item(id, 0, y);
      c.text(Guide.nameOf(id), 46, y, c.width - 46, 16, { color: Guide.owns(player, id) ? "lime" : "text", cut: true });
      c.text(`${cost > 0 ? short(cost) : "Not sold"}, ${share > 100 ? `${share - 100}% more damage` : share < 100 ? `${100 - share}% less damage` : "the same damage"}`, 46, y + 16, c.width - 46, 16, { font: "small", color: "muted", cut: true });
      c.y = y + 36;
    }
  });
}

/** One item a row, with a few words and what `right` says of it; the one tapped shows its card under it. */
function drawItems(pen, ctx, rows) {
  const { view } = ctx;
  const price = (id) => { const cost = Guide.price(id); return cost > 0 ? short(cost) : ""; };
  for (const { id, why, name = Guide.nameOf(id), gain = null, right = price(id), number = null } of rows) {
    pen.grid([id], { columns: 1, height: 44, gap: 4 }, (cell) => {
      const x = number === null ? 0 : 20;
      cell.panel(0, 0, cell.width, cell.height, id === view.open ? "on" : "card");
      if (number !== null) cell.text(String(number), 4, 0, 18, 44, { font: "bold", color: "white", align: "center" });
      cell.item(id, x + 6, 6);
      const wide = cell.width - x - 48 - 82;
      cell.text(name, x + 46, 4, wide, 18, { color: Guide.owns(ctx.player, id) ? "lime" : "orange", cut: true });
      cell.text(why, x + 46, 23, wide, 16, { font: "small", color: "text", cut: true });
      if (gain) cell.text(gain, cell.width - 84, 4, 78, 18, { font: "bold", color: "lime", align: "right" });
      cell.text(Guide.owns(ctx.player, id) ? "You own it" : right, cell.width - 84, gain ? 23 : 0, 78, gain ? 16 : 44, { font: gain ? "small" : "body", color: Guide.owns(ctx.player, id) ? "lime" : "white", align: "right" });
      cell.hit(0, 0, cell.width, cell.height, () => ctx.show({ ...view, open: view.open === id ? null : id }));
    });
    if (id === view.open) drawItem(pen, ctx, id, [], true);
  }
}

/** A row of choices, the open one lit: [[value, words]]. */
function drawChoices(pen, ctx, name, open, options, columns = options.length) {
  pen.grid(options, { columns, height: 32, gap: 4 }, (cell, [value, words]) => {
    cell.button(words, 0, 0, cell.width, 32, () => ctx.show({ ...ctx.view, [name]: value, item: null, open: null }), { tone: value === open ? "primary" : "normal", font: "body" });
  });
}

function drawChosen(pen, ctx, now) {
  if (now.boss && now.styles.length > 1) drawChoices(pen, ctx, "style", now.style, now.styles.map(({ key, label }) => [key, label]));
  pen.line(`Your ${now.style} level`, { font: "small", color: "muted", gap: 2 });
  drawChoices(pen, ctx, "level", now.level, Guide.SETS.levels.map((level) => [level, String(level)]));
  if (now.sets.length) {
    pen.line("Price of the set", { font: "small", color: "muted", gap: 2 });
    drawChoices(pen, ctx, "coins", now.set.cost, now.sets.map(({ cost }) => [cost, cost > 0 ? short(cost >= 1e7 && cost < 1e9 ? Math.round(cost / 1e6) * 1e6 : cost) : "Free"]), now.sets.length > 5 ? 4 : now.sets.length);
  }
  if (!now.set) { pen.card({}, (c) => c.line(`No set at level ${now.level} can win this fight.`, { lines: 3 })); return; }
  if (now.set.rooms && !now.boss?.byHand) {
    const words = now.set.rooms.length ? `Use ${now.style} for: ${now.set.rooms.join(", ")}` : "Another style is faster in every room.";
    pen.line(words, { lines: linesOf(words, pen.width) + 1, color: "white", gap: 6 });
  }
  drawSet(pen, ctx, { ...now, gear: now.set.gear });
  const slot = Object.keys(now.set.gear).find((key) => now.set.gear[key] === now.item);
  drawItem(pen, ctx, now.item, now.set.swaps?.[slot]);
  const robes = now.set.void;
  if (robes) {
    const words = `${robes.elite ? "Elite void" : "Void"} does ${robes.share > 101 ? `${robes.share - 100}% more` : robes.share < 99 ? `${100 - robes.share}% less` : "about the same"} damage here, but protects you far less and leaves no room for a Slayer helmet.`;
    pen.line(words, { lines: linesOf(words, pen.width) + 1, color: "muted", gap: 6 });
  }
  if (now.others.length) { pen.heading("Weapons you can use instead"); drawItems(pen, ctx, now.others); }
}

function drawBosses(pen, ctx) {
  const tier = ctx.view.tier ?? 0;
  drawChoices(pen, ctx, "tier", tier, TIERS.map((title, index) => [index, title]));
  const bosses = Guide.SETS.bosses.filter((boss) => boss.tier === tier);
  pen.grid(bosses, { minWidth: 150, maxColumns: 3, height: 36, gap: 6 }, (cell, { key, name, short: brief }) => cell.button(brief ?? name, 0, 0, cell.width, 36, () => ctx.show({ ...ctx.view, boss: key, style: null, coins: null, item: null, open: null }), { font: "body" }));
}

function drawBoss(pen, ctx, now) {
  const { player } = ctx;
  const { boss } = now;
  const notes = boss.notes ?? {};
  pen.button("All bosses", 0, pen.y, 96, 32, () => ctx.show({ ...ctx.view, boss: null, item: null }), { font: "body" });
  pen.button("Boss log", pen.width - 96, pen.y, 96, 32, () => { WINDOW.close(player); api.emitCustomEvent("boss-log:open", { player, boss: boss.key }); }, { font: "body" });
  pen.text(boss.name, 100, pen.y, pen.width - 200, 32, { font: "bold", color: "orange", align: "center", lines: 2 });
  pen.y += 40;
  if (now.styles.length) drawChosen(pen, ctx, now);
  else pen.card({}, (c) => c.line(NO_SET, { lines: 3 }));
  const bag = notes.bags?.[now.set?.bag ?? 1];
  if (bag?.length) {
    pen.heading("Inventory");
    const slots = bag.flatMap(([id, amount, stack]) => Array.from({ length: stack ? 1 : amount }, () => ({ id, amount: stack ? amount : 1 })));
    pen.grid(slots, { columns: 7, height: 38, gap: 3 }, (cell, { id, amount }) => cell.slot(0, 0, cell.width, 38, { item: id, amount }));
  }
  const say = (title, lines) => {
    if (!lines.length) return;
    pen.heading(title);
    pen.card({}, (c) => lines.forEach((words, index) => c.line(words, { lines: linesOf(words, c.width) + 1, gap: index < lines.length - 1 ? 5 : 0 })));
  };
  if (notes.prayers?.length) say("Prayers", [notes.prayers.join(", "), notes.prayerNote].filter(Boolean));
  say("How to", notes.tips ?? []);
  say("Avoid", [notes.avoid].filter(Boolean));
  say("Idling", [notes.idle].filter(Boolean));
  if (notes.specials?.length) { pen.heading("Special attack weapons"); drawItems(pen, ctx, notes.specials); }
}

function drawSets(pen, ctx) {
  const { view } = ctx;
  const outfit = OUTFITS.find(({ key }) => key === view.style);
  const now = outfit ? null : viewed(ctx.player, view);
  drawChoices(pen, ctx, "style", outfit?.key ?? now.style, [...Guide.STYLES, ...OUTFITS].map(({ key, label }) => [key, label]));
  if (now) { drawChosen(pen, ctx, now); return; }
  pen.line(outfit.words, { lines: 2, gap: 6 });
  const best = view.dear ? 1 : 0;
  drawChoices(pen, ctx, "dear", best, [[0, "Cheap"], [1, "Best"]]);
  const gear = Guide.SETS.more[outfit.key][best];
  const item = Object.values(gear).includes(view.item) ? view.item : gear.body;
  drawSet(pen, ctx, { gear, item });
  drawItem(pen, ctx, item);
}

/** What a player's own steps were worked out for: they are kept until gear or levels change. */
const kept = new WeakMap();
function stepsFor(player, style) {
  const levels = Guide.STYLES.concat({ skill: "STRENGTH" }, { skill: "DEFENCE" }).map(({ skill }) => player.getSkillManager().getMaxLevel(core.Skill[skill]));
  const key = [style, ...levels, ...player.getEquipment().getItems().map((item) => item?.getId?.() ?? -1)].join();
  if (kept.get(player)?.key !== key) kept.set(player, { key, steps: Upgrades.nextFor(player, style, Guide.SETS.upgrades[style].candidates) });
  return kept.get(player).steps;
}

function drawUpgrades(pen, ctx) {
  const { player, view } = ctx;
  const worn = Guide.STYLES.find(({ key }) => Measure.measureSlots(player, key, []) > 0)?.key;
  const style = Guide.STYLES.some(({ key }) => key === view.style) ? view.style : worn ?? "melee";
  drawChoices(pen, ctx, "style", style, Guide.STYLES.map(({ key, label }) => [key, label]));
  const row = ({ gear, gain, why }, index) => {
    const ids = Object.values(gear);
    const cost = ids.filter((id) => !Guide.owns(player, id)).reduce((sum, id) => sum + Guide.price(id), 0);
    return { id: gear.weapon ?? ids[0], number: index + 1, name: ids.map(Guide.nameOf).join(" + "), why, gain: `+${gain}%`, right: cost > 0 ? short(cost) : "Not for sale" };
  };
  const instead = (ids) => (ids.length ? `Instead of ${ids.map(Guide.nameOf).join(", ")}` : "In an empty slot");
  const steps = worn === style ? stepsFor(player, style) : null;
  if (steps) {
    pen.line("For the gear you wear now. The first gives the most extra damage for your coins.", { lines: 3, gap: 6 });
    if (!steps.length) pen.card({}, (c) => c.line("Nothing at your level adds much to what you wear.", { lines: 2 }));
    drawItems(pen, ctx, steps.slice(0, 8).map(({ gear, gain, from }, index) => row({ gear, gain: Math.round(gain * 100), why: instead(Object.keys(gear).map((slot) => from[slot]).filter((id) => id && !Object.values(gear).includes(id))) }, index)));
    return;
  }
  const level = Guide.levelFor(player, style);
  const way = Guide.SETS.upgrades[style].paths[level];
  pen.line(`Wear your ${style} gear to see the best upgrades for it. Until then, this is the way from the cheap set at level ${level}.`, { lines: 4, gap: 6 });
  if (!way.steps.length) pen.card({}, (c) => c.line("The cheap set is already close to the best at this level.", { lines: 2 }));
  drawItems(pen, ctx, way.steps.map((step, index) => row({ ...step, why: instead(step.replaces) }, index)));
}

function drawSlayer(pen, ctx) {
  const kinds = Guide.SETS.more.slayer;
  const open = kinds[ctx.view.task] ? ctx.view.task : 0;
  pen.line("Wear your normal gear with a Slayer helmet. These are better for one kind of task.", { lines: 3, gap: 6 });
  drawChoices(pen, ctx, "task", open, kinds.map(({ kind }, index) => [index, kind]), 3);
  pen.line(kinds[open].note, { color: "white", lines: 4, gap: 6 });
  for (const { title, items } of kinds[open].groups) { pen.heading(title); drawItems(pen, ctx, items); }
}

function drawSpecials(pen, ctx) {
  pen.line("Weapons you switch to for one strong special attack, cheapest first. Idle fights don't use them.", { lines: 3, gap: 6 });
  for (const { title, items } of Guide.SETS.more.specials) { pen.heading(title); drawItems(pen, ctx, items); }
}

const WINDOW = createKitWindow({
  groupId: GROUP_ID,
  title: "Gear guide",
  desktop: { maxWidth: 560, maxHeight: 640 },
  tabs: () => TABS,
  draw(pen, ctx) {
    const page = { level: drawSets, upgrades: drawUpgrades, slayer: drawSlayer, specials: drawSpecials }[ctx.view.tab];
    if (page) { page(pen, ctx); return; }
    const now = Guide.bossOf(ctx.view.boss) ? viewed(ctx.player, ctx.view) : null;
    if (now) drawBoss(pen, ctx, now);
    else drawBosses(pen, ctx);
  },
});

function open({ player, style = null, level = null, boss = null }) {
  if (!player) return;
  const view = WINDOW.stateOf(player).view;
  const asked = boss ? { tab: "boss", boss, style: null, coins: null, item: null, open: null } : style || level ? { tab: "level", style, level, item: null, open: null } : {};
  WINDOW.open(player, { ...view, ...asked });
}

function attach(pluginApi) {
  api = pluginApi;
  core = pluginApi.core;
  WINDOW.attach(pluginApi);
}

module.exports = { attach, open, WINDOW, GROUP_ID, short, viewed, compared };
