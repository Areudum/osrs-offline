/**
 * Boss mastery (custom, not OSRS): bosses in tiers I-III, per-boss kill-count milestones with
 * permanent bonuses against that boss, and boss cores for the forge. ::bosses opens the window.
 * Tiers, milestones and cores: data/boss-mastery.json.
 */
const Kills = require("./mastery/Kills.BossMastery");
const Interface = require("./mastery/Interface.BossMastery");
const Times = require("./mastery/Times.BossMastery");
const BossLog = require("./mastery/BossLog.BossMastery");
const Rewards = require("./mastery/Rewards.BossMastery");
const Quests = require("./mastery/Quests.BossMastery");
const GearLock = require("./mastery/GearLock.BossMastery");
const IdleWorld = require("../idleworld/IdleWorld");

module.exports = {
  name: "BossMastery",
  description: "Boss tiers, per-boss kill-count milestones (damage and drop rate) and boss cores (::bosses).",
  register(api) {
    Kills.attach(api);
    Interface.attach(api);
    Times.attach(api);
    if (IdleWorld.active()) {
      BossLog.attach(api); // the Boss log: trials, stars and idling
      Rewards.attach(api); // star rewards: the trophy and the shiny pet
      Quests.attach(api); // bosses locked until their quest is bought
      GearLock.attach(api); // boss gear locked until the boss is beaten once
    }
  },
};
