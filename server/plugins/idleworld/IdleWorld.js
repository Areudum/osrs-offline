/**
 * Idle World (custom, not OSRS): the 1x world that runs in the browser (web/idle). Started with
 * IDLE_WORLD=1, which also lays data/definitions/world.idle.json over the world config.
 * Other plugins ask `IdleWorld.active()` and read their idle-world settings from
 * data/idle-world.json, so the normal game is unchanged when the flag is off.
 */
const DATA = require("./data/idle-world.json");

const active = () => process.env.IDLE_WORLD === "1";

/** The idle-world setting at `key` when the idle world is on, otherwise `fallback`. */
const setting = (key, fallback) => (active() && DATA[key] !== undefined ? DATA[key] : fallback);

module.exports = { active, setting, DATA };
