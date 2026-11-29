/**
 * Combat dummies in the hub (custom): four real monsters (data/hub-dummies.json) that never
 * retaliate and are topped up every tick, to test max hits against a plain target, your Slayer
 * task (slayer gear), a demon (demonbane) and a dragon (dragonbane). The demon and dragon get their
 * bonuses from being what they are; the slayer dummy counts as on task through "slayer:always-on-task".
 */
const DATA = require("./data/hub-dummies.json");

const NO_RETALIATE = "combat:no-retaliate"; // the NPC flag the combat code reads (house combat dummies)

let api;
const dummies = new Set();
const slayerDummies = new WeakSet();

function spawn() {
  for (const entry of DATA.dummies) {
    const npc = api.spawnNpc({ id: entry.id, x: entry.x, y: entry.y, z: 0, wanderRadius: 0 });
    if (!npc) {
      api.log?.(`HubDummies: could not spawn the ${entry.name} (${entry.id})`);
      continue;
    }
    npc.setFlag?.(NO_RETALIATE, true);
    dummies.add(npc);
    if (entry.type === "slayer") slayerDummies.add(npc);
  }
  const task = new api.core.Task(1);
  task.execute = tend;
  api.getTaskManager().submit(task);
}

/** Never falls: back to full every tick. */
function tend() {
  for (const npc of dummies) {
    const full = npc.getDefinition?.()?.getHitpoints?.();
    if (full && npc.getHitpoints() < full) npc.setHitpoints(full);
  }
}

module.exports = {
  name: "HubDummies",
  description: "The hub's combat dummies: standard, slayer, demon and dragon, for testing max hits.",
  _test: { dummies, slayerDummies },
  register(pluginApi) {
    api = pluginApi;
    pluginApi.onServerStartup(spawn);
    pluginApi.onCustomEvent("slayer:always-on-task", (request) => {
      if (request?.npc && slayerDummies.has(request.npc)) request.onTask = true;
    });
  },
};
