/**
 * The Armoury (Idle World, custom, design kit; the hub menu's "Armoury", ::armoury, ::gear). Three
 * tabs:
 * - Boss gear: a card a Boss log boss with gear (GearLock.BossMastery.js "gear-locks:summary"), its
 *   items lit once the boss is beaten; a tap opens that boss's items, locked or not, owned or not.
 *   Teleport is the Boss log's own ("boss-log:teleport").
 * - Minigame gear: every item the token stores used to sell: where it drops now, how often, and the
 *   kills made of its monsters, with
 *   - Teleport: the teleport window's destination for it (teleports:open "go <key>");
 *   - Idle: straight to the busiest spawn of its monsters (the Slayer teleporter's landing), then
 *     the autopilot fights them ("autopilot:fight"), as idle mode does after a Slayer task moves on.
 * - Outfits: a card a skilling outfit, its pieces lit as you find them, with the Skilling teleports of
 *   its skill.
 */
const { createKitWindow, skillSprite } = require("../../interface/designKit");
const Common = require("./Common.GearUnlocks");
const Outfits = require("./Outfits.GearUnlocks");

const GROUP_ID = 30188;
const TABS = ["Boss gear", "Minigame gear", "Outfits"];
const TAB = { BOSSES: 0, COMBAT: 1, SKILLING: 2 };
/** The Wilderness level the Idle button still takes you to (the Mage Arena's battle mages). */
const WILDERNESS_LIMIT = 60;

let api;
let core;

// ---------------------------------------------------------------- what it lists

const ask = (name, request) => {
  api.emitCustomEvent(name, request);
  return request;
};
const itemName = (id) => core.ItemDefinition.forId(Number(id))?.getName?.() ?? `item ${id}`;
const plural = (count, word) => `${count} ${word}${count === 1 ? "" : "s"}`;
/** Every Boss log boss with gear: [{ boss, display, items, beaten }], beaten, total. */
const bossSummary = (player) => ask("gear-locks:summary", { player, bosses: [], beaten: 0, total: 0 });


/** [{ boss, name, items: [id], beaten }] */
const bossRows = (player) => bossSummary(player).bosses.map(({ boss, display, items, beaten }) => ({ boss, name: display, items, beaten }));

/** One boss's items: [{ itemId, name, locked (until any boss that unlocks it is beaten), owned }]. */
function itemRows(player, boss) {
  return (ask("gear-locks:boss", { player, boss, items: [] }).items ?? []).map((itemId) => {
    const name = itemName(itemId);
    return { itemId, name, locked: ask("gear-locks:is-locked", { player, itemId, locked: false, boss: null }).locked, owned: Common.owns(player, name) };
  });
}

/** [{ itemId, name, owned, needs (an item to own first, or null), from, chance, kills (null: not counted), teleport, source }] */
function combatRows(player) {
  const tally = Common.kills(player);
  return Common.combatEntries().map((entry) => {
    const source = Common.source(entry.source);
    return {
      itemId: entry.id, name: entry.item, owned: Common.owns(player, entry.item), chance: entry.chance, teleport: entry.teleport, source,
      needs: entry.requires && !Common.owns(player, entry.requires) ? entry.requires : null,
      from: source?.short ?? source?.label ?? "monsters", kills: source?.native ? null : tally[entry.source] ?? 0,
    };
  });
}

/** [{ name, skill, have, total, pieces: [{ itemId, name, owned, next (the one found next) }] }] */
function outfitRows(player) {
  return Common.outfitEntries().map((outfit) => {
    const [have, total] = Outfits.progress(player, outfit);
    const next = Outfits.nextPiece(player, outfit);
    return { name: outfit.name, skill: outfit.skill, have, total, pieces: outfit.pieces.map((piece) => ({ itemId: piece.id, name: piece.name, owned: Common.owns(player, piece.name), next: piece === next })) };
  });
}

// ---------------------------------------------------------------- the tabs

const ICONS = 5;
function drawBoss(cell, ctx, row) {
  const { player } = ctx;
  cell.panel(0, 0, cell.width, cell.height, row.beaten ? "done" : "card");
  cell.hit(0, 0, cell.width, cell.height, () => ctx.show({ ...ctx.view, boss: row.boss, from: ctx.view.page, page: 0 }), { go: true });
  const icons = cell.width - 84 - ICONS * 37;
  cell.text(row.name, 10, 6, icons - 16, 26, { font: "bold", color: "orange", lines: 2 });
  cell.text(row.beaten ? "Unlocked" : "Beat it once", 10, 34, icons - 16, 14, { font: "small", color: row.beaten ? "lime" : "muted" });
  const shown = row.items.length > ICONS ? row.items.slice(0, ICONS - 1) : row.items;
  shown.forEach((itemId, index) => cell.item(itemId, icons + index * 37, 10, { faint: !row.beaten }));
  if (shown.length < row.items.length) cell.text(`+${row.items.length - shown.length}`, icons + (ICONS - 1) * 37, 10, 36, 32, { align: "centre", color: "muted" });
  cell.button("Teleport", cell.width - 78, 9, 70, 34, () => bossTeleport(player, row.boss), { font: "body" });
}

