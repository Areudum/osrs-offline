"use strict";

/**
 * Jad-only runs (Idle World, custom; not OSRS): the Boss log's TzTok-Jad Teleport and Idle buttons
 * land at the Fight Caves and go straight in at wave 63, TzTok-Jad on his own, with no Yt-HurKot at
 * any point. Beating him is a Fight Cave completion as the plugin pays one (8,032 Tokkul, doubled
 * with the Elite Karamja Diary, and a Fire cape), counts for TzTok-Jad's kill count (and so the
 * Boss log, its gear lock and idling), and rolls his pet as any Jad kill does. Dying or leaving pays
 * nothing: waves 1 to 62 were never fought. A logout goes straight through and the run comes back at
 * the entrance with Jad, as a run resumed after a logout does.
 *
 *   "fight-caves:jad-run" { player } -> started   start one (the Boss log's `enter`, boss-mastery.json)
 *
 * The autopilot's simulated fight (BossFight.IdleWorld.js) never lowers Jad's real hitpoints, so its
 * kills arrive as "idleworld:boss-kill": in a Jad-only run each one is paid as a completion and the
 * run goes on (the fight brings him back in place); in a full run it ends the run as his death would.
 * Away, each Jad kill the maths makes ("npc-drops:offline-add") adds the same Tokkul and Fire cape.
 * Normal runs, and the normal world, are unchanged.
 */
const IdleWorld = require("../../idleworld/IdleWorld");
const CombatAchievements = require("./CombatAchievements.TzhaarFightCaves");

let api;
let core;
let deps;

/** Into the inventory, or the bank when it has no room (a long idle run makes many capes). */
function giveOrBank(player, itemId, amount) {
  if (amount <= 0) return;
  const item = new core.Item(itemId, amount);
  if ((player.getInventory().getAddableAmount?.(item) ?? 0) >= amount) player.getInventory().adds(itemId, amount);
  else player.getBank(core.Bank.getTabForItem(player, itemId)).add(item, true);
}

/** The Tokkul a won run pays, with the diary's doubling. */
const completionTokkul = (player) => deps.tokkulFor(player, deps.runTokkul(deps.FINAL_WAVE, true));

function startJadRun(request) {
  const player = request?.player;
  if (!player || deps.sessions.has(player)) return;
  deps.startRun(player, deps.FINAL_WAVE, core.Misc.getRandom(deps.SPAWN_CYCLE.length - 1), deps.ENTRY, true);
  api.emitCustomEvent("fight-caves:entered", { player });
  player.sendMessage("<col=ef1020>TzTok-Jad on his own: no waves before him, and no healers.</col>");
  deps.say(player, "You're on your own now JalYt, prepare to fight for your life!");
  request.started = true;
}

/** A simulated kill of a run's Jad (the Idle World autopilot). */
function simulatedKill({ player, npc }) {
  const session = player ? deps.sessions.get(player) : null;
  if (!session || !npc || npc !== session.jad) return;
  if (!session.jadOnly) {
    session.jadWon = true;
    return;
  }
  const { ItemIdentifiers: Items } = core;
  CombatAchievements.finish(player, true);
  giveOrBank(player, Items.TOKKUL, completionTokkul(player));
  giveOrBank(player, Items.FIRE_CAPE, 1);
  api.emitCustomEvent("collection-log:obtain", { player, itemId: Items.FIRE_CAPE, amount: 1 });
}

/** An away kill of Jad (Idle World): the completion's Tokkul and Fire cape beside his own table. */
function awayKill(request) {
  if (!IdleWorld.active() || !request?.player || request.npcId !== core.NpcIdentifiers.TZTOK_JAD || !Array.isArray(request.drops)) return;
  const { ItemIdentifiers: Items } = core;
  request.drops.push({ itemId: Items.FIRE_CAPE, amount: 1 }, { itemId: Items.TOKKUL, amount: completionTokkul(request.player) });
}

module.exports = function registerJadOnly(pluginApi, runDeps) {
  api = pluginApi;
  core = pluginApi.core;
  deps = runDeps;
  pluginApi.onCustomEvent("fight-caves:jad-run", startJadRun);
  pluginApi.onCustomEvent("idleworld:boss-kill", simulatedKill);
  pluginApi.onCustomEvent("npc-drops:offline-add", awayKill);
};
Object.assign(module.exports, { startJadRun, simulatedKill, awayKill });
