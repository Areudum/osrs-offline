"use strict";

/**
 * Autopilot (Idle World, custom): one click is enough. Attack a chicken and your character keeps
 * killing chickens; mine a rock and it keeps mining that ore; net a fishing spot and it keeps
 * fishing. While it runs it:
 * - fights the next monster of the same kind near where you started, picking up its loot;
 * - eats when hitpoints drop below half;
 * - when the inventory is full, or the food is gone and the bank has more, teleports to the
 *   hub's bank, banks everything but its supplies, takes the food it started with, and teleports
 *   back (in a private area such as a boss instance it banks where it stands instead);
 * - out of food with nothing in the bank and low on hitpoints, it teleports home and stops.
 * Walking, or clicking anything but the same kind of target, takes the controls back.
 * A set boss sent from the Boss log (Barrows: BossAway.IdleWorld.js `setOf`) is a real fight of its
 * members in turn: the nearest alive one not yet killed this set, round the set's members, and
 * again once all are down.
 * A weapon (with its shield, ammo and armour) carried in the inventory that kills the monster it
 * engages faster is put on first, as the away maths would fight it (GearSwitch.IdleWorld.js), and
 * the worn gear goes back on at a bank trip and when the run stops; the setup keeps carried gear.
 * Fighting next to your dwarf multicannon, it looks after it (plugins/items/dwarfcannon, through
 * its "dwarf-cannon:*" events): fires it, reloads it from the inventory when it's out (bank trips
 * bring more balls), repairs it when it breaks, and picks it up when the autopilot leaves the spot
 * (a new spot or task, out of food, the Boss log), but not when you take over yourself. Sent to a
 * monster by idle mode (a Slayer chain's return) with a whole cannon and balls carried, it sets the
 * cannon up there first, where it's allowed.
 * What it does is ordinary play, so the idle system measures it and keeps it going while you're away.
 */
const IdleWorld = require("./IdleWorld");
const EchoAccess = require("../modes/echobosses/Access.EchoBosses");
const Food = require("../items/Food.plugin");
const BossFight = require("./BossFight.IdleWorld");
const BossAway = require("./BossAway.IdleWorld");
const GearSwitch = require("./GearSwitch.IdleWorld");
const SlayerAway = require("./SlayerAway.IdleWorld");
const Drinks = () => require("../tradegoods/tradegoods/Drinks.TradeGoods");
const Potions = () => require("../items/Potions.plugin"); // loads with the server's path resolver
const Production = require("./Production.IdleWorld");
// Loaded on first use: the skill plugins load with the server's path resolver.
const Skills = () => ({
  fishing: require("../skills/Fishing.plugin"),
  woodcutting: require("../skills/Woodcutting.plugin"),
  mining: require("../skills/Mining.plugin"),
});

const OFF_ATTRIBUTE = "autopilot:off";
const SETUP_ATTRIBUTE = "autopilot:setup"; // [[itemId, amount], ...]
const SKIP_ATTRIBUTE = "autopilot:skip"; // item ids it leaves on the ground
const RESUME_ATTRIBUTE = "autopilot:resume"; // the run, as saved: picked up again after the page reloads
/** How far from where the run was the character can be for it to pick back up (a payout may have moved you). */
const RESUME_RADIUS = 30;
const RADIUS = 12; // tiles from where the run started
const EAT_BELOW = 0.5; // of max hitpoints
const FLEE_BELOW = 0.3;
const EAT_COOLDOWN_TICKS = 3;
const STUCK_TICKS = 8; // gathering with no XP for this long: click again
const BANK_WAIT_TICKS = 3;
const GATHER_OBJECT = new Set(["mine", "chop down", "chop", "cut", "steal-from", "steal from"]);
const GATHER_NPC = new Set(["net", "small net", "big net", "bait", "lure", "harpoon", "cage", "fish", "use-rod", "pickpocket"]);
const THIEVING = new Set(["steal-from", "steal from", "pickpocket"]);
const THIEVING_STUCK_TICKS = 14; // a pickpocket stun is 8 ticks; auto-repeat goes on by itself after it
const COURSE_GIVE_UP_TICKS = 30; // an obstacle clicked with no Agility XP this long: click it again (a fall)
const COURSE_LEARN_TICKS = 40; // an obstacle's XP comes at most this long after its click
const CANNON_CHECK_TICKS = 3; // how often it looks at the cannon
const CANNON_SETUP_TICKS = 14; // a setup's parts and first load, with a little to spare
const CANNON_RESTOCK = 1000; // balls it takes from the bank when the inventory has none

let api;
let core;
const runs = new Map(); // player -> run
// player -> the latest gathering run's target, kept past logout: idle mode pays the time away by it.
const gathering = new WeakMap();

const isReal = (player) => player?.isPlayer?.() === true && player.isPlayerBot?.() !== true;
const enabled = (player) => IdleWorld.active() && isReal(player) && player.getAttribute(OFF_ATTRIBUTE) !== true;
const live = (npc) => !!npc && npc.isRegistered?.() === true && npc.getHitpoints() > 0 && npc.isDyingFunction?.() !== true;
const near = (location, anchor, radius = RADIUS) => location.getZ() === anchor.z
  && Math.max(Math.abs(location.getX() - anchor.x), Math.abs(location.getY() - anchor.y)) <= radius;
const npcName = (npc, player) => (npc.getCurrentDefinition?.(player) ?? npc.getDefinition?.())?.getName?.() ?? "";
const where = (location) => ({ x: location.getX(), y: location.getY(), z: location.getZ() });

function message(player, text) {
  player.sendMessage(`<col=2f8f2f>${text}</col>`);
}

// ---------------------------------------------------------------- starting and stopping

function begin(player, run) {
  const previous = runs.get(player);
  if (previous && previous !== run) switchBack(player, previous);
  // A new spot away from the cannon: it comes along (picked up), as you'd take it.
  if (run.anchor && !cannonNear(player, run.anchor)) cannonPickUp(player, previous?.anchor ?? null);
  if (run.kind === "object") gathering.set(player, { kind: "object", objectName: run.objectName });
  else if (run.kind === "spot") gathering.set(player, { kind: "spot", npcId: run.npcId, clickType: run.option });
  else if (run.kind === "hunt") gathering.set(player, { kind: "hunt", trapKind: run.trapKind });
  else if (run.kind === "course") gathering.set(player, courseTarget(run));
  else gathering.delete(player);
  runs.set(player, {
    ...run,
    area: player.getPrivateArea?.() ?? null,
    setup: run.setup ?? savedSetup(player) ?? (previous && previous.name === run.name ? previous.setup : defaultSetup(player)),
    lastXpTick: tick,
    lastClick: tick,
    lastEat: 0,
    phase: "run",
    issuing: false,
  });
  player.setAttribute(RESUME_ATTRIBUTE, describe(run));
  const doing = run.kind === "boss" ? "fighting (simulated)" : run.kind === "combat" ? "fighting" : run.kind === "craft" ? "training"
    : run.kind === "hunt" ? "hunting with" : run.kind === "course" ? "running" : "gathering";
  if (!previous || previous.name !== run.name) {
    message(player, `Autopilot: ${doing} ${run.name}. Walk or click elsewhere to take over.`);
    // "autopilot:began" { player, kind, name, target }: a run started from the player's own click
    // (a tree, rock, spot, trap or course worked by hand), with its away target (Second Self's list).
    api.emitCustomEvent("autopilot:began", { player, kind: run.kind, name: run.name, target: gathering.get(player) ?? null });
  }
}

function stop(player, why, { pickUpCannon = false } = {}) {
  const run = runs.get(player);
  if (!run) return;
  runs.delete(player);
  // Leaving the spot (not you taking over): the cannon by the fight comes along.
  if (pickUpCannon && run.anchor) cannonPickUp(player, run.anchor);
  player.setAttribute(RESUME_ATTRIBUTE, null);
  if (run.kind === "boss") BossFight.stopPraying(player, run.fight);
  switchBack(player, run);
  if (why) message(player, `Autopilot stopped: ${why}`);
  api.emitCustomEvent("autopilot:stopped", { player });
}

