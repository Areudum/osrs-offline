/**
 * The Relics window (Layout.Relics.js): ::relics and the hub menu open it. The server draws it:
 * a tier clicked in the list shows its relics, a relic clicked shows its details, and Unlock buys
 * the relic shown. Owned relics glow gold; relics of a shut tier are shaded.
 */
const Common = require("./Common.Relics");
const Layout = require("./Layout.Relics");
const { fit, fitLines, width } = require("../../interface/textFit");
const { MODAL_HEIGHT_ATTRIBUTE } = require("../../interface/progressWindow");
const { celebrate } = require("../../interface/celebrate");

const { C, COLOR, uid } = Layout;
const INDEX = new Map(Common.RELICS.map((relic, index) => [relic.name, index]));
/** if_setcolour takes 15-bit RGB. */
const rgb15 = (rgb) => (((rgb >> 19) & 31) << 10) | (((rgb >> 11) & 31) << 5) | ((rgb >> 3) & 31);

/** Per open window: the tier shown, the relic selected (name or null) and what is drawn. */
const views = new WeakMap();
/** Lines of description the details panel holds: 4 in the normal window, more as a phone makes it taller. */
const detailLines = (player) => 4 + Math.max(0, Math.floor(((Number(player.getAttribute?.(MODAL_HEIGHT_ATTRIBUTE)) || Layout.HEIGHT) - Layout.HEIGHT) / 16));
const isOpen = (player) => player.getInterfaceId?.() === Layout.GROUP_ID && views.has(player);

function savedTier(player) {
  const tier = Math.floor(Number(player.getAttribute(Common.TIER_ATTRIBUTE)) || 0);
  if (tier >= 1 && tier <= Common.LAST_TIER) return tier;
  // The highest open tier with something still to buy, else the highest open.
  const open = Common.openTiers(player);
  const owned = Common.owned(player);
  return open.reverse().find((t) => Common.tierRow(t).relics.some((relic) => !owned.has(relic.name))) ?? open[0] ?? 1;
}

function headerLines(player) {
  const earned = Common.earned(player);
  const owned = Common.owned(player).size;
  const next = Common.nextTier(player);
  let sub;
  if (!next) sub = "Every tier is open.";
  else if (earned < next.row.opens) sub = `Tier ${next.tier} opens at ${Common.fmt(next.row.opens)} (${Common.fmt(next.row.opens - earned)} more).`;
  else sub = next.why;
  const credit = Common.talentCredit(player);
  const owned_ = `Owned ${owned} / ${Common.RELICS.length}`;
  const right = Common.legend(player) ? `${Common.DATA.legendTitle}  -  ${owned_}` : owned_;
  const rightWidth = Math.min(200, width(right, 495) + 4);
  const spend = `To spend: ${Common.fmt(Common.unspent(player))}`;
  const full = `${spend}   Earned: ${Common.fmt(earned)}`;
  const room = Layout.HEADER_WIDTH - rightWidth - 8;
  return {
    header: width(full, 495) <= room ? full : fit(spend, room, 495),
    right: fit(right, 200, 495),
    sub: fitLines(credit > 0 ? `${sub}  Includes ${Common.fmt(credit)} from your old talents.` : sub, Layout.HEADER_WIDTH, 1),
  };
}

function drawHeader(player) {
  const lines = headerLines(player);
  player.getPacketSender()
    .sendString(lines.header, uid(C.HEADER))
    .sendString(lines.right, uid(C.HEADER_RIGHT))
    .sendString(lines.sub, uid(C.SUBHEADER));
}

function drawTiers(player, view) {
  const sender = player.getPacketSender();
  const points = Common.earned(player);
  const owned = Common.owned(player);
  for (const row of Common.TIERS) {
    const index = row.tier - 1;
    const open = Common.tierOpen(player, row.tier, points);
    const have = row.relics.filter((relic) => owned.has(relic.name)).length;
    const selected = row.tier === view.tier;
    sender.sendInterfaceColour(uid(C.TIER_BG_START + index), rgb15(selected ? COLOR.rowSelected : open ? COLOR.rowOpen : COLOR.row));
    sender.sendInterfaceDisplayState(uid(C.TIER_OPEN_START + index), !open);
    sender.sendInterfaceDisplayState(uid(C.TIER_SHUT_START + index), open);
    const colour = selected ? "ffd27a" : open ? "ff981f" : "9a8f7c";
    sender.sendString(`<col=${colour}>${row.tier}  ${row.name}</col>`, uid(C.TIER_TEXT_START + index));
    sender.sendString(have === row.relics.length ? `<col=46c846>${have}/${have}</col>` : `${have}/${row.relics.length}`, uid(C.TIER_COUNT_START + index));
  }
}

