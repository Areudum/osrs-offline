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
/** A move longer than this in one tick is a teleport (running covers 2 tiles a tick). */
const JUMP_TILES = 12;
const JUMP_SAVE_GAP_MS = 3000;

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

/**
 * Save sync between the iPhone app and the browser is the page's (web/idle/host/save-sync.js): its
 * window (::savesync), and a word when the character logs in or out (upload, and who plays now).
 */
function openSaveSync({ player }) {
  if (typeof globalThis.__idleWorldHost !== "function") {
    player.sendMessage("Save sync is set up from the browser or iPhone version of the Idle World.");
    return true;
  }
  globalThis.__idleWorldHost("savesync");
  return true;
}
const PAGE_LOGIN_DELAY_MS = 4000;
const PAGE_LOGOUT_DELAY_MS = 1500; // after the logout's own save reaches storage
function tellPage(player, action, delay) {
  if (player?.isPlayerBot?.() === true || typeof globalThis.__idleWorldHost !== "function") return;
  setTimeout(() => { try { globalThis.__idleWorldHost(action); } catch { /* the page's own checks still run */ } }, delay);
}
const tellPageLogin = ({ player }) => tellPage(player, "login", PAGE_LOGIN_DELAY_MS);
const tellPageLogout = ({ player }) => tellPage(player, "logout", PAGE_LOGOUT_DELAY_MS);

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
    // A teleport loads a new part of the map, the moment an iPhone is most likely to run out of
    // memory: save as soon as the character has moved, so a crash then reloads at the destination
    // instead of before the trip (the page also saves every 10 s).
    const lastSpot = new WeakMap();
    let lastJumpSave = 0;
    api.onPlayerProcess(({ player }) => {
      if (player?.isPlayerBot?.() === true || typeof globalThis.__idleWorldFlush !== "function") return;
      const here = player.getLocation();
      const before = lastSpot.get(player);
      lastSpot.set(player, { x: here.getX(), y: here.getY(), z: here.getZ() });
      if (!before) return;
      const jumped = before.z !== here.getZ() || Math.max(Math.abs(before.x - here.getX()), Math.abs(before.y - here.getY())) > JUMP_TILES;
      if (!jumped || Date.now() - lastJumpSave < JUMP_SAVE_GAP_MS) return;
      lastJumpSave = Date.now();
      try { globalThis.__idleWorldFlush(); } catch { /* the 10-second save still runs */ }
    });
    // Safe mode (repeated crashes, web/idle/host/idle-host.js Crash): the save was moved to the hub before loading.
    api.onCustomEvent("gameframe:ready", ({ player }) => {
      if (globalThis.__idleWorldSafeMode !== true || player?.isPlayerBot?.() === true) return;
      player.sendMessage("<col=a35400>The game kept closing, so you're starting at the hub. Your progress is saved; teleport back when you like.</col>");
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
    require("./GatherMethods.IdleWorld").attach(api);
    require("./SlayerAway.IdleWorld").attachContracts(api);
    require("./HubEscape.IdleWorld").attach(api);
    require("./Trial.IdleWorld").attach(api);
    require("./AutoPrayer.IdleWorld").attach(api);
    require("./Momentum.IdleWorld").attach(api);
    require("./Medals.IdleWorld").attach(api);
    require("./RaidRuns.IdleWorld").attach(api);
    require("./CannonAway.IdleWorld").attach(api);
    require("./Bounties.IdleWorld").attach(api);
    require("./BountyChest.IdleWorld").attach(api);
    require("./BountyWindow.IdleWorld").attach(api);
    require("./HunterRepair.IdleWorld").attach(api, core);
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
    api.registerCommand("savesync", openSaveSync, undefined, "Save sync: the same character on your iPhone and in the browser, through your private GitHub repo");
    api.onPlayerLogin(tellPageLogin);
    api.onPlayerLogout(tellPageLogout);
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
