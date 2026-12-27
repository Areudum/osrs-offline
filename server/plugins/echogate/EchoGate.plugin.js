/**
 * The Echo Gate (custom, Idle World only: IDLE_WORLD=1): the nine Leagues VI Echo bosses
 * (plugins/modes/echobosses) as late-game fights. Sacrifice rank 15 and a gold medal on the normal
 * boss open its Echo; its normal kills drop the echo orbs a fight takes. The first kill is yours alone,
 * after which it can be idled, an orb a kill. Echoes drop their own equipment (plugins/items, whose
 * effects work here), Echo shards for the forge's tier VI, and their normal loot with better odds.
 * They're listed in the Boss log's Echo tab (echogate/View.EchoGate.js). Data: data/echo-gate.json.
 */
const IdleWorld = require("../idleworld/IdleWorld");
const Gate = require("./echogate/Gate.EchoGate");

module.exports = {
  name: "EchoGate",
  description: "Idle World: Echo bosses as late-game fights, entered with echo orbs from normal kills, idled after the first win.",
  members: true,
  register(api) {
    if (!IdleWorld.active()) return;
    Gate.bind(api);
    Gate.attach();
    require("./echogate/Attacks.EchoGate").attach(api);
    require("./echogate/Away.EchoGate").attach(api);
  },
};