// ---------------------------------------------------------------- the dwarf multicannon

function cannonState(player) {
  const request = { player, cannon: null };
  api.emitCustomEvent("dwarf-cannon:state", request);
  return request.cannon;
}

/** The player's cannon standing in the world by `anchor` (the run's spot), or null. */
function cannonNear(player, anchor) {
  const cannon = cannonState(player);
  return cannon?.live && anchor && near(cannon.centre, anchor, RADIUS + 3) ? cannon : null;
}

/** Picks the cannon up when it stands by `anchor` (null: wherever it is in this area). */
function cannonPickUp(player, anchor) {
  const cannon = cannonState(player);
  if (!cannon?.live || (anchor && !near(cannon.centre, anchor, RADIUS + 3))) return false;
  if (anchor === null && !player.getLocation().isWithinDistance(cannon.centre, RADIUS * 2)) return false;
  const request = { player, done: false };
  api.emitCustomEvent("dwarf-cannon:pick-up", request);
  if (request.done) message(player, "Autopilot picked up your cannon.");
  return request.done;
}

const BALLS = () => [core.ItemIdentifiers.GRANITE_CANNONBALL, core.ItemIdentifiers.STEEL_CANNONBALL];
const ballsCarried = (player) => BALLS().reduce((sum, id) => sum + player.getInventory().getAmount(id), 0);

/**
 * The cannon by the fight: repaired when broken, fired (loaded from the inventory) when it isn't
 * firing; out of balls with none carried, the next bank trip brings more. True while it's busy.
 */
function cannonCare(player, run) {
  if (run.cannonSetupUntil && tick < run.cannonSetupUntil) return true;
  if (tick - (run.cannonCheck ?? -CANNON_CHECK_TICKS) < CANNON_CHECK_TICKS) return false;
  run.cannonCheck = tick;
  const cannon = cannonNear(player, run.anchor);
  if (!cannon || cannon.stage < 4) return false;
  if (cannon.broken) {
    const request = { player, repaired: false };
    api.emitCustomEvent("dwarf-cannon:repair", request);
    if (request.repaired) message(player, "Autopilot repaired your cannon.");
    return false;
  }
  const loaded = cannon.steel + cannon.granite;
  if (cannon.firing && loaded > 0) return false;
  if (loaded === 0 && ballsCarried(player) === 0) {
    if (BALLS().some((id) => bankTotal(player, id) > 0) && !run.cannonRestocked) {
      run.cannonRestocked = true;
      bankTrip(player, run, "fetching cannonballs");
      return true;
    }
    return false;
  }
  run.cannonRestocked = false;
  api.emitCustomEvent("dwarf-cannon:reload", { player, loaded: 0 });
  return false;
}

/** Sent to a monster with a whole cannon and balls carried: set it up here first (where it may be). */
function cannonSetUp(player, run) {
  if (cannonState(player) || ballsCarried(player) === 0) return;
  const carried = { player, kind: null };
  api.emitCustomEvent("dwarf-cannon:carried", carried);
  if (!carried.kind) return;
  const request = { player, refusal: null, started: null };
  api.emitCustomEvent("dwarf-cannon:set-up-here", request);
  if (request.started === null) return;
  run.cannonSetupUntil = tick + CANNON_SETUP_TICKS;
  message(player, "Autopilot is setting up your cannon.");
}

/** A bank trip by the cannon: the balls it needs, granite first, when the inventory has none. */
function cannonRestock(player, run) {
  if (!cannonNear(player, run.anchor) || ballsCarried(player) > 0) return;
  const inventory = player.getInventory();
  let left = CANNON_RESTOCK;
  for (const id of BALLS()) {
    for (const tab of player.getBanks?.() ?? []) {
      if (left <= 0 || !tab) break;
      const take = Math.min(tab.getAmount(id), left);
      if (take <= 0 || (!inventory.contains(id) && inventory.getFreeSlots() === 0)) continue;
      tab.delete(id, take);
      inventory.adds(id, take);
      left -= take;
    }
  }
}

// ---------------------------------------------------------------- gear switches

/**
 * Puts on the inventory switch that kills this monster fastest (GearSwitch.IdleWorld.js), or the
 * worn gear back when none beats it. Once per monster kind a run engages.
 */
function switchFor(player, run, npcId) {
  if (!run || run.switchedFor === npcId) return;
  run.switchedFor = npcId;
  run.gear = run.gear ?? {};
  try {
    // Always chosen from your own gear: back to it first, then the switch (if any) on.
    GearSwitch.restore(player, run.gear);
    const label = GearSwitch.apply(player, npcId, run.gear, (who, id) => SlayerAway.estimate(who, id));
    if (label !== (run.gearLabel ?? null)) {
      const name = core.NpcDefinition.forId(npcId)?.getName?.() ?? "this fight";
      message(player, label ? `Autopilot: switched to ${label} for ${name}.` : "Autopilot: back to your own gear.");
    }
    run.gearLabel = label;
  } catch (error) {
    console.warn("[autopilot] gear switch", error?.message);
  }
}

/** The worn gear back on (a bank trip, the run's end). */
function switchBack(player, run) {
  if (!run?.gear) return;
  run.switchedFor = null;
  run.gearLabel = null;
  try {
    GearSwitch.restore(player, run.gear);
  } catch (error) {
    console.warn("[autopilot] gear switch back", error?.message);
  }
}

// ---------------------------------------------------------------- after a crash

/**
 * The run as plain data for the save: what it was doing and where, never live objects. A crafting
 * run (its own chain of clicks) isn't kept; one click starts it again.
 */
function describe(run) {
  if (!["combat", "boss", "object", "spot", "hunt", "course"].includes(run.kind) || !run.anchor) return null;
  const kept = { kind: run.kind, name: run.name, anchor: run.anchor };
  for (const key of ["npcId", "npcIds", "boss", "radius", "objectName", "option", "trapKind", "stuckTicks", "courseStart"]) {
    if (run[key] !== undefined && run[key] !== null) kept[key] = run[key];
  }
  if (run.kind === "course") {
    kept.steps = run.steps.map((step) => ({ id: step.object.getId(), ...where(step.object.getLocation()), clickType: step.clickType }));
  }
  return kept;
}

/**
 * Picks the saved run back up (the page reloaded after a crash, or the app restarted): the same
 * monster, tree, spot, trap line or course, if the character is still where it was.
 */
function resume(player) {
  const saved = player.getAttribute(RESUME_ATTRIBUTE);
  if (!saved || typeof saved !== "object" || runs.has(player) || !enabled(player)) return false;
  const here = player.getLocation();
  const { anchor } = saved;
  if (!anchor || here.getZ() !== anchor.z || Math.max(Math.abs(here.getX() - anchor.x), Math.abs(here.getY() - anchor.y)) > RESUME_RADIUS) {
    player.setAttribute(RESUME_ATTRIBUTE, null);
    return false;
  }
  const area = player.getPrivateArea?.() ?? null;
  const busy = () => {
    const query = { player, busy: false };
    api.emitCustomEvent("idle:busy", query);
    return query.busy;
  };
  if (saved.kind === "combat") {
    begin(player, { kind: "combat", npcId: saved.npcId, name: saved.name, anchor, hold: busy, ...setFields(saved) });
  } else if (saved.kind === "boss") {
    const npc = core.World.getNpcsNear(here, RADIUS * 2, area).find((n) => live(n) && n.getId() === saved.npcId);
    if (!npc) return false;
    const gate = bossGate(player, saved.npcId);
    if (!gate.allowed) {
      player.setAttribute(RESUME_ATTRIBUTE, null);
      message(player, gate.reason);
      return false;
    }
    begin(player, { kind: "boss", npcId: saved.npcId, name: saved.name, anchor, fight: BossFight.start(player, npc) });
  } else if (saved.kind === "object" || saved.kind === "spot") {
    begin(player, { kind: saved.kind, npcId: saved.npcId, objectName: saved.objectName, name: saved.name, option: saved.option,
      anchor, target: null, stuckTicks: saved.stuckTicks });
  } else if (saved.kind === "hunt") {
    begin(player, { kind: "hunt", trapKind: saved.trapKind, name: saved.name, anchor });
  } else if (saved.kind === "course") {
    const steps = [];
    for (const step of saved.steps ?? []) {
      const object = core.MapObjects.get(step.id, new core.Location(step.x, step.y, step.z), area);
      if (!object) return false;
      steps.push({ object, clickType: step.clickType, tick });
    }
    if (steps.length < 2) return false;
    begin(player, { kind: "course", name: saved.name, steps, index: 0, awaiting: false, anchor,
      courseStart: saved.courseStart });
  } else {
    return false;
  }
  message(player, "Autopilot picked up where you left off.");
  return true;
}

