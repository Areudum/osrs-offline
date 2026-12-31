/**
 * Gear guide (custom, Idle World only: IDLE_WORLD=1): a window with the best melee, ranged and magic
 * gear at each stage, from level 65 to the end game. Each item shows its price or where it comes
 * from, a cheaper stand-in with the damage it keeps, and whether you own it. Your worn gear is
 * measured against the set with the Idle World's own fight maths (Measure.GearGuide.js).
 * Data: data/gear-guide.json (the hub menu, ::gearguide).
 *   "gear-guide:open" { player, style?, stage? }   opens the window
 */
const IdleWorld = require("../idleworld/IdleWorld");
const Guide = require("./Guide.GearGuide");
const Measure = require("./Measure.GearGuide");
const Window = require("./Window.GearGuide");

module.exports = {
  name: "GearGuide",
  description: "Idle World: the gear guide window, with the best melee, ranged and magic gear by level, cheaper swaps, where to get each item, and how your worn gear compares.",
  members: true,
  register(api) {
    if (!IdleWorld.active()) return;
    Guide.bind(api);
    Measure.bind(api);
    Window.attach(api);
    api.onCustomEvent("gear-guide:open", Window.open);
    api.registerCommand("gearguide", Window.open, undefined, "Gear guide: the best melee, ranged and magic gear by level");
  },
};
