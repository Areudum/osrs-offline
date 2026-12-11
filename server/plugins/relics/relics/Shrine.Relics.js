/**
 * Second Self's copy at the hub shrine (a visual only; the pay is SecondSelf.Relics.js): while you
 * are in the hub with an activity chosen, a copy of your character (your look and worn gear) stands
 * at the shrine beside the gilded altar (world/data/edgeville-hub.json `secondSelfShrine`) doing the
 * activity's animation, wrapped every few seconds in the ghostly glow the Ghost Raid's ghosts arrive
 * in. The client can't draw a player see-through, so the glow stands for it.
 *
 * The copy holds the activity's tool in its weapon slot (toolFor): the best axe, pickaxe or fishing
 * tool you own and have the level for (worn, carried or banked), else the best standard one for
 * your level, and works with that tool's own animation where it has one.
 *
 * The copy is a player bot (createBotPlayer, never saved), named "Second Self"; it leaves when you
 * leave the hub, change or lose the activity, or log out. Where bots may not spawn (world config
 * "PlayerBots:allowedActivities" without "second-self"), there is no copy.
 */
const Common = require("./Common.Relics");
const SecondSelf = require("./SecondSelf.Relics");
const HUB = require("../../world/data/edgeville-hub.json");

const BOT_NAME = "Second Self";
const BOT_ACTIVITY = "second-self";
const CHECK_TICKS = 10;
const NEAR_TILES = 40; // the hub, about: the copy is only there while you could see it
const ANIMATE_TICKS = 4;
const GLOW_TICKS = 16;
/** Marks the copy (not saved), so other content can leave it alone. */
const COPY_ATTRIBUTE = "relics:second-self-copy";

let api;
let core;
const copies = new Map(); // player -> { bot, key, animation, placed }

const spotanim = (name, fallback) => core.CacheDefinitions.getSpotanimId?.(name) ?? fallback;

/** The activity's animation: the net, harpoon, cage or rod, the axe, the pickaxe, a pickpocket or theft. */
function animationFor(spot) {
  const name = String(spot?.name ?? "");
  switch (spot?.skill) {
    case "Fishing":
      if (/lobster|crayfish/i.test(name)) return 619;
      if (/shark|swordfish|tuna|harpoon/i.test(name)) return 618;
      if (/sardine|herring|trout|salmon|pike|eel|bait|fly|rod|barbarian/i.test(name)) return 622;
      return 621;
    case "Woodcutting": return 879;
    case "Mining": return 625;
    case "Thieving": return spot.target?.kind === "spot" ? 881 : 832;
    case "Agility": return 828;
    case "Hunter": return 5212;
    default: return -1;
  }
}

const skillModule = (file) => {
  try {
    return require(`../../skills/${file}`);
  } catch {
    return null;
  }
};
const levelOf = (player, name) => {
  const skill = core?.Skill?.values?.().find((each) => each.getName?.() === name);
  return skill ? player.getSkillManager().getMaxLevel(skill) : 1;
};
const owns = (player, ids) => {
  try {
    return core.Bank.owns(player, ids);
  } catch {
    return false;
  }
};
const animationId = (animation) => (typeof animation === "number" ? animation : animation?.getId?.() ?? -1);

/**
 * The tool the copy holds for an activity, as { itemId, animation } (animation -1 keeps the
 * activity's own), or null for none (thieving, agility, hunter). The best one you own and have the
 * level for, else the best standard one for your level (an iron axe at level 1).
 */
function toolFor(player, spot) {
  const target = spot?.target ?? {};
  switch (spot?.skill) {
    case "Woodcutting": {
      const axes = skillModule("Woodcutting.plugin")?.AXES_BEST_FIRST ?? [];
      const level = levelOf(player, "Woodcutting");
      const usable = axes.filter((axe) => axe.requiredLevel <= level && !axe.felling && !axe.requiredFiremaking);
      const axe = usable.find((each) => owns(player, each.id)) ?? usable.find((each) => each.standard) ?? null;
      return axe ? { itemId: axe.id, animation: axe.animationId ?? -1 } : null;
    }
    case "Mining": {
      const pickaxes = skillModule("Mining.plugin")?.PICKAXES_DESC ?? [];
      const level = levelOf(player, "Mining");
      const usable = pickaxes.filter((pickaxe) => pickaxe.requiredLevel <= level);
      const pickaxe = usable.find((each) => owns(player, each.id)) ?? usable.find((each) => each.standard) ?? null;
      return pickaxe ? { itemId: pickaxe.id, animation: animationId(pickaxe.animation) } : null;
    }
    case "Fishing": {
      const Fishing = skillModule("Fishing.plugin");
      const definition = core?.NpcDefinition?.forId?.(target.npcId);
      let tool = null;
      try {
        tool = Fishing?.getSpotTool?.(target.npcId, definition, target.clickType) ?? null;
      } catch {
        tool = null;
      }
      if (!tool) return null;
      const level = levelOf(player, "Fishing");
      const variants = (tool.variants ?? []).filter((variant) => variant.ids?.length > 0 && variant.level <= level);
      const owned = variants.find((variant) => owns(player, variant.ids));
      const itemId = owned ? owned.ids.find((id) => owns(player, [id])) ?? owned.ids[0] : tool.id;
      return itemId > 0 ? { itemId, animation: -1 } : null;
    }
    default: return null;
  }
}