/** Once per login, a few ticks after the game is on screen (or after the login if Play never comes). */
const resumeDue = new Set();
function scheduleResume(player, ticks) {
  if (!resumeDue.has(player)) return;
  const task = new core.Task(ticks, `autopilot-resume-${player.getIndex()}`, false);
  task.execute = () => {
    task.stop();
    if (!resumeDue.delete(player) || !player.isRegistered()) return;
    try { resume(player); } catch (e) { console.warn("[autopilot] resume", e?.message); }
  };
  api.getTaskManager().submit(task);
}

/** What the inventory holds, by item id. */
function contents(player, wanted = () => true) {
  const held = new Map();
  for (const item of player.getInventory().getItems()) {
    const id = item?.getId?.() ?? -1;
    if (id >= 0 && wanted(id)) held.set(id, (held.get(id) ?? 0) + item.getAmount());
  }
  return held;
}

/**
 * The inventory setup bank trips restock: the one saved with ::setup (or the hub menu), else the
 * food, potions, runes, ammunition and tools the run started with.
 */
function savedSetup(player) {
  const saved = player.getAttribute(SETUP_ATTRIBUTE);
  return Array.isArray(saved) && saved.length ? new Map(saved) : null;
}

function defaultSetup(player) {
  return contents(player, (id) => Food.isFoodItem(id) || isPotion(id) || isSupply(id) || isTool(id) || isGear(id));
}

/** Gear carried to switch to (GearSwitch.IdleWorld.js): anything that's worn. */
const isGear = (id) => Number(core.ItemDefinition.forId(id)?.getEquipmentType?.()?.getSlot?.() ?? -1) >= 0;

const isPotion = (id) => /\([1-4]\)$/.test(core.ItemDefinition.forId(id).getName?.() ?? "");

/** "Attack" clicked: fight this kind of monster until told otherwise; a boss is a simulated fight. */
/** May the autopilot idle this boss (Trial.IdleWorld.js: killed for real once)? */
function bossGate(player, npcId, boss = null) {
  const gate = { player, boss: boss ?? BossAway.target(player, { [npcId]: 1 })?.boss, allowed: true, reason: null };
  if (gate.boss) api.emitCustomEvent("boss-trial:can-idle", gate);
  return gate;
}

function attackClicked(event) {
  const { player, npc } = event;
  if (!enabled(player) || !npc) return;
  const run = runs.get(player);
  if (run?.issuing) return;
  // An Echo (plugins/echogate) is a real fight, yours alone.
  if (EchoAccess.isEcho(npc)) { stop(player, null); return; }
  const location = player.getLocation();
  // A Boss trial (Trial.IdleWorld.js): you fight the real boss yourself, no autopilot.
  const trial = { player, npc, claimed: false };
  api.emitCustomEvent("boss-trial:attack", trial);
  if (trial.claimed) {
    stop(player, null);
    return;
  }
  if (BossFight.isBoss(npc)) {
    const gate = bossGate(player, npc.getId());
    if (!gate.allowed) {
      stop(player, null);
      message(player, gate.reason);
      return;
    }
    event.handled = true; // no real fight: the boss's script never runs against you
    player.getCombat().reset?.();
    npc.getCombat?.().reset?.();
    begin(player, { kind: "boss", npcId: npc.getId(), name: npcName(npc, player), anchor: where(location), fight: BossFight.start(player, npc) });
    return;
  }
  begin(player, { kind: "combat", npcId: npc.getId(), name: npcName(npc, player), anchor: where(location) });
}

// ---------------------------------------------------------------- a boss picked from the Boss log

/** How long the autopilot looks for a boss it was sent to (the teleport, its entrance and a lair's door). */
const SEEK_TICKS = 100;
const seeking = new Map(); // player -> { npcId, name, until, set }

/**
 * "autopilot:fight-boss" { player, npcId } -> started: the Boss log's Idle button. Whatever the
 * autopilot was doing stops; once the boss is in reach (after the teleport and its entrance) its
 * simulated fight starts as if it were attacked. Not found in time: it says so and stops.
 */
function fightBoss(request) {
  const { player, npcId } = request ?? {};
  if (!player || !Number.isInteger(npcId) || !enabled(player)) return;
  const set = BossAway.setOf(npcId);
  const name = set?.boss ?? core.NpcDefinition.forId(npcId)?.getName?.();
  if (!name) return;
  stop(player, null, { pickUpCannon: true });
  seeking.set(player, { npcId, name, until: tick + SEEK_TICKS, set, from: player.getLocation().clone() });
  request.started = true;
}

/** Tiles past a set member's spot its copies stand and wander (Hills.Barrows.js: 2 and 2). */
const SET_SPREAD = 4;

/**
 * A set boss's run, as begin and the save have it: its members' ids, its name, and where they
 * stand (the middle of their spots, `radius` round it to take in every one).
 */
function setRun(set) {
  const spots = set.members.map((member) => member.surface).filter(Boolean);
  if (!spots.length) return { npcIds: set.npcIds, boss: set.boss, radius: RADIUS };
  const mid = (key) => Math.round((Math.min(...spots.map((spot) => spot[key])) + Math.max(...spots.map((spot) => spot[key]))) / 2);
  const anchor = { x: mid("x"), y: mid("y"), z: spots[0].z };
  const radius = Math.max(RADIUS, ...spots.map((spot) => Math.max(Math.abs(spot.x - anchor.x), Math.abs(spot.y - anchor.y)) + SET_SPREAD));
  return { npcIds: set.npcIds, boss: set.boss, radius, anchor };
}

/** A saved run's set fields, with a fresh round of members (none killed yet). */
function setFields(saved) {
  return Array.isArray(saved.npcIds) ? { npcIds: saved.npcIds, boss: saved.boss, radius: saved.radius, done: new Set() } : {};
}

/** A set run: the member it was fighting, once dead, joins this round's killed ones. */
function setKilled(run) {
  const target = run.target;
  if (!target || live(target)) return;
  run.target = null;
  if (target.getHitpoints?.() <= 0 || target.isRegistered?.() !== true) run.done.add(target.getId());
}

