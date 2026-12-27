"use strict";
/**
 * The Boss log's Echo tab (BossLog.BossMastery.js draws it into its own window): a card for each Echo,
 * and a page with what it still asks for, how it fights, idling and what it drops. `parts` are the
 * Boss log's own pieces (medals, the hourly table, a drop), so both kinds of boss look the same.
 */
const Gate = require("./Gate.EchoGate");
const Gear = require("./Gear.EchoGate");
const Away = require("./Away.EchoGate");
const Actors = require("../../modes/echobosses/Actors.EchoBosses");
const Styles = require("../../bossmastery/mastery/Styles.BossMastery");
const Loot = require("../../modes/echobosses/Loot.EchoBosses");

const COUNT_BAR = 18;
const CARD = { height: 138, minHeight: 112, foot: 48, gap: 6 };
const COLUMNS = 3;

/** The boss's ordinary body (Hespori has no Boss log page to take one from). */
const modelOf = (boss) => Actors.combatOf(boss.key, boss.roles[0])?.normalId ?? -1;
const picked = (view) => Gate.byKey(view.echo);
const shortOf = (boss) => boss.name.replace(/ \(Echo\)$/, "").replace("Thermonuclear Smoke Devil", "Smoke Devil");
const openCount = (player) => Gate.BOSSES.filter((boss) => Gate.isOpen(player, boss)).length;
const title = (view) => (picked(view) ? `Echo: ${shortOf(picked(view))}` : null);
const orbWords = (orbs) => `${Gate.fmt(orbs)} orb${orbs === 1 ? "" : "s"}`;

function drawCards(pen, ctx, parts) {
  const { player, view } = ctx;
  const open = openCount(player);
  const rank = Gate.rankOf(player);
  pen.bar(0, 0, pen.width, COUNT_BAR, open / Gate.BOSSES.length, {
    words: rank < Gate.DATA.rank ? `Opens at sacrifice rank ${Gate.DATA.rank} (you: ${rank})` : `${open} of ${Gate.BOSSES.length} Echoes open`,
  });
  pen.space(COUNT_BAR + CARD.gap);
  const rows = Math.ceil(Gate.BOSSES.length / COLUMNS);
  const height = Math.max(CARD.minHeight, Math.min(CARD.height + 20, Math.floor((ctx.room - COUNT_BAR - CARD.gap * rows) / rows)));
  pen.grid(Gate.BOSSES, { columns: COLUMNS, height, gap: CARD.gap }, (cell, boss) => {
    const locked = !Gate.isOpen(player, boss);
    const orbs = Gate.orbsOf(player, boss);
    const kills = Gate.killsOf(player, boss);
    cell.panel(0, 0, cell.width, height, kills > 0 ? "done" : "card");
    cell.npc(modelOf(boss), 4, 4, cell.width - 8, height - CARD.foot, { locked });
    Styles.drawSymbols(cell, boss.name, cell.width - 5, height - CARD.foot + 1);
    if (orbs > 0) cell.badge(orbWords(orbs), 6, 6);
    cell.text(shortOf(boss), 3, height - CARD.foot + 4, cell.width - 6, 28, { font: "small", color: "orange", align: "centre", lines: 2 });
    cell.text(kills > 0 ? `${Gate.fmt(kills)} kc` : locked ? "Locked" : "Not beaten yet", 3, height - 17, cell.width - 6, 14, { font: "small", align: "centre", color: kills > 0 ? "text" : "muted" });
    cell.hit(0, 0, cell.width, height, () => { view.echo = boss.key; }, { go: true });
  });
  return pen.y - CARD.gap;
}

function drawHero(pen, player, boss, parts) {
  const well = pen.width >= 600 ? 200 : 150;
  const needs = Gate.needsOf(player, boss);
  const open = needs.every((need) => need.done);
  const orbs = Gate.orbsOf(player, boss);
  const kills = Gate.killsOf(player, boss);
  pen.card({ pad: 8 }, (card) => {
    const c = card.at(well + 12, 0);
    c.line(kills ? `Beaten ${Gate.fmt(kills)} time${kills === 1 ? "" : "s"}` : open ? "Open: not beaten yet" : "Locked", { font: "bold", color: kills || open ? "lime" : "red", gap: 2 });
    if (!open) for (const need of needs) c.line(need.done ? need.words : `${need.words} (${need.now})`, { color: need.done ? "lime" : "text", lines: 3, gap: 2 });
    c.line(`Echo orbs: ${Gate.fmt(orbs)}`, { color: orbs > 0 ? "yellow" : "muted" });
    c.line(boss.orb.rate === 1 ? "Every normal kill drops one." : `About 1 in ${boss.orb.rate} normal kills, away too.`, { color: "muted", lines: 3, gap: 4 });
    if (open) parts.drawMedals(c, player, boss.name);
    const height = Math.max(140, c.y);
    card.npc(modelOf(boss), 0, 0, well, height, { locked: !open });
    return height;
  });
}