function drawBosses(pen, ctx) {
  const rows = (ctx.rows ??= bossRows(ctx.player));
  const beaten = rows.filter((row) => row.beaten).length;
  pen.progress(beaten / Math.max(1, rows.length), { height: 20, gap: 6, words: `${beaten} of ${rows.length} bosses' gear unlocked` });
  pen.pages(rows, ctx.view, { columns: 1, height: 52, gap: 4, most: 14 }, (cell, row) => drawBoss(cell, ctx, row));
}

function drawItems(pen, ctx, boss) {
  const rows = itemRows(ctx.player, boss);
  const open = rows.filter((row) => !row.locked).length;
  pen.progress(open / Math.max(1, rows.length), { height: 20, gap: 6, words: `${open} of ${rows.length} unlocked` });
  if (open < rows.length) pen.line(`Beat ${displayOf(ctx.player, boss)} once to wear its gear.`, { color: "muted", lines: 2, gap: 4 });
  pen.pages(rows, ctx.view, { minWidth: 220, height: 46, gap: 4, most: 28 }, (cell, row) => {
    cell.panel(0, 0, cell.width, cell.height, row.locked ? "card" : "done");
    cell.item(row.itemId, 7, 7, { faint: row.locked });
    cell.text(row.name, 50, 5, cell.width - 56, 20, { font: "bold", color: row.locked ? "muted" : "orange", cut: true });
    cell.text(row.owned ? "You own it" : "Not owned", 50, 26, cell.width - 56, 14, { font: "small", color: row.owned ? "lime" : "muted" });
  });
}

function drawCombat(pen, ctx) {
  const { player } = ctx;
  const rows = combatRows(player);
  const owned = rows.filter((row) => row.owned).length;
  pen.progress(owned / Math.max(1, rows.length), { height: 20, gap: 6, words: `${owned} of ${rows.length} owned` });
  pen.pages(rows, ctx.view, { columns: 1, height: 58, gap: 4, most: 14 }, (cell, row) => {
    cell.panel(0, 0, cell.width, cell.height, row.owned ? "done" : "card");
    cell.item(row.itemId, 7, 13, { faint: Boolean(row.needs) });
    const wide = cell.width - 58 - (row.source?.spot ? 136 : 78);
    cell.text(row.name, 50, 5, wide, 16, { font: "bold", color: "orange", cut: true });
    cell.text(`1/${Common.fmt(row.chance)} from ${row.from}`, 50, 22, wide, 14, { font: "small" });
    const state = row.owned ? "You own it" : row.needs ? `Own ${/^[aeiou]/i.test(row.needs) ? "an" : "a"} ${row.needs} first` : null;
    cell.text([state, row.kills === null ? null : plural(row.kills, "kill")].filter(Boolean).join(", "), 50, 38, wide, 14, { font: "small", color: row.owned ? "lime" : row.needs ? "red" : "muted" });
    if (row.source?.spot) cell.button("Idle", cell.width - 58, 12, 50, 34, () => idleAt(player, row.source), { tone: "primary", font: "body" });
    if (row.teleport) cell.button("Teleport", cell.width - (row.source?.spot ? 134 : 78), 12, 70, 34, () => teleportTo(player, row.teleport), { font: "body" });
  });
}