/** Each tick while looking: the boss near the player (the Boss log's own NPC first, else one of its name). */
function seek(player) {
  const wanted = seeking.get(player);
  if (tick > wanted.until) {
    seeking.delete(player);
    message(player, `Autopilot: ${wanted.name} isn't here, so it didn't start.`);
    api.emitCustomEvent("autopilot:stopped", { player });
    return;
  }
  if (player.isTeleportingReturn?.()) return;
  // Seen past its door (Graardor): the teleport's own click on that door would end the run.
  const arrival = { player, pending: false };
  api.emitCustomEvent("teleports:entering", arrival);
  if (arrival.pending) return;
  const here = player.getLocation();
  const found = core.World.getNpcsNear(here, RADIUS * 2, player.getPrivateArea?.() ?? null)
    .filter((npc) => live(npc) && (wanted.set ? wanted.set.npcIds.includes(npc.getId()) : npc.getId() === wanted.npcId || npcName(npc, player) === wanted.name))
    .sort((a, b) => (a.getId() === wanted.npcId ? 0 : 1) - (b.getId() === wanted.npcId ? 0 : 1)
      || here.getDistance(a.getLocation()) - here.getDistance(b.getLocation()));
  const npc = found[0];
  if (!npc) return;
  seeking.delete(player);
  const gate = bossGate(player, npc.getId(), wanted.set?.boss ?? null);
  if (!gate.allowed) {
    message(player, gate.reason);
    api.emitCustomEvent("autopilot:stopped", { player });
    return;
  }
  player.getCombat().reset?.();
  // A set boss: a real fight of its members in turn, round the middle of their spots.
  if (wanted.set) {
    const fields = setRun(wanted.set);
    begin(player, { kind: "combat", npcId: npc.getId(), name: wanted.name, anchor: fields.anchor ?? where(here), ...setFields(fields) });
    return;
  }
  begin(player, { kind: "boss", npcId: npc.getId(), name: npcName(npc, player), anchor: where(here), fight: BossFight.start(player, npc) });
}

/** In a simulated boss fight nobody attacks for real: not the boss, its minions, nor you (auto-retaliate). */
function canAttack(event) {
  const { attacker, target } = event;
  const player = attacker?.isPlayer?.() ? attacker : target?.isPlayer?.() ? target : null;
  if (player && runs.get(player)?.kind === "boss") event.allow = false;
}

/** In a simulated boss fight only the simulation hurts you: real hits (scripts, minions) do nothing. */
function simulatedOnly({ player, hit }) {
  if (runs.get(player)?.kind !== "boss" || !hit?.getAttacker?.()?.isNpc?.()) return;
  hit.setTotalDamage(0);
  hit.setHandleAfterHitEffects?.(false);
}

function bossFight(player, run) {
  if (run.fight.respawnAt !== null) {
    if (loot(player, run)) return;
    if (mustBank(player, run)) return bankTrip(player, run, "the inventory is full");
  }
  switchFor(player, run, run.npcId); // once per run, and again after a bank trip put your own gear back
  const stopped = BossFight.tick(player, run.fight, tick);
  if (stopped) stop(player, stopped);
}

function objectClicked(event) {
  const { player, object } = event;
  const run = runs.get(player);
  if (run?.issuing || !isReal(player)) return;
  if (run?.kind === "craft") return; // its own clicks (an anvil, an altar); yours stop it in Production
  const definition = event.definition ?? object?.getDefinition?.();
  const option = String(event.option ?? definition?.getActions?.()?.[event.clickType - 1] ?? "").toLowerCase();
  if (enabled(player)) lastObjectClick.set(player, { object, clickType: event.clickType, tick });
  if (!enabled(player) || !GATHER_OBJECT.has(option)) {
    if (run) stop(player, null);
    return;
  }
  const name = definition?.getName?.() ?? definition?.name ?? "rocks";
  begin(player, { kind: "object", objectName: name, name, option: event.clickType, anchor: where(player.getLocation()), target: object,
    stuckTicks: THIEVING.has(option) ? THIEVING_STUCK_TICKS : STUCK_TICKS });
}

function npcClicked(event) {
  const { player, npc } = event;
  const run = runs.get(player);
  if (run?.issuing || !isReal(player)) return;
  const definition = event.definition ?? npc?.getCurrentDefinition?.(player);
  const option = String(definition?.getActions?.()?.[event.clickType - 1] ?? "").toLowerCase();
  if (!enabled(player) || !GATHER_NPC.has(option)) {
    if (run) stop(player, null);
    return;
  }
  begin(player, { kind: "spot", npcId: npc.getId(), name: npcName(npc, player), option: event.clickType, anchor: where(player.getLocation()), target: npc,
    stuckTicks: THIEVING.has(option) ? THIEVING_STUCK_TICKS : STUCK_TICKS });
}

function walked({ player }) {
  const run = runs.get(player);
  if (run && run.kind !== "craft" && !run.issuing && run.phase === "run") stop(player, null);
}

// ---------------------------------------------------------------- each tick

let tick = 0;

function process({ player }) {
  if (seeking.has(player)) return seek(player);
  const run = runs.get(player);
  if (!run || run.phase !== "run") return;
  if (player.getHitpoints() <= 0 || player.isDyingReturn?.()) return stop(player, null);
  if (player.isTeleportingReturn?.()) return;
  // Production makes food and potions: never eat or drink the products.
  if (run.kind === "craft") return Production.craft(player, run);
  if (eat(player, run)) return;
  if (drink(player, run)) return;
  if (run.kind === "boss") return bossFight(player, run);
  if (run.kind === "hunt") return hunt(player, run);
  if (run.kind === "course") return course(player, run);
  if (run.kind === "combat") {
    if (run.hold?.()) return; // set by whoever started it (the Welcome back recap still up)
    return fight(player, run);
  }
  return gather(player, run);
}

/** Below half hitpoints: eat. No food left: restock at the bank, or go home when that's empty too. */
function eat(player, run) {
  const hp = player.getHitpoints();
  const max = player.getSkillManager().getMaxLevel(core.Skill.HITPOINTS);
  // At a boss, eat before one max hit could finish you.
  const below = Math.max(max * EAT_BELOW, run.kind === "boss" ? Math.min(max * 0.8, (run.fight.bossMaxHit ?? 0) * 1.1) : 0);
  if (hp >= below) return false;
  const items = player.getInventory().getItems();
  const slot = items.findIndex((item) => item && Food.isFoodItem(item.getId()));
  if (slot >= 0) {
    if (tick - run.lastEat >= EAT_COOLDOWN_TICKS) {
      run.lastEat = tick;
      Food.eatSlot(player, slot);
    }
    return false; // keep fighting: eating has its own delay
  }
  if (foodInBank(player, run)) {
    bankTrip(player, run, "restocking food");
    return true;
  }
  if (hp < max * FLEE_BELOW && run.kind !== "object" && run.kind !== "spot") {
    stop(player, null, { pickUpCannon: true });
    message(player, "Autopilot: out of food, so your character teleported home.");
    teleport(player, core.WorldDefinition.WORLD_SPAWN, null);
    return true;
  }
  return false;
}

/**
 * Potions from the inventory: a stat potion once its boost has worn off, a prayer potion (or super
 * restore) below 30% prayer.
 */
const BOOSTS = [
  [/super combat|combat potion|divine super combat/i, ["ATTACK", "STRENGTH", "DEFENCE"]],
  [/attack/i, ["ATTACK"]], [/strength/i, ["STRENGTH"]], [/defence/i, ["DEFENCE"]],
  [/ranging|bastion/i, ["RANGED"]], [/magic|battlemage/i, ["MAGIC"]],
];
const RESTORES = /prayer|super restore|sanfew/i;
const restoreId = (id) => isPotion(id) && RESTORES.test(core.ItemDefinition.forId(id).getName?.() ?? "");

/** At a boss, out of prayer with no restore potion left: fetch the setup's from the bank. */
function prayerRestock(player, run) {
  if (run.kind !== "boss" || player.getSkillManager().getCurrentLevel(core.Skill.PRAYER) > 0) return false;
  if (player.getInventory().getItems().some((item) => item && restoreId(item.getId()))) return false;
  for (const id of run.setup.keys()) {
    if (restoreId(id) && bankTotal(player, id) > 0) {
      bankTrip(player, run, "restocking prayer potions");
      return true;
    }
  }
  return false;
}

