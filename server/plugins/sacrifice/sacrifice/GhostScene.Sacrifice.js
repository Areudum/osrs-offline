"use strict";

/**
 * Ghost Raid's trip (custom, not OSRS): a short teleport into the raid's loot room, a private copy
 * of it, where four ghosts in full raid gear walk in beside you; you open your own chest with the
 * raid's own chest code and loot window; the ghosts wave and fade, and a teleport takes you back to
 * where you were, the autopilot picking its run back up.
 *
 * Rooms (each raid's own tiles, ids and varbits, read from its reward code):
 * - Theatre of Blood: Verzik Vitur's vault, a private copy of its static tiles. Five monumental
 *   chests, yours (slot 0) purple when it holds a unique; it opens to the vault's loot window (23).
 * - Tombs of Amascut: the burial chamber's corridor and vault, a private copy of its static tiles.
 *   Your chest (slot 0) holds the loot; with a unique the sarcophagus burns purple and opens to it.
 *   The loot window is the Tombs' own (771).
 * - Chambers of Xeric: the Great Olm's chamber copied from the cache's raid map (as the raid copies
 *   it), the Olm gone, its exit open, the ancient chest in place and its light purple or white. The
 *   loot window is the chest's own (539), fed through "cox:reward-holder".
 *
 * The chest as rolled is kept on the player ("sacrifice:ghost-raid-chest") from the moment the trip
 * starts until it ends, so a crash or a closed page leaves it waiting: the next login puts you back
 * where you were (the autopilot resumes there) and the Sacrifice menu offers the chest again, what's
 * left of it if it was already open. Whatever is still in the chest as the ghosts leave goes to the
 * bank. Unclaimed loot from a real raid in that raid's chest is banked as yours opens, so the two
 * never mix.
 *
 * The ghosts are player bots (createBotPlayer, never saved). Where bots may not spawn (world config
 * "PlayerBots:allowedActivities" without "ghost-raid"), the trip goes on without them.
 */

const Favour = require("./Favour.Sacrifice");

const PENDING_ATTRIBUTE = "sacrifice:ghost-raid-chest";
const AUTOPILOT_RESUME = "autopilot:resume"; // the autopilot's saved run (Autopilot.IdleWorld.js)
const TELEPORT_TICKS = 3;
const CLOSED_GRACE_TICKS = 5; // the loot window closed this long (not reopened): the ghosts leave
const GHOSTS = 4;
const BOT_ACTIVITY = "ghost-raid";

let api;
let core;
const scenes = new Map(); // player -> the trip under way

const seq = (name, fallback) => core.CacheDefinitions.getSeqId?.(name) ?? fallback;
const spot = (name, fallback) => core.CacheDefinitions.getSpotanimId?.(name) ?? fallback;
const pick = (list) => list[Math.floor(Math.random() * list.length)];
const clone = (loot) => (loot ?? []).filter((e) => e && e.id >= 0 && e.amount > 0).map((e) => ({ id: e.id, amount: e.amount }));
const sameLoot = (a, b) => JSON.stringify(clone(a)) === JSON.stringify(clone(b));
const loc = (x, y, z = 0) => new core.Location(x, y, z);

function message(player, text) {
  player.sendMessage(`<col=b8c8ff>${text}</col>`);
}

function pendingOf(player) {
  const pending = player.getAttribute(PENDING_ATTRIBUTE);
  return pending && typeof pending === "object" && STAGES[pending.raid] ? pending : null;
}

function savePending(player, pending) {
  player.setAttribute(PENDING_ATTRIBUTE, pending ? { ...pending, loot: clone(pending.loot) } : null);
}

function bank(player, loot) {
  for (const { id, amount } of clone(loot)) player.getBank(core.Bank.getTabForItem(player, id)).add(new core.Item(id, amount), true);
}

function placeObject(area, id, tile, face = 0, type = 10) {
  const object = new core.GameObject(id, tile, type, face, area);
  core.ObjectManager.register(object, true);
  return object;
}

const at = (object, tile) => object?.getLocation?.()?.getX() === tile.getX() && object.getLocation().getY() === tile.getY();

// ---------------------------------------------------------------- the rooms

