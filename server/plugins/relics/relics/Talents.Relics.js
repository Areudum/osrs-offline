/**
 * The perk web replaces talents in the Idle World (the talents plugin counts no rank there). Every
 * talent point a character had spent is refunded once as task points toward levels
 * (`relics:talent-credit`): `talentCredit.perPoint` each (data/relics.json).
 *
 *   ask "talents:spent" { player, tree } -> spent   (plugins/talents)
 */
const Common = require("./Common.Relics");

const TREES = ["pvm", "skilling", "utility"];

/** Talent points spent across the trees. */
function talentPointsSpent(player) {
  return TREES.reduce((sum, tree) => sum + (Number(Common.ask("talents:spent", { player, tree, spent: 0 }).spent) || 0), 0);
}

/** Pays the refund once; returns the task points credited (0 when already paid or nothing spent). */
function refund(player) {
  if (!Common.isRealPlayer(player) || player.getAttribute(Common.TALENT_REFUNDED_ATTRIBUTE) === true) return 0;
  const points = talentPointsSpent(player);
  const credit = Math.max(0, Math.floor(points * (Number(Common.DATA.talentCredit?.perPoint) || 0)));
  player.setAttribute(Common.TALENT_REFUNDED_ATTRIBUTE, true);
  if (credit <= 0) return 0;
  player.setAttribute(Common.TALENT_CREDIT_ATTRIBUTE, Common.talentCredit(player) + credit);
  player.sendMessage(`<col=a35400>The perk web replaces talents here: your ${Common.fmt(points)} talent points spent count as ${Common.fmt(credit)} task points (::perks).</col>`);
  return credit;
}

function attach(api) {
  api.onPlayerLogin(({ player }) => refund(player));
}

module.exports = { attach, refund, talentPointsSpent };
