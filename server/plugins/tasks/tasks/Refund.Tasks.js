/**
 * The progress shop goes in the Idle World: its unspent progress points are refunded once, at the
 * first login with Tasks, as boss tokens at `refund.tokensPerPoint` normal-world tokens a point
 * (an achievement's own boss-token rate per progress point it paid), at Idle World token rates.
 * Perks already bought were spent and are not refunded: their effects return as relics.
 * Tokens are gone from the Idle World now (IdleWorld.tokenAmount is 0 there), so a character
 * logging in for the first time since gets nothing for its points.
 */
const Common = require("./Common.Tasks");
const IdleWorld = require("../../idleworld/IdleWorld");

const Shop = () => require("../../achievements/achievements/Shop.Achievements");

/** The tokens `points` unspent progress points refund. */
function tokensFor(points) {
  const { tokensPerPoint, token } = Common.DATA.refund;
  return points > 0 ? IdleWorld.tokenAmount(token, points * tokensPerPoint) : 0;
}

/** Refunds once; returns the tokens paid (0 when there was nothing or it was done before). */
function refund(player) {
  if (!Common.isRealPlayer(player) || player.getAttribute(Common.REFUNDED_ATTRIBUTE) === true) return 0;
  let points = 0;
  try {
    points = Math.max(0, Math.floor(Shop().points(player)));
  } catch {
    points = 0;
  }
  player.setAttribute(Common.REFUNDED_ATTRIBUTE, true);
  const tokens = tokensFor(points);
  if (!(tokens > 0)) return 0;
  // Spent in full, so the old shop's balance reads zero from here on.
  player.setAttribute("achievements:points-spent", (Number(player.getAttribute("achievements:points-spent")) || 0) + points);
  Common.give(player, Common.DATA.refund.token, tokens);
  player.sendMessage(`<col=a35400>The progress shop is gone: your ${Common.fmt(points)} unspent progress points are refunded as ${Common.fmt(tokens)} boss tokens.</col>`);
  return tokens;
}

function login({ player }) {
  refund(player);
}

function attach(api) {
  api.persistAttribute(Common.REFUNDED_ATTRIBUTE, false);
  api.onPlayerLogin(login);
}

module.exports = { attach, refund, tokensFor };
