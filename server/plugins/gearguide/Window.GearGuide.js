"use strict";

/**
 * The gear guide's window: a tab a style, a button a stage, the set as on the Worn Equipment tab
 * (green: you own it; the client puts a padlock on what a boss still locks), and a card about the item you tap.
 */
const { createKitWindow } = require("../interface/designKit");
const Guide = require("./Guide.GearGuide");
const Measure = require("./Measure.GearGuide");

const GROUP_ID = 30189;
const SLOT = 40;
const GAP = 4;
const ROWS = 5;
const SET_WIDTH = 3 * SLOT + 2 * GAP;
const SET_HEIGHT = ROWS * SLOT + (ROWS - 1) * GAP;

let api = null;

/** "850K", "12.9M", "1.47B". */
function short(coins) {
  const cut = (value) => value.toFixed(value < 10 ? 2 : value < 100 ? 1 : 0).replace(/\.?0+$/, "");
  if (coins >= 999.5e6) return `${cut(coins / 1e9)}B`;
  if (coins >= 999.5e3) return `${cut(coins / 1e6)}M`;
  return coins >= 1000 ? `${Math.round(coins / 1000)}K` : String(Math.round(coins));
}

/** The open style and stage, and the item its card is about. */
function viewed(player, view) {
  const style = Guide.STYLES[view.tab ?? 0].key;
  const stage = view.stage ?? Guide.stageFor(player, style);
  const set = Guide.setOf(style, stage);
  const all = [...Object.values(set.gear), ...set.weapons.map(({ id }) => id)];
  return { style, stage, set, item: all.includes(view.item) ? view.item : set.gear.weapon };
}

/** What the worn gear deals against the set, 0 to 1 and up; null when they can't be compared (another style, no runes). */
function compared(player, style, set) {
  const best = Measure.measure(player, style, set.gear);
  const own = Measure.measureSlots(player, style, []);
  return best > 0 && own > 0 ? own / best : null;
}

function drawSlots(pen, ctx, now) {
  const { player, view } = ctx;
  for (const { key, at } of Guide.SLOTS) {
    const itemId = now.set.gear[key];
    const x = at[0] * (SLOT + GAP);
    const y = at[1] * (SLOT + GAP);
    if (!itemId) { pen.slot(x, y, SLOT, SLOT); continue; }
    pen.slot(x, y, SLOT, SLOT, {
      item: itemId, on: itemId === now.item, look: Guide.owns(player, itemId) ? "done" : null,
      fn: () => ctx.show({ ...view, item: itemId }),
    });
  }
}

function drawSummary(pen, ctx, now) {
  const { player } = ctx;
  const items = Object.values(now.set.gear);
  const missing = items.filter((itemId) => !Guide.owns(player, itemId));
  const cost = missing.reduce((sum, itemId) => sum + Guide.price(itemId), 0);
  const { label, level } = Guide.STAGES.find(({ key }) => key === now.stage);
  pen.line(/^\d/.test(label) ? `Level ${level}` : `${label} game`, { font: "bold", color: "orange", gap: 6 });
  pen.line("You own", { color: "muted", gap: 2 });
  pen.progress((items.length - missing.length) / items.length, { height: 18, gap: 10, words: `${items.length - missing.length} of ${items.length}` });
  const share = compared(player, now.style, now.set);
  pen.line("Your damage", { color: "muted", gap: 2 });
  if (share === null) pen.line(`Wear ${now.style} gear to compare.`, { font: "small", lines: 2, gap: 10 });
  else pen.progress(Math.min(1, share), { height: 18, gap: 10, tone: "gold", words: `${Math.round(share * 100)}% of this set` });
  if (cost > 0) {
    pen.line("Still to buy", { color: "muted", gap: 2 });
    pen.line(short(cost), { font: "bold", color: "white" });
  }
}

/** The way to an item: its boss, or its monsters in the Armoury. */
function wayTo(player, source) {
  const go = (event, data) => () => { WINDOW.close(player); api.emitCustomEvent(event, { player, ...data }); };
  if (source.armoury) return { words: "Armoury", fn: go("gear-unlocks:open", { tab: 1 }) };
  if (source.boss) return { words: "Teleport", fn: go("boss-log:teleport", { boss: source.boss.key, found: false }) };
  return null;
}