function drink(player, run) {
  if (tick - (run.lastDrink ?? 0) >= EAT_COOLDOWN_TICKS && (run.kind === "boss" || run.kind === "combat")
    // The caravans' overloads (plugins/tradegoods), out of the bag or bank, before ordinary potions. Only
    // with an enemy in front of you: a run waiting for one (a respawn, a resumed run) would waste them.
    && player.getCombat().getTarget()
    && Drinks().autopilot(player, GearSwitch.styleOfType(core.CombatFactory.getMethod(player).type()))) {
    run.lastDrink = tick;
    return false;
  }
  if (prayerRestock(player, run)) return true;
  if (tick - (run.lastDrink ?? 0) < EAT_COOLDOWN_TICKS) return false;
  const skills = player.getSkillManager();
  const items = player.getInventory().getItems();
  const prayerLow = skills.getMaxLevel(core.Skill.PRAYER) > 0
    && skills.getCurrentLevel(core.Skill.PRAYER) < skills.getMaxLevel(core.Skill.PRAYER) * 0.3;
  for (let slot = 0; slot < items.length; slot += 1) {
    const id = items[slot]?.getId?.() ?? -1;
    if (id < 0 || !isPotion(id)) continue;
    const name = core.ItemDefinition.forId(id).getName?.() ?? "";
    let wanted = false;
    if (RESTORES.test(name)) wanted = prayerLow;
    else {
      const boost = BOOSTS.find(([pattern]) => pattern.test(name));
      wanted = !!boost && boost[1].some((key) => core.Skill[key] && skills.getCurrentLevel(core.Skill[key]) <= skills.getMaxLevel(core.Skill[key]));
    }
    if (!wanted) continue;
    run.lastDrink = tick;
    if (Potions().drinkSlot(player, slot)) return false;
  }
  return false;
}

function fight(player, run) {
  if (cannonCare(player, run)) return;
  const combat = player.getCombat();
  const target = combat.getTarget();
  const holding = heldBy(player);
  if (target && live(target)) {
    // One fight at a time here, and another monster got to you first: none of your attacks on the
    // target would go through until that one is dead.
    if (holding && holding !== target) attack(player, run, holding);
    return;
  }
  if (run.npcIds) setKilled(run);
  if (holding) return attack(player, run, holding);
  if (loot(player, run)) return;
  if (mustBank(player, run)) return bankTrip(player, run, "the inventory is full");
  const next = nextNpc(player, run);
  if (!next) return;
  if (run.npcIds) run.target = next;
  attack(player, run, next);
}

function attack(player, run, npc) {
  switchFor(player, run, npc.getId());
  run.issuing = true;
  try {
    player.getCombat().attack(npc);
  } finally {
    run.issuing = false;
  }
}

/** The monster fighting you where only one fight at a time is allowed (single-way combat), or null. */
function heldBy(player) {
  const npc = player.getCombat().getAttacker?.();
  if (!npc?.isNpc?.() || !live(npc) || npc.getCombat().getTarget() !== player) return null;
  const { CombatFactory, CanAttackResponse } = core;
  if (CombatFactory.multiCombatBetween(player, npc)) return null;
  return CombatFactory.canAttackPermission(player, npc, false, CombatFactory.getMethod(player)) === CanAttackResponse.CAN_ATTACK ? npc : null;
}

/**
 * The nearest monster of the run's kind it may attack; for a set run, the nearest of the members
 * not killed yet this round (all killed: a new round).
 */
function nextNpc(player, run) {
  const location = player.getLocation();
  const { CombatFactory, CanAttackResponse } = core;
  const radius = run.radius ?? RADIUS;
  const ids = run.npcIds ? new Set(run.npcIds) : null;
  if (ids && run.done.size >= ids.size) run.done.clear();
  const candidates = core.World.getNpcsNear(location, radius * 2, run.area)
    .filter((npc) => live(npc) && (ids ? ids.has(npc.getId()) && !run.done.has(npc.getId()) : npc.getId() === run.npcId) && near(npc.getLocation(), run.anchor, radius))
    .filter((npc) => {
      const fight = npc.getCombat();
      return (!fight.getTarget() || fight.getTarget() === player) && (!fight.getAttacker() || fight.getAttacker() === player);
    })
    .sort((a, b) => location.getDistance(a.getLocation()) - location.getDistance(b.getLocation()));
  return candidates.find((npc) => CombatFactory.canAttackPermission(player, npc, false, CombatFactory.getMethod(player))
    === CanAttackResponse.CAN_ATTACK) ?? null;
}

/** Picks up this player's drops around the fight, nearest first. True while it's busy looting. */
function loot(player, run) {
  const manager = api.getItemOnGroundManager();
  const location = player.getLocation();
  const piles = manager.ownedBy(player.getUsername())
    .filter((item) => item.getPrivateArea?.() === run.area && near(item.getPosition(), run.anchor, (run.radius ?? RADIUS) + 2))
    .filter((item) => !skipped(player).has(item.getItem().getId()))
    .filter((item) => manager.inventoryCapacity(player, item.getItem()) > 0)
    .sort((a, b) => location.getDistance(a.getPosition()) - location.getDistance(b.getPosition()));
  if (piles.length === 0) return false;
  const pile = piles[0];
  const at = pile.getPosition();
  if (at.getX() === location.getX() && at.getY() === location.getY()) {
    // Everything on this tile in one go.
    picking.add(player);
    try {
      for (const item of piles.filter((other) => other.getPosition().getX() === at.getX() && other.getPosition().getY() === at.getY())) {
        manager.pickup(player, item);
      }
    } finally {
      picking.delete(player);
    }
    return true;
  }
  if (player.getMovementQueue().size() === 0) walkTo(player, run, at);
  return true;
}

function gather(player, run) {
  if (mustBank(player, run)) return bankTrip(player, run, "the inventory is full");
  if (player.getMovementQueue().size() > 0 || tick - run.lastClick < 2) return;
  // Straight on when the rock is mined out, the tree fell or the spot moved; after a while with no XP otherwise.
  // Not while the skill is still at it: clicking again restarts a fishing cast (its first roll comes
  // 3-4 ticks later), which cost a fifth to a third of the catches at low levels.
  if (!targetGone(run) && (tick - run.lastXpTick < (run.stuckTicks ?? STUCK_TICKS) || stillGathering(player))) return;
  const target = run.kind === "object" ? nextObject(player, run) : nextSpot(player, run);
  run.lastXpTick = tick;
  run.lastClick = tick;
  if (!target) return;
  run.target = target;
  run.issuing = true;
  try {
    if (run.kind === "object") clickObject(player, target, run.option);
    else clickNpc(player, target, run.option);
  } finally {
    run.issuing = false;
  }
}

function stillGathering(player) {
  const { fishing, woodcutting, mining } = Skills();
  return fishing.isFishingActive?.(player) === true || woodcutting.isWoodcuttingActive?.(player) === true
    || mining.isMiningActive?.(player) === true;
}

function targetGone(run) {
  const target = run.target;
  if (!target) return true;
  if (run.kind === "spot") return !target.isRegistered?.() || !near(target.getLocation(), run.anchor);
  return core.MapObjects.get(target.getId(), target.getLocation(), run.area) !== target;
}

function nextObject(player, run) {
  const location = player.getLocation();
  const { MapObjects } = core;
  let best = null;
  let bestDistance = Infinity;
  for (let dx = -RADIUS; dx <= RADIUS; dx += 1) {
    for (let dy = -RADIUS; dy <= RADIUS; dy += 1) {
      const tile = new core.Location(run.anchor.x + dx, run.anchor.y + dy, run.anchor.z);
      for (const object of MapObjects.getObjectsAt(tile, run.area) ?? []) {
        const definition = object.getDefinition?.();
        if ((definition?.getName?.() ?? definition?.name) !== run.objectName) continue;
        const action = String(definition.getActions?.()?.[run.option - 1] ?? "").toLowerCase();
        if (!GATHER_OBJECT.has(action)) continue;
        const distance = location.getDistance(tile) - (object === run.target ? 0.5 : 0); // stay on the same one
        if (distance < bestDistance) { best = object; bestDistance = distance; }
      }
    }
  }
  return best;
}

