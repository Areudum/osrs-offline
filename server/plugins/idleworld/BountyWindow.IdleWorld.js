"use strict";

/**
 * The Weekly bounties window (Idle World, custom, design kit; the hub menu's "Weekly bounties",
 * ::bounties). A card per bounty boss with its model, its kills out of five and whether its chest
 * waits; under them the boss picked (or the week, with none picked): what its Bounty chest pays and
 * every unique it can roll with its chance ("1 in 400"), so you see the odds before you open; in the
 * foot Teleport, Trial and the chest button.
 *
 * Chests open at the Bounty chest in the hub (BountyChest.IdleWorld.js), not from here: away from it
 * the chest button is "To chest (2)", a teleport next to it; standing at it, "Open chest (2)".
 * A Grand bounty chest waiting (every bounty done) turns the panel into its choice: tap a boss (a
 * card, or its name in the row) and, if you like, one of its uniques you don't own yet; the chance
 * shows before Open chest rolls it at the chest. Chests open in the roll window's reveal
 * (interface/rollWindow.js).
 */
const { FONT, createKitWindow, fmt, textWidth } = require("../interface/designKit");
const Bounties = require("./Bounties.IdleWorld");
const BountyChest = require("./BountyChest.IdleWorld");

const GROUP_ID = 30171;
const NEED = Bounties.DATA.kills;

let api;
const BossLog = () => require("../bossmastery/mastery/BossLog.BossMastery");
const shortName = (boss) => BossLog().shortName(boss);
const plural = (count, word) => `${fmt(count)} ${word}${count === 1 ? "" : "s"}`;
/** The window's own state: { selected: boss | null, grandBoss, grandItem }. */
const viewOf = (player) => WINDOW.stateOf(player).view;
const ask = (name, request) => {
  api.emitCustomEvent(name, request);
  return request;
};

const grandChest = (chests) => chests.find((chest) => chest.kind === "grand") ?? null;
/** The Grand chest while it's the one to choose for: no Bounty chest waits before it. */
const grandChoice = (chests) => (chests.some((chest) => chest.kind === "bounty") ? null : grandChest(chests));

function pickGrand(view, boss) {
  if (view.grandBoss !== boss) view.grandItem = null;
  view.grandBoss = boss;
  view.selected = null;
}

function pickCard(view, boss, chests) {
  if (grandChoice(chests)?.bosses.includes(boss)) pickGrand(view, boss);
  else view.selected = view.selected === boss ? null : boss;
}

function drawCards(pen, { player, view }, week, chests) {
  const choice = grandChoice(chests);
  pen.grid(week.bosses, { columns: Math.max(3, week.bosses.length), height: 150, gap: 6 }, (cell, { boss, kills }) => {
    const chest = chests.some((each) => each.kind === "bounty" && each.boss === boss);
    const done = kills >= NEED;
    const on = boss === view.selected || (choice && !view.selected && boss === view.grandBoss);
    cell.panel(0, 0, cell.width, cell.height, on ? "on" : done ? "done" : "card");
    cell.npc(BossLog().modelOf(boss), 5, 5, cell.width - 10, 96);
    if (chest) cell.badge("Chest ready", cell.width - 8, 8, { align: "right" });
    const name = shortName(boss);
    // The largest letters a long name fits in, on a narrow card.
    const font = ["bold", "body"].find((face) => textWidth(name, FONT[face].id) <= cell.width - 6) ?? "small";
    cell.text(name, 3, 104, cell.width - 6, 18, { font, color: "orange", align: "centre" });
    cell.bar(8, 126, cell.width - 16, 16, kills / NEED, { words: done && !chest ? "Done" : `${Math.min(kills, NEED)} / ${NEED} kills` });
    cell.hit(0, 0, cell.width, cell.height, () => pickCard(view, boss, chests));
  });
}

/** What a chest pays: its keys, relic points and favour side by side. */
function drawPay(pen, chest) {
  const pay = Bounties.payOf(chest);
  const parts = [
    ...pay.keys.map(([itemId, amount]) => ({ itemId, amount, value: Bounties.itemName(itemId), words: null })),
    { value: `+${fmt(pay.points)}`, words: chest.bonus > 0 ? `points, streak +${Math.round(chest.bonus * 100)}%` : "relic points" },
    { value: `+${fmt(pay.favour)}`, words: "favour" },
  ];
  pen.grid(parts, { columns: parts.length, height: 44, gap: 6 }, (cell, { itemId, amount, value, words }) => {
    cell.panel(0, 0, cell.width, cell.height);
    if (itemId) cell.item(itemId, 6, 6, { amount }).text(value, 46, 0, cell.width - 50, cell.height, { font: "small", lines: 2 });
    else {
      cell.text(value, 4, 5, cell.width - 8, 18, { font: "bold", color: "yellow", align: "centre" });
      cell.text(words, 4, 24, cell.width - 8, 14, { font: "small", color: "muted", align: "centre" });
    }
  });
}

