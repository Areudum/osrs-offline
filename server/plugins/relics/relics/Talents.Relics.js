/**
 * Relics replace talents in the Idle World (the talents plugin counts no rank there). Every talent
 * point a character had spent is refunded once as relic points to spend (`relics:talent-credit`):
 * `talentCredit.perPoint` each (data/relics.json: 4, so the three full trees, 1,461 points, are
 * 5,844 relic points: tier 5 opened's worth of buying, but no tier opens by it: tiers open only by
 * points earned in Tasks).
 *
 *   ask "talents:spent" { player, tree } -> spent   (plugins/talents)
 */
const Common = require("./Common.Relics");

const TREES = ["pvm", "skilling", "utility"];

/** Talent points spent across the trees. */
function talentPointsSpent(player) {
  return TREES.reduce((sum, tree) => sum + (Number(Common.ask("talents:spent", { player, tree, spent: 0 }).spent) || 0), 0);
}

/** Pays the refund once; returns the relic points credited (0 when already paid or nothing spent). */
function refund(player) {
  if (!Common.isRealPlayer(player) || player.getAttribute(Common.TALENT_REFUNDED_ATTRIBUTE) === true) return 0;
  const points = talentPointsSpent(player);
  const credit = Math.max(0, Math.floor(points * (Number(Common.DATA.talentCredit?.perPoint) || 0)));
  player.setAttribute(Common.TALENT_REFUNDED_ATTRIBUTE, true);
  if (credit <= 0) return 0;
  player.setAttribute(Common.TALENT_CREDIT_ATTRIBUTE, Common.talentCredit(player) + credit);
  player.sendMessage(`<col=ff981f>Relics replace talents here: your ${Common.fmt(points)} talent points spent are refunded as ${Common.fmt(credit)} relic points to spend (::relics).</col>`);
  return credit;
}

function attach(api) {
  api.onPlayerLogin(({ player }) => refund(player));
}

module.exports = { attach, refund, talentPointsSpent };
