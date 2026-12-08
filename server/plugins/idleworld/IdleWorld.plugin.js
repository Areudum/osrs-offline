/**
 * Idle World (custom, not OSRS; IDLE_WORLD=1 only): keeps the world's custom extras out.
 * Most systems check IdleWorld.active() themselves (XP rate, stores, tokens, GE, achievements);
 * this catches any reward item of a switched-off system that still reaches a player (custom XP
 * lamps) and takes it away, every few ticks. Talent orbs, mystery boxes, the imbue scroll and boss
 * cores stay: talents, mystery boxes, the Forge and sacrifice are on.
 */
const IdleWorld = require("./IdleWorld");
const Autopilot = require("./Autopilot.IdleWorld");

const SWEPT = (id) => id >= 50005 && id <= 50009;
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
    player.sendMessage("<col=7f7f7f>Custom XP lamps have no use in the Idle World (it is always 1x) and were removed.</col>");
  }
}

module.exports = {
  name: "IdleWorld",
  description: "Idle World (IDLE_WORLD=1): the autopilot, reclaiming from Death through the hub menu, and removing reward items of the systems the 1x world leaves out.",
  register(api) {
    if (!IdleWorld.active()) return;
    const core = api.core;
    api.onPlayerLogin(({ player }) => player?.isPlayerBot?.() !== true && sweep(player));
    // The browser build: store the save a moment after logging in, so the remembered-login token
    // the login swapped survives a crash (web/idle/runtime/worker.js __idleWorldFlush).
    api.onPlayerLogin(({ player }) => {
      if (player?.isPlayerBot?.() === true || typeof globalThis.__idleWorldFlush !== "function") return;
      setTimeout(() => { try { globalThis.__idleWorldFlush(); } catch { /* the minute save still runs */ } }, 3000);
    });
    let tick = 0;
    const task = new (class extends core.Task {
      constructor() { super(1, "idle-world-sweep", false); }
      execute() {
        if (++tick % SWEEP_TICKS !== 0) return;
        for (const player of core.World.getPlayers()) if (player && player.isPlayerBot?.() !== true) sweep(player);
      }
    })();
    core.TaskManager.submit(task);
    Autopilot.attach(api);
    require("./SlayerAway.IdleWorld").attachContracts(api);
    require("./HubEscape.IdleWorld").attach(api);
    // The hub menu's "Reclaim items": Death's Office retrieval, wherever you are.
    // The browser page holds the save; it shows the backup window (web/idle/host/idle-host.js).
    const backup = ({ player }) => {
      if (typeof globalThis.__idleWorldHost !== "function") {
        player.sendMessage("Backups are made from the browser version of the Idle World.");
        return;
      }
      player.sendMessage("<col=2f8f2f>Saving your progress, then the backup window opens.</col>");
      globalThis.__idleWorldHost("backup");
    };
    api.onCustomEvent("idleworld:backup", backup);
    api.registerCommand("backup", backup, undefined, "Back up or restore your Idle World save (browser version)");
    api.onCustomEvent("idleworld:reclaim", ({ player }) => {
      const held = (player.getAttribute("gravestones:office") ?? []).filter(Boolean);
      if (held.length === 0) {
        player.sendMessage("Death has nothing of yours.");
        return;
      }
      require("../areas/deathsoffice/Retrieval.DeathsOffice").open(player);
    });
  },
};
