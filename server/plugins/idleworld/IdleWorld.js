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

/**
 * Tokens (plugins/rewards) don't exist in the Idle World: their stores are gone and what they sold
 * drops instead (plugins/gearunlocks). A flat token reward elsewhere (loot chest, collection log,
 * AFK zone, the normal world's task board and achievements) is worth 0 there, and each of those
 * leaves a 0 out. Other items and the normal world: unchanged.
 */
const TOKEN_IDS = new Set(Object.values(require("../rewards/data/rewards.json").tokens).map((token) => token.itemId));
const isToken = (itemId) => TOKEN_IDS.has(Number(itemId));
function tokenAmount(itemId, amount) {
  return active() && isToken(itemId) ? 0 : amount;
}

module.exports = { active, setting, tokenAmount, isToken, DATA };