/** Uniques with the chance of each: { aimed (an item id), tap(drop) }. */
function drawUniques(pen, list, { aimed = null, tap }) {
  pen.grid(list.slice(0, 16), { minWidth: 200, height: 46, gap: 5 }, (cell, drop) => {
    cell.panel(0, 0, cell.width, cell.height, drop.itemId === aimed ? "on" : drop.owned ? "done" : "card");
    cell.item(drop.itemId, 6, 7);
    cell.text(Bounties.itemName(drop.itemId), 46, 6, cell.width - 50, 18, { color: "orange", cut: true });
    cell.text(Bounties.oneIn(drop.chance), 46, 25, cell.width - 50, 14, { font: "small", color: "yellow" });
    if (drop.owned) cell.text("Owned", 46, 25, cell.width - 54, 14, { font: "small", color: "lime", align: "right" });
    cell.hit(0, 0, cell.width, cell.height, () => tap(drop));
  });
}

/** One bounty boss: its chest's pay and every unique it can roll, with chances. */
function drawBoss(pen, { player }, entry, week, chests) {
  const waiting = chests.find((chest) => chest.kind === "bounty" && chest.boss === entry.boss);
  const chest = waiting ?? { kind: "bounty", boss: entry.boss, tier: require("../bossmastery/mastery/Data.BossMastery").tierOf(entry.boss)?.index ?? 0, bonus: week.bonus };
  const roll = Bounties.rollOf(player, chest);
  pen.heading(`${shortName(entry.boss)}'s chest`, waiting ? "Ready to open" : entry.kills >= NEED ? "Opened" : `Kill it ${plural(NEED - Math.min(NEED, entry.kills), "more time")}`, { rightColor: waiting || entry.kills >= NEED ? "lime" : "muted" });
  drawPay(pen, chest);
  pen.heading("One unique, if you're lucky", roll.list.length ? `Any: ${Bounties.oneIn(roll.chance)}` : null, { rightColor: "yellow" });
  if (!roll.list.length) pen.empty("It has no uniques.");
  drawUniques(pen, roll.list, { tap: (drop) => player.sendMessage(`${Bounties.itemName(drop.itemId)}: ${Bounties.oneIn(drop.chance)} from a Bounty chest (worth about ${fmt(drop.value)}).`) });
}

/** The Grand chest's choice: its bosses, then the uniques of the one picked that you don't own, to aim at. */
function drawGrand(pen, { player, view }, chest) {
  if (!chest.bosses.includes(view.grandBoss)) { view.grandBoss = null; view.grandItem = null; }
  pen.heading("Grand bounty chest", "Every bounty done!", { rightColor: "lime" });
  drawPay(pen, chest);
  const unowned = view.grandBoss ? Bounties.rollOf(player, chest, { boss: view.grandBoss }).list.filter((drop) => !drop.owned) : [];
  if (view.grandItem && !unowned.some((drop) => drop.itemId === view.grandItem)) view.grandItem = null;
  const roll = view.grandBoss ? Bounties.rollOf(player, chest, { boss: view.grandBoss, itemId: view.grandItem }) : null;
  pen.heading("Pick the boss it rolls for", roll ? `${roll.aimed ? "Aimed" : "Any"}: ${Bounties.oneIn(roll.chance)}` : null, { rightColor: "yellow" });
  pen.grid(chest.bosses, { columns: chest.bosses.length, height: 34, gap: 6 }, (cell, boss) => {
    cell.panel(0, 0, cell.width, cell.height, boss === view.grandBoss ? "on" : "card");
    cell.text(shortName(boss), 4, 0, cell.width - 8, cell.height, { align: "centre", color: "orange" });
    cell.hit(0, 0, cell.width, cell.height, () => pickGrand(view, boss));
  });
  if (!roll) return;
  pen.line(unowned.length ? "Tap one you don't own to aim at it." : "You own all its uniques.", { color: "muted", gap: 6 });
  drawUniques(pen, unowned, { aimed: view.grandItem, tap: (drop) => { view.grandItem = view.grandItem === drop.itemId ? null : drop.itemId; } });
}

/** No boss picked: how it works. */
function drawWeek(pen, week) {
  const parts = [
    [Bounties.DATA.lootKeys[0][0][0], "Bounty chest", `Kill a boss ${NEED} times yourself. It pays a loot key, relic points, favour and a chance at one of its uniques.`],
    [Bounties.DATA.grand.lootKeys[0][0], "Grand bounty chest", `Finish all ${week.bosses.length} in one week. It has a much better chance at a unique, of the boss you pick.`],
    [null, "Weekly streak", "Every full week in a row adds 10% relic points, up to +50%."],
  ];
  for (const [itemId, title, words] of parts) {
    pen.card({ height: 64, pad: 0 }, (c) => {
      if (itemId) c.item(itemId, 12, 16);
      else c.text(`x${week.streak ?? 0}`, 4, 0, 52, 64, { font: "bold", color: "yellow", align: "centre" });
      c.text(title, 60, 8, c.width - 70, 18, { font: "bold", color: "orange" });
      c.text(words, 60, 28, c.width - 70, 30, { font: "small", lines: 2, valign: "top" });
    });
  }
  pen.line("Tap a boss to see its chest.", { color: "muted", align: "centre" });
}