/** A private copy of a room's static tiles (the raids' own areas do the same). */
function staticRoom(name, box) {
  class GhostRoom extends core.PrivateArea {
    constructor() { super([new core.Boundary(box.minX, box.maxX, box.minY, box.maxY, box.z ?? 0)]); }
    getName() { return name; }
    isMulti() { return false; }
    allowSummonPet() { return false; }
  }
  return new GhostRoom();
}

const tob = () => require("../../minigames/tob/Rewards.TheatreOfBlood");
const toaRewards = () => require("../../minigames/toa/Rewards.TombsOfAmascut");
const toaLoot = () => require("../../minigames/toa/Loot.TombsOfAmascut");
const toaShared = () => require("../../minigames/toa/Shared.TombsOfAmascut");
const cox = () => require("../../minigames/cox/Rewards.ChambersOfXeric");
const coxShared = () => require("../../minigames/cox/Shared.ChambersOfXeric");

const STAGES = {
  /** Verzik Vitur's vault: its entrance to the south, the five chests to the north (Rewards.TheatreOfBlood). */
  tob: {
    createArea: () => staticRoom("Verzik Vitur's Vault", { minX: 3216, maxX: 3263, minY: 4296, maxY: 4343 }),
    arrive: () => loc(3237, 4307),
    ghostSpots: () => [loc(3239, 4327), loc(3227, 4327), loc(3227, 4323), loc(3239, 4323)],
    build(scene) {
      const { CHESTS, CHEST_STATE } = tob();
      const unique = scene.pending.unique != null;
      scene.chests = CHESTS.map((chest) => placeObject(scene.area, chest.id, loc(chest.x, chest.y, chest.z), chest.face));
      const sender = scene.player.getPacketSender();
      CHESTS.forEach((chest, slot) => sender.sendVarbit(chest.varbit,
        slot === 0 ? (unique ? CHEST_STATE.MINE_UNIQUE : CHEST_STATE.MINE) : CHEST_STATE.OTHERS));
    },
    chestOf(scene, event) {
      const index = tob().CHESTS.findIndex((chest) => at(event.object, loc(chest.x, chest.y)));
      return index === -1 ? null : index === 0 ? "mine" : "other";
    },
    otherChest: "This isn't your chest!",
    open(scene, loot) {
      const Rewards = tob();
      const chest = Rewards.CHESTS[0];
      scene.player.performAnimation(new core.Animation(Rewards.OPEN_ANIMATION));
      core.ObjectManager.deregister(scene.chests[0], true);
      scene.chests[0] = placeObject(scene.area, scene.pending.unique != null ? Rewards.OPENED.UNIQUE : Rewards.OPENED.REGULAR,
        loc(chest.x, chest.y, chest.z), chest.face);
      Rewards.setLoot(scene.player, loot);
      Rewards.openLoot(scene.player);
    },
    reopen: (scene) => tob().openLoot(scene.player),
    container: (scene) => tob().lootOf(scene.player),
    clear: (player) => tob().setLoot(player, []),
    lootOpen: (scene) => scene.player.getInterfaceId?.() === tob().INTERFACE,
  },

  /** The burial chamber: in at the corridor's north end, the vault to the south (Rewards.TombsOfAmascut). */
  toa: {
    createArea: () => staticRoom("Tombs of Amascut", { minX: 3664, maxX: 3699, minY: 5128, maxY: 5183 }),
    arrive: () => loc(3680, 5170),
    ghostSpots: () => [loc(3677, 5144), loc(3682, 5144), loc(3676, 5146), loc(3683, 5146)],
    build(scene) {
      const Rewards = toaRewards();
      const unique = scene.pending.unique != null;
      const sender = scene.player.getPacketSender();
      sender.sendVarbit(Rewards.VARBIT_CHEST_FULL, 1);
      sender.sendVarbit(Rewards.VARBIT_SARCOPHAGUS, unique ? Rewards.SARCOPHAGUS_STATE.MINE : Rewards.SARCOPHAGUS_STATE.NONE);
      Rewards.SLOT_CHESTS.forEach(([, varbit], slot) => sender.sendVarbit(varbit,
        slot === 0 ? Rewards.CHEST_STATE.MINE : Rewards.CHEST_STATE.EMPTY));
    },
    chestOf(scene, event) {
      const Rewards = toaRewards();
      const id = event.objectId ?? event.object?.getId?.();
      if (Rewards.SARCOPHAGUS_IDS.has(id)) return scene.pending.unique != null ? "mine" : "sealed";
      if (!Rewards.CHEST_IDS.has(id)) return null;
      return id === Rewards.SLOT_CHESTS[0][0] ? "mine" : "other";
    },
    otherChest: "That chest belongs to someone else.",
    sealedChest: "The sarcophagus is sealed shut.",
    open(scene, loot) {
      const Rewards = toaRewards();
      toaLoot().setLoot(scene.player, loot);
      if (scene.pending.unique != null) Rewards.announceUnique(null, scene.player, scene.pending.unique);
      Rewards.openLoot(scene.player);
    },
    reopen: (scene) => toaRewards().openLoot(scene.player),
    container: (scene) => toaLoot().lootOf(scene.player),
    clear(player) {
      toaLoot().setLoot(player, []);
      player.getPacketSender().sendVarbit(toaRewards().VARBIT_CHEST_FULL, 0);
    },
    lootOpen: (scene) => scene.player.getPacketSender().isSubInterfaceOpen?.(toaShared().INTERFACE.LOOT) === true,
  },

  /**
   * The Great Olm's chamber, 5x7 chunks copied from (402, 713) on the cache's map as the raid copies
   * it (Map.ChambersOfXeric). Olm's ids and tiles (Olm.ChambersOfXeric): the chest crystal 30027
   * becomes the ancient chest 30028 at (3233, 5751); the exit crystal 30018 at (3232, 5749) gives way
   * to four open 29733 tiles. In at the chamber's middle, the chest to the north.
   */
  cox: {
    createArea() {
      const map = new core.TemplatedInstanceArea(COX_OLM.width, COX_OLM.height);
      for (let z = 0; z < 4; z++) {
        for (let x = 0; x < COX_OLM.width; x++) {
          for (let y = 0; y < COX_OLM.height; y++) {
            map.setChunk(z, x, y, { sourceChunkX: COX_OLM.chunkX + x, sourceChunkY: COX_OLM.chunkY + y, sourcePlane: z, rotation: 0 });
          }
        }
      }
      map.getName = () => "Chambers of Xeric";
      map.allowSummonPet = () => false;
      return map;
    },
    arrive: (area) => coxTile(area, 3232, 5736),
    ghostSpots: (area) => [coxTile(area, 3230, 5746), coxTile(area, 3236, 5746), coxTile(area, 3229, 5744), coxTile(area, 3237, 5744)],
    build(scene) {
      const map = scene.area;
      const Shared = coxShared();
      const chestTile = coxTile(map, ...COX_OLM.chest);
      const crystal = map.getTemplateObjects(chestTile).find((object) => object.getId() === COX_OLM.chestCrystal);
      scene.chests = [crystal ? Shared.replaceObject(map, crystal, COX_OLM.chestId) : placeObject(map, COX_OLM.chestId, chestTile)];
      const exitTile = coxTile(map, ...COX_OLM.exit);
      const exit = map.getTemplateObjects(exitTile).find((object) => object.getId() === COX_OLM.exitCrystal);
      if (exit) {
        core.ObjectManager.deregister(exit, true);
        for (let dx = 0; dx < 2; dx++) {
          for (let dy = 0; dy < 2; dy++) placeObject(map, COX_OLM.exitOpen, loc(exitTile.getX() + dx, exitTile.getY() + dy, 0));
        }
      }
      scene.holder = { rewards: new Map() };
      const { LIGHT } = cox();
      scene.player.getPacketSender().sendVarbit(Shared.VARBIT.REWARD_LIGHT, scene.pending.unique != null ? LIGHT.PURPLE : LIGHT.WHITE);
    },
    chestOf(scene, event) {
      const id = event.objectId ?? event.object?.getId?.();
      return id === COX_OLM.chestId || id === COX_OLM.chestCrystal ? "mine" : null;
    },
    open(scene, loot) {
      scene.holder.rewards.set(scene.player.getUsername(), loot);
      cox().openChest({ player: scene.player });
    },
    reopen: (scene) => cox().openChest({ player: scene.player }),
    container: (scene) => scene.holder?.rewards.get(scene.player.getUsername()) ?? [],
    clear(player) {
      const scene = scenes.get(player);
      scene?.holder?.rewards.set(player.getUsername(), []);
      player.getPacketSender().sendVarbit(coxShared().VARBIT.REWARD_LIGHT, 0);
    },
    lootOpen: (scene) => scene.player.getInterfaceId?.() === cox().INTERFACE.REWARDS,
  },
};