/** Whether the shrine should show the copy for this player now. */
function wanted(player) {
  if (!Common.isRealPlayer(player) || !Common.has(player, SecondSelf.NAME)) return false;
  const spot = SecondSelf.choice(player);
  if (!spot) return false;
  const at = player.getLocation?.();
  const shrine = HUB.secondSelfShrine;
  if (!at || !shrine || at.getZ() !== (shrine.z ?? 0) || player.getPrivateArea?.()) return false;
  return Math.max(Math.abs(at.getX() - shrine.x), Math.abs(at.getY() - shrine.y)) <= NEAR_TILES;
}

/** Your look and worn gear on the copy, with the activity's tool in its hand. */
function dress(bot, player, tool = null) {
  try {
    bot.getAppearance().setLookArray([...player.getAppearance().getLook()]);
  } catch {
    // the copy keeps its own look
  }
  const worn = player.getEquipment().getItems();
  for (let slot = 0; slot < worn.length; slot++) {
    const item = worn[slot];
    if (item && item.getId() > 0) bot.getEquipment().setItem(slot, new core.Item(item.getId(), Math.max(1, item.getAmount())));
  }
  if (tool) {
    const weapon = core.Equipment?.WEAPON_SLOT ?? 3;
    bot.getEquipment().setItem(weapon, new core.Item(tool.itemId, 1));
  }
  try {
    core.BonusManager.update(bot);
    core.WeaponInterfaceManager.assign(bot);
  } catch {
    // a bot without a client: only its looks matter
  }
  bot.getUpdateFlag().flag(core.Flag.APPEARANCE);
}

function spawn(player, spot) {
  const { createBotPlayer } = require("../../bots/behaviours/spawn/PlayerFactory.PlayerBots");
  const { ATTR_SKIP_PERSISTENCE } = require("../../bots/runtime/PersistenceConstants.PlayerBots");
  const shrine = HUB.secondSelfShrine;
  let bot = null;
  try {
    bot = createBotPlayer(BOT_NAME, new core.Location(shrine.x, shrine.y, shrine.z ?? 0), { api, activity: BOT_ACTIVITY, loadPersistence: false, saveRandomizedAppearance: false });
  } catch (error) {
    console.warn("[relics] Second Self copy", error?.message);
  }
  if (!bot) return null;
  bot.setPlayerBot?.(true);
  bot.setAttribute(ATTR_SKIP_PERSISTENCE, true);
  bot.setAttribute(COPY_ATTRIBUTE, true);
  const tool = toolFor(player, spot);
  dress(bot, player, tool);
  try { api.emitPlayerLogin({ player: bot, username: BOT_NAME }); } catch (error) { console.warn("[relics] Second Self copy login", error?.message); }
  const animation = tool?.animation > 0 ? tool.animation : animationFor(spot);
  return { bot, key: spot.key, animation, tool: tool?.itemId ?? -1, placed: false };
}

function remove(player) {
  const copy = copies.get(player);
  if (!copy) return;
  copies.delete(player);
  const queue = api.getWorld().getAddPlayerQueue();
  const queued = queue.indexOf(copy.bot);
  if (queued >= 0) {
    queue.splice(queued, 1);
    return;
  }
  copy.bot.getForcedLogoutTimer?.()?.start?.(0);
  copy.bot.requestLogout?.();
}

/** Each tick of a player's: the copy comes, works (animation, the glow) and goes. */
function process({ player }) {
  if (player?.getAttribute?.(COPY_ATTRIBUTE) === true) return;
  const cycle = core.World.getProcessCycle();
  let copy = copies.get(player);
  if (cycle % CHECK_TICKS === 0) {
    const spot = wanted(player) ? SecondSelf.choice(player) : null;
    if (copy && (!spot || copy.key !== spot.key)) {
      remove(player);
      copy = null;
    }
    if (!copy && spot) {
      copy = spawn(player, spot);
      if (copy) copies.set(player, copy);
    }
  }
  if (!copy || copy.bot.isRegistered?.() !== true) return;
  const shrine = HUB.secondSelfShrine;
  if (!copy.placed) {
    copy.placed = true;
    copy.bot.moveTo(new core.Location(shrine.x, shrine.y, shrine.z ?? 0));
    copy.bot.performGraphic(new core.Graphic(spotanim("nzone_ghost_move", 1188)));
  }
  if (copy.animation >= 0 && cycle % ANIMATE_TICKS === 0) copy.bot.performAnimation(new core.Animation(copy.animation));
  if (cycle % GLOW_TICKS === 0) copy.bot.performGraphic(new core.Graphic(spotanim("nzone_ghost_move", 1188)));
}

function attach(pluginApi) {
  api = pluginApi;
  core = pluginApi.core;
  pluginApi.onPlayerProcess(process);
  pluginApi.onPlayerLogout(({ player }) => remove(player));
}

module.exports = { attach, animationFor, toolFor, wanted, spawn, remove, copies, BOT_NAME, COPY_ATTRIBUTE };
