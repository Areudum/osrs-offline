"use strict";

const { deployRoutineBots } = require("./Deploy.PlayerBots");

const { customSchedule, isRoutineActivationId } = require("./Activation.PlayerBots");

const STARTUP_ROUTINES_KEY = "PlayerBots:startupRoutines";

function validLocation(location) {
  return !!location && [location.x, location.y, location.z ?? 0].every(Number.isInteger);
}

/**
 * A startup entry is { id, count } or, to start them somewhere other than the default spot,
 * { id, count, location: { x, y, z? } }. Entries without a location need unique ids (the
 * admin schedule keys them by id); located entries may repeat an id at different places.
 */
function validateStartupRoutines(config) {
  if (!Array.isArray(config)) throw new Error("Expected a list of startup routine deployments.");
  const ids = new Set();
  return config.map(entry => {
    const { id, count, location } = entry ?? {};
    const located = location !== undefined;
    if (!isRoutineActivationId(id) || (!located && ids.has(id))) throw new Error("Each startup routine needs a unique registered routine ID.");
    if (!Number.isSafeInteger(count) || count < 1) throw new Error(`Startup routine '${id}' needs a positive whole number of bots.`);
    if (located && !validLocation(location)) throw new Error(`Startup routine '${id}' has an invalid location (integer x, y and optional z).`);
    if (!located) ids.add(id);
    return located ? { id, count, location: { x: location.x, y: location.y, z: location.z ?? 0 } } : { id, count };
  });
}

function startConfiguredRoutines(api, boot) {
  let config;
  try {
    const entries = validateStartupRoutines(api.getPluginConfig(STARTUP_ROUTINES_KEY, []));
    const defaults = entries.filter(entry => !entry.location);
    const located = entries.filter(entry => entry.location);
    config = [...validateStartupRoutines([...customSchedule(defaults)].map(([id, count]) => ({ id, count }))), ...located];
  } catch (error) {
    api.log("startup_routines_invalid", { message: error.message });
    return;
  }
  if (config.length === 0) return;
  const { botActivityAllowed } = require("../behaviours/spawn/PlayerFactory.PlayerBots");
  if (!botActivityAllowed("developer")) {
    api.log("startup_routines_skipped", { message: "This world does not allow developer bot deployments." });
    return;
  }
  for (const { id, count, location } of config) {
    const overrides = location ? { location } : {};
    const result = deployRoutineBots({ ...boot, core: api.core, activityId: id, count, overrides });
    api.log(result.ok ? "startup_routine_deployed" : "startup_routine_failed", {
      routine: id, requested: count, spawned: result.spawned?.length ?? 0,
      failures: result.ok ? result.failures : [result.error],
    });
  }
}

function queueStartupRoutines(api, boot) {
  // Spawn emits login hooks. Wait until every plugin's startup hook has initialized
  // its state, including plugins that register after PlayerBots.
  const task = new api.core.Task(1);
  task.execute = () => {
    task.stop();
    boot.brainRegistry.installCodeDefinitions?.();
    startConfiguredRoutines(api, boot);
  };
  api.getTaskManager().submit(task);
}

function registerStartupRoutines(api, boot) {
  api.onServerStartup(queueStartupRoutines.bind(null, api, boot));
}

module.exports = { STARTUP_ROUTINES_KEY, registerStartupRoutines, validateStartupRoutines };
