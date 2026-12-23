/**
 * The companions in the world: in their gear by the Guildmaster while the player is in the hub, and
 * beside the player in the autopilot's boss fights. Those are the fights with nobody else's rules in
 * them: a boss fought for real picks its targets among the players there, so the companions' hits
 * show on it but they don't stand in its room.
 *
 * Each is a player bot (createBotPlayer, never saved) that nothing can attack, spawned when it can be
 * seen and gone as soon as it can't: at most three, none anywhere else. At 99 they wear a cape of
 * accomplishment for their style, over what they really wear.
 */
const Roster = require("./Roster.Squad");
const Gear = require("./Gear.Squad");
const Fight = require("./Fight.Squad");
const HUB = require("../../world/data/edgeville-hub.json");

const BOT_ACTIVITY = "squad";
const COPY_ATTRIBUTE = "squad:companion";
const CHECK_TICKS = 5;
const NEAR_TILES = 40;
/** Where they stand in the hub, beside the Guildmaster. */
const GUILDMASTER = HUB.npcs.find((npc) => npc.role === "open:squad");
const PLACES = [[-1, 1], [1, 1], [0, 2]];
/** Beside a fighting player, the first free tiles. */
const AROUND = [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [-1, 1], [1, -1], [-1, -1], [2, 0], [-2, 0]];
/** Attack, Ranging and Magic capes (t). */
const CAPES = { melee: 9748, ranged: 9757, magic: 9763 };

let api;
let core;
const copies = new Map(); // player -> Map(companion key -> { bot, look, spot, animateAt })
const cycle = () => core.World.getProcessCycle();

/** Where the companions should be seen now: "hub", an autopilot fight, or null. */
function sceneOf(player) {
  const location = player.getLocation?.();
  if (!location || player.getPrivateArea?.()) return null;
  const fight = Fight.simulatedNow(player);
  if (fight?.names.length) return { fight, keys: fight.names };
  const hub = GUILDMASTER;
  if (!hub || location.getZ() !== 0 || Math.max(Math.abs(location.getX() - hub.x), Math.abs(location.getY() - hub.y)) > NEAR_TILES) return null;
  return { fight: null, keys: Roster.membersOf(player).filter(({ trip }) => !trip).map(({ key }) => key) };
}

/** What a companion is seen in: [[slot, item id]], with the cape at 99. */
function outfit(player, member) {
  const worn = Object.entries(member.worn).map(([slot, { id }]) => [Number(slot), id]);
  if (Roster.levelOf(member) < Roster.DATA.masterLevel) return worn;
  const cape = CAPES[Gear.styleOf(player, member)];
  return [...worn.filter(([slot]) => slot !== core.Equipment.CAPE_SLOT), [core.Equipment.CAPE_SLOT, cape]];
}

function spotFor(player, scene, index) {
  if (!scene.fight) return new core.Location(GUILDMASTER.x + PLACES[index][0], GUILDMASTER.y + PLACES[index][1], 0);
  const at = player.getLocation();
  const free = AROUND.map(([x, y]) => new core.Location(at.getX() + x, at.getY() + y, at.getZ())).filter((tile) => !blocked(tile));
  return free[index] ?? null;
}
function blocked(tile) {
  try { return core.RegionManager.blocked(tile, null) === true; } catch { return false; }
}

function spawn(player, member, look, spot) {
  const { createBotPlayer } = require("../../bots/behaviours/spawn/PlayerFactory.PlayerBots");
  const { ATTR_SKIP_PERSISTENCE } = require("../../bots/runtime/PersistenceConstants.PlayerBots");
  let bot = null;
  try {
    bot = createBotPlayer(member.name, spot, { api, activity: BOT_ACTIVITY, loadPersistence: false, saveRandomizedAppearance: false });
  } catch (error) {
    console.warn("[squad] companion", error?.message);
  }
  if (!bot) return null;
  bot.setPlayerBot?.(true);
  bot.setAttribute(ATTR_SKIP_PERSISTENCE, true);
  bot.setAttribute(COPY_ATTRIBUTE, true);
  bot.setUntargetable(true);
  bot.getAppearance().setLookArray([...Roster.infoOf(member.key).look]);
  for (const [slot, id] of look) bot.getEquipment().setItem(slot, new core.Item(id, 1));
  try {
    core.BonusManager.update(bot);
    core.WeaponInterfaceManager.assign(bot);
  } catch {
    // a bot without a client: only its looks matter
  }
  bot.getUpdateFlag().flag(core.Flag.APPEARANCE);
  try { api.emitPlayerLogin({ player: bot, username: member.name }); } catch (error) { console.warn("[squad] companion login", error?.message); }
  return { bot, spot, placed: false, animateAt: 0 };
}

