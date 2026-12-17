"use strict";

/**
 * Zuk-only runs (Idle World, custom; not OSRS): the Boss log's TzKal-Zuk Teleport and Idle buttons
 * land by the Inferno and go straight in at wave 69, TzKal-Zuk with his own fight as Zuk.Inferno.js
 * runs it (the Ancestral Glyph, the Jal-Xil and Jal-Zek sets, the JalTok-Jad at 480 and the
 * Jal-MejJak at 240), with no waves before him. Beating him is an Inferno completion as the run pays
 * one (an Infernal cape, 16,440 TokKul, doubled with the Elite Karamja Diary, and the Jal-Nib-Rek
 * roll), counts for TzKal-Zuk's kill count (and so the Boss log, its gear lock and idling). Dying or
 * leaving pays nothing: waves 1 to 68 were never fought. A logout keeps the run, and it comes back
 * with Zuk at the next login. No fire cape has to be sacrificed for one.
 *
 *   "inferno:zuk-run" { player } -> started   start one (the Boss log's `enter`, boss-mastery.json)
 *
 * The autopilot's simulated fight (BossFight.IdleWorld.js) never lowers Zuk's real hitpoints, and
 * while it runs Zuk's own blows, summons and healers wait (Zuk.Inferno.js), so it is safe to leave.
 * Its kills arrive as "idleworld:boss-kill": in a Zuk-only run each one is paid as a completion and
 * the run goes on. Away, each Zuk kill the maths makes ("npc-drops:offline-add") adds the same
 * Infernal cape and TokKul beside his own table (the pet). Normal runs, and the normal world, are
 * unchanged.
 */
const IdleWorld = require("../../idleworld/IdleWorld");
const run = require("./Run.Inferno");
const { ZUK_WAVE } = require("./Waves.Inferno");

/** From the landing to Zuk's wave (the prison starts to break). */
const START_TICKS = 4;

let core;

/** Into the inventory, or the bank when it has no room (a long idle run makes many capes). */
function giveOrBank(player, itemId, amount) {
  if (amount <= 0) return;
  const item = new core.Item(itemId, amount);
  if ((player.getInventory().getAddableAmount?.(item) ?? 0) >= amount) player.getInventory().adds(itemId, amount);
  else player.getBank(core.Bank.getTabForItem(player, itemId)).add(item, true);
}

function startZukRun(request) {
  const player = request?.player;
  if (!player || run.sessionOf(player)) return;
  run.startRun(player, ZUK_WAVE, null, START_TICKS, true);
  player.performAnimation(new core.Animation(run.LANDING_ANIM));
  player.sendMessage("<col=ef1020>TzKal-Zuk on his own: no waves before him.</col>");
  request.started = true;
}

/** A simulated kill of a Zuk-only run's Zuk (the Idle World autopilot): a completion, and the run goes on. */
function simulatedKill({ player, npc }) {
  const session = player ? run.sessionOf(player) : null;
  if (!session?.zukOnly || !npc || npc !== session.zuk?.zuk) return;
  run.payCompletion(player, run.petChance(player), giveOrBank);
}

/** An away kill of Zuk (Idle World): the completion's Infernal cape and TokKul beside his own table. */
function awayKill(request) {
  if (!IdleWorld.active() || !request?.player || request.npcId !== core.NpcIdentifiers.TZKAL_ZUK || !Array.isArray(request.drops)) return;
  const { ItemIdentifiers: Items } = core;
  request.drops.push(
    { itemId: Items.INFERNAL_CAPE, amount: 1 },
    { itemId: Items.TOKKUL, amount: run.tokkulFor(request.player, run.COMPLETION_TOKKUL) },
  );
}

module.exports = function registerZukOnly(pluginApi) {
  core = pluginApi.core;
  pluginApi.persistAttribute(run.ATTR_ZUK_ONLY, false);
  pluginApi.onCustomEvent("inferno:zuk-run", startZukRun);
  pluginApi.onCustomEvent("idleworld:boss-kill", simulatedKill);
  pluginApi.onCustomEvent("npc-drops:offline-add", awayKill);
};
Object.assign(module.exports, { startZukRun, simulatedKill, awayKill });
