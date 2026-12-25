"use strict";
/**
 * The Sun King's hourglass: turned, it goes, and the next real trip away counts as four hours longer.
 *
 * What's saved is only that one is turned (`trade-goods:hourglass`). It's cleared in the same step that
 * pays the trip and marks it paid (Idle.plugin.js loggedIn), so one save holds both or neither: a crash
 * before it pays the same trip once more from the start, never the sand twice. The hours come on top of
 * the 24-hour limit and use supplies like any others; a trip that stopped before reaching them leaves
 * the hourglass turned for the next one.
 */
const Common = require("./Common.TradeGoods");

const DATA = Common.DATA.hourglass;
const TURNED_ATTRIBUTE = "trade-goods:hourglass";
const MINUTE = 60_000;

const turned = (player) => Common.works(player) && player.getAttribute(TURNED_ATTRIBUTE) === true;

/** What it adds to a trip of `away` ms: nothing for a short one. */
const extraFor = (player, away) => (turned(player) && away >= DATA.fromMinutes * MINUTE ? DATA.hours * 60 * MINUTE : 0);
const spend = (player) => player.setAttribute(TURNED_ATTRIBUTE, false);

function turn(event) {
  const { player } = event;
  if (!Common.works(player)) return;
  event.handled = true;
  if (turned(player)) {
    player.sendMessage("An hourglass is already running for your next trip away.");
    return;
  }
  if (player.getInventory().getAmount(DATA.item) < 1) return;
  player.getInventory().delete(DATA.item, 1);
  player.setAttribute(TURNED_ATTRIBUTE, true);
  player.sendMessage(`<col=8fd1ff>You turn the hourglass. Your next trip away of ${DATA.fromMinutes} minutes or more counts as ${DATA.hours} hours longer.</col>`);
}

function attach(api) {
  api.persistAttribute(TURNED_ATTRIBUTE, false);
  api.onItemAction(DATA.name, { Turn: turn });
}

module.exports = { FROM_MS: DATA.fromMinutes * MINUTE, TURNED_ATTRIBUTE, attach, turned, extraFor, spend, turn };
