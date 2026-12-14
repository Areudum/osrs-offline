"use strict";

/**
 * The Bounty chest (Idle World, custom; data/weekly-bounties.json `chest`): the hub object where
 * Weekly bounty chests are opened (Bounties.IdleWorld.js). It is a loc of its own, The Gauntlet's
 * Reward Chest look (2x2) under the name "Bounty chest" with Open and Check (a cache overlay row, so
 * the Gauntlet's own chest keeps its handler), placed by the hub (world/data/edgeville-hub.json
 * "objects", Idle World only) in the courtyard's east corner by the Loot chest.
 * - Open: the first waiting Bounty chest opens (human_openchest, the chest's sound, the roll window's
 *   reveal). With only the Grand chest waiting, the Weekly bounties window opens on its choice (the
 *   boss and, if you like, the unique it rolls for, with the chance) and its Open chest rolls it
 *   while you stand at the chest. With nothing waiting: a line with this week's bounties, and the
 *   window.
 * - Check: the Weekly bounties window.
 * Away from the chest the window's button takes you to it. A hint arrow points at the chest while
 * one of yours waits and you're in the hub.
 */
const Bounties = require("./Bounties.IdleWorld");
const HUB = require("../world/data/edgeville-hub.json");

const CHEST = Bounties.DATA.chest;
const DEFINITION_SOURCE = "idleworld-bounty-chest";
const OPEN_ANIMATION = 536; // human_openchest
const OPEN_SOUND = 52; // a chest opening (the thieving chests' unlock)
const REACH = 2; // tiles from the chest the window's Open chest works
const LANDING = [-1, 0]; // "To chest" lands west of it, in the courtyard (the wall is south and east)
const HUB_BOX = { minX: 4352, maxX: 4415, minY: 4992, maxY: 5055 };
const SPOT = HUB.objects.find((entry) => entry.id === CHEST.id) ?? null;

let core;
const Window = () => require("./BountyWindow.IdleWorld");
const RollWindow = () => require("../interface/rollWindow");
const BossLog = () => require("../bossmastery/mastery/BossLog.BossMastery");
const isReal = (player) => player?.isPlayer?.() === true && player.isPlayerBot?.() !== true;

/** The chest's own loc: the base chest's look, named and with its options. */
function defineChest() {
  core.CacheDefinitions.registerCustomDefinitions([{
    kind: "loc", id: CHEST.id, baseId: CHEST.baseId,
    fields: { name: CHEST.name, actions: ["Open", "Check", null, null, null] },
  }], DEFINITION_SOURCE);
  core.ObjectDefinition.invalidateCache(CHEST.id);
}

/** Where the chest stands, or null without one in the hub data. */
const location = () => (SPOT ? new core.Location(SPOT.x, SPOT.y, SPOT.z ?? 0) : null);

/** Standing at the chest: within REACH tiles of it, on its floor. */
function isAt(player) {
  const spot = location();
  const here = player?.getLocation?.();
  if (!spot || !here || here.getZ() !== spot.getZ()) return false;
  return Math.max(Math.abs(here.getX() - spot.getX()), Math.abs(here.getY() - spot.getY())) <= REACH;
}

const inHub = (player) => {
  const here = player.getLocation();
  return here.getZ() === 0 && here.getX() >= HUB_BOX.minX && here.getX() <= HUB_BOX.maxX && here.getY() >= HUB_BOX.minY && here.getY() <= HUB_BOX.maxY;
};

/** The hint arrow on the chest while a chest of yours waits and you're in the hub; cleared once none waits. */
function point(player) {
  const spot = location();
  if (!spot || !isReal(player)) return;
  const sender = player.getPacketSender();
  if (!Bounties.chests(player).length) sender.clearHintArrow?.();
  else if (inHub(player)) sender.sendPositionalHint?.(spot, 2, CHEST.hintHeight ?? 60, spot.getZ());
}

/** "This week's bounties: Scurrius 2/5, Vorkath 0/5, Zulrah 5/5 (opened)." */
function weekLine(player) {
  const view = Bounties.refresh(player);
  const kills = Bounties.DATA.kills;
  const waiting = Bounties.chests(player);
  const each = view.bosses.map((entry) => {
    const done = entry.kills >= kills;
    const chest = waiting.some((chest) => chest.kind === "bounty" && chest.boss === entry.boss);
    return `${BossLog().shortName(entry.boss)} ${Math.min(entry.kills, kills)}/${kills}${done ? (chest ? " (chest waiting)" : " (opened)") : ""}`;
  });
  return `This week's bounties: ${each.join(", ")}.`;
}

/** The chest's open: animation and sound (the window's Open chest calls it as the reveal starts). */
function playOpen(player) {
  player.performAnimation?.(new core.Animation(OPEN_ANIMATION));
  player.getPacketSender().sendSound?.(OPEN_SOUND, 1, 0);
}

function openChest({ player }) {
  if (!isReal(player) || RollWindow().isRolling(player)) return;
  const waiting = Bounties.chests(player);
  if (!waiting.length) {
    player.sendMessage(`No bounty chest is waiting. ${weekLine(player)}`);
    Window().open({ player });
    return;
  }
  if (!waiting.some((chest) => chest.kind === "bounty")) {
    player.sendMessage("<col=2f8f2f>The Grand bounty chest: pick the boss it rolls for (and a unique, if you like), then tap Open chest.</col>");
    Window().open({ player });
    return;
  }
  Window().openChest(player);
}

function check({ player }) {
  if (isReal(player)) Window().open({ player });
}

/** The tile beside the chest "To chest" lands on. */
const landing = () => {
  const spot = location();
  return spot ? new core.Location(spot.getX() + LANDING[0], spot.getY() + LANDING[1], spot.getZ()) : null;
};

/** The window's "To chest": a teleport next to the chest, the arrow on it. */
function teleport(player) {
  const tile = landing();
  if (!tile) return false;
  player.getPacketSender().sendInterfaceRemoval(); // an open window counts as busy
  if (!core.TeleportHandler.checkReqs(player, tile)) return false;
  core.TeleportHandler.teleport(player, tile, core.TeleportType.NORMAL, false, () => {
    point(player);
    player.sendMessage("<col=2f8f2f>The Bounty chest: Open it for your waiting chest.</col>");
  });
  return true;
}

/** A bounty done, or a chest opened: the arrow follows what waits. */
const changed = ({ player }) => point(player);
const LOGIN_DELAY_TICKS = 8; // the client puts the arrow in its scene once the map has loaded
const login = ({ player }) => isReal(player) && core.TaskManager.submit(new core.CountdownTask(player, LOGIN_DELAY_TICKS, () => point(player)));

function attach(pluginApi) {
  core = pluginApi.core;
  defineChest();
  pluginApi.onObjectInteraction(CHEST.name, { Open: openChest, Check: check });
  pluginApi.onCustomEvent("idleworld:bounty-progress", changed);
  pluginApi.onCustomEvent("idleworld:bounty-chest-opened", changed);
  pluginApi.onPlayerLogin(login);
  pluginApi.onCustomEvent("gameframe:ready", changed);
}

module.exports = { attach, isAt, location, landing, teleport, playOpen, weekLine, point, CHEST, _test: { openChest, check } };
