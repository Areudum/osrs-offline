/**
 * Relics (custom, Idle World only): what the relic points earned in Tasks (plugins/tasks) buy.
 * Twelve tiers open by points EARNED (spending never closes one; the last also needs 10 Hard trial
 * wins); any relic of an open tier is bought with the points left to spend, one at a time, and
 * all of them can be owned. Relics replace talents here: talent points spent were refunded once
 * as relic points. Owning the four Legendary relics makes you "the Legend".
 * Most relics grow with the points earned (relics/Growth.Relics.js); one toned down after it was
 * bought can be returned once for its price.
 * Data: data/relics.json. ::relics and the hub menu open the window (our own, in the Leagues
 * relic window's sprites).
 *
 *   Relics.has(player, name)                       (module export) whether a player owns a relic
 *   ask "relics:owned" { player } -> owned: Set     the relic names owned
 *   ask "relics:unspent" { player } -> points       the relic points left to spend
 *   hear "relics:unlocked" { player, relic, tier }  a relic bought
 *   ask "relics:title" { player } -> title          "the Legend" (relics/Legend.Relics.js)
 *   "relics:open" { player }                        opens the window
 */
const IdleWorld = require("../idleworld/IdleWorld");
const Common = require("./relics/Common.Relics");

/** Relics taken out (data retired): an owner gets the price back as points to spend, once. */
function refundRetired(player) {
  const saved = player.getAttribute(Common.OWNED_ATTRIBUTE);
  if (!Array.isArray(saved)) return;
  const retired = Common.DATA.retired ?? {};
  const gone = saved.filter((name) => Number(retired[name]) > 0);
  if (!gone.length) return;
  const refund = gone.reduce((sum, name) => sum + Number(retired[name]), 0);
  player.setAttribute(Common.OWNED_ATTRIBUTE, saved.filter((name) => !gone.includes(name)));
  player.setAttribute(Common.SPENT_ATTRIBUTE, Math.max(0, Common.spent(player) - refund));
  player.sendMessage(`<col=8a6400>${gone.join(", ")} ${gone.length > 1 ? "were" : "was"} replaced: ${Common.fmt(refund)} relic points are back to spend.</col>`);
}

function legendUnlocked({ player, tier }) {
  if (tier !== Common.LAST_TIER || !Common.legend(player)) return;
  const title = Common.DATA.legendTitle;
  player.sendMessage(`<col=8a6400>You own every Legendary relic: you are ${title}.</col>`);
  Common.api.core.World?.sendMessage?.(`<shad=15536940>News: ${player.getDisplayName?.() ?? player.getUsername()} is now ${title}!`);
}

module.exports = {
  name: "Relics",
  description: "Idle World relics: tiers open by the relic points earned in Tasks; buy any relic of an open tier (::relics).",
  has: Common.has,
  refundRetired,
  register(api) {
    if (!IdleWorld.active()) return;
    Common.init(api);
    api.persistAttribute(Common.OWNED_ATTRIBUTE, []);
    api.persistAttribute(Common.SPENT_ATTRIBUTE, 0);
    api.persistAttribute(Common.TALENT_CREDIT_ATTRIBUTE, 0);
    api.persistAttribute(Common.RETURNABLE_ATTRIBUTE, null);
    api.persistAttribute(Common.TALENT_REFUNDED_ATTRIBUTE, false);
    api.onCustomEvent("relics:owned", (request) => {
      if (request?.player) request.owned = new Set(Common.owned(request.player));
    });
    api.onCustomEvent("relics:unspent", (request) => {
      if (Common.isRealPlayer(request?.player)) request.points = Common.unspent(request.player);
    });
    api.onCustomEvent("relics:hub-status", (request) => {
      const left = Common.unspent(request.player);
      if (left <= 0) return;
      request.text = `${Common.fmt(left)} relic points to spend. Tiers open as you earn points.`;
      request.note = `${Common.fmt(left)} to spend`;
      request.alert = true;
    });
    api.onCustomEvent("relics:unlocked", legendUnlocked);
    api.onPlayerLogin(({ player }) => {
      if (!Common.isRealPlayer(player)) return;
      refundRetired(player);
      Common.noteReturnable(player);
    });
    require("./relics/Growth.Relics").attach(api, Common);
    require("./relics/Talents.Relics").attach(api);
    require("./relics/Interface.Relics").attach(api);
    require("./relics/Combat.Relics").attach(api);
    require("./relics/League.Relics").attach(api);
    require("./relics/Away.Relics").attach(api);
    require("./relics/Drops.Relics").attach(api);
    require("./relics/Gathering.Relics").attach(api);
    require("./relics/SecondSelf.Relics").attach(api);
    require("./relics/Shrine.Relics").attach(api);
    require("./relics/Legend.Relics").attach(api);
  },
};
