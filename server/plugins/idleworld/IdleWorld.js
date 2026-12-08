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
 * A flat token reward (loot chest, task board, collection log, achievements, AFK zone) at the Idle
 * World's token rates: they're sized for the normal world, and the Idle World earns tokens at
 * tokenRates (a fifth), so a reward is worth the same number of kills or XP in both. Other items
 * and the normal world: unchanged. Used for what's shown and what's paid alike.
 */
const TOKENS = require("../rewards/data/rewards.json").tokens;
const TOKEN_KIND = new Map(Object.entries(TOKENS).map(([kind, token]) => [token.itemId, kind]));
function tokenAmount(itemId, amount) {
  const kind = TOKEN_KIND.get(itemId);
  if (!active() || !kind || !(amount > 0)) return amount;
  const base = kind === "skilling" ? TOKENS.skilling.perBaseXp : TOKENS[kind].perCombatLevel;
  const rate = DATA.tokenRates?.[kind];
  if (!(base > 0) || !(rate > 0)) return amount;
  return Math.max(1, Math.round((amount * rate) / base));
}

module.exports = { active, setting, tokenAmount, DATA };
