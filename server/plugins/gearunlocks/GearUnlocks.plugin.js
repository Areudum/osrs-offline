/**
 * Gear unlocks (custom, Idle World only: IDLE_WORLD=1). The Idle World has no token stores; the
 * gear they sold, which OSRS gates behind minigames, comes from play instead:
 * - combat gear is a rare drop from thematically matching monsters, live and while away
 *   (unlocks/Drops.GearUnlocks.js);
 * - skilling outfits are found a missing piece at a time while training their skill, about one
 *   every 2-3 hours, live and while away (unlocks/Outfits.GearUnlocks.js);
 * - the Gear unlocks window lists every one, how to get it, and Teleport / Idle buttons to its
 *   monsters (unlocks/Window.GearUnlocks.js; the hub menu, ::gear).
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
  description: "Idle World: minigame gear as rare drops from matching monsters, skilling outfits found while training, and a window listing them with teleports.",
  members: true,
  register(api) {
    if (!IdleWorld.active()) return;
    Common.bind(api);
    api.persistAttribute(Common.KILLS_ATTRIBUTE, {});
    Drops.attach(api);
    Outfits.attach(api);
    Window.attach(api);
    api.onCustomEvent("gear-unlocks:open", Window.open);
    api.registerCommand("gear", Window.open, undefined, "Gear unlocks: where the Idle World's minigame gear and skilling outfits come from");
  },
};