function setShown(sender, index, shown) {
  for (const start of [C.RELIC_ICON_START, C.RELIC_NAME_START, C.RELIC_HIT_START]) sender.sendInterfaceDisplayState(uid(start + index), !shown);
}

function drawRelics(player, view) {
  const sender = player.getPacketSender();
  const row = Common.tierRow(view.tier);
  const open = Common.tierOpen(player, view.tier);
  const owned = Common.owned(player);
  if (view.drawnTier !== undefined && view.drawnTier !== view.tier) {
    for (const relic of Common.tierRow(view.drawnTier).relics) {
      const index = INDEX.get(relic.name);
      setShown(sender, index, false);
      sender.sendInterfaceDisplayState(uid(C.RELIC_GLOW_START + index), true);
      sender.sendInterfaceDisplayState(uid(C.RELIC_SHADE_START + index), true);
    }
  }
  view.drawnTier = view.tier;
  for (const relic of row.relics) {
    const index = INDEX.get(relic.name);
    const mine = owned.has(relic.name);
    setShown(sender, index, true);
    // A shut tier shows each relic's faded icon instead of the bright one.
    sender.sendInterfaceDisplayState(uid(C.RELIC_ICON_START + index), !open);
    sender.sendInterfaceDisplayState(uid(C.RELIC_GLOW_START + index), !mine);
    sender.sendInterfaceDisplayState(uid(C.RELIC_SHADE_START + index), open);
    const colour = mine ? "ffd27a" : open ? "ff981f" : "9a8f7c";
    sender.sendString(`<col=${colour}>${fitLines(relic.name, Layout.SLOT_WIDTH - Layout.NAME.inset * 2 - 2, 2)}</col>`, uid(C.RELIC_NAME_START + index));
  }
  for (let slot = 0; slot < Layout.SLOTS; slot++) {
    const relic = row.relics[slot];
    const selected = relic && relic.name === view.relic;
    if (selected) sender.sendInterfacePosition(uid(C.SLOT_SELECT_START + slot), Layout.slotX(slot, row.relics.length) + 1, Layout.SELECT.y);
    sender.sendInterfaceDisplayState(uid(C.SLOT_SELECT_START + slot), !selected);
  }
  sender.sendString(`Tier ${row.tier}  -  ${row.name}`, uid(C.TIER_TITLE));
  const why = Common.tierRefusal(player, row.tier);
  sender.sendString(why ?? `Open  -  ${Common.fmt(row.price)} points a relic`, uid(C.TIER_STATE));
}

/** The details panel: the selected relic, or the tier's summary. */
function drawDetails(player, view) {
  const sender = player.getPacketSender();
  const relic = view.relic ? Common.BY_NAME.get(view.relic) : null;
  const unlock = (caption, enabled) => {
    sender.sendString(caption, uid(C.UNLOCK_LABEL));
    sender.sendInterfaceColour(uid(C.UNLOCK_BUTTON), rgb15(enabled ? COLOR.button : COLOR.buttonOff));
  };
  const SecondSelf = require("./SecondSelf.Relics");
  const choose = relic?.name === SecondSelf.NAME && Common.owned(player).has(relic.name);
  for (const part of [C.CHOOSE_BORDER, C.CHOOSE_BUTTON, C.CHOOSE_LABEL]) sender.sendInterfaceDisplayState(uid(part), !choose);
  if (!relic) {
    const row = Common.tierRow(view.tier);
    sender.sendString(row.name, uid(C.DETAIL_NAME))
      .sendString(`${Common.fmt(row.price)} points`, uid(C.DETAIL_PRICE))
      .sendString(Common.tierRefusal(player, row.tier) ? "Locked" : "Open: buy any relic here", uid(C.DETAIL_STATUS))
      .sendString(fitLines("Tap a relic to see what it does. Buy relics one at a time, in any order; you can own every relic in a tier.", Layout.SLOT_WIDTH * 4 - 12, detailLines(player), 495), uid(C.DETAIL_TEXT));
    unlock("Unlock", false);
    return;
  }
  const mine = Common.owned(player).has(relic.name);
  const why = mine ? null : Common.buyRefusal(player, relic.name);
  let status;
  if (mine) status = relic.name === SecondSelf.NAME ? `<col=46c846>Owned.</col> ${SecondSelf.statusText(player)}` : "<col=46c846>Owned: it glows gold.</col>";
  else if (why) status = `<col=ff7f7f>${why}</col>`;
  else status = `You can unlock it: ${Common.fmt(Common.unspent(player))} points to spend.`;
  const tag = relic.legendary ? "Legendary  -  " : relic.new ? "New  -  " : "";
  sender.sendString(relic.name, uid(C.DETAIL_NAME))
    .sendString(`${Common.fmt(relic.price)} points`, uid(C.DETAIL_PRICE))
    .sendString(fitLines(status, Layout.SLOT_WIDTH * 4 - 12, 1), uid(C.DETAIL_STATUS))
    .sendString(fitLines(`${tag}${relic.text}.`, Layout.SLOT_WIDTH * 4 - 12, detailLines(player), 495), uid(C.DETAIL_TEXT));
  unlock(mine ? "Owned" : "Unlock", !mine && !why);
}

