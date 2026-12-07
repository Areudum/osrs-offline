/**
 * One-off rewards (custom): XP and items handed out by a quest completion, a lamp, a tome or a
 * bought quest aren't training. Code that grants them runs inside `RewardScope.run(player, fn)`;
 * idle mode (Idle.plugin.js) then leaves that XP out of the run it measures, and treats the items
 * that arrived as if they were already there, so neither is replayed while you're away.
 *
 * Listeners (`listen({ begin(player) -> end() })`) see each scope; scopes nest.
 */
let depth = 0;
const listeners = [];

/** Whether XP landing now is a one-off reward. */
function active() {
  return depth > 0;
}

function run(player, fn) {
  const ends = [];
  for (const listener of listeners) {
    try {
      const end = listener.begin?.(player);
      if (typeof end === "function") ends.push(end);
    } catch {
      // a listener's failure never blocks the reward
    }
  }
  depth++;
  try {
    return fn();
  } finally {
    depth--;
    for (const end of ends) {
      try { end(); } catch { /* as above */ }
    }
  }
}

function listen(listener) {
  listeners.push(listener);
}

/** Reward items never replayed or rolled while away: XP lamps, tomes and books of experience. */
const REWARD_ITEM = /\b(antique|magic|ancient|dusty|genie'?s?|experience) lamp\b|^lamp of knowledge$|^tome of experience$|^book of knowledge$|^xp lamp/i;
function isRewardItemName(name) {
  return REWARD_ITEM.test(String(name ?? "").trim());
}

module.exports = { active, run, listen, isRewardItemName };