const COX_OLM = {
  chunkX: 402, chunkY: 713, width: 5, height: 7,
  chest: [3233, 5751], chestCrystal: 30027, chestId: 30028,
  exit: [3232, 5749], exitCrystal: 30018, exitOpen: 29733,
};

function coxTile(map, x, y) {
  return map.tile(x - COX_OLM.chunkX * 8, y - COX_OLM.chunkY * 8, 0);
}

// ---------------------------------------------------------------- the ghosts

function ghostNames(raid) {
  const boss = Favour.DATA.ghostRaids.find((entry) => entry.key === raid)?.boss ?? "";
  const names = Favour.DATA.ghostNames.filter((name) => !boss || !name.includes(boss));
  for (let i = names.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [names[i], names[j]] = [names[j], names[i]];
  }
  return names;
}

function dressGhost(bot, gear) {
  const skills = bot.getSkillManager();
  for (const skill of core.Skill.values()) {
    skills.setMaxLevels(skill, 99, false).setCurrentLevel(skill, 99, false).setExperiences(skill, core.SkillManager.getExperienceForLevel(99), false);
  }
  for (const name of gear) {
    const id = core.ItemIdentifiers[name];
    const slot = Number.isInteger(id) ? core.CacheDefinitions.getItem(id)?.wearPos : undefined;
    if (!Number.isInteger(slot) || slot < 0) continue;
    const ammo = slot === 13;
    bot.getEquipment().setItem(slot, new core.Item(id, ammo ? 500 : 1));
  }
  try {
    core.BonusManager.update(bot);
    core.WeaponInterfaceManager.assign(bot);
  } catch (e) { /* a bot without a client: bonuses only matter for its looks */ }
  bot.getUpdateFlag().flag(core.Flag.APPEARANCE);
}

