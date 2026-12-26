/**
 * The companion in the world: in its gear by the Guildmaster while the player is in the hub, and
 * beside the player in the autopilot's boss fights: from the Boss log's Idle button it teleports along,
 * leaving the hub as the player does and landing beside them. Those are the fights with nobody else's rules in
 * them: a boss fought for real picks its targets among the players there, so the companion's hits
 * show on it but it doesn't stand in its room.
 *
 * It is a player bot (createBotPlayer, never saved) that nothing can attack, spawned when it can be
 * seen and gone as soon as it can't. In a fight it wears the set it fights in, else its strongest. At 99 it
 * wears the skillcape of that style, over what it really wears.
 */
const State = require("./State.Companion");
const Gear = require("./Gear.Companion");
const Fight = require("./Fight.Companion");
const HUB = require("../../world/data/edgeville-hub.json");

const BOT_ACTIVITY = "companion";
const COPY_ATTRIBUTE = "companion:bot";
const CHECK_TICKS = 5;
const NEAR_TILES = 40;
/** Where it stands in the hub, beside the Guildmaster (a lamp is on the next tile north). */
const GUILDMASTER = HUB.npcs.find((npc) => npc.role === "open:companion");
const PLACES = [[-1, 0]];
/** Beside a fighting player, the first free tiles. */
const AROUND = [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [-1, 1], [1, -1], [-1, -1], [2, 0], [-2, 0]];
/** Its teleport, as the player's own; and the Attack, Ranging and Magic capes (t). */
const TELEPORT = { animation: 714, graphic: 111, height: 92 };
const CAPES = { melee: 9748, ranged: 9757, magic: 9763 };

let api;
let core;
const copies = new Map(); // player -> Map(companion key -> { bot, look, spot, animateAt })
const cycle = () => core.World.getProcessCycle();

/** Where it should be seen now: "hub", an autopilot fight, or null. */
function sceneOf(player) {
  const location = player.getLocation?.();
  if (!location) return null;
  const fight = Fight.sceneNow(player);
  if (fight?.landed) return { fight, keys: fight.names };
  if (player.getPrivateArea?.()) return null;
  const hub = GUILDMASTER;
  if (!hub || location.getZ() !== 0 || Math.max(Math.abs(location.getX() - hub.x), Math.abs(location.getY() - hub.y)) > NEAR_TILES) return null;
  const companion = State.companionOf(player);
  return { fight: null, keys: companion && !companion.trip ? [companion.key] : [] };
}

/** The set it's seen in: the fight's, else the strongest that has a weapon, else the strongest. */
function styleOf(companion, scene = null) {
  const wanted = scene?.fight?.style();
  if (wanted) return wanted;
  const styles = Gear.armedStyles(companion);
  return [...(styles.length ? styles : State.STYLES)].sort((a, b) => Gear.powerOf(companion, b) - Gear.powerOf(companion, a))[0];
}
/** What it is seen in: [[slot, item id]], with the cape at 99. */
function outfit(companion, style = styleOf(companion)) {
  const worn = Object.entries(companion.sets[style]).map(([slot, id]) => [Number(slot), id]);
  if (!State.can(State.levelOf(companion), "master")) return worn;
  return [...worn.filter(([slot]) => slot !== core.Equipment.CAPE_SLOT), [core.Equipment.CAPE_SLOT, CAPES[style]]];
}

function spotFor(player, scene, index) {
  if (!scene.fight) return new core.Location(GUILDMASTER.x + PLACES[index][0], GUILDMASTER.y + PLACES[index][1], 0);
  const at = player.getLocation();
  const area = player.getPrivateArea?.() ?? null;
  const free = AROUND.map(([x, y]) => new core.Location(at.getX() + x, at.getY() + y, at.getZ())).filter((tile) => !blocked(tile, area) && steps(at, tile, area));
  return free[index] ?? null;
}
function blocked(tile, area) {
  try { return core.RegionManager.blocked(tile, area) === true; } catch { return false; }
}