function nextSpot(player, run) {
  const location = player.getLocation();
  return core.World.getNpcsNear(location, RADIUS * 2, run.area)
    .filter((npc) => npc.isRegistered?.() && npc.getId() === run.npcId && near(npc.getLocation(), run.anchor))
    .sort((a, b) => location.getDistance(a.getLocation()) - location.getDistance(b.getLocation()))[0] ?? null;
}

// ---------------------------------------------------------------- hunter and agility

/** A trap line: Hunter does the trap work ("hunter:autopilot"), the autopilot banks the catches. */
function hunt(player, run) {
  if (mustBank(player, run)) return bankTrip(player, run, "the inventory is full");
  const request = { player, kind: run.trapKind, anchor: run.anchor, acted: false, why: null };
  run.issuing = true;
  try {
    api.emitCustomEvent("hunter:autopilot", request);
  } finally {
    run.issuing = false;
  }
  if (!request.acted) stop(player, request.why ?? "the traps can't be laid here");
}

/** "hunter:trap-laid": a trap laid by hand starts (or moves) a trap-line run around it. */
function trapLaid({ player, kind, location }) {
  if (!enabled(player)) return;
  const run = runs.get(player);
  if (run?.kind === "hunt" && run.trapKind === kind) return; // its own, or one more of the same line
  const item = HunterTraps()?.[kind];
  const name = item ? core.ItemDefinition.forId(item).getName?.() ?? "traps" : "traps";
  begin(player, { kind: "hunt", trapKind: kind, name: `${name.toLowerCase()}s`, anchor: where(location) });
}

let hunterTraps;
function HunterTraps() {
  if (hunterTraps === undefined) {
    try {
      const data = require("../skills/hunter/Context.Hunter").H.data?.traps ?? null;
      hunterTraps = data ? Object.fromEntries(Object.entries(data).map(([key, def]) => [key, def.item])) : null;
    } catch {
      hunterTraps = null;
    }
  }
  return hunterTraps;
}

/**
 * An Agility course, learned from one lap by hand: each obstacle click that paid Agility XP joins
 * the list, and clicking the first one again closes the lap. From there it clicks the next
 * obstacle as each one pays, and the same one again after a fall.
 */
const lastObjectClick = new WeakMap(); // player -> { object, clickType, tick }
const courseLearning = new WeakMap(); // player -> [{ object, clickType }]

function agilityXp(player) {
  if (!enabled(player)) return;
  const run = runs.get(player);
  if (run?.kind === "course") {
    if (!run.awaiting) return;
    run.awaiting = false;
    // A lap done: the course it is becomes what lapping pays while you're away (at its own lap
    // time, AwaySpeeds.IdleWorld.js, never the one measured here).
    if (run.index === 0) gathering.set(player, courseTarget(run));
    run.index = (run.index + 1) % run.steps.length;
    return;
  }
  const click = lastObjectClick.get(player);
  if (!click || tick - click.tick > COURSE_LEARN_TICKS) return;
  lastObjectClick.delete(player);
  const steps = courseLearning.get(player) ?? [];
  const same = (a, b) => a.object.getId() === b.object.getId() && a.object.getLocation().equals(b.object.getLocation());
  if (steps.length && same(steps[steps.length - 1], click)) return;
  if (steps.length >= 2 && same(steps[0], click)) {
    courseLearning.delete(player);
    const name = core.ObjectDefinition?.forId?.(steps[0].object.getId())?.getName?.() ?? "course";
    begin(player, { kind: "course", name: `the course (${steps.length} obstacles)`, steps, index: 1 % steps.length, awaiting: false,
      anchor: where(player.getLocation()), courseStart: name });
    return;
  }
  steps.push({ object: click.object, clickType: click.clickType, tick });
  courseLearning.set(player, steps.slice(-20));
}

/** The course for idle mode: its first obstacle (which course it is). */
function courseTarget(run) {
  const first = run.steps[0].object;
  return { kind: "course", objectId: first.getId(), location: where(first.getLocation()) };
}

function course(player, run) {
  if (mustBank(player, run)) return bankTrip(player, run, "the inventory is full");
  const busy = Agility()?.isBusy?.(player) === true;
  if (busy || player.getMovementQueue().size() > 0 || tick - run.lastClick < 2) return;
  if (run.awaiting && tick - run.lastClick < COURSE_GIVE_UP_TICKS) return;
  if (run.awaiting && (run.retries = (run.retries ?? 0) + 1) > 3) return stop(player, "an obstacle stopped giving Agility XP");
  if (!run.awaiting) run.retries = 0;
  const step = run.steps[run.index];
  run.awaiting = true;
  run.lastClick = tick;
  run.issuing = true;
  try {
    clickObject(player, step.object, step.clickType);
  } finally {
    run.issuing = false;
  }
}

let agilityRunner;
function Agility() {
  if (agilityRunner === undefined) {
    try { agilityRunner = require("../skills/agility/ObstacleRunner.Agility"); } catch { agilityRunner = null; }
  }
  return agilityRunner;
}

/** Runs one of the autopilot's own clicks once the walk ends, marked as its own (not yours). */
function asAutopilot(player, click) {
  const run = runs.get(player);
  if (run) run.issuing = true;
  try {
    click();
  } finally {
    if (run) run.issuing = false;
  }
}

function clickObject(player, object, clickType) {
  const at = object.getLocation();
  player.getMovementQueue().walkToObject(object, {
    execute: () => asAutopilot(player, () => api.emitObjectInteraction({
      player, object, objectId: object.getId(), clickType,
      location: where(at), sourceLocation: where(player.getLocation()), handled: false,
    })),
  });
}

/** Walks up to the spot first, as a click does: a spot that moved off is out of reach otherwise. */
function clickNpc(player, npc, clickType) {
  player.setMobileInteraction?.(npc);
  player.getMovementQueue().walkToEntity(npc, () => asAutopilot(player, () => api.emitNpcInteraction({
    player, npc, npcId: npc.getId(), npcIndex: npc.getIndex(), clickType, location: where(npc.getLocation()), handled: false,
  })));
}

function walkTo(player, run, location) {
  run.issuing = true;
  try {
    player.getMovementQueue().requestWalk(location);
  } finally {
    run.issuing = false;
  }
}

// ---------------------------------------------------------------- the bank trip

function inventoryFull(player) {
  return player.getInventory().getFreeSlots() === 0;
}

/** Full, and not just because the last trip had nothing left to bank (`noRoom`, until a slot frees up). */
function mustBank(player, run) {
  if (inventoryFull(player)) return !run.noRoom;
  run.noRoom = false;
  return false;
}

/**
 * What a bank trip leaves with: the setup, less some of its food (then potions) when it would leave
 * fewer than LOOT_ROOM slots free. A setup that filled every slot was "full" again on arrival, so
 * the run went from bank trip to bank trip. Production fills the inventory on purpose.
 */
const LOOT_ROOM = 4;
function packing(player, run) {
  const pack = new Map(run.setup);
  if (run.kind === "craft") return pack;
  const stacks = (id) => core.ItemDefinition.forId(id).isStackable?.() === true;
  let over = LOOT_ROOM - player.getInventory().capacity();
  for (const [id, amount] of pack) over += stacks(id) ? 1 : amount;
  for (const kind of [(id) => Food.isFoodItem(id), isPotion]) {
    while (over > 0) {
      // One at a time off the most plentiful, never the last one.
      const [id, amount] = [...pack].filter(([id]) => kind(id) && !stacks(id)).sort((a, b) => b[1] - a[1])[0] ?? [];
      if (!(amount > 1)) break;
      pack.set(id, amount - 1);
      over -= 1;
    }
  }
  return pack;
}

