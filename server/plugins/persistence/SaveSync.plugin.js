/**
 * Save sync: the same character on the Steam Deck and the iPhone app, through a private GitHub
 * repo (savesync/GitHub.SaveSync.js: saves/<name>.json, one commit per upload, so the repo's
 * history keeps every older save).
 *
 * Set up once per device in the client's Save sync settings (repo + access key, pasted; the chat's
 * 80 characters are too few for a GitHub fine-grained key), which arrive over plugin message
 * "save-sync:setup"; ::savesync <owner/repo> <key> works for short keys. ::savesync shows the
 * state, ::savesync off stops it. The key and repo stay on the device, in data/saves/sync.json,
 * git-ignored and never uploaded.
 *
 * When it syncs:
 * - logging in: before the save loads (GameConstants.BEFORE_CHARACTER_LOAD, at most ~6 s), a newer
 *   save from the other device is brought in;
 * - logging out, and every few minutes while playing: this device's save goes up if it changed;
 * - the server starting: every character synced here before is brought up to date.
 *
 * Both changed since the last sync (played on both without internet in between): nothing is
 * overwritten. At login the player is asked which to keep, with each side's total level and when
 * it was saved; the other stays in the repo's history. Picking the other device's save logs the
 * player out and loads it (it takes effect at the next login).
 *
 * Each upload is stamped with the game version that made it (build: { commit, time }: build-info.json,
 * written into the iPhone app, or the Deck's git checkout). A device that gets a save from a newer
 * version still loads it (anything it doesn't know is kept and written back, see PlayerSave's
 * carried attributes) and says so at login, so the player knows to update it.
 *
 * The device's remembered logins ("login:tokens") stay its own: they are not carried across.
 * Works with either persistence (JSON files on the phone, SQLite on the Deck): it goes through
 * PLAYER_PERSISTENCE load / saveOffline only.
 */
const crypto = require("crypto");
const fs = require("fs");
const os = require("os");
const path = require("path");
const GitHub = require("./savesync/GitHub.SaveSync");

const SAVES_DIR = process.env.SAVE_SYNC_DIR ? path.resolve(process.env.SAVE_SYNC_DIR) : path.resolve(__dirname, "../../data/saves");
const CONFIG_FILE = path.join(SAVES_DIR, "sync.json");
const STATE_FILE = path.join(SAVES_DIR, "sync-state.json");
const LOGIN_TOKENS = "login:tokens";
const LOGIN_WAIT_MS = 6000;
const PERIODIC_MS = 3 * 60 * 1000;
const FORMAT = 1;

let api;
let core;
const inflight = new Map(); // key -> promise of the running sync
const conflicts = new Map(); // key -> { doc, sha }
const switchOnLogout = new Map(); // key -> { doc, sha }
let lastError = null;

const keyOf = (name) => String(name ?? "").trim().toLowerCase().replace(/\s+/g, "_");
const persistence = () => core.GameConstants.PLAYER_PERSISTENCE;

function readJson(file, fallback) {
  try {
    return JSON.parse(fs.readFileSync(file, "utf8"));
  } catch {
    return fallback;
  }
}
function writeJson(file, value) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const temp = `${file}.tmp`;
  fs.writeFileSync(temp, JSON.stringify(value, null, 2));
  fs.renameSync(temp, file);
}
const config = () => {
  const value = readJson(CONFIG_FILE, null);
  return value?.repo && value?.token ? value : null;
};
const state = () => readJson(STATE_FILE, {});
function setState(key, entry) {
  const all = state();
  all[key] = { ...all[key], ...entry, syncedAt: Date.now() };
  writeJson(STATE_FILE, all);
}

let build;
/** This game version: { commit, time } (commit time in ms), or null when unknown. */
function buildInfo() {
  if (build !== undefined) return build;
  build = null;
  const info = readJson(path.resolve(__dirname, "../../build-info.json"), null);
  if (info?.commit && Number(info.time) > 0) return (build = { commit: String(info.commit), time: Number(info.time) });
  try {
    const out = require("child_process").execFileSync("git", ["log", "-1", "--format=%H %ct"], {
      cwd: path.resolve(__dirname, "../.."), encoding: "utf8", stdio: ["ignore", "pipe", "ignore"], timeout: 3000,
    }).trim().split(" ");
    if (out[0] && Number(out[1]) > 0) build = { commit: out[0], time: Number(out[1]) * 1000 };
  } catch {
    // No git (or not a checkout): the version is unknown.
  }
  return build;
}

