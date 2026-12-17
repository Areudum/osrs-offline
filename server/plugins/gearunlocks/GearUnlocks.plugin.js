/**
 * Gear unlocks (custom, Idle World only: IDLE_WORLD=1). The Idle World has no token stores; the
 * gear they sold, which OSRS gates behind minigames, comes from play instead:
 * - combat gear is a rare drop from thematically matching monsters, live and while away
 *   (unlocks/Drops.GearUnlocks.js);
 * - skilling outfits are found a missing piece at a time while training their skill, about one
 *   every 2-3 hours, live and while away (unlocks/Outfits.GearUnlocks.js);
 * - the Armoury window lists every one, how to get it, and Teleport / Idle buttons to its
 *   monsters, with the boss gear each Boss log boss unlocks (GearLock.BossMastery.js) in its own
 *   tab (unlocks/Window.GearUnlocks.js; the hub menu, ::armoury, ::gear).
 * Data: data/gear-unlocks.json.
 *   "gear-unlocks:open" { player, tab? }   opens the window
 */
const IdleWorld = require("../idleworld/IdleWorld");
const Common = require("./unlocks/Common.GearUnlocks");
const Drops = require("./unlocks/Drops.GearUnlocks");
const Outfits = require("./unlocks/Outfits.GearUnlocks");
const Window = require("./unlocks/Window.GearUnlocks");

module.exports = {
  name: "GearUnlocks",
  description: "Idle World: minigame gear as rare drops from matching monsters, skilling outfits found while training, and the Armoury window listing them and the boss gear with teleports.",
  members: true,
  register(api) {
    if (!IdleWorld.active()) return;
    Common.bind(api);
    api.persistAttribute(Common.KILLS_ATTRIBUTE, {});
    Drops.attach(api);
    Outfits.attach(api);
    Window.attach(api);
    api.onCustomEvent("gear-unlocks:open", Window.open);
    api.registerCommand("gear", Window.open, undefined, "Armoury: boss gear you have unlocked, and where minigame gear and skilling outfits come from");
    api.registerCommand("armoury", Window.open, undefined, "Armoury: boss gear you have unlocked, and where minigame gear and skilling outfits come from");
  },
};