function bankTotal(player, id) {
  return (player.getBanks?.() ?? []).reduce((sum, tab) => sum + (tab?.getAmount?.(id) ?? 0), 0);
}

function foodInBank(player, run) {
  for (const id of run.setup.keys()) if (Food.isFoodItem(id) && bankTotal(player, id) > 0) return true;
  return false;
}

function teleport(player, location, onArrival) {
  const target = location.clone?.() ?? new core.Location(location.x, location.y, location.z);
  player.getCombat().reset?.();
  core.TeleportHandler.teleport(player, target, core.TeleportType.NORMAL, false, onArrival ?? undefined);
}

/**
 * Banks everything that isn't part of the inventory setup (and anything over its amounts), then
 * takes from the bank what the setup is missing: the inventory leaves with exactly the setup and
 * the rest free for loot.
 */
/** Whether boss gear locks keep this item from being worn (plugins/bossmastery GearLock.BossMastery.js). */
function lockedGear(player, id) {
  const request = { player, itemId: id, locked: false, boss: null };
  api.emitCustomEvent("gear-locks:is-locked", request);
  return request.locked ? request.boss : null;
}

/**
 * Moves `amount` of an item, each with its own state (charges, enchantments: Item meta). Pieces with some
 * are banked last and fetched (`stateFirst`) first, so the one you set up with is the one you keep using.
 */
function moveItems(from, to, id, amount, stateFirst = false) {
  let left = amount;
  const stacks = from.getItems().flatMap((item, slot) => (item?.getId?.() === id && item.getAmount() > 0 ? [{ slot, item, state: item.getMeta() ? 1 : 0 }] : []))
    .sort((a, b) => (stateFirst ? b.state - a.state : a.state - b.state) || (stateFirst ? 0 : b.slot - a.slot));
  for (const { slot, item } of stacks) {
    if (left <= 0) break;
    const moved = item.clone();
    moved.setAmount(Math.min(left, item.getAmount()));
    left -= moved.getAmount();
    from.deleteAtSlot(slot, moved.getAmount());
    to.add(moved, true);
  }
}

function bank(player, run) {
  const inventory = player.getInventory();
  const pack = packing(player, run);
  // Boss gear you can't wear yet stays in the bank: the setup's other items are restocked as usual.
  const lockedIds = [...run.setup.keys()].filter((id) => lockedGear(player, id));
  if (lockedIds.length && !run.lockedSaid) {
    run.lockedSaid = true;
    message(player, `Autopilot leaves in the bank the setup's boss gear you haven't unlocked: ${lockedIds.map(nameOf).join(", ")}.`);
  }
  for (const [id, held] of contents(player)) {
    const extra = held - (pack.get(id) ?? 0);
    if (extra <= 0) continue;
    const tab = player.getBank(core.Bank.getTabForItem(player, id));
    if (!tab.contains(id) && tab.getFreeSlots() === 0) continue;
    moveItems(inventory, tab, id, extra);
  }
  for (const [id, wanted] of pack) {
    if (lockedIds.includes(id)) continue;
    const missing = wanted - inventory.getAmount(id);
    let taken = 0;
    for (const tab of player.getBanks?.() ?? []) {
      if (taken >= missing || !tab) break;
      const have = Math.min(tab.getAmount(id), missing - taken, inventory.getFreeSlots());
      if (have <= 0) continue;
      moveItems(tab, inventory, id, have, true);
      taken += have;
    }
  }
  cannonRestock(player, run);
  inventory.refreshItems();
}

const SUPPLY_WORDS = /rune$|arrows?$|bolts$|dart$|javelin$|thrownaxe$|chinchompa$|cannonball$|fishing bait|sandworms/i;
function isSupply(id) {
  return SUPPLY_WORDS.test(core.ItemDefinition.forId(id).getName?.() ?? "");
}

const TOOL_WORDS = /bird snare|box trap|rabbit snare|noose wand|butterfly net|pickaxe|axe$|harpoon|fishing rod|fly fishing rod|small fishing net|big fishing net|lobster pot|karambwan vessel|tinderbox|hammer|chisel|knife$/i;
function isTool(id) {
  return TOOL_WORDS.test(core.ItemDefinition.forId(id).getName?.() ?? "");
}

/**
 * A bank trip: the teleport's look (cast animation and sparkles, a few ticks gone), banked on the
 * spot. Really teleporting to the hub and back loads two new map areas in seconds, and on an
 * iPhone that memory spike crashed the page.
 */
const TELEPORT_ANIMATION = 714;
const TELEPORT_GRAPHIC = 111;
function bankTrip(player, run, why) {
  run.phase = "bank";
  switchBack(player, run);
  player.getCombat().reset?.();
  player.getMovementQueue?.().reset?.();
  player.performAnimation(new core.Animation(TELEPORT_ANIMATION));
  player.performGraphic?.(new core.Graphic(TELEPORT_GRAPHIC, 92));
  const task = new core.Task(BANK_WAIT_TICKS, `autopilot-bank-${player.getIndex()}`, false);
  task.execute = () => {
    task.stop();
    if (runs.get(player) !== run || !player.isRegistered()) return;
    bank(player, run);
    api.emitCustomEvent("idle:bank-trip", { player });
    player.performAnimation(new core.Animation(-1));
    player.performGraphic?.(new core.Graphic(TELEPORT_GRAPHIC, 92));
    message(player, run.kind === "craft" ? `Autopilot banked your products and restocked (${why}).` : `Autopilot banked your loot (${why}).`);
    run.phase = "run";
    run.lastXpTick = tick;
    // Still full: nothing here can be banked. A fight goes on without its loot; anything else is done.
    run.noRoom = run.kind !== "craft" && inventoryFull(player);
    if (!run.noRoom) return;
    if (run.kind === "combat" || run.kind === "boss") message(player, "Autopilot: your inventory has no room for loot, so it keeps fighting without it.");
    else stop(player, "your inventory has no free space: bank something first");
  };
  api.getTaskManager().submit(task);
}

// ---------------------------------------------------------------- choosing loot and the setup

const picking = new Set(); // players the autopilot is picking up for right now
const nameOf = (id) => core.ItemDefinition.forId(id).getName?.() ?? `item ${id}`;

function skipped(player) {
  const held = player.getAttribute(SKIP_ATTRIBUTE);
  return new Set(Array.isArray(held) ? held : []);
}

function setSkipped(player, ids) {
  player.setAttribute(SKIP_ATTRIBUTE, [...ids]);
}

/** Dropping an item during a run: the autopilot leaves that item on the ground from now on. */
function dropped(event) {
  const { player, itemId } = event;
  if (!runs.has(player) || !event.dropToGround || itemId < 0) return;
  const run = runs.get(player);
  if (run.setup.has(itemId)) return; // part of the setup: an accident, not a choice
  const ids = skipped(player);
  if (ids.has(itemId)) return;
  ids.add(itemId);
  setSkipped(player, ids);
  message(player, `Autopilot will leave ${nameOf(itemId)} on the ground. Pick one up yourself to take it again.`);
}

/** Picking a skipped item up yourself: the autopilot takes it again. */
function pickedUp(event) {
  const { player, groundItemId } = event;
  if (picking.has(player) || !IdleWorld.active() || !isReal(player)) return;
  const ids = skipped(player);
  if (!ids.delete(groundItemId)) return;
  setSkipped(player, ids);
  message(player, `Autopilot will pick up ${nameOf(groundItemId)} again.`);
}

function lootCommand({ player, parts }) {
  const ids = skipped(player);
  if (String(parts?.[1] ?? "").toLowerCase() === "clear") {
    setSkipped(player, []);
    message(player, "Autopilot picks up everything again.");
    return true;
  }
  message(player, ids.size
    ? `Autopilot leaves on the ground: ${[...ids].map(nameOf).join(", ")}. (::loot clear to take everything)`
    : "Autopilot picks up everything. Drop an item during a run to leave it on the ground from then on.");
  return true;
}