/** Whether a synced save was made by a newer version of the game than this one. */
function isFromNewerVersion(remoteBuild) {
  const mine = buildInfo();
  return Boolean(mine && remoteBuild?.commit && remoteBuild.commit !== mine.commit && Number(remoteBuild.time) > mine.time);
}

function deviceName() {
  return process.env.POCKET_MODE === "1" ? "iPhone" : (os.hostname() || "Steam Deck");
}

/** The save as the persistence writes it, as a plain object (null when there is none). */
function localSave(name) {
  const store = persistence();
  const save = store.load?.(name);
  if (!save || save.isUnmade?.() === true) return null;
  const text = JSON.stringify(save, store.replacer ? store.replacer.bind(store) : undefined);
  return JSON.parse(text);
}
const hashOf = (plain) => {
  const copy = { ...plain, attributes: { ...(plain?.attributes ?? {}) } };
  delete copy.attributes[LOGIN_TOKENS]; // per device, never synced
  return crypto.createHash("sha1").update(JSON.stringify(copy)).digest("hex");
};
const summaryOf = (plain) => {
  const levels = plain?.skills?.maxLevel ?? [];
  const xp = plain?.skills?.experience ?? [];
  return {
    totalLevel: levels.reduce((sum, level) => sum + (Number(level) || 0), 0),
    totalXp: xp.reduce((sum, value) => sum + (Number(value) || 0), 0),
  };
};

/** Puts a synced save into this device's persistence, keeping the device's remembered logins. */
async function importSave(name, plain) {
  const store = persistence();
  const local = localSave(name);
  const copy = { ...plain, attributes: { ...(plain.attributes ?? {}) } };
  if (local?.attributes?.[LOGIN_TOKENS] !== undefined) copy.attributes[LOGIN_TOKENS] = local.attributes[LOGIN_TOKENS];
  else delete copy.attributes[LOGIN_TOKENS];
  const parsed = JSON.parse(JSON.stringify(copy), store.reviver ? store.reviver.bind(store) : undefined);
  const save = store.hydratePlayerSave ? store.hydratePlayerSave(parsed) : parsed;
  store.saveOffline(name, save, "save-sync");
  await store.flush?.();
  return localSave(name);
}

function docFor(name, plain) {
  return { format: FORMAT, username: name, device: deviceName(), build: buildInfo() ?? undefined, savedAt: Date.now(), ...summaryOf(plain), save: plain };
}

async function upload(cfg, name, key, plain, sha) {
  const result = await GitHub.write(cfg, key, docFor(name, plain), sha, `${name}: saved on ${deviceName()}`);
  if (result.conflict) return false;
  setState(key, { remoteSha: result.sha, localHash: hashOf(plain) });
  return true;
}

/**
 * Brings one character up to date. `online`: the player is logged in here, so nothing may be
 * written over the save they are playing (a newer remote becomes a conflict for later).
 * Returns what happened: "none" | "uploaded" | "downloaded" | "conflict" | "off".
 */
async function syncOne(name, { online = false } = {}) {
  const cfg = config();
  if (!cfg) return "off";
  const key = keyOf(name);
  const running = inflight.get(key);
  if (running) return running;
  const job = (async () => {
    try {
      const local = localSave(name);
      const remote = await GitHub.read(cfg, key);
      const was = state()[key] ?? {};
      if (remote) setState(key, { remoteBuild: remote.doc?.build ?? null, remoteDevice: remote.doc?.device ?? null });
      const localHash = local ? hashOf(local) : null;
      const localChanged = !!local && localHash !== was.localHash;
      const remoteChanged = !!remote && remote.sha !== was.remoteSha;
      lastError = null;
      if (!remote && !local) return "none";
      if (!remote) return (await upload(cfg, name, key, local, null)) ? "uploaded" : "conflict";
      if (local && hashOf(remote.doc.save) === localHash) {
        setState(key, { remoteSha: remote.sha, localHash });
        conflicts.delete(key);
        return "none";
      }
      if (!local || (!localChanged && remoteChanged)) {
        if (online) {
          conflicts.set(key, remote);
          return "conflict";
        }
        const imported = await importSave(name, remote.doc.save);
        setState(key, { remoteSha: remote.sha, localHash: imported ? hashOf(imported) : null });
        conflicts.delete(key);
        return "downloaded";
      }
      if (localChanged && !remoteChanged) {
        if (await upload(cfg, name, key, local, remote.sha)) return "uploaded";
      }
      if (!localChanged && !remoteChanged) return "none";
      conflicts.set(key, (await GitHub.read(cfg, key)) ?? remote);
      return "conflict";
    } catch (error) {
      lastError = String(error?.message ?? error);
      console.warn(`[save-sync] ${name}: ${lastError}`);
      return "error";
    } finally {
      inflight.delete(key);
    }
  })();
  inflight.set(key, job);
  return job;
}