function spawn(player, member, look, spot) {
  const { createBotPlayer } = require("../../bots/behaviours/spawn/PlayerFactory.PlayerBots");
  const { ATTR_SKIP_PERSISTENCE } = require("../../bots/runtime/PersistenceConstants.PlayerBots");
  let bot = null;
  try {
    bot = createBotPlayer(member.name, spot, { api, activity: BOT_ACTIVITY, loadPersistence: false, saveRandomizedAppearance: false });
  } catch (error) {
    console.warn("[companion]", error?.message);
  }
  if (!bot) return null;
  bot.setPlayerBot?.(true);
  bot.setAttribute(ATTR_SKIP_PERSISTENCE, true);
  bot.setAttribute(COPY_ATTRIBUTE, true);
  bot.setUntargetable(true);
  bot.getAppearance().setLookArray([...State.lookOf(member)]);
  for (const [slot, id] of look) bot.getEquipment().setItem(slot, new core.Item(id, 1));
  try {
    core.BonusManager.update(bot);
    core.WeaponInterfaceManager.assign(bot);
  } catch {
    // a bot without a client: only its looks matter
  }
  bot.getUpdateFlag().flag(core.Flag.APPEARANCE);
  try { api.emitPlayerLogin({ player: bot, username: member.name }); } catch (error) { console.warn("[companion] login", error?.message); }
  return { bot, spot, placed: false, animateAt: 0 };
}

/** Whether nothing (a wall, a closed door) stands between two tiles. */
function steps(from, to, area) {
  try { return core.RegionManager.canMovestart(from, to, 1, 1, area) !== false; } catch { return true; }
}
/** A normal teleport's cast. */
function teleports(bot) {
  try {
    bot.performAnimation(new core.Animation(TELEPORT.animation));
    bot.performGraphic(new core.Graphic(TELEPORT.graphic, 0, TELEPORT.height));
  } catch { /* a bot without a client */ }
}

function dismiss(copy) {
  // It only stood in the player's instance to be seen there: the instance never counted it in.
  if (copy.area && copy.bot.getArea?.() === copy.area) copy.bot.setArea(null);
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

/** Whether it should be seen, where and in what; what changed comes and goes. */
function refresh(player) {
  const scene = sceneOf(player);
  const shown = copies.get(player);
  if (!scene || !scene.keys.length) {
    if (shown) remove(player);
    return;
  }
  const now = shown ?? new Map();
  const area = player.getPrivateArea?.() ?? null;
  const arrives = ![...now.values()].some((copy) => copy.place === "fight");
  const wanted = scene.keys.map((key) => State.companionOf(player)).filter(Boolean);
  const place = scene.fight ? "fight" : "hub";
  for (const [key, copy] of now) {
    const member = wanted.find((one) => one.key === key);
    const look = member ? JSON.stringify([member.name, outfit(member, styleOf(member, scene))]) : null;
    if (look === copy.look && copy.place === place && copy.area === area && (!scene.fight || near(copy.spot, player.getLocation(), 3))) continue;
    dismiss(copy);
    now.delete(key);
  }
  wanted.forEach((member, index) => {
    if (now.has(member.key)) return;
    const taken = [...now.values()].map((copy) => copy.spot);
    const spot = scene.fight ? [0, 1, 2, 3, 4].map((step) => spotFor(player, scene, step)).find((tile) => tile && !taken.some((other) => same(other, tile))) : spotFor(player, scene, index);
    if (!spot) return;
    const look = outfit(member, styleOf(member, scene));
    const copy = spawn(player, member, look, spot);
    if (copy) now.set(member.key, { ...copy, place, area, arrives: scene.fight && arrives, look: JSON.stringify([member.name, look]) });
  });
  if (now.size) copies.set(player, now);
  else copies.delete(player);
}

/** Each tick of a player's. */
function process(player) {
  if (!copies.has(player) && !State.hasOne(player)) return;
  const fight = Fight.sceneNow(player);
  // At once when a fight begins, ends or moves into another instance; else now and then.
  const [first] = copies.get(player)?.values() ?? [];
  const beside = first?.place === "fight";
  if (cycle() % CHECK_TICKS === 0 || beside !== !!fight?.landed || (beside && first.area !== (player.getPrivateArea?.() ?? null))) refresh(player);
  const shown = copies.get(player);
  if (!shown) return;
  for (const [key, copy] of shown) {
    const { bot } = copy;
    if (bot.isRegistered?.() !== true) continue;
    if (!copy.placed) {
      copy.placed = true;
      bot.moveTo(copy.spot);
      if (copy.arrives) teleports(bot);
    }
    if (copy.area && bot.getArea?.() !== copy.area) bot.setArea(copy.area);
    // The player is on their way: it teleports off beside them.
    if (copy.place === "hub" && fight && !copy.leaves) {
      copy.leaves = true;
      teleports(bot);
    }
    if (copy.place !== "fight" || !fight) {
      if (copy.place === "hub") bot.setPositionToFace?.(new core.Location(GUILDMASTER.x, GUILDMASTER.y - 3, 0));
      continue;
    }
    if (!fight.npc) continue;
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

module.exports = { attach, process, refresh, remove, cycle, styleOf, outfit, copies, COPY_ATTRIBUTE };