function drawIdling(pen, player, boss, parts) {
  if (Gate.killsOf(player, boss) < 1) {
    pen.card({ look: "off" }, (c) => { c.heading("Idling"); c.line("Beat it yourself once, without your companion. After that you can idle it: one orb a kill.", { color: "muted", lines: 3 }); });
    return;
  }
  const plan = parts.planOf(player, boss.name, {}, Away.runNpcOf(boss));
  pen.card({ look: plan?.canIdle ? "card" : "off" }, (c) => {
    const speed = plan?.fight?.speed;
    c.heading("Idling", speed ? `${speed.percent}% speed` : null, { rightColor: (speed?.percent ?? 100) >= 100 ? "lime" : "muted" });
    if (!plan?.canIdle) {
      c.line(plan?.reason ?? "It can't be idled right now.", { color: "red", lines: 4 });
      if (boss.roles.length > 1) c.line("Carry a weapon switch in your inventory for each style it needs.", { color: "muted", lines: 2 });
      return;
    }
    parts.drawHour(c, player, { name: boss.name }, { plan, beside: parts.besideOf(player, boss.name, plan, Away.runNpcOf(boss)) });
    if (plan.lastsKills < 1) c.line(`Not enough ${plan.runsOut} for one kill yet.`, { color: "red", lines: 2 });
    else if (plan.runsOut) c.line(`${plan.runsOut[0].toUpperCase()}${plan.runsOut.slice(1)} run out first, after ${Gate.fmt(Math.floor(plan.lastsKills))} kill${Math.floor(plan.lastsKills) === 1 ? "" : "s"}.`, { color: "muted", lines: 2 });
  });
}

function drawBoss(pen, ctx, parts) {
  const { player, view } = ctx;
  const boss = picked(view);
  drawHero(pen, player, boss, parts);
  Styles.drawBring(pen, boss.name);
  pen.card({}, (c) => {
    c.heading("The fight");
    c.line(boss.warn, { lines: 4 });
    c.line(boss.key === "corrupted-hunllef" ? "The orb is only used when you win." : "Fight takes you straight in, so bring your food and potions. The orb is only used when you win.", { color: "muted", lines: 3 });
  });
  drawIdling(pen, player, boss, parts);
  pen.card({}, (c) => {
    c.heading("Drops");
    const drops = [...Loot.uniquesOf(boss.key).map((entry) => ({ itemId: entry.item_id, rate: 1 / entry.out_of })), { itemId: Gate.DATA.shard.id, shards: boss.shards }];
    c.grid(drops, { minWidth: 190, maxColumns: 3, height: 40, gap: 4 }, (cell, drop) => {
      if (!drop.shards) { parts.drawDrop(cell, player, drop, true); return; }
      cell.panel(0, 0, cell.width, cell.height, "card");
      cell.item(drop.itemId, 4, 4);
      cell.text(Gate.DATA.shard.name, 46, 4, cell.width - 51, 15, { cut: true });
      cell.text(`${drop.shards} every kill`, 46, 20, cell.width - 51, 13, { font: "small", color: "muted" });
    });
    for (const { itemId } of drops) {
      const gear = Gear.gearOf(itemId);
      if (!gear) continue;
      c.line(gear.does, { lines: 4 });
      const worth = gear.price >= 1e9 ? `${gear.price / 1e9}B` : `${gear.price / 1e6}M`;
      c.line(`Worth ${worth} on the Grand Exchange. ${Gear.received(player, itemId) ? "You can buy more there." : "You can't buy it until it drops for you once."}`, { color: "muted", lines: 3, gap: 4 });
    }
    c.line(`Also its normal loot, with rare drops ${Gate.DATA.uniqueBoost}x as likely. Shards are for the forge's tier VI.`, { color: "muted", lines: 3 });
  });
}

/** The page's buttons. `normal()` opens the normal boss's page. */
function drawFoot(pen, { player, view }, { close, normal }) {
  const boss = picked(view);
  const go = (action) => () => {
    const reason = action();
    if (reason) player.sendMessage(reason); else close();
  };
  pen.buttons([
    { words: "Normal boss", fn: () => normal(boss.boss), go: true },
    { words: "Idle", fn: go(() => Away.idle(player, boss)), dim: Gate.killsOf(player, boss) < 1 || Gate.orbsOf(player, boss) < 1 },
    { words: "Fight", fn: go(() => Gate.fight(player, boss.key)), tone: "primary", dim: Gate.refusal(player, boss) !== null },
  ]);
}

module.exports = { drawCards, drawBoss, drawFoot, picked, title, openCount, COUNT: Gate.BOSSES.length };
