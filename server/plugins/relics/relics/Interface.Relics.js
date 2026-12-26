/**
 * The Relics window (design kit): ::relics and the hub menu open it. What you have to spend and the
 * way to the next tier on top, then the twelve tiers, then the picked tier's relics with their league
 * icons, what they do and what makes each grow. A relic tapped is the one the button below unlocks
 * (or, for one toned down since you bought it, returns once for its price). Owned relics glow gold;
 * relics of a shut tier are faded.
 */
const Common = require("./Common.Relics");
const Eye = require("./Eye.Relics");
const Growth = require("./Growth.Relics");
const { createKitWindow } = require("../../interface/designKit");
const { celebrate } = require("../../interface/celebrate");

const GROUP_ID = 30091;
/** From the league's own relic window: a tier open or shut, and the gold behind an owned relic. */
const SPRITE = { tierOpen: 5335, tierShut: 5362, glow: 6301 };
const ROW = { height: 108, icon: 64 };
const secondSelf = () => require("./SecondSelf.Relics");

function savedTier(player) {
  const tier = Math.floor(Number(player.getAttribute(Common.TIER_ATTRIBUTE)) || 0);
  if (tier >= 1 && tier <= Common.LAST_TIER) return tier;
  // The highest open tier with something still to buy, else the highest open.
  const open = Common.openTiers(player);
  const owned = Common.owned(player);
  return open.reverse().find((t) => Common.tierRow(t).relics.some((relic) => !owned.has(relic.name))) ?? open[0] ?? 1;
}

/** The top of the window: { header, right, sub, part (of the way to the next tier) }. */
function headerLines(player) {
  const earned = Common.earned(player);
  const owned = `${Common.owned(player).size} / ${Common.RELICS.length} owned`;
  const next = Common.nextTier(player);
  const from = next ? Common.tierRow(next.tier - 1)?.opens ?? 0 : 0;
  return {
    header: `${Common.fmt(Common.unspent(player))} points to spend`,
    right: Common.legend(player) ? `${Common.DATA.legendTitle}, ${owned}` : owned,
    sub: !next ? "Every tier is open" : earned < next.row.opens ? `Tier ${next.tier} at ${Common.fmt(next.row.opens)} earned: ${Common.fmt(next.row.opens - earned)} more` : next.why,
    part: next && earned < next.row.opens ? (earned - from) / Math.max(1, next.row.opens - from) : 1,
  };
}

function drawHeader(pen, player) {
  const { header, right, sub, part } = headerLines(player);
  const credit = Common.talentCredit(player);
  pen.card({ pad: 9 }, (c) => {
    c.line(header, { font: "bold", color: "yellow", right, gap: 6 });
    c.progress(part, { words: sub, tone: "gold", height: 18, gap: 0 });
    if (credit > 0) c.space(5).line(`${Common.fmt(credit)} of them came from your old talents.`, { font: "small", color: "muted" });
  });
}

function drawTiers(pen, ctx) {
  const { player, view, wide } = ctx;
  const points = Common.earned(player);
  const owned = Common.owned(player);
  pen.grid(Common.TIERS, { columns: wide ? 12 : 6, height: 40, gap: 4 }, (cell, row) => {
    const open = Common.tierOpen(player, row.tier, points);
    const have = row.relics.filter((relic) => owned.has(relic.name)).length;
    cell.panel(0, 0, cell.width, cell.height, row.tier === view.tier ? "on" : have === row.relics.length ? "done" : open ? "card" : "off");
    const left = Math.floor((cell.width - 42) / 2);
    cell.sprite(open ? SPRITE.tierOpen : SPRITE.tierShut, left, 5, 18, 18);
    cell.text(String(row.tier), left + 22, 5, 20, 18, { font: "bold", color: row.tier === view.tier ? "yellow" : open ? "orange" : "muted" });
    cell.text(`${have}/${row.relics.length}`, 0, 24, cell.width, 13, { font: "small", align: "centre", color: have === row.relics.length ? "lime" : "muted" });
    cell.hit(0, 0, cell.width, cell.height, () => {
      player.setAttribute(Common.TIER_ATTRIBUTE, row.tier);
      ctx.show({ tier: row.tier, relic: null });
    }, { go: true });
  });
}

