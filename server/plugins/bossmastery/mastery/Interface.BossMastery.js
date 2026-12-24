/**
 * The boss mastery window (::bosses), on the design kit: a tab per boss tier and a card per boss with
 * its milestones as a bar. A boss's page shows its kills, the next milestone, the bonuses so far and
 * the variant you fight; Teleport goes there and Variant cycles the unlocked ones (Normal, Hard, Elite).
 */
const { createKitWindow, tint } = require("../../interface/designKit");
const Times = require("./Times.BossMastery");
const Data = require("./Data.BossMastery");
const Kills = require("./Kills.BossMastery");

const GROUP_ID = 30045;
const TAB_ATTRIBUTE = "boss-mastery:tab";

const BOSSES = Data.TIERS.flatMap((tier) => tier.bosses.map((name) => ({ name, tier })))
  .map((boss, index) => ({ ...boss, key: index + 1 }));
const byKey = (key) => BOSSES.find((boss) => boss.key === key);
let api;

const fmt = (value) => value.toLocaleString("en-US");
const plural = (count, word) => `${fmt(count)} ${word}${count === 1 ? "" : "s"}`;

/** What the variant you fight changes, in short parts (the boss's HP as your damage makes it). */
function variantParts(variant) {
  if (variant.unlockKills === 0) return ["The boss as it is"];
  const lasts = Math.round((1 / variant.damageDealt) * 10) / 10;
  return [`${lasts}x HP`, `${variant.damageTaken}x hits`, `${variant.tokens}x tokens`, `${variant.coreChance}x cores`, `+${variant.dropRate}% drops`];
}

/** The next variant and what unlocks it, or null with all of them. */
function nextVariant(player, boss) {
  const unlocked = Kills.unlockedFor(player, boss.name);
  const next = Data.VARIANTS.find((entry) => !unlocked.includes(entry));
  if (!next) return null;
  return `${next.name} at ${fmt(Data.unlockKillsOf(next, boss.name))} kills${next.prestigeSet ? ` and Combat prestige set ${next.prestigeSet}` : ""}`;
}

/** A boss's progress: { kills, reached, milestones, next, damage, dropRate, after }. */
function progressOf(player, boss) {
  const kills = Kills.killsOf(player, boss.name);
  const reached = Data.reached(kills, boss.name);
  const now = Data.bonuses(reached);
  return {
    kills, reached, milestones: Data.milestonesOf(boss.name).length, next: Data.nextMilestone(kills, boss.name),
    damage: reached > 0 ? now.damage : 0, dropRate: (reached > 0 ? now.dropRate : 0) + Data.veteranMark(kills, boss.name), after: Data.bonuses(reached + 1),
  };
}

/** A boss's card icon: its pet (plugins/petperks), or its tier's boss core when it has none. */
const icons = new Map();
function iconOf(boss) {
  if (!icons.has(boss.key)) {
    const request = { name: boss.name, itemId: null };
    api?.emitCustomEvent("pet-perks:boss-pet", request);
    icons.set(boss.key, Number.isInteger(request.itemId) ? request.itemId : boss.tier.core.id);
  }
  return icons.get(boss.key);
}

const rows = (player) => BOSSES.map((boss) => ({ id: boss.key, name: boss.name, icon: iconOf(boss), ...progressOf(player, boss) }));

function selectedTab(player) {
  const tab = Number(player.getAttribute(TAB_ATTRIBUTE));
  return Number.isInteger(tab) && tab >= 0 && tab < Data.TIERS.length ? tab : 0;
}

/** Milestones reached across every tiered boss, and the bosses mastered (all milestones). */
function totals(player) {
  let milestones = 0;
  let mastered = 0;
  for (const boss of BOSSES) {
    const count = Data.reached(Kills.killsOf(player, boss.name), boss.name);
    milestones += count;
    if (count >= Data.milestonesOf(boss.name).length) mastered++;
  }
  return { milestones, mastered };
}

// ---------------------------------------------------------------- the window

function drawCard(cell, ctx, boss) {
  const { kills, reached, milestones } = progressOf(ctx.player, boss);
  cell.panel(0, 0, cell.width, cell.height, reached >= milestones ? "done" : "card");
  cell.item(iconOf(boss), 6, 7);
  cell.text(boss.name, 46, 4, cell.width - 50, 32, { font: "bold", color: kills > 0 ? "orange" : "muted", lines: 2 });
  cell.bar(6, 42, cell.width - 12, 14, reached / Math.max(1, milestones), { words: `${reached} / ${milestones}` });
  cell.hit(0, 0, cell.width, cell.height, () => ctx.show({ ...ctx.view, boss: boss.key }), { go: true });
}