const WINDOW = createKitWindow({
  groupId: GROUP_ID,
  title: "Weekly bounties",
  desktop: { maxWidth: 600, maxHeight: 640 },
  pools: { view: { card: 60, box: 60, sprite: 0, item: 22, text: 90, hit: 28, go: 0, well: 4, model: 4, shade: 0, over: 8 }, fixed: { item: 0 } },
  draw(pen, ctx) {
    const { player, view } = ctx;
    const week = Bounties.refresh(player);
    const chests = Bounties.chests(player);
    const done = week.bosses.filter((entry) => entry.kills >= NEED).length;
    pen.line(`Ends in ${Bounties.timeLeft(week.weekEnd - Date.now())}`, {
      right: week.streak > 0 ? `Streak: ${plural(week.streak, "week")}, +${Math.round(week.bonus * 100)}% points` : `${done} of ${week.bosses.length} done`, rightColor: "yellow", gap: 6,
    });
    drawCards(pen, ctx, week, chests);
    const selected = week.bosses.find((entry) => entry.boss === view.selected);
    const grand = grandChoice(chests);
    if (selected) drawBoss(pen, ctx, selected, week, chests);
    else if (grand) drawGrand(pen, ctx, grand);
    else drawWeek(pen, week);
  },
  footHeight: 38,
  foot(pen, { player, view }) {
    const count = Bounties.chests(player).length;
    const label = BountyChest.isAt(player) ? "Open chest" : "To chest";
    const picked = Boolean(view.selected);
    pen.buttons([
      ...(picked ? [{ words: "Teleport", fn: () => teleport(player, view.selected) }, { words: "Trial", fn: () => ask("boss-trial:start", { player, boss: view.selected }) }] : []),
      { words: count ? `${label} (${count})` : "No chest yet", fn: () => chestButton(player), tone: "primary", dim: !count },
    ]);
  },
});

function open({ player }) {
  if (!player || player.isPlayerBot?.() === true) return true;
  const { selected, grandBoss, grandItem } = viewOf(player);
  WINDOW.open(player, { selected, grandBoss, grandItem });
  return true;
}

function teleport(player, boss) {
  const Data = require("../bossmastery/mastery/Data.BossMastery");
  const request = ask("teleports:to-boss", { player, boss: Data.teleportName(boss), found: false });
  if (!request.found) player.sendMessage(`There's no teleport to ${shortName(boss)} yet.`);
  else WINDOW.close(player);
}

/** A chest's pay in a line, for the roll window. */
const payLine = (pay, bonus) => `${pay.keys.map(([itemId, amount]) => `${amount > 1 ? `${amount} x ` : ""}${Bounties.itemName(itemId)}`).join(", ")}, `
  + `${fmt(pay.points)} relic points${bonus > 0 ? ` (streak +${Math.round(bonus * 100)}%)` : ""}, ${fmt(pay.favour)} favour`;

/**
 * Open chest, at the Bounty chest (its Open, or this window's button there): the picked boss's chest,
 * else the first Bounty chest, else the Grand chest (its boss picked).
 */
function openChest(player) {
  const RollWindow = require("../interface/rollWindow");
  if (RollWindow.isRolling(player)) return;
  const waiting = Bounties.chests(player);
  if (!waiting.length) { player.sendMessage("No chest waits yet: finish a weekly bounty first."); return; }
  const st = viewOf(player);
  const chest = waiting.find((each) => each.kind === "bounty" && each.boss === st.selected)
    ?? waiting.find((each) => each.kind === "bounty")
    ?? waiting.find((each) => each.kind === "grand");
  const choice = chest.kind === "grand" ? { boss: st.grandBoss, itemId: st.grandItem } : null;
  const result = Bounties.open(player, chest.index, choice);
  if (typeof result === "string") {
    player.sendMessage(result);
    if (chest.kind === "grand") { st.selected = null; WINDOW.redraw(player); }
    return;
  }
  if (chest.kind === "grand") { st.grandBoss = null; st.grandItem = null; }
  BountyChest.playOpen(player);
  const name = chest.kind === "grand" ? "Grand bounty chest" : `${shortName(chest.boss)} Bounty chest`;
  player.sendMessage(`You open your ${name}: unique roll ${Bounties.oneIn(result.roll.chance)}${result.roll.aimed ? ` (aimed: ${Bounties.itemName(result.roll.aimed.itemId)})` : ""}.`);
  api.emitCustomEvent("idleworld:bounty-chest-opened", { player, kind: chest.kind });
  reveal(player, result);
}