function spawnGhosts(scene) {
  const { createBotPlayer } = require("../../bots/behaviours/spawn/PlayerFactory.PlayerBots");
  const { ATTR_SKIP_PERSISTENCE } = require("../../bots/runtime/PersistenceConstants.PlayerBots");
  const gear = Favour.DATA.ghostGear ?? [];
  const spawn = scene.stage.arrive(scene.area);
  for (const name of ghostNames(scene.pending.raid)) {
    if (scene.ghosts.length >= GHOSTS) break;
    let bot = null;
    try {
      bot = createBotPlayer(name, spawn, { api, activity: BOT_ACTIVITY, loadPersistence: false, saveRandomizedAppearance: false });
    } catch (e) {
      console.warn("[sacrifice] ghost", e?.message);
    }
    if (!bot) continue;
    bot.setPlayerBot?.(true);
    bot.setAttribute(ATTR_SKIP_PERSISTENCE, true);
    bot.setAttribute(GHOST_ATTRIBUTE, true);
    dressGhost(bot, gear[scene.ghosts.length % Math.max(1, gear.length)] ?? []);
    scene.ghosts.push({ bot, spot: scene.stage.ghostSpots(scene.area)[scene.ghosts.length], adopted: false });
    try { api.emitPlayerLogin({ player: bot, username: name }); } catch (e) { console.warn("[sacrifice] ghost login", e?.message); }
  }
}
/** Marks the Ghost Raid's bots (not saved), so other content can leave them alone. */
const GHOST_ATTRIBUTE = "sacrifice:ghost";