/** Saves the inventory as it is now as the setup bank trips restock (::setup, or the hub menu). */
function saveSetup(player) {
  const held = contents(player);
  // Boss gear you can't wear yet is left out (the autopilot couldn't use it), with a word why.
  const locked = [...held.keys()].map((id) => [id, lockedGear(player, id)]).filter(([, boss]) => boss);
  for (const [id] of locked) held.delete(id);
  if (locked.length) message(player, `Left out of the setup until you defeat its boss: ${locked.map(([id, boss]) => `${nameOf(id)} (${boss})`).join(", ")}.`);
  player.setAttribute(SETUP_ATTRIBUTE, [...held]);
  const run = runs.get(player);
  if (run) run.setup = held;
  return held;
}

function setupCommand({ player, parts }) {
  if (String(parts?.[1] ?? "").toLowerCase() === "clear") {
    player.setAttribute(SETUP_ATTRIBUTE, []);
    message(player, "Inventory setup cleared: bank trips restock what each run starts with.");
    return true;
  }
  const held = saveSetup(player);
  message(player, held.size
    ? `Inventory setup saved: ${[...held].map(([id, n]) => `${n > 1 ? `${n} x ` : ""}${nameOf(id)}`).join(", ")}. Bank trips restock exactly this.`
    : "Inventory setup saved as empty: bank trips bank everything.");
  return true;
}

// ---------------------------------------------------------------- wiring

function toggle({ player }) {
  const off = player.getAttribute(OFF_ATTRIBUTE) !== true;
  player.setAttribute(OFF_ATTRIBUTE, off);
  if (off) stop(player, null);
  message(player, off ? "Autopilot is off: every action is one click." : "Autopilot is on: one click keeps it going.");
  return true;
}

function attach(pluginApi) {
  if (!IdleWorld.active()) return;
  api = pluginApi;
  core = pluginApi.core;
  api.persistAttribute(OFF_ATTRIBUTE, false);
  api.persistAttribute(SETUP_ATTRIBUTE, []);
  api.persistAttribute(SKIP_ATTRIBUTE, []);
  api.persistAttribute(RESUME_ATTRIBUTE, null);
  api.onPlayerLogin(({ player }) => {
    if (!isReal(player)) return;
    // Safe mode (repeated crashes, web/idle/host/idle-host.js Crash): the save put you in the hub; start fresh.
    if (globalThis.__idleWorldSafeMode === true) {
      player.setAttribute(RESUME_ATTRIBUTE, null);
      return;
    }
    resumeDue.add(player);
    scheduleResume(player, 60); // no Play click within ~36 s: pick it up anyway
  });
  api.onCustomEvent("gameframe:ready", ({ player }) => player && scheduleResume(player, 3));
  api.onItemDropPolicy(dropped);
  api.onGroundItemPickup(pickedUp);
  api.registerCommand("loot", lootCommand, undefined, "What the Idle World autopilot leaves on the ground (::loot clear)");
  api.registerCommand("setup", setupCommand, undefined, "Save your inventory as the autopilot's restock setup (::setup clear)");
  api.onCustomEvent("idleworld:setup", ({ player }) => setupCommand({ player, parts: ["setup"] }));
  BossFight.bind(pluginApi);
  // While you play, rocks and stalls never run out in the Idle World, anywhere (away they do:
  // GatherAway.IdleWorld.js counts their respawn).
  api.onCustomEvent("mining:deplete-rock", (event) => { if (!event.water) event.handled = true; });
  api.onCustomEvent("thieving:deplete-stall", (event) => { event.handled = true; });
  api.onNpcAttackOption(attackClicked);
  api.onCanAttack(canAttack);
  api.onPlayerHitModify(simulatedOnly);
  api.onBeforeObjectInteraction(objectClicked);
  api.onBeforeNpcInteraction(npcClicked);
  api.onWalkRoute(walked);
  api.onPlayerProcess(process);
  api.onExperienceGained(({ player, skill }) => {
    const run = runs.get(player);
    if (run) run.lastXpTick = tick;
    if ((skill?.getName?.() ?? String(skill)) === "Agility") agilityXp(player);
  });
  api.onCustomEvent("hunter:trap-laid", trapLaid);
  api.onPlayerDeath(({ player }) => { seeking.delete(player); stop(player, null); });
  api.onCustomEvent("autopilot:stop", ({ player, why }) => player && stop(player, why ?? null, { pickUpCannon: true }));
  // "autopilot:resume" { player, run, resumed }: picks a run back up (`run`, as "autopilot:resume" saved it, else the
  // saved one) once content that took the character away (the Ghost Raid) brings it back; `resumed` says if it did.
  api.onCustomEvent("autopilot:resume", (event) => {
    if (!event?.player) return;
    if (event.run && typeof event.run === "object") event.player.setAttribute(RESUME_ATTRIBUTE, event.run);
    try { event.resumed = resume(event.player); } catch (e) { event.resumed = false; console.warn("[autopilot] resume", e?.message); }
  });
  // "autopilot:fight" { player, npcId, hold? }: fight this monster where the player stands (idle mode's
  // return from a Slayer run away); `hold()` true keeps it waiting.
  api.onCustomEvent("autopilot:fight", ({ player, npcId, hold }) => {
    if (!player || !Number.isInteger(npcId) || !enabled(player)) return;
    const name = core.NpcDefinition.forId(npcId)?.getName?.() ?? "monster";
    begin(player, { kind: "combat", npcId, name, anchor: where(player.getLocation()), hold });
    const run = runs.get(player);
    if (run) cannonSetUp(player, run);
  });
  api.onCustomEvent("autopilot:fight-boss", fightBoss);
  // "autopilot:heading-for" { player } -> boss: { npcId, landed } the Idle button sent it to, until its fight starts.
  api.onCustomEvent("autopilot:heading-for", (request) => {
    const wanted = request?.player ? seeking.get(request.player) : null;
    if (!wanted) return;
    const landed = !request.player.isTeleportingReturn?.() && !near(request.player.getLocation(), wanted.from, RADIUS);
    request.boss = { npcId: wanted.npcId, landed };
  });
  api.onPlayerLogout(({ player }) => { runs.delete(player); resumeDue.delete(player); seeking.delete(player); });
  // "autopilot:gather-target" { player, target }: the tree, rock or spot option the autopilot was
  // last gathering ({ kind: "object", objectName } or { kind: "spot", npcId, clickType }), for idle mode.
  api.onCustomEvent("autopilot:gather-target", (request) => {
    if (request?.player) request.target = gathering.get(request.player) ?? null;
  });
  // "autopilot:running" { player } -> run: { kind, name, target, boss } of the autopilot's run now (`boss`: a set boss's run), or null.
  api.onCustomEvent("autopilot:running", (request) => {
    const run = request?.player ? runs.get(request.player) : null;
    if (run) request.run = { kind: run.kind, name: run.name, target: gathering.get(request.player) ?? null, boss: run.boss ?? null };
  });
  const ticker = new core.Task(1, "idle-world-autopilot", false);
  ticker.execute = () => { tick += 1; };
  api.getTaskManager().submit(ticker);
  api.registerCommand("autopilot", toggle, undefined, "Turn the Idle World autopilot on or off");
  Production.attach(pluginApi, {
    runs, begin, stop, bankTrip, message, contents, where, enabled, tick: () => tick,
  });
}

module.exports = { attach, _test: { describe, resume, seeking, seek, RESUME_ATTRIBUTE, runs, bank, mustBank, bankTrip, defaultSetup, saveSetup, nextNpc, loot, skipped, drink, attackClicked, canAttack, process, fight, fightBoss, setRun, setKilled } };