const when = (ms) => {
  const minutes = Math.round((Date.now() - ms) / 60000);
  if (minutes < 2) return "just now";
  if (minutes < 120) return `${minutes} minutes ago`;
  const hours = Math.round(minutes / 60);
  return hours < 48 ? `${hours} hours ago` : `${Math.round(hours / 24)} days ago`;
};

function askWhichToKeep(player) {
  const name = player.getUsername();
  const key = keyOf(name);
  const remote = conflicts.get(key);
  if (!remote) return;
  const local = localSave(name);
  const mine = summaryOf(local);
  const theirs = remote.doc;
  player.sendMessage(`<col=ff981f>Save sync:</col> your save here and the one from ${theirs.device} both changed since the last sync.`);
  api.sendMultiChatboxPrompt(player, "Which save do you keep?",
    `This ${deviceName()}: total level ${mine.totalLevel}`,
    () => keepLocal(player),
    `${theirs.device}: total level ${theirs.totalLevel}, ${when(theirs.savedAt)}`,
    () => useRemote(player));
}

async function keepLocal(player) {
  const name = player.getUsername();
  const key = keyOf(name);
  const remote = conflicts.get(key);
  const cfg = config();
  if (!remote || !cfg) return;
  player.save?.();
  await persistence().flush?.();
  const local = localSave(name);
  if (local && (await upload(cfg, name, key, local, remote.sha))) {
    conflicts.delete(key);
    player.sendMessage("<col=ff981f>Save sync:</col> kept this save; the other is in your repo's history.");
  } else {
    player.sendMessage("<col=ff981f>Save sync:</col> the other save changed again. Log in again to choose.");
  }
}

function useRemote(player) {
  const key = keyOf(player.getUsername());
  const remote = conflicts.get(key);
  if (!remote) return;
  switchOnLogout.set(key, remote);
  player.sendMessage("<col=ff981f>Save sync:</col> loading the other save: logging you out. Log in again to play it.");
  player.requestLogout?.();
}

function onLogout({ player, username }) {
  const name = username ?? player?.getUsername?.();
  if (!name || player?.isPlayerBot?.() === true) return;
  const key = keyOf(name);
  // After the logout's own save reaches the persistence.
  setTimeout(async () => {
    try {
      await persistence().flush?.();
      const pick = switchOnLogout.get(key);
      if (pick) {
        switchOnLogout.delete(key);
        const imported = await importSave(name, pick.doc.save);
        setState(key, { remoteSha: pick.sha, localHash: imported ? hashOf(imported) : null });
        conflicts.delete(key);
        return;
      }
      if (!conflicts.has(key)) await syncOne(name);
    } catch (error) {
      console.warn(`[save-sync] after logout of ${name}:`, error);
    }
  }, 1500);
}

function onLogin({ player }) {
  if (player?.isPlayerBot?.() === true) return;
  const synced = state()[keyOf(player.getUsername())];
  if (config() && isFromNewerVersion(synced?.remoteBuild)) {
    const when = new Date(Number(synced.remoteBuild.time)).toISOString().slice(0, 10);
    player.sendMessage(`<col=ff981f>Save sync: your save comes from a newer version of the game (${synced.remoteDevice ?? "another device"}, ${when}). Update this device to get everything; nothing is lost meanwhile.</col>`);
  }
  if (conflicts.has(keyOf(player.getUsername()))) setTimeout(() => askWhichToKeep(player), 4000);
}

async function beforeLoad(username) {
  if (!config()) return;
  const timeout = new Promise((resolve) => setTimeout(() => resolve("timeout"), LOGIN_WAIT_MS));
  const result = await Promise.race([syncOne(username), timeout]);
  if (result === "timeout") console.warn(`[save-sync] ${username}: GitHub was slow; logging in with this device's save`);
}