/** Once the world has taken a ghost in, it joins the room (the private copy) where it was spawned. */
function adoptGhosts(scene) {
  for (const ghost of scene.ghosts) {
    const { bot } = ghost;
    if (ghost.adopted || bot.isRegistered?.() !== true) continue;
    ghost.adopted = true;
    if (bot.getArea?.() !== scene.area) scene.area.enter(bot);
    bot.moveTo(scene.stage.arrive(scene.area));
    bot.performGraphic(new core.Graphic(spot("nzone_ghost_move", 1188)));
  }
}

function walkGhosts(scene) {
  const { PathFinder } = require("../../../src/main/typescript/elvarg/game/model/movement/path/PathFinder");
  for (const ghost of scene.ghosts) {
    if (!ghost.adopted || !ghost.spot) continue;
    try { PathFinder.calculateWalkRoute(ghost.bot, ghost.spot.getX(), ghost.spot.getY(), true); } catch (e) { /* no route: it stays put */ }
  }
}

function ghostsSay(scene, kind, { animation = null, only = null } = {}) {
  const lines = Favour.DATA.ghostLines?.[kind] ?? [];
  scene.ghosts.forEach((ghost, index) => {
    if (only !== null && index !== only) return;
    if (ghost.bot.isRegistered?.() !== true) return;
    if (lines.length) ghost.bot.forceChat(index < lines.length ? lines[index] : pick(lines));
    if (animation !== null) ghost.bot.performAnimation(new core.Animation(animation));
  });
}

function removeGhosts(scene) {
  const queue = api.getWorld().getAddPlayerQueue();
  for (const { bot } of scene.ghosts) {
    const queued = queue.indexOf(bot);
    if (queued >= 0) {
      queue.splice(queued, 1);
      continue;
    }
    bot.getForcedLogoutTimer?.()?.start?.(0);
    bot.requestLogout?.();
  }
  scene.ghosts = [];
}

// ---------------------------------------------------------------- the trip

function teleportOut(player) {
  player.getMovementQueue().setBlockMovement(true).reset();
  player.getCombat?.()?.reset?.();
  player.performAnimation(new core.Animation(seq("human_castteleport", 714)));
  player.performGraphic(new core.Graphic(spot("teleport_casting", 111)));
}

function landed(player) {
  player.getMovementQueue().setBlockMovement(false).reset();
  player.performAnimation(new core.Animation(-1));
}

/**
 * Starts (or, after a crash, starts again) the trip to the waiting chest; the reason it can't, or
 * null. `pending` is the chest as saved: { raid, name, loot, unique, origin, resume }.
 */
function begin(player) {
  const pending = pendingOf(player);
  if (!pending) return "There's no Ghost Raid chest waiting.";
  if (scenes.has(player)) return "You're already with the ghosts.";
  if (player.getArea?.() instanceof core.PrivateArea) return "The ghosts can't reach you in here.";
  const stage = STAGES[pending.raid];
  const here = player.getLocation();
  pending.origin = { x: here.getX(), y: here.getY(), z: here.getZ() };
  const run = player.getAttribute(AUTOPILOT_RESUME);
  if (run && typeof run === "object") pending.resume = run;
  pending.opened = false;
  savePending(player, pending);
  api.emitCustomEvent("autopilot:stop", { player, why: null });
  const scene = { player, pending, stage, phase: "leaving", tick: 0, area: null, ghosts: [], opened: false, closedFor: 0 };
  scenes.set(player, scene);
  teleportOut(player);
  message(player, `The ghosts of your ${pending.name} team call you to the chest...`);
  const task = new core.Task(1, `sacrifice-ghost-raid-${player.getIndex()}`, false);
  task.execute = () => {
    if (scenes.get(player) !== scene) return task.stop();
    try { step(scene); } catch (e) {
      console.warn("[sacrifice] ghost raid", e?.stack ?? e);
      abort(scene, false);
    }
    if (scenes.get(player) !== scene) task.stop();
  };
  api.getTaskManager().submit(task);
  return null;
}

/** One tick of the trip. */
function step(scene) {
  scene.tick++;
  if (scene.phase === "leaving") {
    if (scene.tick >= TELEPORT_TICKS) arrive(scene);
  } else if (scene.phase === "room") {
    room(scene);
  } else if (scene.phase === "farewell") {
    farewell(scene);
  } else if (scene.phase === "returning") {
    if (scene.tick - scene.returnAt >= TELEPORT_TICKS) finish(scene);
  }
}