function dismiss(copy) {
  const queue = api.getWorld().getAddPlayerQueue();
  const queued = queue.indexOf(copy.bot);
  if (queued >= 0) {
    queue.splice(queued, 1);
    return;
  }
  copy.bot.getForcedLogoutTimer?.()?.start?.(0);
  copy.bot.requestLogout?.();
}
function remove(player) {
  for (const copy of copies.get(player)?.values() ?? []) dismiss(copy);
  copies.delete(player);
}

const same = (a, b) => a && b && a.getX() === b.getX() && a.getY() === b.getY() && a.getZ() === b.getZ();
const near = (a, b, tiles) => a.getZ() === b.getZ() && Math.max(Math.abs(a.getX() - b.getX()), Math.abs(a.getY() - b.getY())) <= tiles;

/** Who should be seen, where and in what; what changed comes and goes. */
function refresh(player) {
  const scene = sceneOf(player);
  const shown = copies.get(player);
  if (!scene || !scene.keys.length) {
    if (shown) remove(player);
    return;
  }
  const now = shown ?? new Map();
  const wanted = scene.keys.map((key) => Roster.memberOf(player, key)).filter(Boolean);
  const place = scene.fight ? "fight" : "hub";
  for (const [key, copy] of now) {
    const member = wanted.find((one) => one.key === key);
    const look = member ? JSON.stringify([member.name, outfit(player, member)]) : null;
    if (look === copy.look && copy.place === place && (!scene.fight || near(copy.spot, player.getLocation(), 3))) continue;
    dismiss(copy);
    now.delete(key);
  }
  wanted.forEach((member, index) => {
    if (now.has(member.key)) return;
    const taken = [...now.values()].map((copy) => copy.spot);
    const spot = scene.fight ? [0, 1, 2, 3, 4].map((step) => spotFor(player, scene, step)).find((tile) => tile && !taken.some((other) => same(other, tile))) : spotFor(player, scene, index);
    if (!spot) return;
    const look = outfit(player, member);
    const copy = spawn(player, member, look, spot);
    if (copy) now.set(member.key, { ...copy, place, look: JSON.stringify([member.name, look]) });
  });
  if (now.size) copies.set(player, now);
  else copies.delete(player);
}

/** Each tick of a player's. */
function process(player) {
  if (cycle() % CHECK_TICKS === 0 && (copies.has(player) || player.getAttribute(Roster.STATE_ATTRIBUTE)?.members?.length)) refresh(player);
  const shown = copies.get(player);
  if (!shown) return;
  const fight = Fight.simulatedNow(player);
  for (const [key, copy] of shown) {
    const { bot } = copy;
    if (bot.isRegistered?.() !== true) continue;
    if (!copy.placed) {
      copy.placed = true;
      bot.moveTo(copy.spot);
    }
    if (copy.place !== "fight" || !fight) {
      if (copy.place === "hub") bot.setPositionToFace?.(new core.Location(GUILDMASTER.x, GUILDMASTER.y - 3, 0));
      continue;
    }
    bot.setMobileInteraction?.(fight.npc);
    const speed = fight.speed(key);
    if (!(speed > 0) || cycle() < copy.animateAt || fight.npc.isRegistered?.() !== true) continue;
    copy.animateAt = cycle() + speed;
    try { bot.performAnimation(new core.Animation(bot.getAttackAnim(fight.npc))); } catch { /* it stands there */ }
  }
}

function attach(pluginApi) {
  api = pluginApi;
  core = pluginApi.core;
  pluginApi.onPlayerLogout(({ player }) => remove(player));
}

module.exports = { attach, process, refresh, remove, cycle, outfit, copies, COPY_ATTRIBUTE };