function periodic() {
  if (!config()) return;
  for (const player of core.World.getPlayers?.() ?? []) {
    if (!player || player.isPlayerBot?.() === true) continue;
    const name = player.getUsername?.();
    if (name && !conflicts.has(keyOf(name))) syncOne(name, { online: true }).catch(() => {});
  }
}

/** Saves the repo and key and checks them with the player's save. */
function setUp(player, rawRepo, token) {
  const repo = String(rawRepo ?? "").trim().replace(/^https?:\/\/github\.com\//, "").replace(/\.git$/, "").replace(/\/$/, "");
  if (!/^[\w.-]+\/[\w.-]+$/.test(repo)) {
    player.sendMessage("Save sync: write the repo as owner/name, for example myname/osrs-saves.");
    return;
  }
  if (!/^[\w-]{20,}$/.test(String(token ?? "").trim())) {
    player.sendMessage("Save sync: that access key looks incomplete. Copy it again from GitHub.");
    return;
  }
  writeJson(CONFIG_FILE, { repo, token: String(token).trim() });
  player.sendMessage(`<col=ff981f>Save sync:</col> set up with ${repo}. Checking...`);
  player.save?.();
  Promise.resolve(persistence().flush?.()).then(() => syncOne(player.getUsername(), { online: true })).then((result) => {
    if (result === "error") player.sendMessage(`<col=ff3333>Save sync failed:</col> ${lastError}`);
    else if (result === "conflict") askWhichToKeep(player);
    else player.sendMessage(`<col=ff981f>Save sync:</col> working (${result === "uploaded" ? "your save is uploaded" : result === "downloaded" ? "your save from the other device is in; log out and in to play it" : "up to date"}).`);
  });
}

function onPluginMessage(event) {
  if (event.channel !== "save-sync:setup") return;
  event.handled = true;
  if (event.player?.isPlayer?.() !== true) return;
  setUp(event.player, event.data?.repo, event.data?.token);
}

function command({ player, parts }) {
  const args = parts.slice(1);
  if (args[0] === "off") {
    try { fs.unlinkSync(CONFIG_FILE); } catch {}
    player.sendMessage("<col=ff981f>Save sync:</col> off on this device (the access key was removed from it).");
    return true;
  }
  if (args.length >= 2) {
    setUp(player, args[0], args[1]);
    return true;
  }
  const cfg = config();
  if (!cfg) {
    player.sendMessage("Save sync is off. Set it up under Settings (hotkey bar) or the plugin list: Save sync, with your repo and access key.");
    return true;
  }
  const entry = state()[keyOf(player.getUsername())];
  player.sendMessage(`<col=ff981f>Save sync:</col> on, with ${cfg.repo}. ${entry?.syncedAt ? `Last synced ${when(entry.syncedAt)}.` : "Not synced yet."}${lastError ? ` Last problem: ${lastError}` : ""}`);
  syncOne(player.getUsername(), { online: true }).then((result) => {
    if (result === "uploaded") player.sendMessage("Save sync: your save is uploaded.");
    else if (result === "conflict") askWhichToKeep(player);
    else if (result === "error") player.sendMessage(`<col=ff3333>Save sync failed:</col> ${lastError}`);
  });
  return true;
}

module.exports = {
  name: "SaveSync",
  description: "Keeps a character the same on the Steam Deck and the iPhone app through a private GitHub repo (::savesync).",
  register(pluginApi) {
    api = pluginApi;
    core = pluginApi.core;
    core.GameConstants.BEFORE_CHARACTER_LOAD.push(beforeLoad);
    pluginApi.registerCommand("savesync", command, undefined, "Save sync with your other device: ::savesync <owner/repo> <access key>, ::savesync, ::savesync off");
    pluginApi.onPlayerLogin(onLogin);
    pluginApi.onPlayerLogout(onLogout);
    pluginApi.onCustomEvent("network:plugin-message", onPluginMessage);
    setInterval(periodic, PERIODIC_MS).unref?.();
    // Server start: bring every character synced here before up to date.
    setTimeout(() => {
      if (!config()) return;
      for (const key of Object.keys(state())) syncOne(key).catch(() => {});
    }, 5000).unref?.();
  },
  _test: { buildInfo, isFromNewerVersion, setBuild: (value) => { build = value; }, syncOne, importSave, localSave, hashOf, keyOf, conflicts, switchOnLogout, CONFIG_FILE, STATE_FILE, useRemote, keepLocal, onLogout },
};