function arrive(scene) {
  const { player, stage } = scene;
  scene.area = stage.createArea(scene);
  scene.area.enter(player);
  player.moveTo(stage.arrive(scene.area));
  landed(player);
  stage.build(scene);
  scene.pending.inRoom = true;
  savePending(player, scene.pending);
  scene.phase = "room";
  scene.arrivedAt = scene.tick;
  spawnGhosts(scene);
  message(player, scene.ghosts.length ? "The ghosts walk in beside you. Open your chest." : "Open your chest.");
}

function room(scene) {
  const { player, stage } = scene;
  if (player.getArea?.() !== scene.area) return abort(scene, false); // teleported away
  adoptGhosts(scene);
  const since = scene.tick - scene.arrivedAt;
  if (since === 2) walkGhosts(scene);
  if (since >= 3 && since <= 3 + 2 * (GHOSTS - 1) && (since - 3) % 2 === 0 && !scene.opened) ghostsSay(scene, "arrive", { only: (since - 3) / 2 });
  if (!scene.opened) return;
  // The chest as it is now, kept on the player for a crash.
  const left = stage.container(scene);
  if (!sameLoot(left, scene.pending.loot)) {
    scene.pending.loot = clone(left);
    savePending(player, scene.pending);
  }
  if (clone(left).length === 0) return startFarewell(scene);
  if (stage.lootOpen(scene)) scene.closedFor = 0;
  else if (++scene.closedFor >= CLOSED_GRACE_TICKS) startFarewell(scene);
}

/** A click on a chest in the room: yours opens (the first time) or shows the loot again. */
function chestClicked(event) {
  const scene = scenes.get(event.player);
  if (!scene || scene.phase !== "room" || event.handled) return;
  const which = scene.stage.chestOf(scene, event);
  if (!which) return;
  event.handled = true;
  if (which === "other") return event.player.sendMessage(scene.stage.otherChest);
  if (which === "sealed") return event.player.sendMessage(scene.stage.sealedChest);
  openChest(scene);
}

function openChest(scene) {
  const { player, stage, pending } = scene;
  scene.closedFor = 0;
  if (scene.opened) return stage.reopen(scene);
  scene.opened = true;
  // A real raid's unclaimed loot in the same chest goes to the bank first, so the two don't mix.
  const earlier = clone(stage.container(scene));
  if (earlier.length) {
    bank(player, earlier);
    stage.clear(player);
    message(player, `Your unclaimed ${pending.name} loot was sent to your bank.`);
  }
  pending.opened = true;
  savePending(player, pending);
  stage.open(scene, clone(pending.loot));
  const purple = pending.unique != null;
  ghostsSay(scene, purple ? "purple" : "plain", { animation: purple ? seq("emote_cheer", 862) : null });
  api.emitCustomEvent("sacrifice:ghost-raid-opened", { player, raid: pending.raid, unique: pending.unique ?? null });
}

function startFarewell(scene) {
  scene.phase = "farewell";
  scene.farewellAt = scene.tick;
  ghostsSay(scene, "farewell", { animation: seq("emote_wave", 863) });
}

function farewell(scene) {
  const since = scene.tick - scene.farewellAt;
  if (since === 2) {
    for (const { bot } of scene.ghosts) if (bot.isRegistered?.() === true) bot.performGraphic(new core.Graphic(spot("nzone_ghost_move", 1188)));
  }
  if (since >= 3) {
    removeGhosts(scene);
    teleportOut(scene.player);
    scene.phase = "returning";
    scene.returnAt = scene.tick;
  }
}

function leaveRoom(scene, logout) {
  const { player, area } = scene;
  if (!area) return;
  if (player.getArea?.() === area) {
    area.leave(player, logout);
    if (player.getArea?.() === area) player.setArea(null);
  }
  area.destroy?.();
}

function originOf(pending) {
  const o = pending?.origin;
  return o && Number.isInteger(o.x) ? loc(o.x, o.y, o.z ?? 0) : null;
}

