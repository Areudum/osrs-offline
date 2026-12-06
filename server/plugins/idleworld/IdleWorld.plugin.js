/**
 * Idle World (custom, not OSRS; IDLE_WORLD=1 only): keeps the world's custom extras out.
 * Most systems check IdleWorld.active() themselves (XP rate, stores, tokens, GE, achievements);
 * this catches any reward item of a switched-off system that still reaches a player (talent
 * orbs, XP lamps, mystery boxes, Forge materials) and takes it away, every few ticks.
 */
const IdleWorld = require("./IdleWorld");

const SWEPT = (id) => (id >= 50002 && id <= 50009) || (id >= 51000 && id <= 51005) || (id >= 52000 && id <= 52009);
const SWEEP_TICKS = 5;

function sweep(player) {
  let removed = 0;
  for (const container of [player.getInventory(), ...(player.getBanks?.() ?? [])]) {
    if (!container) continue;
    for (const item of [...(container.getItems?.() ?? [])]) {
      const id = item?.getId?.() ?? -1;
      if (!SWEPT(id)) continue;
      const amount = container.getAmount(id);
      if (amount > 0) { container.delete(id, amount); removed += amount; }
    }
  }
  if (removed > 0) {
    player.getInventory().refreshItems?.();
    player.sendMessage("<col=7f7f7f>Talent orbs, XP lamps and mystery boxes have no use in the Idle World and were removed.</col>");
  }
}

module.exports = {
  name: "IdleWorld",
  description: "Idle World (IDLE_WORLD=1): removes reward items of the systems the 1x world leaves out.",
  register(api) {
    if (!IdleWorld.active()) return;
    const core = api.core;
    api.onPlayerLogin(({ player }) => player?.isPlayerBot?.() !== true && sweep(player));
    let tick = 0;
    const task = new (class extends core.Task {
      constructor() { super(1, "idle-world-sweep", false); }
      execute() {
        if (++tick % SWEEP_TICKS !== 0) return;
        for (const player of core.World.getPlayers()) if (player && player.isPlayerBot?.() !== true) sweep(player);
      }
    })();
    core.TaskManager.submit(task);
  },
};
