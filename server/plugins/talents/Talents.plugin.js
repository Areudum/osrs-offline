/**
 * Talent trees (custom, not OSRS), copied from the August private server's: PvM, Skilling and
 * Utility trees bought with points from levels, opened with ::talents or the Hub Guide.
 * The trees and their numbers are in data/talents.json; each unit attaches its own hooks.
 */
const Common = require("./talents/Common.Talents");

module.exports = {
  name: "Talents",
  description: "PvM, Skilling and Utility talent trees bought with points from levels (::talents).",
  register(api) {
    Common.init(api);
    api.persistAttribute(Common.RANKS_ATTRIBUTE, {});
    api.persistAttribute(Common.BONUS_ATTRIBUTE, {});
    api.persistAttribute(Common.ORB_ATTRIBUTE, {});
    api.persistAttribute(Common.PVM_RESET_ATTRIBUTE, 0);
    // Idle World: the PvM tree's points come slower early now; every tree is reset once to match.
    api.onPlayerLogin(({ player }) => {
      if (Common.resetPvmOnce(player)) {
        player.sendMessage("<col=ff981f>Talents: PvM points now come slower in the early levels. Your PvM tree has been reset: open Talents to spend your points again.</col>");
      }
    });
    api.onCustomEvent("talents:add-points", Common.addPoints);
    api.onCustomEvent("talents:spent", Common.answerSpent);
    api.onCustomEvent("talents:spare", Common.answerSpare);
    // "talents:earned" { player, tree, earned }: every point earned in a tree (levels, prestige, orbs).
    api.onCustomEvent("talents:earned", (request) => {
      if (request?.player && request.tree) request.earned = Common.earned(request.player, request.tree);
    });
    api.onCustomEvent("talents:set-extra", Common.setExtra);
    require("./talents/Interface.Talents")(api);
    require("./talents/Combat.Talents")(api);
    require("./talents/Skilling.Talents")(api);
    require("./talents/Utility.Talents")(api);
  },
};