function draw(player) {
  const view = views.get(player);
  if (!view) return;
  drawHeader(player);
  drawTiers(player, view);
  drawRelics(player, view);
  drawDetails(player, view);
}

function open({ player }) {
  if (!Common.isRealPlayer(player)) return true;
  player.setInterfaceId(Layout.GROUP_ID);
  player.getPacketSender().sendSubInterface(Layout.MAIN_MODAL_UID, Layout.GROUP_ID, 0, {
    postScripts: [{ scriptId: 227, args: [uid(C.FRAME), "Relics"] }],
  });
  views.set(player, { tier: savedTier(player), relic: null, drawnTier: undefined });
  draw(player);
  return true;
}

function clickTier({ player, buttonId }) {
  if (!isOpen(player)) return false;
  const tier = (buttonId & 0xffff) - C.TIER_HIT_START + 1;
  const view = views.get(player);
  if (!Common.tierRow(tier)) return true;
  view.tier = tier;
  view.relic = null;
  player.setAttribute(Common.TIER_ATTRIBUTE, tier);
  draw(player);
  return true;
}

function clickRelic({ player, buttonId }) {
  if (!isOpen(player)) return false;
  const relic = Common.RELICS[(buttonId & 0xffff) - C.RELIC_HIT_START];
  const view = views.get(player);
  if (!relic || relic.tier !== view.tier) return true;
  view.relic = relic.name;
  draw(player);
  return true;
}

/** "Unlock": buys the relic shown. */
function clickUnlock({ player }) {
  if (!isOpen(player)) return false;
  const view = views.get(player);
  if (!view.relic) {
    player.sendMessage("Tap a relic first.");
    return true;
  }
  const name = view.relic;
  const why = Common.buy(player, name);
  if (why) {
    if (!Common.owned(player).has(name)) player.sendMessage(why);
    draw(player);
    return true;
  }
  const relic = Common.BY_NAME.get(name);
  player.sendMessage(`<col=a35400>Relic unlocked: ${name}. ${relic.text}.</col>`);
  celebrate(Common.api, player, { title: "Relic unlocked!", text: name });
  draw(player);
  return true;
}

function clickChoose({ player }) {
  if (!isOpen(player)) return false;
  require("./SecondSelf.Relics").choose(player);
  return true;
}

function logout({ player }) {
  views.delete(player);
}

/** After a purchase elsewhere (a test, a refund) the open window redraws. */
function changed({ player }) {
  if (player && isOpen(player)) draw(player);
}

function attach(api) {
  api.registerCustomInterface(Layout.build());
  api.persistAttribute(Common.TIER_ATTRIBUTE, 0);
  api.registerCommand("relics", open, undefined, "Open your relics");
  api.onCustomEvent("relics:open", open);
  api.onInterfaceActionButton(Common.TIERS.map((row) => uid(C.TIER_HIT_START + row.tier - 1)), clickTier);
  api.onInterfaceActionButton(Common.RELICS.map((_, index) => uid(C.RELIC_HIT_START + index)), clickRelic);
  api.onInterfaceActionButton([uid(C.UNLOCK_BUTTON)], clickUnlock);
  api.onInterfaceActionButton([uid(C.CHOOSE_BUTTON)], clickChoose);
  api.onCustomEvent("relics:unlocked", changed);
  api.onCustomEvent("tasks:points-changed", changed);
  api.onCustomEvent("relics:redraw", changed);
  api.onPlayerLogout(logout);
}

module.exports = { attach, open, draw, headerLines, clickTier, clickRelic, clickUnlock, views };