/** Back where you were: what's left in the chest goes to the bank and the autopilot picks up. */
function finish(scene) {
  const { player, stage, pending } = scene;
  const left = clone(stage.container(scene));
  if (left.length) {
    bank(player, left);
    message(player, "The rest of your chest was sent to your bank.");
  }
  stage.clear(player);
  removeGhosts(scene);
  leaveRoom(scene, false);
  const origin = originOf(pending);
  if (origin) player.moveTo(origin);
  landed(player);
  scenes.delete(player);
  savePending(player, null);
  message(player, "The ghosts fade away. You're back where you were.");
  api.emitCustomEvent("sacrifice:ghost-raid-done", { player, raid: pending.raid, unique: pending.unique ?? null });
  if (pending.resume) api.emitCustomEvent("autopilot:resume", { player, run: pending.resume, resumed: false });
}

/**
 * The trip ends early (you teleported away, logged out or the game crashed): the ghosts go, and the
 * chest - what's left of it - waits to be opened again.
 */
function abort(scene, logout) {
  const { player, stage, pending } = scene;
  scenes.delete(player);
  removeGhosts(scene);
  if (scene.opened) {
    const left = clone(stage.container(scene));
    if (left.length) pending.loot = left; // else the last copy kept each tick (a logout may have emptied it first)
    stage.clear(player);
  }
  const inRoom = player.getArea?.() === scene.area || scene.phase === "leaving";
  leaveRoom(scene, logout);
  pending.opened = false;
  pending.inRoom = false;
  savePending(player, clone(pending.loot).length ? pending : null);
  if (inRoom || logout) {
    const origin = originOf(pending);
    if (origin) (logout ? player.setLocation(origin) : player.moveTo(origin));
  }
  landed(player);
  if (!logout && clone(pending.loot).length) message(player, "The ghosts lose you. Your chest waits for you in the Sacrifice menu.");
}

// ---------------------------------------------------------------- crashes and logins

function loggedOut({ player }) {
  const scene = scenes.get(player);
  if (scene) abort(scene, true);
}

/**
 * The chest survived a crash: put the character back where it was (the autopilot resumes there) and
 * say where the chest is. A chest that was open lost its raid-side copy (the Theatre's empties on
 * logout, the Tombs' was saved too): only the copy kept here counts.
 */
function loggedIn({ player }) {
  if (!Favour.isReal(player)) return;
  const pending = pendingOf(player);
  if (!pending) return;
  if (pending.opened) {
    try { STAGES[pending.raid].clear(player); } catch (e) { /* nothing to clear */ }
    pending.opened = false;
  }
  if (pending.inRoom) {
    const origin = originOf(pending);
    if (origin) player.moveTo(origin);
    pending.inRoom = false;
  }
  if (pending.resume && !player.getAttribute(AUTOPILOT_RESUME)) player.setAttribute(AUTOPILOT_RESUME, pending.resume);
  savePending(player, clone(pending.loot).length ? pending : null);
  if (pendingOf(player)) message(player, "Your Ghost Raid chest is still waiting. Open it from the Sacrifice menu.");
}

/** "cox:reward-holder": the ancient chest's interface reads the Ghost Raid's chest while you're at it. */
function coxHolder(request) {
  const scene = scenes.get(request?.player);
  if (scene?.holder && !request.holder) request.holder = scene.holder;
}

function attach(pluginApi) {
  api = pluginApi;
  core = pluginApi.core;
  pluginApi.persistAttribute(PENDING_ATTRIBUTE, null);
  pluginApi.onBeforeObjectInteraction(chestClicked);
  pluginApi.onCustomEvent("cox:reward-holder", coxHolder);
  pluginApi.onPlayerLogout(loggedOut);
  pluginApi.onPlayerLogin(loggedIn);
}

const active = (player) => scenes.has(player);

module.exports = {
  attach, begin, pendingOf, savePending, active, PENDING_ATTRIBUTE, GHOST_ATTRIBUTE, STAGES,
  _test: { step, abort, scenes, chestClicked, openChest, loggedIn, loggedOut, coxTile, COX_OLM },
};