function drawItem(pen, ctx, now) {
  const { player } = ctx;
  const { item, set } = now;
  const source = Guide.source(player, item);
  const way = wayTo(player, source);
  const owned = Guide.owns(player, item);
  const slot = Object.keys(set.gear).find((key) => set.gear[key] === item) ?? null;
  const swap = slot && set.cheaper[slot] ? set.cheaper[slot] : null;
  pen.card({}, (c) => {
    c.item(item, 0, 2);
    const wide = c.width - 46 - (way ? 88 : 0);
    c.text(Guide.nameOf(item), 46, 0, wide, 18, { font: "bold", color: "orange", cut: true });
    const needs = Guide.requirements(player, item);
    c.text(needs.length ? needs.slice(0, 2).map(({ skill, level }) => `${level} ${skill}`).join(", ") : "No level needed", 46, 19, wide, 16, { color: needs.some(({ met }) => !met) ? "red" : "text" });
    if (way) c.button(way.words, c.width - 80, 1, 80, 34, way.fn, { font: "body" });
    c.y = 42;
    const costs = source.price > 0 ? `Grand Exchange: ${short(source.price)}` : null;
    c.line(owned ? "You own it" : costs ?? source.text ?? "", { color: owned ? "lime" : "white", lines: 2 });
    if (!owned && costs && source.text && !source.locked) c.line(`Or: ${source.text}`, { color: "muted", lines: 2 });
    if (source.locked) c.line(`Beat ${source.boss.name} once to wear it.`, { color: "red", lines: 2 });
    if (!swap) return;
    c.space(8);
    const { id, share } = swap;
    c.item(id, 0, c.y);
    const cost = Guide.price(id);
    c.text(`${Guide.nameOf(id)}${cost > 0 ? `, ${short(cost)}` : ""}`, 46, c.y, c.width - 46, 16, { color: Guide.owns(player, id) ? "lime" : "text", cut: true });
    c.text(share >= 100 ? "Cheaper, and just as strong here" : `Cheaper: ${share}% of the damage`, 46, c.y + 16, c.width - 46, 16, { font: "small", color: "muted" });
    c.y += 32;
    c.space(2);
  });
}

function drawWeapons(pen, ctx, now) {
  if (!now.set.weapons.length) return;
  pen.heading("Other weapons");
  pen.grid(now.set.weapons, { minWidth: 150, maxColumns: 3, height: 44 }, (cell, { id, for: use }) => {
    const owned = Guide.owns(ctx.player, id);
    cell.panel(0, 0, cell.width, cell.height, id === now.item ? "on" : owned ? "done" : "card");
    cell.item(id, 5, 6);
    cell.text(Guide.nameOf(id), 45, 4, cell.width - 50, 18, { color: "orange", cut: true });
    cell.text(use, 45, 22, cell.width - 50, 16, { font: "small", color: "muted" });
    cell.hit(0, 0, cell.width, cell.height, () => ctx.show({ ...ctx.view, item: id }));
  });
}

const WINDOW = createKitWindow({
  groupId: GROUP_ID,
  title: "Gear guide",
  desktop: { maxWidth: 560, maxHeight: 640 },
  tabs: () => Guide.STYLES.map(({ label }, key) => ({ key, label })),
  draw(pen, ctx) {
    const now = viewed(ctx.player, ctx.view);
    pen.grid(Guide.STAGES, { columns: Guide.STAGES.length, height: 32, gap: 4 }, (cell, { key, label }) => {
      cell.button(label, 0, 0, cell.width, 32, () => ctx.show({ ...ctx.view, stage: key, item: null }), { tone: key === now.stage ? "primary" : "normal" });
    });
    pen.card({}, (c) => {
      drawSlots(c.at(0, 0, SET_WIDTH), ctx, now);
      const x = SET_WIDTH + 16;
      drawSummary(c.at(x, 0, c.width - x), ctx, now);
      return SET_HEIGHT;
    });
    drawItem(pen, ctx, now);
    drawWeapons(pen, ctx, now);
  },
});

function open({ player, style = null, stage = null }) {
  if (!player) return;
  const tab = Guide.STYLES.findIndex(({ key }) => key === style);
  WINDOW.open(player, { ...WINDOW.stateOf(player).view, ...(tab >= 0 ? { tab } : {}), ...(stage ? { stage } : {}) });
}

function attach(pluginApi) {
  api = pluginApi;
  WINDOW.attach(pluginApi);
}

module.exports = { attach, open, WINDOW, GROUP_ID, short, viewed, compared };