/** The chest button: Open chest at the Bounty chest, else a teleport to it while one waits. */
function chestButton(player) {
  if (BountyChest.isAt(player)) { openChest(player); return; }
  if (!Bounties.chests(player).length) { player.sendMessage(`No bounty chest is waiting. ${BountyChest.weekLine(player)}`); return; }
  if (!BountyChest.teleport(player)) player.sendMessage("Open your chest at the Bounty chest in the hub.");
}

/** The roll window: a reel through the chest's uniques and keys, stopping on the unique won or the key. */
function reveal(player, result) {
  const RollWindow = require("../interface/rollWindow");
  const Values = require("../economy/Values");
  const { chest, pay, roll, won } = result;
  const key = pay.keys[0];
  const keyItem = { itemId: key[0], amount: key[1], value: Values.valueOf(key[0], key[1]) };
  const uniques = roll.list.map((drop) => ({ itemId: drop.itemId, amount: 1, value: drop.value }));
  const REEL_LENGTH = 48;
  const STOP = 41;
  const reel = Array.from({ length: REEL_LENGTH }, (_, index) => (uniques.length && index % 3 !== 0 ? uniques[index % uniques.length] : keyItem));
  const main = won ? { itemId: won.itemId, amount: 1, value: won.value } : keyItem;
  reel[STOP] = main;
  const title = chest.kind === "grand" ? "Grand bounty chest" : "Bounty chest";
  const boss = shortName(roll.boss);
  const items = won ? [main, ...pay.keys.map(([itemId, amount]) => ({ itemId, amount, value: Values.valueOf(itemId, amount) }))]
    : pay.keys.map(([itemId, amount]) => ({ itemId, amount, value: Values.valueOf(itemId, amount) }));
  RollWindow.roll(player, {
    title,
    intro: `${title}: ${boss}  -  unique roll ${Bounties.oneIn(roll.chance)}${roll.aimed ? ` (aimed: ${Bounties.itemName(roll.aimed.itemId)})` : ""}`,
    reel, stop: STOP,
    result: {
      headline: won ? `<col=ffd27a>Unique! ${Bounties.itemName(won.itemId)}</col>  (${Bounties.oneIn(won.chance)})` : `<col=b8ab94>No unique this time (${Bounties.oneIn(roll.chance)})</col>`,
      items,
      total: `+${fmt(pay.points)} relic points  -  +${fmt(pay.favour)} favour`,
    },
    strip: {
      title: "In the chest",
      lines: [
        payLine(pay, chest.bonus),
        `The unique roll: one of ${boss}'s uniques by its drop weight, then min(${chest.kind === "grand" ? "50%, 15M" : "20%, 3M"} / its value).`,
      ],
    },
    againLabel: "Back to bounties",
    onAgain: (who) => open({ player: who }),
    deliver: result.deliver,
    onReveal: (who) => {
      if (!won) return;
      require("../interface/celebrate").celebrate(api, who, { title: `${title}: unique!`, text: Bounties.itemName(won.itemId), big: true });
    },
  });
}

/** The hub menu panel: "Weekly bounties  -  2 chests waiting". */
function hubStatus(request) {
  if (!request?.player) return;
  const waiting = Bounties.chests(request.player).length;
  const view = Bounties.refresh(request.player);
  const done = view.bosses.filter((entry) => entry.kills >= Bounties.DATA.kills).length;
  request.text = `${done}/${view.bosses.length} done this week, ends in ${Bounties.timeLeft(view.weekEnd - Date.now())}.${waiting ? ` ${waiting} chest${waiting === 1 ? "" : "s"} waiting at the hub!` : ""}`;
  request.note = waiting ? `${waiting} chest${waiting === 1 ? "" : "s"} to open` : `${done} of ${view.bosses.length} done`;
  request.alert = waiting > 0;
}

/** Redraws an open window when a bounty moves. */
function progressed({ player }) {
  if (player && WINDOW.isOpen(player)) WINDOW.redraw(player);
}

function attach(pluginApi) {
  api = pluginApi;
  require("../interface/rollWindow").attach(pluginApi);
  WINDOW.attach(pluginApi);
  pluginApi.registerCommand("bounties", open, undefined, "Open your Weekly bounties (Idle World)");
  pluginApi.onCustomEvent("idleworld:bounties-open", open);
  pluginApi.onCustomEvent("idleworld:bounties-status", hubStatus);
  pluginApi.onCustomEvent("idleworld:bounty-progress", progressed);
}

module.exports = { attach, open, GROUP_ID, WINDOW, openChest };