function drawRelic(pen, ctx, relic) {
  const { player, view } = ctx;
  const mine = Common.owned(player).has(relic.name);
  const open = Common.tierOpen(player, relic.tier);
  const picked = view.relic === relic.name;
  pen.card({ height: ROW.height, pad: 8, look: picked ? "on" : mine ? "done" : open ? "card" : "off", fn: () => { view.relic = relic.name; } }, (c) => {
    const y = Math.floor((c.height - ROW.icon) / 2);
    if (mine) c.sprite(SPRITE.glow, -3, y - 5, ROW.icon + 10, ROW.icon + 10);
    c.sprite(relic.sprite, 2, y, ROW.icon, ROW.icon, { faint: !open && !mine });
    const words = c.at(ROW.icon + 16, 2);
    const status = mine ? "Owned" : `${Common.fmt(relic.price)} points`;
    words.line(relic.name, { font: "bold", color: open || mine ? "orange" : "muted", right: status, rightColor: mine ? "lime" : open && Common.unspent(player) >= relic.price ? "yellow" : "muted", gap: 5 });
    const running = !mine ? null : relic.name === secondSelf().NAME ? secondSelf().statusText(player)
      : relic.name === Eye.NAME && Eye.runningText(player) ? `Now: ${Eye.runningText(player)}.` : null;
    words.line(`${Growth.textOf(player, relic)}.${running ? ` ${running}` : ""}`, { color: open || mine ? "text" : "muted", lines: 3, gap: 4 });
    const next = relic.name === "Trophy Hunter" ? `You have ${Growth.progress(player, { kind: "gold" })} gold medals` : Growth.nextText(player, relic.name);
    if (next) words.line(next, { font: "small", color: next === "Fully grown" ? "lime" : mine ? "yellow" : "muted", lines: 2 });
  });
}

const WINDOW = createKitWindow({
  groupId: GROUP_ID,
  title: "Relics",
  desktop: { maxWidth: 640, maxHeight: 640 },
  pools: { view: { card: 40, box: 8, sprite: 24, text: 50, hit: 8, go: 12, item: 0, well: 0, model: 0, shade: 0, over: 0 }, fixed: { item: 0, sprite: 0 } },
  onOpen(player, view) {
    view.tier = savedTier(player);
    view.relic = null;
  },
  draw(pen, ctx) {
    const { player, view } = ctx;
    drawHeader(pen, player);
    drawTiers(pen, ctx);
    const row = Common.tierRow(view.tier);
    const shut = Common.tierRefusal(player, row.tier);
    pen.heading(`Tier ${row.tier}: ${row.name}`, shut ? null : `${Common.fmt(row.price)} points each`);
    if (shut) pen.line(shut, { color: "red", lines: 2, gap: 5 });
    for (const relic of Common.RELICS.filter(({ tier }) => tier === row.tier)) drawRelic(pen, ctx, relic);
  },
  footHeight: 38,
  foot(pen, { player, view }) {
    const { relic } = view;
    if (!relic) {
      pen.button("Tap a relic to unlock it", 0, 0, pen.width, 38, null);
      return;
    }
    const mine = Common.owned(player).has(relic);
    if (mine && relic === secondSelf().NAME) pen.button("Choose activity", 0, 0, pen.width, 38, () => secondSelf().choose(player), { tone: "primary" });
    else if (Common.canReturn(player, relic)) pen.button(`Return ${relic} for ${Common.fmt(Common.BY_NAME.get(relic).price)} points`, 0, 0, pen.width, 38, () => giveBack(player, relic), { tone: "danger" });
    else if (mine) pen.button("Owned", 0, 0, pen.width, 38, null);
    else pen.button(`Unlock ${relic} for ${Common.fmt(Common.BY_NAME.get(relic).price)} points`, 0, 0, pen.width, 38, () => unlock(player, relic), { tone: "primary", dim: Boolean(Common.buyRefusal(player, relic)) });
  },
});

/** Buys the relic, or says why not. */
function unlock(player, name) {
  const why = Common.buy(player, name);
  if (why) {
    player.sendMessage(why);
    return;
  }
  player.sendMessage(`<col=a35400>Relic unlocked: ${name}. ${Growth.textOf(player, Common.BY_NAME.get(name))}.</col>`);
  celebrate(Common.api, player, { title: "Relic unlocked!", text: name });
}

/** Hands back a relic toned down since it was bought. */
function giveBack(player, name) {
  const points = Common.giveBack(player, name);
  if (points > 0) player.sendMessage(`<col=8a6400>${name} returned: ${Common.fmt(points)} relic points are back to spend.</col>`);
}

function open({ player }) {
  if (Common.isRealPlayer(player)) WINDOW.open(player);
  return true;
}

/** After a purchase elsewhere (a test, a refund) the open window redraws. */
function changed({ player }) {
  if (player) WINDOW.redraw(player);
}

function attach(api) {
  WINDOW.attach(api);
  api.persistAttribute(Common.TIER_ATTRIBUTE, 0);
  api.registerCommand("relics", open, undefined, "Open your relics");
  api.onCustomEvent("relics:open", open);
  api.onCustomEvent("relics:unlocked", changed);
  api.onCustomEvent("tasks:points-changed", changed);
  api.onCustomEvent("relics:redraw", changed);
  api.onCustomEvent("relics:grew", changed);
}

module.exports = { attach, open, WINDOW, headerLines };