function drawOutfits(pen, ctx) {
  const { player } = ctx;
  const rows = outfitRows(player);
  const have = rows.reduce((sum, row) => sum + row.have, 0);
  const total = rows.reduce((sum, row) => sum + row.total, 0);
  pen.progress(have / Math.max(1, total), { height: 20, gap: 6, words: `${have} of ${total} pieces found` });
  pen.line("Pieces turn up while you train, away too: about one every 2 to 3 hours.", { color: "muted", lines: 2, gap: 4 });
  pen.pages(rows, ctx.view, { columns: 1, height: 62, gap: 4, most: 14 }, (cell, row) => {
    cell.panel(0, 0, cell.width, cell.height, row.have >= row.total ? "done" : "card");
    cell.sprite(skillSprite(row.skill), 9, 7, 25, 25);
    const icons = cell.width - 84 - 5 * 37;
    cell.text(row.name, 42, 5, icons - 46, 28, { font: "bold", color: "orange", lines: 2 });
    cell.bar(9, 40, icons - 18, 14, row.have / Math.max(1, row.total), { words: `${row.have} / ${row.total}` });
    row.pieces.slice(0, 5).forEach((piece, index) => cell.item(piece.itemId, icons + index * 37, 15, { faint: !piece.owned }));
    cell.button("Teleport", cell.width - 78, 14, 70, 34, () => skillTeleports(player, row.skill), { font: "body" });
  });
}

const displayOf = (player, boss) => ask("gear-locks:boss", { player, boss }).display ?? boss;

const WINDOW = createKitWindow({
  groupId: GROUP_ID,
  title: (player, { view }) => (view.boss ? displayOf(player, view.boss) : "Armoury"),
  desktop: { maxWidth: 640, maxHeight: 640 },
  pools: { view: { card: 60, box: 60, sprite: 14, item: 74, text: 100, hit: 32, go: 16, well: 0, model: 0, shade: 0, over: 0 }, fixed: { item: 0 } },
  tabs: (player, { view }) => (view.boss ? null : TABS.map((label, key) => ({ key, label }))),
  back: (player, { view, show }) => (view.boss ? () => show({ tab: TAB.BOSSES, page: view.from }) : null),
  draw(pen, ctx) {
    const { view } = ctx;
    if (view.boss) drawItems(pen, ctx, view.boss);
    else if (view.tab === TAB.COMBAT) drawCombat(pen, ctx);
    else if (view.tab === TAB.SKILLING) drawOutfits(pen, ctx);
    else drawBosses(pen, ctx);
  },
  footHeight: (player, { view }) => (view.boss || (view.pages ?? 1) > 1 || !view.tab ? 38 : 0),
  foot(pen, { player, view }) {
    const used = pen.pager(view.page ?? 0, view.pages ?? 1, (page) => { view.page = page; });
    const wide = pen.width - (used ? used + 8 : 0);
    if (view.boss) pen.button("Teleport", 0, 0, wide, 38, () => bossTeleport(player, view.boss), { tone: "primary" });
    else if (!view.tab) pen.text("Beat a boss once to wear its gear.", 0, 0, wide, 38, { color: "muted", lines: 2 });
  },
});

function open({ player, tab = null }) {
  if (player) WINDOW.open(player, { ...WINDOW.stateOf(player).view, ...(Number.isInteger(tab) ? { tab, page: 0, boss: null } : {}) });
}

// ---------------------------------------------------------------- buttons

const close = (player) => WINDOW.close(player);

/** The teleport window's own teleport to that destination. */
function teleportTo(player, key) {
  close(player);
  api.emitCustomEvent("teleports:open", { player, parts: ["teleports", "go", key] });
}

/** The Boss log's teleport to that boss (a readied trial is dropped). */
function bossTeleport(player, boss) {
  close(player);
  ask("boss-log:teleport", { player, boss, found: false });
}

/** The teleport window's Skilling tab, that skill's spots. */
function skillTeleports(player, skill) {
  close(player);
  api.emitCustomEvent("teleports:open", { player, tab: "skilling", skill });
}

/** Lands by the busiest spawn of the source's monsters, then the autopilot fights them. */
function idleAt(player, from) {
  const { spot } = from;
  const Teleporter = require("../../slayerteleporter/SlayerTeleporter.plugin")._test;
  const destination = Teleporter.landingTile(new core.Location(spot.x, spot.y, spot.z));
  close(player);
  if (!core.TeleportHandler.checkReqs(player, destination, WILDERNESS_LIMIT)) return;
  const fight = () => {
    api.emitCustomEvent("autopilot:fight", { player, npcId: spot.npcId });
    player.sendMessage(`<col=2f8f2f>Armoury: fighting ${from.short ?? from.label}.</col>`);
  };
  core.TeleportHandler.confirm(player, destination, () => core.TeleportHandler.teleport(player, destination, core.TeleportType.NORMAL, false, fight), WILDERNESS_LIMIT);
}

function attach(pluginApi) {
  api = pluginApi;
  core = pluginApi.core;
  WINDOW.attach(pluginApi);
}

module.exports = { attach, open, WINDOW, combatRows, outfitRows, bossRows, itemRows, idleAt, teleportTo, GROUP_ID, TABS };