function drawCards(pen, ctx) {
  const { milestones, mastered } = totals(ctx.player);
  const total = BOSSES.reduce((sum, boss) => sum + Data.milestonesOf(boss.name).length, 0);
  pen.progress(milestones / Math.max(1, total), { height: 20, gap: 6, words: `${milestones} of ${total} milestones, ${mastered} of ${BOSSES.length} bosses mastered` });
  const { damage, dropRate } = Data.bonuses(1);
  pen.line(`Each milestone: +${damage}% damage and +${dropRate}% drops against that boss.`, { color: "muted", lines: 2, gap: 6 });
  pen.grid(BOSSES.filter((boss) => boss.tier === Data.TIERS[ctx.view.tab]), { minWidth: 150, height: 62, gap: 5 }, (cell, boss) => drawCard(cell, ctx, boss));
}

function drawBoss(pen, { player }, boss) {
  const { kills, reached, milestones, next, damage, dropRate, after } = progressOf(player, boss);
  const best = Times.bestOf(player, boss.name);
  pen.card({}, (c) => {
    c.item(iconOf(boss), 0, c.y);
    c.text(plural(kills, "kill"), 46, c.y, c.width - 46, 18, { font: "bold", color: "orange" });
    c.text(best ? `Best time ${Times.format(best)}` : `Tier ${boss.tier.numeral}`, 46, c.y + 18, c.width - 46, 16, { color: "muted" });
    c.y += 42;
    c.progress(next === null ? 1 : kills / next, { height: 18, gap: 4, words: next === null ? "Every milestone reached" : `${fmt(kills)} / ${fmt(next)} kills` });
    c.line(next === null ? `${reached} of ${milestones} milestones` : `Next: +${after.damage}% damage, +${after.dropRate}% drops`, { color: "muted" });
  });
  pen.card({}, (c) => {
    c.heading("Your bonuses", `${reached} / ${milestones}`);
    c.line(reached > 0 || dropRate > 0 ? `+${damage}% damage, +${dropRate}% drops` : "None yet", { color: reached > 0 ? "lime" : "muted" });
  });
  pen.card({}, (c) => {
    const variant = Kills.variantOf(player, boss.name);
    c.heading("Variant", tint(variant.unlockKills === 0 ? "text" : "red", variant.name));
    c.line(variantParts(variant).join(", "), { lines: 2, gap: 2 });
    const more = nextVariant(player, boss);
    c.line(more ? `Unlocks ${more}` : "Every variant unlocked", { color: "muted", lines: 2 });
  });
}

const WINDOW = createKitWindow({
  groupId: GROUP_ID,
  title: (player, { view }) => byKey(view.boss)?.name ?? "Boss mastery",
  desktop: { maxWidth: 640, maxHeight: 640 },
  pools: { view: { card: 70, box: 120, item: 40, text: 90, hit: 0, go: 40, well: 0, model: 0, shade: 0, sprite: 0, over: 0 }, fixed: { item: 0, sprite: 0 } },
  tabs: (player, { view }) => (view.boss ? null : Data.TIERS.map((tier, key) => ({ key, label: `Tier ${tier.numeral}` }))),
  onTab(player, tab, { show }) {
    player.setAttribute(TAB_ATTRIBUTE, tab);
    show({ tab });
  },
  back: (player, { view, show }) => (view.boss ? () => show({ ...view, boss: null }) : null),
  draw(pen, ctx) {
    const boss = byKey(ctx.view.boss);
    if (boss) drawBoss(pen, ctx, boss);
    else drawCards(pen, ctx);
  },
  footHeight: (player, { view }) => (view.boss ? 36 : 0),
  foot(pen, { player, view }) {
    const boss = byKey(view.boss);
    if (!boss) return;
    pen.buttons([
      { words: "Variant", fn: () => clickVariant(player, boss) },
      { words: "Teleport", tone: "primary", fn: () => clickTeleport(player, boss) },
    ]);
  },
});
const open = (player) => WINDOW.open(player, { tab: selectedTab(player) });

function clickTeleport(player, boss) {
  const request = { player, boss: Data.teleportName(boss.name), found: false };
  api.emitCustomEvent("teleports:to-boss", request);
  if (!request.found) player.sendMessage(`There's no teleport to ${boss.name} yet.`);
}

function clickVariant(player, boss) {
  const variant = Kills.cycleVariant(player, boss.name);
  if (Kills.unlockedFor(player, boss.name).length === 1) player.sendMessage(`${boss.name}: Hard unlocks at ${fmt(Data.unlockKillsOf(Data.VARIANTS[1], boss.name))} kills.`);
  else player.sendMessage(`${boss.name}: you'll now fight the ${variant.name} variant.`);
}

function openCommand({ player }) {
  open(player);
  return true;
}

function attach(pluginApi) {
  api = pluginApi;
  WINDOW.attach(pluginApi);
  pluginApi.persistAttribute(TAB_ATTRIBUTE, 0);
  pluginApi.registerCommand("bosses", openCommand, undefined, "Open boss mastery");
  pluginApi.onCustomEvent("boss-mastery:open", openCommand);
  pluginApi.onCustomEvent("boss-mastery:progress", (request) => {
    request.milestones = totals(request.player).milestones;
    request.total = BOSSES.reduce((sum, boss) => sum + Data.milestonesOf(boss.name).length, 0);
  });
}

module.exports = { attach, rows, GROUP_ID, BOSSES };
