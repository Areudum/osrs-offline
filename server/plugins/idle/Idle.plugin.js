/**
 * Idle mode (custom, not OSRS): whatever you're training when you log out keeps going while
 * you're away, and is paid out when you log back in.
 *
 * - While you play, a session per skill-training run records the XP you gain and how your items
 *   (inventory + bank + equipment) change. A run survives changing trees or spots and bank trips:
 *   it only ends after `sessionGapMinutes` without XP.
 * - Logging out after at least `minimumSessionMinutes` of a run saves it as your idle task.
 *   Combat XP counts while you're fighting monsters (or a dummy); nothing is saved in the
 *   Wilderness (but the Idle World's gathering, paid at a fixed rate: black chinchompas). A combat
 *   run also measures your kills, your Slayer task kills and the damage you take.
 * - Logging in pays out the time away (up to `capHours`) at the `falloff` share of the measured
 *   run (50% for the first 2 hours, then less): XP, the items it made (to the bank, never custom
 *   items such as boxes or keys), the materials it used (from inventory then bank, stopping when
 *   they run out or the bank is full), and bonus skilling tokens (skilling runs only). A combat
 *   run keeps a quarter (`combatTokenRate`) of its kill tokens. A scroll shows what happened.
 * - Time away also leaves you rested (Rested.Idle.js): bonus XP and tokens while you play.
 * - Currencies (coins, tokens, loot keys) are never materials: spending them in a shop mid-run
 *   isn't part of the activity.
 * - Food and potions only count when you were really losing hitpoints (more than
 *   `safeDamagePerMinute`): against a monster that can't hurt you they're never used up. When
 *   you were, running out stops the run where you'd have died (nothing is lost). The Idle World's
 *   fights go by the combat maths instead (FightSupplies.IdleWorld.js): the monster's hits, a
 *   protection prayer on prayer potions, food for the rest and a carried boosting potion. Their
 *   loot is only what each kill rolls (never what the bank gained while measured: food bought,
 *   loot picked up), at the combat maths' kills an hour (pacedFight).
 * - A Slayer run counts down your task offline ("slayer:idle-kills") and stops when it's done,
 *   completing it for half (`idleSlayerPoints`) the usual Slayer points.
 */
const DATA = require("./data/idle.json");
const SKILLING_TOKEN = 50016;
const TOKEN_ITEMS = { pvm: 50015, boss: 50014 }; // kill tokens a combat run keeps earning offline
const { openLongScroll } = require("../quests/QuestRuntime");
const Recap = require("./Recap.Idle");
const Loot = require("./Loot.Idle");
const Rested = require("./Rested.Idle");
const IdleWorld = require("../idleworld/IdleWorld");
const RewardScope = require("./RewardScope.Idle");
const SlayerAway = require("../idleworld/SlayerAway.IdleWorld");
const GatherAway = require("../idleworld/GatherAway.IdleWorld");
const GatherMethods = require("../idleworld/GatherMethods.IdleWorld");
const KillCredit = require("./KillCredit.Idle");
const BossAway = require("../idleworld/BossAway.IdleWorld");
const BossFight = require("../idleworld/BossFight.IdleWorld");
const FightSupplies = require("../idleworld/FightSupplies.IdleWorld");
const AwaySupplies = require("../idleworld/AwaySupplies.IdleWorld");
const Drinks = require("../tradegoods/tradegoods/Drinks.TradeGoods");
const TradeFishing = require("../tradegoods/tradegoods/Fishing.TradeGoods");
const Hourglass = require("../tradegoods/tradegoods/Hourglass.TradeGoods");
const Momentum = require("../idleworld/Momentum.IdleWorld");
const Medals = require("../idleworld/Medals.IdleWorld");
const GearSwitch = require("../idleworld/GearSwitch.IdleWorld");
const ProductionAway = require("../idleworld/ProductionAway.IdleWorld");
const Recipe = require("../idleworld/Recipe.IdleWorld");
const AwaySpeeds = require("../idleworld/AwaySpeeds.IdleWorld");
const CannonAway = require("../idleworld/CannonAway.IdleWorld");
// The Idle World pays every minute in full ("watching" and "sending idle" match), for up to a day,
// keeps all of a fight's kill tokens and adds no idle bonus.
const IDLE_WORLD_CAP_HOURS = 24;
const capHours = () => (IdleWorld.active() ? IDLE_WORLD_CAP_HOURS : DATA.capHours);
const combatTokenRate = () => (IdleWorld.active() ? 1 : DATA.combatTokenRate);
const skillingTokensPerMinute = () => (IdleWorld.active() ? 0 : DATA.skillingTokensPerMinute);

const TASK_ATTRIBUTE = "idle:task";
const PAID_ATTRIBUTE = "idle:paid-tasks";
const PAID_UNTIL_ATTRIBUTE = "idle:paid-until";
/** The run as of the last save (the Idle World saves every 10 s): what a crash pays out instead of a logout's task. */
const CHECKPOINT_ATTRIBUTE = "idle:checkpoint";
const REPORT_ATTRIBUTE = "idle:last-report"; // { at, lines }: the last Welcome back scroll, for ::inbox
const LAST_ATTRIBUTE = "idle:last-payout"; // { at, xp: { skill name: amount } }, for ::idleundo
const MINUTE = 60_000;
const COMBAT_SKILLS = ["ATTACK", "STRENGTH", "DEFENCE", "RANGED", "MAGIC", "HITPOINTS"];
const DUMMY = new RegExp(DATA.dummyNamePattern, "i");

let api;
let core;
const sessions = new WeakMap(); // player -> the current training run
const lastFight = new WeakMap(); // player -> Date.now() of the last hit on an NPC
const paying = new WeakSet(); // players whose idle payout is being added (no rested bonus on it)
const waiting = new WeakMap(); // player -> a payout recap held until the game is on screen
const CURRENCIES = new Set([995, 50014, 50015, 50016, 50027, 50028, 50029]);

const isCombat = (skill) => COMBAT_SKILLS.some((name) => core.Skill[name] === skill);
const skillByName = (name) => core.Skill.values().find((skill) => skill.getName() === name);
const itemName = (id) => core.ItemDefinition.forId(Number(id))?.getName?.() ?? `item ${id}`;
const hours = (ms) => {
  const minutes = Math.round(ms / MINUTE);
  return minutes >= 60 ? `${Math.floor(minutes / 60)}h ${minutes % 60}m` : `${minutes}m`;
};

/** Every item the player holds: inventory, all bank tabs and worn equipment, by id. */
function totals(player) {
  const counts = new Map();
  const add = (container) => {
    for (const item of container?.getItems?.() ?? []) {
      const id = item?.getId?.() ?? -1;
      const amount = item?.getAmount?.() ?? 0;
      if (id > 0 && amount > 0) counts.set(id, (counts.get(id) ?? 0) + amount);
    }
  };
  add(player.getInventory());
  for (const bank of player.getBanks?.() ?? []) add(bank);
  add(player.getEquipment?.());
  return counts;
}

const TICK_MS = 600;

function isTrackable(player) {
  return player?.isPlayer?.() === true && player.isPlayerBot?.() !== true;
}

/** XP gained: starts or extends the run; combat XP only counts against a training dummy. */
function experienceGained({ player, skill, experience }) {
  if (!isTrackable(player) || !(experience > 0)) return;
  // Lamp, tome and quest XP isn't training: it must never be replayed while you're away.
  if (RewardScope.active()) return;
  const lamp = { player, lamp: false };
  api.emitCustomEvent("rewards:lamp-xp", lamp);
  if (lamp.lamp) return;
  // Combat XP needs a fight; Magic also trains on items (alching, enchanting) and counts either way.
  if (isCombat(skill) && skill !== core.Skill.MAGIC && Date.now() - (lastFight.get(player) ?? 0) > 10_000) return;
  // Farming isn't replayed: patches grow in real time while you're away anyway.
  if (skill === core.Skill.FARMING) return;
  const now = Date.now();
  let session = sessions.get(player);
  if (!session || now - session.last > DATA.sessionGapMinutes * MINUTE || switchedActivity(session, skill, now)) {
    // The run is measured from this first drop: its XP and items are already in `before`.
    session = { start: now, last: now, skill: skill.getName(), xp: new Map(), drops: new Map(), before: totals(player), tokensBefore: tokenBalances(player), announced: false, kills: 0, taskKills: 0, damageTaken: 0, killed: new Map(), bankTrips: 0 };
    sessions.set(player, session);
    // Gathering with the autopilot (Idle World) is paid by the skill's own rate: safe to leave at once.
    if (gatherOf(player, session)) {
      session.announced = true;
      session.gathering = true;
      player.sendMessage(`<col=8fd1ff>Idle mode: log out now and you'll keep ${activityOf(session)} while you're away.</col>`);
    }
    // Production (Idle World) is paid by its recipe: this first drop is where its actions start.
    if (IdleWorld.active()) Recipe.record(player, session, skill.getName(), experience, now);
    // A whole load crafted at once (Runecrafting) is known from its first drop.
    if (!session.announced && recipeRun(session) && Recipe.ready(session, mainSkill(session), player)) {
      session.announced = true;
      player.sendMessage(`<col=8fd1ff>Idle mode: log out now and you'll keep ${activityOf(session)} while you're away.</col>`);
    }
    return;
  }
  // One drop far above the run's usual (a reward paid outside a marked scope: a quest's closing
  // dialogue, an item's own rub) is a one-off, not the rate.
  if (isOutlierDrop(session, skill.getName(), experience)) return;
  session.last = now;
  // Magic XP while fighting (splashing) is combat, paid as a fight: not the fixed-pace spells on items.
  if (isCombat(skill) && now - (lastFight.get(player) ?? 0) <= 10_000) session.fighting = true;
  (session.lastDrop ??= new Map()).set(activityKind(skill.getName()), now);
  session.xp.set(skill.getName(), (session.xp.get(skill.getName()) ?? 0) + experience);
  session.drops.set(skill.getName(), (session.drops.get(skill.getName()) ?? 0) + 1);
  if (IdleWorld.active()) Recipe.record(player, session, skill.getName(), experience, now);
  // A production run is safe to leave once its recipe is known (a few actions), not after a time.
  const byRecipe = recipeRun(session);
  // A gathering run paid only at a fixed rate is safe once its rate is known: often not at its first
  // drop (the autopilot learns a course from the lap by hand, a click comes after a stopped run).
  const byRate = !byRecipe && fixedOnlyRun(session);
  if (!session.announced && (byRecipe ? Recipe.ready(session, mainSkill(session), player) : byRate ? !!gatherOf(player, session) : now - session.start >= minimumSession())) {
    session.announced = true;
    if (byRate) {
      session.gathering = true;
      session.fixedCheck = null;
    }
    const notice = awayNotice(player, session);
    player.sendMessage(notice ? `<col=8fd1ff>Idle mode: ${notice}.</col>` : `<col=8fd1ff>Idle mode: log out now and you'll keep ${activityOf(session)} while you're away.</col>`);
  }
}

/** Fighting is one activity whatever combat skill the XP lands in; every other skill is its own. */
const COMBAT_NAMES = new Set(["Attack", "Strength", "Defence", "Ranged", "Magic", "Hitpoints", "Slayer"]);
const activityKind = (name) => (COMBAT_NAMES.has(name) ? "combat" : name);
const SWITCH_MS = 60_000;

/**
 * Whether this XP starts a new activity: the run so far trained something else, and its own
 * drops stopped more than a minute ago. Fishing right after a fight is a fishing run, not more of
 * the fight: without this the fight's kills stayed in the run, the few slow first catches didn't
 * count, and the time away paid kills instead of fish.
 */
function switchedActivity(session, skill, now) {
  // A boss run started from the Boss log is a fight from its first moment: anything else ends it.
  if (session.bossRun && activityKind(skill.getName()) !== "combat") return true;
  const current = activityKind(mainSkill(session));
  if (session.xp.size === 0 || current === activityKind(skill.getName())) return false;
  return now - (session.lastDrop?.get(current) ?? session.start) > SWITCH_MS;
}

/** A drop of 2,000+ XP worth more than 20 of the skill's usual drops in this run (3 or more seen). */
function isOutlierDrop(session, name, experience) {
  const drops = session.drops.get(name) ?? 0;
  if (experience < 2000 || drops < 3) return false;
  return experience > 20 * ((session.xp.get(name) ?? 0) / drops);
}

/** Kill-token balances (plugins/rewards), so a combat run's token rate can be measured. */
function tokenBalances(player) {
  return Object.fromEntries(Object.keys(TOKEN_ITEMS).map((kind) => {
    const request = { player, kind, balance: 0 };
    api.emitCustomEvent("rewards:token-balance", request);
    return [kind, Number(request.balance) || 0];
  }));
}

/**
 * "idle:start-boss" { player, npcId, boss } (the Boss log's Idle button, Idle World): a boss run
 * from this moment, before any kill. Logging out right away keeps fighting the boss by the maths
 * and supplies (BossAway.IdleWorld.js), and the "safe to leave" badge says so at once. The run then
 * goes on as any fight: its kills are measured, XP in another skill starts a new run, and if the
 * autopilot stops before a kill (it didn't find the boss, you walked off) the run ends.
 */
function startBoss({ player, npcId, boss }) {
  if (!IdleWorld.active() || !isTrackable(player) || !Number.isInteger(npcId) || !boss) return;
  const now = Date.now();
  sessions.set(player, {
    start: now, last: now, skill: "Attack", xp: new Map(), drops: new Map(), before: totals(player), tokensBefore: tokenBalances(player),
    announced: true, kills: 0, taskKills: 0, damageTaken: 0, killed: new Map(), bankTrips: 0, bossRun: { npcId, boss },
  });
  carried.delete(player);
  lastFight.set(player, now);
  player.sendMessage(`<col=8fd1ff>Idle mode: log out now and you'll keep fighting ${boss} while you're away.</col>`);
  updateBadge(player, true);
}

/** The autopilot stopped: a Boss log run that never made a kill has nothing to keep doing. */
function autopilotStopped({ player }) {
  if (!player) return;
  carried.delete(player);
  const session = sessions.get(player);
  if (session?.bossRun && !(session.kills > 0)) sessions.delete(player);
}

function hitNpc({ player, target }) {
  if (isTrackable(player) && target?.isNpc?.() === true) lastFight.set(player, Date.now());
}

/** A kill in the current run, and whether it counted for the Slayer task. */
function npcDied({ killer, npc }) {
  const session = isTrackable(killer) ? sessions.get(killer) : null;
  if (!session || !npc || DUMMY.test(npc.getDefinition?.()?.getName?.() ?? "")) return;
  session.kills += 1;
  const npcId = npc.getId?.();
  if (Number.isInteger(npcId)) {
    (session.killed ??= new Map()).set(npcId, (session.killed.get(npcId) ?? 0) + 1);
    // One of the world's own monsters, back after every kill (not a quest's, a raid's or an instance's).
    if (npc.getSpawnLineage?.()?.owner === "npc-spawns" && !npc.getPrivateArea?.() && !BossFight.isBoss(npc)) (session.spawned ??= new Set()).add(npcId);
  }
  const request = { player: killer, npc, onTask: false };
  api.emitCustomEvent("slayer:on-task", request);
  if (request.onTask) session.taskKills += 1;
}

/**
 * A cannonball of the player's own cannon landed ("dwarf-cannon:hit"): the run measures the cannon's
 * damage and Ranged XP apart, so idle mode can take them out of what you did yourself (the Idle
 * World counts the cannon by its own maths: CannonAway.IdleWorld.js).
 */
function cannonHit({ player, damage, xp }) {
  const session = isTrackable(player) ? sessions.get(player) : null;
  if (!session || !(damage > 0)) return;
  session.cannonDamage = (session.cannonDamage ?? 0) + damage;
  session.cannonXp = (session.cannonXp ?? 0) + (Number(xp) || 0);
}

/** Damage taken in the current run (food is only needed when this outpaces regeneration). */
function damaged({ player, hit }) {
  const session = isTrackable(player) ? sessions.get(player) : null;
  const damage = Number(hit?.getTotalDamage?.()) || 0;
  if (session && damage > 0) session.damageTaken += damage;
}

/** Food and potions: items whose first option is Eat or Drink. */
function isConsumable(id) {
  const actions = core.CacheDefinitions.getItem(Number(id))?.inventoryActions ?? [];
  return actions.some((action) => /^(eat|drink)$/i.test(String(action ?? "")));
}

function mainSkill(session) {
  return [...session.xp.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? session.skill ?? "training";
}

const GATHERING = new Set(["Fishing", "Woodcutting", "Mining", "Thieving", "Cooking", "Agility", "Hunter"]);

/**
 * The Idle World's gathering run (GatherAway.IdleWorld.js): the autopilot's tree, rock or spot,
 * the rate for the player's level and tool there, and whether it goes straight to the bank (the
 * AFK zone). Null for anything else, a fight, or a run whose XP is in another skill.
 */
function gatherOf(player, session) {
  if (!IdleWorld.active() || !session || session.kills > 0 || !GATHERING.has(mainSkill(session))) return null;
  const request = { player, target: null };
  api.emitCustomEvent("autopilot:gather-target", request);
  const target = GatherAway.targetFor(player, mainSkill(session), request.target, session.start - METHOD_LEAD_MS);
  if (!target) return null;
  const inside = { player, inside: false };
  api.emitCustomEvent("afk-zone:inside", inside);
  const rate = GatherAway.perHour(player, target, inside.inside === true);
  if (!rate || rate.skill !== mainSkill(session)) return null;
  return { target, toBank: inside.inside === true, rate };
}

/** A method's first click comes before its first XP: how long before the run it still counts. */
const METHOD_LEAD_MS = 5 * MINUTE;

/**
 * Whether the run can keep going while you're away. In the Idle World the gathering skills
 * (GatherMethods.fixedOnly) only ever pay by a fixed rate, never by what was measured: a run
 * with none for it doesn't continue. Checked at most every few seconds (the badge asks often).
 */
const FIXED_CHECK_MS = 10_000;
function continuesAway(player, session) {
  if (!IdleWorld.active() || !session || session.kills > 0 || session.bossRun || !GatherMethods.fixedOnly(mainSkill(session))) return true;
  const now = Date.now();
  if (!session.fixedCheck || now - session.fixedCheck.at > FIXED_CHECK_MS) session.fixedCheck = { at: now, ok: !!gatherOf(player, session) };
  return session.fixedCheck.ok;
}

/** "Thieving doesn't continue while you're away" for a run that won't, else null. */
function awayNotice(player, session) {
  if (continuesAway(player, session)) return null;
  const activity = activityOf(session);
  return `${activity[0].toUpperCase()}${activity.slice(1)} doesn't continue while you're away`;
}

/** An Idle World production run (not a fight): paid by its recipe (Recipe.IdleWorld.js). */
function recipeRun(session) {
  return IdleWorld.active() && !!session && !(session.kills > 0) && !session.fighting && Recipe.SKILLS.has(mainSkill(session));
}

/** An Idle World run of a skill paid away only at a fixed pace, never as measured (not a fight). */
function fixedOnlyRun(session) {
  return IdleWorld.active() && !!session && !(session.kills > 0) && !session.bossRun && !session.fighting && (AwaySpeeds.fixedOnly(mainSkill(session)) || GatherMethods.fixedOnly(mainSkill(session)));
}

function activityOf(session) {
  const skill = mainSkill(session);
  const verb = {
    Woodcutting: "chopping", Mining: "mining", Fishing: "fishing", Hunter: "hunting", Smithing: "smithing",
    Cooking: "cooking", Fletching: "fletching", Crafting: "crafting", Herblore: "mixing potions", Firemaking: "burning logs",
    Runecrafting: "crafting runes", Thieving: "thieving", Agility: "running laps", Prayer: "training Prayer",
    Magic: "casting spells", Construction: "building",
    Attack: "fighting", Strength: "fighting", Defence: "fighting", Ranged: "fighting", Hitpoints: "fighting", Slayer: "fighting",
  }[skill];
  return verb ?? `training ${skill}`;
}

/**
 * Whether an item's change belongs to the activity (made or used up at a rate) rather than a
 * one-off: tools and other unstackable gear (an axe swapped, banked or picked up mid-run never
 * "runs out" or multiplies) and changes of fewer than `minimumItemChange` (one fish eaten).
 * Stackable gear (arrows, darts) can be the activity's product, so it counts.
 */
function isActivityItem(id, delta, gathered = false) {
  if (Math.abs(delta) < DATA.minimumItemChange) return false;
  // A gathering formula's own product, or a creature a trap catches (salamanders are weapons).
  if (gathered && delta > 0) return true;
  const definition = core.ItemDefinition.forId(Number(id));
  const base = definition?.isNoted?.() ? core.ItemDefinition.forId(definition.unNote()) : definition;
  if (delta > 0 && huntedItems().has(base?.getId?.() ?? Number(id))) return true;
  const wearable = (base?.getEquipmentType?.()?.getSlot?.() ?? -1) >= 0;
  return !(wearable && base?.isStackable?.() !== true);
}

/** What Hunter traps catch (salamanders, chinchompas): products even where they can be wielded. */
let hunted = null;
function huntedItems() {
  if (hunted) return hunted;
  const creatures = require("../skills/hunter/Context.Hunter").H.data?.creatures;
  if (!creatures) return new Set();
  hunted = new Set(creatures.flatMap((creature) => (creature.loot ?? []).map(([itemId]) => itemId)).filter(Number.isInteger));
  return hunted;
}

/**
 * Only skills the run really trained: those with at least a fifth as many XP drops as its busiest
 * skill (and 3 or more). A quest reward, a diary lamp or a few drops of something else in the
 * same stretch are one-offs and are never multiplied while you're away.
 */
function trainedXp(session) {
  const drops = session.drops ?? new Map();
  const most = Math.max(0, ...drops.values());
  // Slayer XP comes once a kill, combat XP every hit: next to them it's always a few drops.
  return [...session.xp.entries()].filter(([name]) => (drops.get(name) ?? 0) >= (name === "Slayer" ? 3 : Math.max(3, most / 5)));
}

/** The run as an idle task, or null when it doesn't qualify. */
function taskFrom(player, session) {
  const now = Date.now();
  if (!session || now - session.last > DATA.sessionGapMinutes * MINUTE) return null;
  const span = session.last - session.start;
  // The Idle World's gathering is paid at its method's fixed rate, measuring nothing, so it keeps
  // going in the Wilderness too (black chinchompas); everything else stops there.
  const gather = gatherOf(player, session);
  if (gather && !Recipe.supersedes(session, gather)) return gatherTask(session, gather, now);
  if (core.Wilderness?.isIn?.(player)) return null;
  // Production goes by its recipe, never by what the bank did (purchases, deposits): see Recipe.IdleWorld.js.
  if (recipeRun(session)) return Recipe.task(player, session, now, activityOf(session), null, mainSkill(session));
  // A skill paid only at a fixed pace (AwaySpeeds.fixedOnly) that none fits doesn't continue: never measured.
  if (fixedOnlyRun(session)) return null;
  // A Boss log run is a boss run from the start: no measuring time needed.
  if (span < minimumSession() && !session.bossRun) return null;
  const after = totals(player);
  const items = {};
  for (const id of new Set([...session.before.keys(), ...after.keys()])) {
    const delta = (after.get(id) ?? 0) - (session.before.get(id) ?? 0);
    // Currencies spent mid-run (a shop, a toll) aren't part of the activity.
    if (delta === 0 || (CURRENCIES.has(id) && delta < 0)) continue;
    if (!isActivityItem(id, delta)) continue;
    items[id] = delta;
  }
  const tokensAfter = tokenBalances(player);
  const tokens = {};
  for (const kind of Object.keys(TOKEN_ITEMS)) {
    const gained = (tokensAfter[kind] ?? 0) - (session.tokensBefore?.[kind] ?? tokensAfter[kind] ?? 0);
    if (session.kills > 0 && gained > 0) tokens[kind] = gained;
  }
  // The Slayer task the kills were for. Finished before logging out, its Slayer XP stops (kills
  // after a task give none) and the run carries on as plain fighting.
  const xp = Object.fromEntries(trainedXp(session));
  let taskKills = session.taskKills;
  let slayerTask = null;
  if (taskKills > 0) {
    const current = { player, task: null };
    api.emitCustomEvent("slayer:current-task", current);
    if (current.task?.count > 0) slayerTask = { master: current.task.master, taskId: current.task.taskId };
    else {
      taskKills = 0;
      delete xp.Slayer;
    }
  }
  // The Idle World pays a production relic's luck as a steady rate, not as measured (ProductionAway).
  const production = taskKills > 0 || session.kills > 0 ? null : ProductionAway.measure(session, items, xp);
  // A Boss log run's first moments: no span yet, but the maths pay it, not the measure.
  const measured = Math.max(span + bankTime(session, items), session.bossRun ? MINUTE : 0);
  // The Idle World idles a boss by the maths and its supplies (BossAway.IdleWorld.js): the boss the
  // run killed most, or the one the Boss log sent it to.
  const killedBoss = session.kills > 0 ? BossAway.target(player, Object.fromEntries(session.killed ?? [])) : null;
  const boss = IdleWorld.active() && !(taskKills > 0) ? killedBoss ?? (session.bossRun ? { ...session.bossRun } : null) : null;
  if (boss && !bossOpen(player, boss)) return null; // it wouldn't be paid: only won in a trial so far
  const activity = boss ? `fighting ${boss.boss}` : taskKills > 0 ? "doing your Slayer task" : session.kills > 0 ? `fighting (${mainSkill(session)})` : activityOf(session);
  return {
    id: `${now.toString(36)}-${Math.random().toString(36).slice(2, 8)}`,
    logoutAt: now, span: measured, xp, items, activity,
    kills: session.kills, taskKills, slayerTask, damageTaken: session.damageTaken, tokens,
    killed: Object.fromEntries(session.killed ?? []), ...(session.spawned?.size > 0 ? { spawned: [...session.spawned] } : {}), ...(boss ? { boss } : {}), ...(production ? { production } : {}),
    ...(session.fighting || session.kills > 0 || session.bossRun ? { fighting: true } : {}),
    // The cannon's measured share (cannonHit): taken out again where idle mode pays it by its maths.
    ...(session.cannonDamage > 0 ? { cannon: { damage: session.cannonDamage, xp: Math.max(0, session.cannonXp ?? 0) } } : {}),
  };
}

/**
 * A gathering run as an idle task: its rate per hour at logout (what the check-in card shows and
 * what the measured-run payout would use), and the target, which the payout reads again as levels
 * go up (gatherPayOut).
 */
function gatherTask(session, gather, now) {
  const { rate } = gather;
  const items = Object.fromEntries(rate.items.map(([id, amount]) => [id, amount]));
  if (rate.baitUsed > 0 && rate.bait[0] != null) items[rate.bait[0]] = -rate.baitUsed;
  return {
    id: `${now.toString(36)}-${Math.random().toString(36).slice(2, 8)}`,
    logoutAt: now, span: GatherAway.HOUR, xp: { [rate.skill]: rate.xp }, items, activity: activityOf(session),
    kills: 0, taskKills: 0, slayerTask: null, damageTaken: 0, tokens: {}, killed: {},
    gather: { target: gather.target, toBank: gather.toBank, skill: rate.skill },
  };
}

/**
 * Banking time the measured run didn't include: production (inputs used up) needs a bank trip
 * per inventory, about 28 unstackable inputs (14 unfinished potions and 14 herbs, 27 bars, 28
 * bones). A run measured inside one or two inventories, without the trips, would otherwise pay
 * as if the character never banked. Trips it did make (the autopilot's, or opening a bank) count.
 */
const BANK_TRIP_MS = 6_000;
const INVENTORY_INPUTS = 28;
function bankTime(session, items) {
  if (session.kills > 0) return 0;
  let units = 0;
  for (const [id, delta] of Object.entries(items)) {
    if (delta >= 0) continue;
    const definition = core.ItemDefinition.forId(Number(id));
    if (definition?.isStackable?.() !== true) units += -delta;
  }
  const missing = Math.max(0, Math.floor(units / INVENTORY_INPUTS) - (session.bankTrips ?? 0));
  return missing * BANK_TRIP_MS;
}

function bankTrip({ player }) {
  const session = isTrackable(player) ? sessions.get(player) : null;
  if (session) session.bankTrips = (session.bankTrips ?? 0) + 1;
}

function loggedOut({ player }) {
  if (!isTrackable(player)) return;
  const task = leavingTask(player);
  player.setAttribute(TASK_ATTRIBUTE, task ?? undefined);
  postCheckin(player, task);
  sessions.delete(player);
  carried.delete(player);
}

/** What runs while you're away: the current activity (the Idle World's autopilot run, or what you were training). */
/** How long a run must last to keep going while you're away: in the Idle World, the autopilot's first kills are enough. */
function minimumSession() {
  return IdleWorld.active() ? 15_000 : DATA.minimumSessionMinutes * MINUTE;
}

/**
 * What the "safe to leave" badge says (browser build): the activity that keeps going while you're
 * away, or null. Safe once the run has been measured long enough to be announced, while XP still
 * comes in (a run that stopped, out of bones or logs, has nothing to keep doing).
 */
const BADGE_FRESH_MS = 60_000;
function awayStatus(player) {
  const session = sessions.get(player);
  // A gathering run is paid by its rate, not measured: a slow catch at a low level doesn't end it.
  // A Boss log run is paid by the maths too: the walk in, respawns and bank trips don't end it.
  // Runecrafting laps are longer than a minute by themselves.
  const laps = recipeRun(session) && Recipe.BY_INPUTS.has(mainSkill(session));
  const fresh = session?.gathering || session?.bossRun || laps ? DATA.sessionGapMinutes * MINUTE : BADGE_FRESH_MS;
  if (!session?.announced || Date.now() - session.last > fresh) return null;
  if (fixedOnlyRun(session) && !taskFrom(player, session)) return null;
  if (IdleWorld.active() && session.kills > 0 && !(session.taskKills > 0)) {
    const target = BossAway.target(player, Object.fromEntries(session.killed ?? []));
    if (target && !bossOpen(player, target)) return null;
  }
  return session.bossRun ? `fighting ${session.bossRun.boss}` : activityOf(session);
}

/**
 * The badge's line for a run that is going but won't continue while you're away (a skill paid only
 * at a fixed pace, and none fits what it's doing), or null.
 */
function awayNote(player) {
  const session = sessions.get(player);
  if (!fixedOnlyRun(session) || Date.now() - session.last > BADGE_FRESH_MS) return null;
  const known = recipeRun(session) ? Recipe.unknown(session, player, mainSkill(session)) : (session.drops?.get(mainSkill(session)) ?? 0) >= 3;
  if (!known || taskFrom(player, session)) return null;
  const activity = activityOf(session);
  return `${activity[0].toUpperCase()}${activity.slice(1)} doesn't continue while you're away`;
}

const badges = new WeakMap(); // player -> the badge text the page shows now
function updateBadge(player, force = false) {
  const show = globalThis.__idleWorldStatus;
  if (typeof show !== "function" || !isTrackable(player)) return;
  const activity = awayStatus(player);
  // Second Self's line under the badge (plugins/relics): "Second Self · Lobsters · 74/h · bait for 6 h".
  const request = { player, text: null };
  if (activity !== null) api.emitCustomEvent("idle-world:second-self-status", request);
  const second = typeof request.text === "string" && request.text ? request.text : null;
  const note = activity === null ? awayNote(player) : null;
  const key = `${activity}|${second}|${note}`;
  if (!force && badges.get(player) === key) return;
  badges.set(player, key);
  const status = second ? { safe: activity !== null, activity, second } : { safe: activity !== null, activity };
  show(note ? { ...status, note } : status);
}

/** Whether this boss keeps going while you're away (Trial.IdleWorld.js: killed for real once). */
function bossOpen(player, { boss, npcId }) {
  const gate = { player, boss, npcId, allowed: true, reason: null };
  api.emitCustomEvent("boss-trial:can-idle", gate);
  return gate.allowed !== false;
}

function leavingTask(player) {
  const own = taskFrom(player, sessions.get(player));
  if (own) {
    carried.delete(player);
    return own;
  }
  const carry = carried.get(player);
  return carry ? { ...carry, id: `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`, logoutAt: Date.now() } : null;
}

/**
 * After a crash the page reloads within seconds: too soon to pay anything, but the run it was
 * measuring is gone with the old page. The autopilot picks the same run back up, and until it has
 * measured itself again, the run from before the crash is what logging out would keep doing.
 * Dropped once the new run measures itself, or when the autopilot stops.
 */
const carried = new Map();

/** Each save while the app is in front (web/idle/runtime/worker.js): the run now, for a crash to pay. */
function checkpoint(player) {
  if (!isTrackable(player) || player.getAttribute(TASK_ATTRIBUTE)) return;
  const task = leavingTask(player);
  player.setAttribute(CHECKPOINT_ATTRIBUTE, task ?? undefined);
}

/**
 * The task a crash left: the last checkpoint, unless a logout or the app going away saved a task
 * after it, or it was paid already. Back within the minimum time away, nothing is paid and the
 * run carries on (carried) instead.
 */
function crashTask(player, checkpointed) {
  if (!checkpointed || typeof checkpointed !== "object" || !Number.isFinite(checkpointed.logoutAt)) return null;
  const paidUntil = Number(player.getAttribute(PAID_UNTIL_ATTRIBUTE)) || 0;
  if (checkpointed.logoutAt <= paidUntil || paidIds(player).includes(checkpointed.id)) return null;
  if (Date.now() - checkpointed.logoutAt >= DATA.minimumAwayMinutes * MINUTE) return checkpointed;
  carried.set(player, checkpointed);
  return null;
}

function take(player, id, amount) {
  let left = amount;
  for (const container of [player.getInventory(), ...(player.getBanks?.() ?? [])]) {
    if (left <= 0) break;
    const have = container?.getAmount?.(id) ?? 0;
    const used = Math.min(left, have);
    if (used > 0) {
      container.delete(id, used);
      left -= used;
    }
  }
  return amount - left;
}

function bankRoom(player, id) {
  const bank = player.getBank(core.Bank.getTabForItem(player, id));
  return bank.contains(id) || bank.getFreeSlots() > 0 ? bank : null;
}

/**
 * The share of the measured rate an offline minute pays, `elapsed` ms after logging out: the
 * `falloff` steps (the first hours at the most, then less), so a long night is worth a few hours.
 */
function rateAt(elapsed) {
  if (IdleWorld.active()) return 1;
  const hoursIn = elapsed / (60 * MINUTE);
  for (const step of DATA.falloff) if (hoursIn < step.hours) return step.rate;
  return 0;
}

/** How long after `elapsed` the falloff rate next changes (Infinity after the last step). */
function untilNextRate(elapsed) {
  if (IdleWorld.active()) return Infinity;
  const hoursIn = elapsed / (60 * MINUTE);
  for (const step of DATA.falloff) if (hoursIn < step.hours) return Math.max(1, step.hours * 60 * MINUTE - elapsed);
  return Infinity;
}

/**
 * The task's items as the payout replays them: inputs used up and outputs made, [id, amount per
 * span]. Saved tasks from before the one-off filter are cleaned the same way.
 */
function activityItems(task, needsFood, modelled = false) {
  // An Idle World fight never makes what the bank gained while it was measured: its loot is rolled
  // per kill (rolledLoot), and none without one. Scaling the measured change paid lobsters bought at
  // a shop, and runes and ashes picked up, by the hour. Its food is the combat maths' (FightSupplies).
  const fight = IdleWorld.active() && isFight(task);
  const entries = Object.entries(task.items ?? {})
    // A fight the maths pay (`modelled`) uses its food, potions, ammo and runes by the maths alone:
    // replaying what the measured minutes used as well would count them twice.
    .filter(([id, delta]) => !(modelled && delta < 0 && suppliedByMaths(id)))
    // A recipe's own inputs and products always count (an unnoted platebody alched, a longbow made).
    .filter(([id, delta]) => (task.recipe ? true : isActivityItem(id, delta, !!task.gather)) && !(CURRENCIES.has(Number(id)) && delta < 0 && !task.recipe))
    .filter(([id, delta]) => !(delta > 0 && (isCustomItem(id) || isRewardItem(id))))
    .filter(([id, delta]) => delta > 0 || needsFood || !isConsumable(id));
  const inputs = entries.filter(([, delta]) => delta < 0).map(([id, delta]) => [Number(id), -delta * (Number(task.pace) || 1)]);
  // The Idle World rolls each offline kill's own drop table (rolledLoot) instead of scaling the loot
  // that happened to be carried or banked when the game closed.
  const rollsLoot = IdleWorld.active() && Object.keys(task.killed ?? {}).length > 0;
  const outputs = rollsLoot || fight ? [] : entries.filter(([, delta]) => delta > 0).map(([id, delta]) => [Number(id), delta]);
  return { inputs, outputs, rollsLoot };
}

/**
 * What an Idle World fight's maths pay for themselves (FightSupplies, AwaySupplies): food and potions,
 * runes, ranged ammo (anything worn in the ammo slot, a thrown weapon's stack) and cannonballs.
 */
/** Steel (2) and granite (21728) cannonballs (ItemIdentifiers); plain ids so the check works before core is set. */
const CANNONBALL_IDS = new Set([2, 21728]);

function suppliedByMaths(id) {
  if (isConsumable(id) || AwaySupplies.isRune(id)) return true;
  // A cannon's balls: CannonAway.IdleWorld.js pays them by its maths, never as measured.
  if (CANNONBALL_IDS.has(Number(id))) return true;
  const definition = core.ItemDefinition.forId(Number(id));
  const base = definition?.isNoted?.() ? core.ItemDefinition.forId(definition.unNote()) : definition;
  const slot = base?.getEquipmentType?.()?.getSlot?.() ?? -1;
  return slot === core.Equipment.AMMUNITION_SLOT || (slot === core.Equipment.WEAPON_SLOT && base?.isStackable?.() === true);
}

/** XP of these skills only comes from fighting. */
const FIGHT_SKILLS = new Set(["Attack", "Strength", "Defence", "Ranged", "Hitpoints", "Slayer"]);

/**
 * Whether a task is a fight: it killed, was measured fighting (Magic splashing too), or, saved
 * before tasks said so, trained a skill only fighting trains.
 */
function isFight(task) {
  return Number(task?.kills) > 0 || task?.fighting === true || !!task?.boss || Object.keys(task?.xp ?? {}).some((name) => FIGHT_SKILLS.has(name));
}

/** The monster a task killed most, or null. */
function mostKilled(task) {
  const npcId = Number(Object.entries(task?.killed ?? {}).sort((a, b) => b[1] - a[1])[0]?.[0]);
  return Number.isInteger(npcId) ? npcId : null;
}

/**
 * An Idle World fight at the kills an hour the combat maths gives the character's gear, stats and
 * relics (SlayerAway.estimate). A run is measured over as little as 15 seconds: a burst in it paid
 * thousands of kills an hour away, a slow start (walking in, a first kill or two) a handful.
 * Against the world's own monsters (`spawned`, back after every kill) the maths sets the pace and
 * the XP a kill, by the share each kind had of the kills; a kind it can't tell, or one that isn't
 * coming back by itself, keeps the measured pace, never past the maths. Kills, measured inputs
 * (`pace`), tokens and damage move together. Bosses (BossAway) and Slayer chains (slayerPayOut)
 * have their own maths.
 */
function pacedFight(player, task) {
  task = withoutMeasuredCannon(task);
  return spawnedFight(player, task) ?? cappedFight(player, task);
}

/** pacedFight against the world's own monsters, or null when the maths can't set the pace. */
function spawnedFight(player, task) {
  if (!IdleWorld.active() || !task || task.boss || !(Number(task.kills) > 0) || Number(task.taskKills) > 0 || !(task.span > 0) || !task.spawned?.length) return null;
  const spawned = new Set(task.spawned);
  let kills = 0;
  let took = 0;
  const xpPerKill = {};
  for (const [id, count] of Object.entries(task.killed ?? {})) {
    if (!(count > 0)) continue;
    const fight = spawned.has(Number(id)) ? SlayerAway.estimate(player, Number(id)) : null;
    if (!(fight?.killsPerHour > 0)) return null;
    kills += count;
    took += count / fight.killsPerHour;
    for (const [name, xp] of Object.entries(fight.xpPerKill)) if (name !== "Slayer") xpPerKill[name] = (xpPerKill[name] ?? 0) + xp * count;
  }
  if (!(kills > 0)) return null;
  const worth = ((kills / took) * task.span) / (60 * MINUTE); // kills in the run's span
  const paced = scaledFight(task, worth / task.kills);
  // Combat XP by the maths too: a span's last, unfinished kill would count for every kill.
  const rated = Object.keys(xpPerKill);
  for (const name of Object.keys(paced.xp)) if (FIGHT_SKILLS.has(name)) delete paced.xp[name];
  for (const name of rated) paced.xp[name] = (xpPerKill[name] / kills) * worth;
  return { ...paced, rated };
}

function cappedFight(player, task) {
  if (!IdleWorld.active() || !task || task.boss || !(Number(task.kills) > 0) || !(task.span > 0)) return task;
  const npcId = mostKilled(task);
  if (npcId === null) return task;
  const alone = SlayerAway.estimate(player, npcId);
  const most = (Number(task.taskKills) > 0 ? partnered(player, npcId, alone) : alone).killsPerHour;
  const measured = (task.kills * 60 * MINUTE) / task.span;
  if (!(most > 0) || measured <= most) return task;
  return scaledFight(task, most / measured);
}

/** The run with `factor` times its kills, XP and tokens in the same span. */
function scaledFight(task, factor) {
  const scale = (values) => Object.fromEntries(Object.entries(values ?? {}).map(([key, value]) => [key, (Number(value) || 0) * factor]));
  return {
    ...task, kills: task.kills * factor, taskKills: (Number(task.taskKills) || 0) * factor, xp: scale(task.xp), tokens: scale(task.tokens),
    damageTaken: (Number(task.damageTaken) || 0) * factor, pace: (Number(task.pace) || 1) * factor,
  };
}

/**
 * An Idle World fight measured with the player's cannon firing (task.cannon: its damage and Ranged
 * XP): what you did yourself, the cannon's share taken out, since its maths pay it while away
 * (CannonAway.IdleWorld.js) and the measured pace would count it twice. Kills go down to your share
 * of the damage, your Hitpoints XP's (4/3 a damage, at the world's rate as the cannon's own XP -
 * 2 a damage - reads it); the cannon's Ranged XP comes off.
 */
function withoutMeasuredCannon(task) {
  const cannon = task?.cannon;
  if (!IdleWorld.active() || !(Number(cannon?.damage) > 0)) return task;
  const rate = cannon.xp > 0 ? cannon.xp / (2 * cannon.damage) : 1;
  const own = ((Number(task.xp?.Hitpoints) || 0) * 3) / 4 / rate;
  const share = own > 0 ? own / (own + cannon.damage) : 1;
  const scale = (values) => Object.fromEntries(Object.entries(values ?? {}).map(([key, value]) => [key, (Number(value) || 0) * share]));
  const xp = { ...(task.xp ?? {}) };
  if (xp.Ranged !== undefined) {
    xp.Ranged = Math.max(0, (Number(xp.Ranged) || 0) - (Number(cannon.xp) || 0));
    if (!(xp.Ranged > 0)) delete xp.Ranged;
  }
  const { cannon: _measured, ...rest } = task;
  return {
    ...rest, xp, kills: (Number(task.kills) || 0) * share, taskKills: (Number(task.taskKills) || 0) * share,
    killed: scale(task.killed), tokens: scale(task.tokens), measuredCannon: true,
  };
}

const needsFoodFor = (task) => (Number(task.damageTaken) || 0) / (task.span / MINUTE) > DATA.safeDamagePerMinute;

/**
 * The check-in screen's summary of a task (browser build, web/idle): the page shows it the moment
 * the app opens, before the world has loaded, and works out the time away from it. Rates per hour,
 * how long the inputs in the bank last, the cap, and the XP now (for the levels gained).
 */
function checkinOf(player, saved) {
  if (!saved || !(saved.span > 0)) return null;
  // A fight at no more than the maths' kills an hour (the card hands back the task as saved).
  const task = pacedFight(player, saved);
  const perHour = (60 * MINUTE) / task.span;
  // An Idle World fight (a Slayer chain or a plain fight): food, prayer and potions by the maths.
  const fight = IdleWorld.active() && !task.boss ? fightPlan(player, task) : null;
  const { inputs, outputs } = activityItems(task, needsFoodFor(task) && !fight, !!fight);
  const have = totals(player);
  let lastsMs = Infinity;
  let stopReason = null;
  let slayer = null;
  for (const [id, amount] of inputs) {
    const ms = (have.get(id) ?? 0) / (amount / task.span);
    if (ms < lastsMs) { lastsMs = ms; stopReason = `out of ${itemName(id)}`; }
  }
  if (task.taskKills > 0) {
    const current = { player, task: null };
    api.emitCustomEvent("slayer:current-task", current);
    const left = current.task?.count ?? 0;
    if (IdleWorld.active()) {
      // The Idle World chains tasks and then fights on off task: the task ending stops nothing.
      if (left > 0) slayer = { task: current.task?.name ?? "your task", left, chain: SlayerAway.tripChain(player) };
    } else {
      const ms = left / (task.taskKills / task.span);
      if (left > 0 && ms < lastsMs) { lastsMs = ms; stopReason = "Slayer task done"; }
    }
  }
  const skills = player.getSkillManager();
  const xpNow = {};
  for (const name of Object.keys(task.xp ?? {})) {
    const skill = skillByName(name);
    if (skill) xpNow[name] = skills.getExperience(skill);
  }
  const item = ([id, amount], sign) => ({ name: itemName(id), perHour: sign * amount * perHour, have: have.get(id) ?? 0 });
  // The cannon (CannonAway.IdleWorld.js): kills faster, your XP your share of the damage, its Ranged XP.
  let xpPerHour = Object.fromEntries(Object.entries(task.xp ?? {}).map(([name, xp]) => [name, xp * perHour]));
  let killsPerHour = (Number(task.kills) || 0) * perHour;
  const cannon = fight?.cannon ?? null;
  if (cannon && cannon.pace !== 1) {
    xpPerHour = Object.fromEntries(Object.entries(xpPerHour).map(([name, xp]) => [name, xp * cannon.pace * (name === "Slayer" ? 1 : cannon.ownShare)]));
    killsPerHour *= cannon.pace;
    xpPerHour.Ranged = (xpPerHour.Ranged ?? 0) + cannon.xpPerKill * killsPerHour;
    const ranged = core.Skill.RANGED;
    if (xpNow.Ranged === undefined) xpNow.Ranged = skills.getExperience(ranged);
  }
  // A boss run: kills and supplies as the maths has them now, and what runs out first.
  const boss = IdleWorld.active() && task.boss ? BossAway.plan(player, task.boss.npcId) : null;
  if (boss) {
    lastsMs = boss.canIdle ? (boss.lastsMs ?? Infinity) : 0;
    stopReason = boss.canIdle ? (boss.runsOut ? `out of ${boss.runsOut}` : null) : boss.reason;
  }
  if (fight?.lastsMs != null && fight.lastsMs < lastsMs) {
    lastsMs = fight.lastsMs;
    stopReason = `out of ${fight.runsOut}`;
  }
  return {
    version: 1,
    username: player.getUsername(),
    activity: task.activity,
    logoutAt: task.logoutAt,
    capMs: capHours() * 60 * MINUTE,
    // A turned hourglass: what it adds to the time away (from `bonusFromMs` on).
    bonusMs: Hourglass.extraFor(player, Infinity), bonusFromMs: Hourglass.FROM_MS,
    minimumAwayMs: DATA.minimumAwayMinutes * MINUTE,
    lastsMs: Number.isFinite(lastsMs) ? Math.max(0, lastsMs) : null,
    stopReason,
    slayer,
    xpPerHour,
    xpNow,
    killsPerHour: boss ? boss.fight.killsPerHour : killsPerHour,
    // A boss run's kill-time medal speed, for the card: "Vorkath at 80% idle speed (bronze)".
    speed: boss?.fight?.speed ? Medals.recapLine(boss.fight.boss, boss.fight.speed) : null,
    // Gear switches from the inventory the fight maths use (GearSwitch.IdleWorld.js), short:
    // "Switch: Trident of the swamp for the Olm's right claw".
    switches: checkinSwitches(player, task, boss),
    // The player's cannon at the fight: "Cannon: 1,240 steel cannonballs/h, +18,400 Ranged XP/h", or
    // "Cannon not allowed here: ..." (CannonAway.IdleWorld.js).
    cannon: !boss && cannon ? cannon.line : null,
    // Supplies as items an hour, with what you hold (the card shows no more used than that).
    items: boss ? FightSupplies.bossItems(player, boss.perHour)
      : [...outputs.map((entry) => item(entry, 1)), ...inputs.map((entry) => item(entry, -1)), ...(fight?.items ?? [])],
    // The task itself: the page hands it back at the next boot, in case the save written while the
    // app was being put away never reached storage (iOS freezes the page within a second).
    task: saved,
  };
}

/** The inventory switches an Idle World fight away uses (the boss run's, or the monster killed most). */
function checkinSwitches(player, task, boss) {
  if (!IdleWorld.active()) return [];
  if (boss) return boss.fight?.killsPerHour > 0 ? GearSwitch.switchLines(boss.fight) : [];
  const npcId = mostKilled(task);
  return npcId === null ? [] : GearSwitch.switchLines(SlayerAway.estimate(player, npcId));
}

/**
 * What an Idle World fight uses an hour and how long that lasts (FightSupplies.perHour): a Slayer
 * run's current monster at the maths' pace, a plain fight's at its measured pace. Null when none.
 */
function fightPlan(player, task) {
  if (task.taskKills > 0) {
    const npcId = Number(Object.entries(task.killed ?? {}).sort((a, b) => b[1] - a[1])[0]?.[0]);
    if (!Number.isInteger(npcId)) return null;
    const base = partnered(player, npcId, SlayerAway.estimate(player, npcId));
    if (!(base.killsPerHour > 0)) return null;
    // The cannon where you left (CannonAway.IdleWorld.js): its balls an hour and its line.
    const cannon = CannonAway.checkin(player, npcId, base);
    const fight = cannon?.fight ?? base;
    return { ...FightSupplies.perHour(player, npcId, fight), cannon: cannonOverlay(cannon, base, fight) };
  }
  const run = fightSuppliesRun(player, task);
  if (!run) return null;
  const cannon = run.trip?.standing ? CannonAway.checkin(player, run.npcId, run.cannon?.base ?? run.fight) : null;
  return { ...FightSupplies.perHour(player, run.npcId, run.fight, run.msPerKill), cannon: cannonOverlay(cannon, run.cannon?.base ?? run.fight, run.fight) };
}

/** The card's cannon: { line, pace, ownShare, xpPerKill } (pace 1 when it doesn't fire), or null. */
function cannonOverlay(cannon, base, fight) {
  if (!cannon) return null;
  if (!fight.cannon) return { line: cannon.line, pace: 1, ownShare: 1, xpPerKill: 0 };
  return { line: cannon.line, pace: fight.killsPerHour / base.killsPerHour, ownShare: fight.cannon.ownShare, xpPerKill: fight.cannon.xpPerKill };
}

/** Hands the page the check-in for the task left behind (null: nothing keeps going). */
function postCheckin(player, task) {
  const post = globalThis.__idleWorldCheckin;
  if (typeof post !== "function") return;
  try { post(task ? checkinOf(player, task) : null); } catch (e) { console.warn("[idle] check-in", e?.message); }
}

/** The payout's step: the rate is constant inside it, and running out mid-step pays its share. */
const STEP = 15 * MINUTE;

/** Custom items (boxes, keys, cores, lamps: ids from 50000) are never replayed offline. */
const isCustomItem = (id) => Number(id) >= 50000;
/** XP lamps, tomes and books (RewardScope.Idle.js): one-off rewards, never made or rolled while away. */
const isRewardItem = (id) => RewardScope.isRewardItemName(core.ItemDefinition.forId(Number(id))?.getName?.());

/**
 * Pays out an idle task: one simulated minute at a time, each at the falloff's rate, until the
 * time, the materials, the bank or the Slayer task runs out. `effective` is the active-play time
 * the payout is worth (what the measured run's amounts are multiplied by).
 */
function payOut(player, task, budget = null) {
  const real = budget ?? Math.min(Date.now() - task.logoutAt, capHours() * 60 * MINUTE);
  // Time Dilation (plugins/relics): each hour away pays as more ("idle-world:away-modifiers" timeFactor).
  const timeFactor = budget === null && IdleWorld.active() ? Math.max(1, Number(SlayerAway.awayModifiers(player).timeFactor) || 1) : 1;
  // A turned hourglass (Hourglass.TradeGoods.js): four hours more, past the cap too.
  const extra = budget === null ? Hourglass.extraFor(player, real) : 0;
  // Long Haul (plugins/relics): "idle-world:extra-time" adds to a long trip.
  const more = { player, away: real, extra: 0, notes: [] };
  if (budget === null && IdleWorld.active() && real >= DATA.minimumAwayMinutes * MINUTE) api.emitCustomEvent("idle-world:extra-time", more);
  // The hours away, for perks that go by them while the run pays (Lucky Voyage).
  const paying = budget === null ? { player, hours: real / (60 * MINUTE) } : null;
  if (paying) api.emitCustomEvent("idle-world:paying", paying);
  let result;
  try {
    result = payRun(player, task, budget, (real + extra) * timeFactor + more.extra);
  } finally {
    if (paying) api.emitCustomEvent("idle-world:paying", { player, hours: 0 });
  }
  if (result && more.notes.length) result.longer = more.notes;
  if (result && timeFactor > 1) result.dilated = (real + extra) * (timeFactor - 1);
  if (result && extra > 0 && result.elapsed > real * timeFactor) {
    Hourglass.spend(player);
    result.hourglass = extra;
  }
  return result;
}

/** payOut for `away` of time away (Time Dilation's included). */
function payRun(player, task, budget, away) {
  if ((budget === null && away < DATA.minimumAwayMinutes * MINUTE) || !(away > 0) || !(task.span > 0)) return null;
  // An optional stop rule on the task: a time or a number of kills ends the run early.
  const stop = task.stop ?? null;
  const killStop = stop?.type === "kills" && task.kills > 0 ? stop.count : null;
  const perSpan = 1 / task.span;
  // Food only matters when the run really cost hitpoints; otherwise it was eaten to top up.
  const needsFood = needsFoodFor(task);
  const limit = stop?.type === "time" ? Math.min(away, stop.minutes * MINUTE) : away;
  // The Idle World's gathering goes by the skill's own rate, level by level (GatherAway.IdleWorld.js).
  if (IdleWorld.active() && task.gather) {
    const result = gatherPayOut(player, task, away, limit);
    if (result) return result;
  }
  // The Idle World's boss runs go by the combat maths and use supplies (BossAway.IdleWorld.js).
  if (IdleWorld.active() && task.boss && !(task.taskKills > 0)) {
    const result = BossAway.payOut(player, task, away, limit, killStop, bossDeps(player, task));
    if (result) {
      player.setAttribute(LAST_ATTRIBUTE, { at: Date.now(), xp: Object.fromEntries(result.levels.map(([name, amount]) => [name, amount])) });
      return result;
    }
  }
  // The Idle World's Slayer runs go by the combat maths and chain tasks (SlayerAway.IdleWorld.js).
  if (IdleWorld.active() && task.taskKills > 0) {
    const result = slayerPayOut(player, task, away, limit, killStop);
    if (result) return result;
  }
  // A fight never kills faster than the combat maths, however few seconds it was measured over.
  task = pacedFight(player, task);
  // A Slayer run lasts until the task is done.
  const slayer = { left: null, kills: 0, completed: false };
  // Slayer XP and kills count only for the same task, still going (not one finished or swapped
  // since): without it the run pays its fighting XP and no Slayer XP.
  let taskXp = task.xp ?? {};
  if (task.taskKills > 0) {
    const current = { player, task: null };
    api.emitCustomEvent("slayer:current-task", current);
    const same = current.task?.count > 0 && (!task.slayerTask
      || (current.task.taskId === task.slayerTask.taskId && current.task.master === task.slayerTask.master));
    if (same) slayer.left = current.task.count;
    else taskXp = Object.fromEntries(Object.entries(taskXp).filter(([name]) => name !== "Slayer"));
  }
  // The Idle World's plain fights pay their food, prayer and potions by the combat maths
  // (FightSupplies.IdleWorld.js), not by what the measured minutes happened to eat.
  const fightRun = fightSuppliesRun(player, task);
  const { inputs, outputs, rollsLoot } = activityItems(task, needsFood && !fightRun, !!fightRun);
  // The production relics' extra products and saved secondaries, as a rate (ProductionAway.IdleWorld.js).
  if (task.production || task.recipe?.skill === "Runecrafting") taskXp = ProductionAway.apply(player, task, inputs, outputs, taskXp);
  // The Idle World's ceilings (AwaySpeeds.IdleWorld.js): a skilling run past its skill's XP an hour
  // is slowed to it, with what it makes and uses. Fights go by the combat maths.
  let capped = [];
  if (IdleWorld.active() && !(Number(task.kills) > 0)) {
    const limited = AwaySpeeds.limit(Object.fromEntries(Object.entries(taskXp).map(([name, gained]) => [name, gained * perSpan * AwaySpeeds.HOUR])), player);
    if (limited.factor < 1) {
      capped = limited.capped;
      taskXp = Object.fromEntries(Object.entries(taskXp).map(([name, gained]) => [name, gained * limited.factor]));
      for (const entry of inputs) entry[1] *= limited.factor;
      for (const entry of outputs) entry[1] *= limited.factor;
    }
  }
  const owedIn = new Map();
  const owedOut = new Map();
  const used = new Map();
  const made = new Map();
  const xp = new Map();
  let elapsed = 0;
  let effective = 0;
  let stopped = null;
  let starvedOn = null;
  // A cannon firing at the fight (CannonAway.IdleWorld.js): kills `killPace` times as fast, your own
  // XP your share of the damage, and the cannon's Ranged XP; out of balls, back to your own pace.
  // `killWorth`: the active time the kills so far are worth at the measured pace.
  const ownXp = taskXp;
  let killPace = 1;
  let cannonXpPerKill = 0;
  let cannonXp = 0;
  let killWorth = 0;
  if (fightRun?.cannon) cannonXpPerKill = fightRun.cannon.xpPerKill;
  // An overload (Drinks.TradeGoods.js) does the same: `live`, its pace on the measured one (1 when the
  // run was measured with it); once it's out, what's left of that is the pace without.
  const setPace = () => {
    const cannon = fightRun?.cannon ?? null;
    const boost = fightRun?.boost ? fightRun.boost.live : fightRun?.boostless ?? 1;
    killPace = (cannon?.pace ?? 1) * boost;
    taskXp = Object.fromEntries(Object.entries(ownXp).map(([name, gained]) => [name, gained * killPace * (name === "Slayer" ? 1 : cannon?.ownShare ?? 1)]));
  };
  if (fightRun) setPace();
  while (elapsed < limit && !stopped) {
    const rate = rateAt(elapsed);
    if (!(rate > 0)) break;
    // Whole chunks up to the next falloff step (the rate is the same until then): a minute at a
    // time was ~720 bank passes for a 12-hour night, seconds of lag on a phone at login.
    let step = Math.min(STEP, limit - elapsed, untilNextRate(elapsed));
    // Stop the minute the Slayer task's last kill lands.
    if (slayer.left !== null) {
      const killsLeft = slayer.left - task.taskKills * perSpan * killWorth;
      step = Math.min(step, killsLeft / (task.taskKills * perSpan * rate * killPace));
      if (!(step > 0)) break;
    }
    if (killStop !== null) {
      const killsLeft = killStop - task.kills * perSpan * killWorth;
      step = Math.min(step, killsLeft / (task.kills * perSpan * rate * killPace));
      if (!(step > 0)) break;
    }
    const worth = step * rate; // active-play ms this step is worth
    let share = 1;
    let cannonOut = false;
    let boostOut = false;
    if (fightRun) {
      const due = fightRun.owedKills + task.kills * perSpan * worth * killPace;
      const whole = Math.floor(due + 1e-9);
      let covered = FightSupplies.consume(player, fightRun.model, whole, fightRun.state, used);
      // Out of ammo, runes or charges: on with another switch the inventory holds, if any.
      while (covered < whole && !fightRun.state.cannonOut && !fightRun.state.boostOut && refit(player, fightRun)) covered += FightSupplies.consume(player, fightRun.model, whole - covered, fightRun.state, used);
      if (covered < whole && fightRun.state.cannonOut && fightRun.cannon && !fightRun.state.stopped) {
        // Out of cannonballs: this step's share at the cannon's pace, then on at your own.
        share = Math.min(share, covered / (task.kills * perSpan * worth * killPace));
        fightRun.owedKills = 0;
        cannonOut = true;
      } else if (covered < whole && fightRun.state.boostOut && !fightRun.state.stopped) {
        // Out of an overload: the same, and on at the pace without it.
        share = Math.min(share, covered / (task.kills * perSpan * worth * killPace));
        fightRun.owedKills = 0;
        boostOut = true;
      } else if (covered < whole) {
        share = Math.min(share, covered / (task.kills * perSpan * worth * killPace));
        stopped = fightRun.state.stopped;
        starvedOn = fightRun.state.starvedOn;
      } else fightRun.owedKills = due - whole;
    }
    for (const [id, amount] of inputs) {
      const need = (owedIn.get(id) ?? 0) + amount * perSpan * worth;
      const have = totals(player).get(id) ?? 0;
      if (Math.floor(need) > have) {
        share = Math.min(share, have / need);
        stopped = isConsumable(id)
          ? `You ran out of ${itemName(id)}: your character stopped where they'd have died (nothing was lost).`
          : `You ran out of ${itemName(id)}.`;
        if (isConsumable(id) && needsFood) starvedOn = id;
      }
    }
    for (const [id, amount] of inputs) {
      const need = (owedIn.get(id) ?? 0) + amount * perSpan * worth * share;
      const whole = Math.floor(need);
      const taken = take(player, id, whole);
      owedIn.set(id, need - whole);
      used.set(id, (used.get(id) ?? 0) + taken);
    }
    for (const [id, amount] of outputs) {
      const owed = (owedOut.get(id) ?? 0) + amount * perSpan * worth * share;
      const whole = Math.floor(owed);
      if (whole > 0) {
        const bank = bankRoom(player, id);
        if (!bank) {
          stopped = `Your bank had no room for ${itemName(id)}.`;
          continue;
        }
        bank.add(new core.Item(id, whole), true);
        made.set(id, (made.get(id) ?? 0) + whole);
      }
      owedOut.set(id, owed - whole);
    }
    for (const [name, gained] of Object.entries(taskXp)) xp.set(name, (xp.get(name) ?? 0) + gained * perSpan * worth * share);
    cannonXp += cannonXpPerKill * task.kills * perSpan * worth * share * killPace;
    elapsed += step * share;
    effective += worth * share;
    killWorth += worth * share * killPace;
    if (cannonOut) {
      // The cannon stops; the fight goes on at the measured pace, in the gear it had.
      fightRun.state.cannonOut = null;
      fightRun.fight = fightRun.fight.cannon?.base ?? fightRun.cannon.base;
      fightRun.msPerKill = task.span / task.kills / (fightRun.boost?.live ?? 1);
      fightRun.withCannon = null;
      fightRun.model = FightSupplies.model(player, fightRun.npcId, fightRun.fight, fightRun.msPerKill);
      fightRun.cannon = null;
      killPace = 1;
      cannonXpPerKill = 0;
      setPace();
      continue;
    }
    if (boostOut) {
      // The overload's part of the pace goes; the cannon, if it fires, keeps its own.
      const lost = fightRun.boost;
      refit(player, fightRun);
      fightRun.boost = fightRun.fight.overload ? lost : null;
      if (lost && !fightRun.boost) {
        fightRun.msPerKill *= lost.pace;
        fightRun.model = FightSupplies.model(player, fightRun.npcId, fightRun.fight, fightRun.msPerKill);
      }
      setPace();
      continue;
    }
    if (share < 1) break;
  }
  const skills = player.getSkillManager();
  const levels = [];
  let cannonPaid = 0;
  paying.add(player);
  try {
    for (const [name, amount] of xp) {
      const skill = skillByName(name);
      if (!skill || amount < 1) continue;
      const before = skills.getMaxLevel(skill);
      // Measured XP already has the XP rate and boosts in it; the maths' (pacedFight) doesn't.
      skills.addExperience(skill, Math.floor(amount), task.rated?.includes(name) === true);
      const after = skills.getMaxLevel(skill);
      levels.push([name, Math.floor(amount), before, after]);
    }
    // The cannon's Ranged XP, by its maths (2 a damage), at the world's rate.
    if (cannonXp >= 1) {
      const ranged = core.Skill.RANGED;
      const before = skills.getMaxLevel(ranged);
      const xpBefore = skills.getExperience(ranged);
      skills.addExperience(ranged, Math.floor(cannonXp), true);
      cannonPaid = skills.getExperience(ranged) - xpBefore;
      const row = levels.find(([name]) => name === ranged.getName());
      if (row) { row[1] += Math.floor(cannonPaid); row[3] = skills.getMaxLevel(ranged); }
      else if (cannonPaid >= 1) levels.push([ranged.getName(), Math.floor(cannonPaid), before, skills.getMaxLevel(ranged)]);
    }
  } finally {
    paying.delete(player);
  }
  if (slayer.left !== null) {
    slayer.kills = Math.min(slayer.left, Math.floor(task.taskKills * perSpan * killWorth + 1e-6));
    // Finishing a task while away pays `idleSlayerPoints` of its Slayer points; its Slayer XP counts
    // in the task's total (the run stops with the task, so all of it was on task).
    const slayerXp = levels.find(([name]) => name === "Slayer")?.[1] ?? 0;
    const request = { player, kills: slayer.kills, xp: slayerXp, left: slayer.left, completed: false, pointsMultiplier: DATA.idleSlayerPoints };
    if (slayer.kills > 0) api.emitCustomEvent("slayer:idle-kills", request);
    slayer.left = request.left;
    slayer.completed = request.completed === true;
    if (slayer.completed && !stopped) stopped = "Your Slayer task is complete!";
  }
  const kills = Math.floor((Number(task.kills) || 0) * perSpan * killWorth + 1e-6);
  // The kills made before any stop (food running out included) still drop their loot.
  const credited = [];
  if (rollsLoot && kills > 0) {
    const why = rolledLoot(player, task.killed, kills, made, credited);
    if (why && !stopped) stopped = why;
  }
  let planDone = false;
  if (!stopped && killStop !== null && kills >= killStop) { stopped = `Plan finished (${killStop.toLocaleString()} kills).`; planDone = true; }
  if (!stopped && stop?.type === "time" && limit < away && elapsed >= limit - 1000) { stopped = `Plan finished (${hours(limit)}).`; planDone = true; }
  if (slayer.completed) planDone = true;
  const timeUp = !stopped && elapsed >= away - 1000;
  player.setAttribute(LAST_ATTRIBUTE, { at: Date.now(), xp: Object.fromEntries(levels.map(([name, amount]) => [name, amount])) });
  // Kills keep paying a share (`combatTokenRate`) of the PvM and boss tokens the run earned.
  const killTokens = {};
  for (const [kind, gained] of Object.entries(task.tokens ?? {})) {
    const amount = Math.floor(gained * perSpan * killWorth * combatTokenRate());
    if (amount > 0 && TOKEN_ITEMS[kind]) {
      killTokens[kind] = amount;
      api.emitCustomEvent("rewards:give-token", { player, itemId: TOKEN_ITEMS[kind], amount });
    }
  }
  // The idle bonus: skilling tokens for a skilling run (a combat run has none).
  const combat = (Number(task.kills) || 0) > 0;
  const tokens = combat ? 0 : Math.floor((effective / MINUTE) * skillingTokensPerMinute());
  if (tokens > 0) api.emitCustomEvent("rewards:give-token", { player, itemId: SKILLING_TOKEN, amount: tokens });
  // The Idle World has real deaths: out of food in a fight, Death takes the gear (Reclaim items, for his fee).
  if (IdleWorld.active() && starvedOn !== null && combat && stopped?.startsWith("You ran out")) {
    const lost = offlineDeath(player);
    stopped = `${stopped.replace(/: your character stopped.*$/, "")} and died. ${lost > 0 ? "Death has your gear: get it back from the hub menu's Reclaim items." : ""}`.trim();
  }
  // The cannon's part (CannonAway.IdleWorld.js): what it fired, or why it couldn't.
  const cannonLine = CannonAway.recapLine(used, cannonPaid);
  const notes = [...(fightRun?.state.notes ?? []), ...(fightRun?.trip?.refusals ?? []), ...(cannonLine ? [cannonLine] : [])];
  return { away, elapsed, effective, levels, made, used, tokens, bonusKind: "skilling", killTokens, stopped, activity: task.activity, slayer, kills, planDone, timeUp, credited, capped, notes };
}

/**
 * An Idle World plain fight's supplies (FightSupplies.IdleWorld.js): the monster it killed most, at
 * the run's measured pace. Null outside the Idle World, for a run without kills, or a monster the
 * maths can't hurt (it then pays what it measured).
 */
function fightSuppliesRun(player, task) {
  if (!IdleWorld.active() || !(Number(task.kills) > 0)) return null;
  const npcId = Number(Object.entries(task.killed ?? {}).sort((a, b) => b[1] - a[1])[0]?.[0]);
  if (!Number.isInteger(npcId)) return null;
  const fight = SlayerAway.estimate(player, npcId);
  if (!(fight.killsPerHour > 0)) return null;
  // The cannon standing where you left (CannonAway.IdleWorld.js): its speed-up on the measured pace.
  const trip = CannonAway.plan(player);
  const fired = trip.standing ? CannonAway.forTask(player, trip, npcId, fight, null) : fight;
  const cannon = fired.cannon
    ? { pace: fired.killsPerHour / fight.killsPerHour, ownShare: fired.cannon.ownShare, xpPerKill: fired.cannon.xpPerKill, base: fight, fight: fired }
    : null;
  // An overload the run wasn't measured with makes it faster, never past the maths; one it was measured
  // with is in its pace, and out of them the pace drops.
  const { overload } = fight;
  const measuredMs = task.span / task.kills;
  // (A run at the maths' pace, `rated`, has it in already.)
  const running = !!overload && (!!task.rated || Drinks.left(player, overload.style) > 0);
  const boost = overload && Number.isFinite(overload.pace)
    ? { pace: overload.pace, live: running ? 1 : Math.max(1, Math.min(overload.pace, fight.killsPerHour / ((60 * MINUTE) / measuredMs))) } : null;
  if (boost) boost.pace = running ? overload.pace : boost.live;
  const msPerKill = measuredMs / (cannon?.pace ?? 1) / (boost?.live ?? 1);
  const withCannon = cannon ? (next) => CannonAway.forTask(player, trip, npcId, next, null) : null;
  return { npcId, msPerKill, fight: fired, model: FightSupplies.model(player, npcId, fired, msPerKill), state: FightSupplies.newState(), owedKills: 0, cannon, trip, withCannon, boost, boostless: boost ? boost.live / boost.pace : 1 };
}

/**
 * After a fight's ammo, runes or charges ran out (`run.state.outOf`): the fight goes on with another
 * switch the inventory holds that still has what it fires (GearSwitch.IdleWorld.js), and the recap
 * says so. False (the run stops) when there's none. `run`: { npcId, fight, model, state, msPerKill? }.
 */
function refit(player, run) {
  // Out of cannonballs (FightSupplies `cannonOut`): on without the cannon, in the same gear.
  if (run.state.cannonOut) {
    run.state.cannonOut = null;
    if (!run.fight?.cannon) return false;
    run.fight = run.fight.cannon.base;
    run.model = FightSupplies.model(player, run.npcId, run.fight, (60 * MINUTE) / run.fight.killsPerHour);
    return true;
  }
  // Out of an overload (Drinks.TradeGoods.js `boostOut`): the same fight, worked out without it.
  if (run.state.boostOut) {
    run.state.boostOut = null;
    const alone = SlayerAway.estimate(player, run.npcId);
    const partnerFight = run.partner ? run.partner(alone) : alone;
    const next = run.withCannon ? run.withCannon(partnerFight) : partnerFight;
    if (!(next.killsPerHour > 0)) return false;
    run.fight = next;
    run.model = FightSupplies.model(player, run.npcId, next, run.msPerKill ?? (60 * MINUTE) / next.killsPerHour);
    return true;
  }
  const out = run.state.outOf;
  if (!out) return false;
  const plain = SlayerAway.estimate(player, run.npcId);
  const estimated = run.partner ? run.partner(plain) : plain; // the companion stays (partnered)
  // The cannon goes on firing beside the new switch (CannonAway: `withCannon`), while it has balls.
  const fight = run.withCannon ? run.withCannon(estimated) : estimated;
  if (!(fight.killsPerHour > 0) || !fight.loadout?.switched || fight.loadout.key === run.fight.loadout?.key) return false;
  run.state.outOf = null;
  run.state.stopped = null;
  run.state.notes.push(`Out of ${out.label}: your character switched to the ${fight.loadout.label} for ${fight.name}.`);
  run.fight = fight;
  run.model = FightSupplies.model(player, run.npcId, fight, run.msPerKill ?? (60 * MINUTE) / fight.killsPerHour);
  return true;
}

/**
 * What BossAway.payOut needs from the payout: loot rolls, banking loot rolled elsewhere (a set
 * boss's, its logged items filling the collection log), XP and the run's kill tokens.
 */
function bossDeps(player, task) {
  return {
    rolledLoot,
    bankLoot(target, loot, scale, made, from) {
      const { full, banked } = bankLoot(target, loot, scale, made);
      if (from) Loot.record(made, [{ ...from, rolled: loot }], banked);
      KillCredit.credit(target, {}, banked);
      return full;
    },
    addXp(xp) {
      const skills = player.getSkillManager();
      const levels = [];
      for (const [name, amount] of xp) {
        const skill = skillByName(name);
        if (!skill || amount < 1) continue;
        const before = skills.getMaxLevel(skill);
        skills.addExperience(skill, Math.floor(amount), true);
        levels.push([name, Math.floor(amount), before, skills.getMaxLevel(skill)]);
      }
      return levels;
    },
    giveTokens(kills) {
      const killTokens = {};
      const perKill = (Number(task.kills) || 0) > 0 ? 1 / task.kills : 0;
      for (const [kind, gained] of Object.entries(task.tokens ?? {})) {
        const amount = Math.floor(gained * perKill * kills * combatTokenRate());
        if (amount > 0 && TOKEN_ITEMS[kind]) {
          killTokens[kind] = amount;
          api.emitCustomEvent("rewards:give-token", { player, itemId: TOKEN_ITEMS[kind], amount });
        }
      }
      return killTokens;
    },
  };
}

/**
 * An Idle World gathering run while away: 15 minutes at a time at the rate for the level reached so
 * far (the XP lands as it's earned, so a level gained away speeds the next stretch up), into the
 * bank, using bait from the inventory and bank. Null when the target can't be gathered now (the tool
 * is gone): the run then pays as measured.
 */
function gatherPayOut(player, task, away, limit) {
  const { target, toBank, skill: name } = task.gather;
  const skill = skillByName(name);
  if (!skill || !GatherAway.perHour(player, target, toBank)) return null;
  const skills = player.getSkillManager();
  const before = skills.getMaxLevel(skill);
  const made = new Map();
  const used = new Map();
  const owed = new Map();
  let owedXp = 0;
  let gainedXp = 0;
  let owedBait = 0;
  const capped = new Set(); // skills paid at their ceiling (GatherAway.perHour)
  // XP in other skills (a relic's processing or finds: Cooking, Smithing, Firemaking, Herblore).
  const otherOwed = new Map();
  const otherGained = new Map();
  let elapsed = 0;
  let stopped = null;
  const began = Number(task.logoutAt) || Date.now() - away;
  paying.add(player);
  try {
    while (elapsed < limit && !stopped) {
      const rate = GatherAway.perHour(player, target, toBank, began + elapsed);
      // Sacrifice boons (plugins/sacrifice) may change what it gathers (Tier Up, Lucky Nests).
      if (rate) api.emitCustomEvent("idle:away-gather-rate", { player, rate });
      if (!rate) { stopped = "Your character couldn't keep gathering there."; break; }
      for (const name of rate.capped ?? []) capped.add(name);
      if (rate.noFood) { stopped = "You had no food left to keep going."; break; }
      // Deepwater bait (plugins/tradegoods): the step ends where it runs out.
      const step = Math.min(STEP, limit - elapsed, TradeFishing.lasts(player, name));
      const stepHours = step / GatherAway.HOUR;
      let share = 1;
      if (rate.baitUsed > 0) {
        const need = owedBait + rate.baitUsed * stepHours;
        const have = rate.bait.reduce((sum, id) => sum + (totals(player).get(id) ?? 0), 0);
        if (Math.floor(need) > have) {
          share = have / need;
          stopped = `You ran out of ${itemName(rate.bait[0])}.`;
        }
        let left = Math.floor(need * share);
        owedBait = need * share - left;
        for (const id of rate.bait) {
          if (left <= 0) break;
          const taken = take(player, id, left);
          left -= taken;
          if (taken > 0) used.set(id, (used.get(id) ?? 0) + taken);
        }
      }
      for (const [id, perHourAmount] of rate.items) {
        const amount = (owed.get(id) ?? 0) + perHourAmount * stepHours * share;
        const whole = Math.floor(amount);
        owed.set(id, amount - whole);
        if (whole <= 0) continue;
        const bank = bankRoom(player, id);
        if (!bank) { stopped = `Your bank had no room for ${itemName(id)}.`; continue; }
        bank.add(new core.Item(id, whole), true);
        made.set(id, (made.get(id) ?? 0) + whole);
      }
      owedXp += rate.xp * stepHours * share;
      const wholeXp = Math.floor(owedXp);
      if (wholeXp > 0) {
        skills.addExperience(skill, wholeXp, false);
        gainedXp += wholeXp;
        owedXp -= wholeXp;
      }
      for (const [otherName, perHourXp] of rate.otherXp ?? []) {
        const other = skillByName(otherName);
        if (!other) continue;
        const owedOther = (otherOwed.get(otherName) ?? 0) + perHourXp * stepHours * share;
        const whole = Math.floor(owedOther);
        otherOwed.set(otherName, owedOther - whole);
        if (whole <= 0) continue;
        if (!otherGained.has(otherName)) otherGained.set(otherName, { xp: 0, before: skills.getMaxLevel(other) });
        skills.addExperience(other, whole, false);
        otherGained.get(otherName).xp += whole;
      }
      TradeFishing.spend(player, name, step * share, used);
      elapsed += step * share;
      if (share < 1) break;
    }
  } finally {
    paying.delete(player);
  }
  const levels = gainedXp > 0 ? [[name, gainedXp, before, skills.getMaxLevel(skill)]] : [];
  for (const [otherName, { xp: amount, before: from }] of otherGained) levels.push([otherName, amount, from, skills.getMaxLevel(skillByName(otherName))]);
  player.setAttribute(LAST_ATTRIBUTE, { at: Date.now(), xp: Object.fromEntries(levels.map(([n, amount]) => [n, amount])) });
  const stop = task.stop ?? null;
  let planDone = false;
  if (!stopped && stop?.type === "time" && limit < away && elapsed >= limit - 1000) { stopped = `Plan finished (${hours(limit)}).`; planDone = true; }
  const timeUp = !stopped && elapsed >= away - 1000;
  return {
    away, elapsed, effective: elapsed, levels, made, used, tokens: 0, bonusKind: "skilling", killTokens: {}, stopped,
    activity: task.activity, slayer: { left: null, kills: 0, completed: false }, kills: 0, planDone, timeUp, capped: [...capped],
  };
}

/**
 * A Slayer task's fight with the companion helping (plugins/companion), where one does:
 * "idle-world:slayer-partner" { player, npcId, fight } -> fight, faster and with `fight.partner` { alone: the
 * fight without }. Paid per stretch of kills: "...-covers" { fight, kills } -> covers, the kills its own ammo and
 * runes last, then "...-paid" { npcId, fight, kills, used }.
 */
function partnered(player, npcId, fight) {
  if (!IdleWorld.active()) return fight;
  const request = { player, npcId, fight };
  api.emitCustomEvent("idle-world:slayer-partner", request);
  return request.fight;
}

/**
 * An Idle World Slayer run while away (SlayerAway.IdleWorld.js): each task as fast as your gear
 * and stats kill its monster, food from the bank, then the next task from the same master, up to
 * the trip's chain. Null when the run's task is gone (it falls back to the measured run).
 */
function slayerPayOut(player, task, away, limit, killStop) {
  const S = SlayerAway.settings();
  let current = SlayerAway.currentTask(player);
  if (!current?.count || (task.slayerTask && (current.taskId !== task.slayerTask.taskId || current.master !== task.slayerTask.master))) return null;
  // The monster the run fought for this task, the most killed one.
  let npcId = Number(Object.entries(task.killed ?? {}).sort((a, b) => b[1] - a[1])[0]?.[0]);
  if (!Number.isInteger(npcId)) npcId = SlayerAway.monsterFor(player)?.npcId;
  if (!Number.isInteger(npcId)) return null;
  const masterId = current.master;
  const chain = SlayerAway.tripChain(player);
  const mods = SlayerAway.awayModifiers(player);
  const xp = new Map();
  const used = new Map();
  const made = new Map();
  const tasks = [];
  const killed = {};
  let elapsed = 0;
  let totalKills = 0;
  let stopped = null;
  let starvedOn = null;
  let planDone = false;
  let last = { kills: 0, left: current.count, completed: false };
  // Food, prayer and potions from the inventory and the bank (FightSupplies.IdleWorld.js), all
  // through the chain: protection while the doses last, food for the hits left, stopping where it runs out.
  const supplies = FightSupplies.newState();
  // The dwarf multicannon (CannonAway.IdleWorld.js): standing at the task you left, then along the
  // chain (picked up and set up at each task's spot) or carried in parts. `cannonSpot`: null at the
  // first task (where it stands), the spot of a later one, false where there is none.
  const trip = CannonAway.plan(player);
  let cannonSpot = null;
  let cannonXp = 0;
  const withCannon = (monster, fight) => CannonAway.forTask(player, trip, monster, fight, cannonSpot);
  // Fights `kills` kills of `monster` in `timeLeft`: [{ fight, kills, ms }], one per loadout used
  // (out of ammo, runes or charges, on with another switch the inventory holds: refit; out of
  // cannonballs, on without the cannon).
  const eat = (fight, monster, kills, timeLeft, onTask = true) => {
    const run = { npcId: monster, fight, model: FightSupplies.model(player, monster, fight), state: supplies, withCannon: (next) => withCannon(monster, next), partner: onTask ? (next) => partnered(player, monster, next) : null };
    const parts = [];
    let left = kills;
    for (;;) {
      const msPerKill = (60 * MINUTE) / run.fight.killsPerHour;
      const help = run.fight.partner ? { player, npcId: monster, fight: run.fight, kills: left, covers: left, used } : null;
      if (help) api.emitCustomEvent("idle-world:slayer-partner-covers", help);
      const together = help ? Math.min(left, help.covers) : left;
      const covered = together > 0 ? FightSupplies.consume(player, run.model, together, supplies, used) : 0;
      if (help && covered > 0) api.emitCustomEvent("idle-world:slayer-partner-paid", { ...help, kills: covered });
      parts.push({ fight: run.fight, kills: covered, ms: covered * msPerKill });
      if (run.fight.cannon) cannonXp += run.fight.cannon.xpPerKill * covered * S.xpShare;
      left -= covered;
      timeLeft -= covered * msPerKill;
      if (left <= 0) break;
      if (help && together < left + covered && covered >= together) {
        // The companion is out of ammo or runes: on without it.
        run.partner = null;
        run.fight = withCannon(monster, SlayerAway.estimate(player, monster));
        run.model = FightSupplies.model(player, monster, run.fight);
      } else if (!refit(player, run)) break;
      left = Math.min(left, Math.floor(timeLeft / ((60 * MINUTE) / run.fight.killsPerHour) + 1e-9));
      if (left <= 0) break;
    }
    if (supplies.stopped) { stopped = supplies.stopped; starvedOn = supplies.starvedOn; }
    return parts;
  };
  const sum = (parts, key) => parts.reduce((total, part) => total + part[key], 0);
  let lastFought = null; // the monster of the last task with kills: fought on once the chain ends
  const onTask = {}; // npc id -> kills on task
  const spots = {}; // npcId -> where its task sent the character (the first task's: where it already is)
  while (elapsed < limit && !stopped) {
    const fight = withCannon(npcId, partnered(player, npcId, SlayerAway.estimate(player, npcId)));
    const name = current.name;
    if (!(fight.killsPerHour > 0)) { stopped = SlayerAway.cantHurt(fight); break; }
    const msPerKill = (60 * MINUTE) / fight.killsPerHour;
    let kills = Math.min(current.count, Math.floor((limit - elapsed) / msPerKill + 1e-9));
    if (killStop !== null) kills = Math.min(kills, Math.max(0, killStop - totalKills));
    const parts = eat(fight, npcId, kills, limit - elapsed);
    kills = sum(parts, "kills");
    // The Slayer XP this task's kills paid (the monster's hitpoints a kill), for its recap row.
    let taskXp = 0;
    if (kills > 0) {
      for (const part of parts) {
        for (const [skillName, perKill] of Object.entries(part.fight.xpPerKill)) xp.set(skillName, (xp.get(skillName) ?? 0) + perKill * part.kills * S.xpShare);
        taskXp += (part.fight.xpPerKill.Slayer ?? 0) * part.kills * S.xpShare;
      }
      killed[npcId] = (killed[npcId] ?? 0) + kills;
      onTask[npcId] = (onTask[npcId] ?? 0) + kills;
      lastFought = npcId;
      totalKills += kills;
      elapsed += sum(parts, "ms");
      const request = { player, kills, xp: taskXp, left: current.count, completed: false, pointsMultiplier: S.pointsShare * mods.slayerPointsFactor };
      api.emitCustomEvent("slayer:idle-kills", request);
      last = { kills, left: request.left ?? Math.max(0, current.count - kills), completed: request.completed === true };
    } else last = { kills: 0, left: current.count, completed: false };
    tasks.push({ name, kills, total: kills + last.left, completed: last.completed, monster: fight.name, npcId, xp: Math.floor(taskXp) });
    if (stopped) break;
    if (!last.completed) {
      if (killStop !== null && totalKills >= killStop) { stopped = `Plan finished (${killStop.toLocaleString()} kills).`; planDone = true; }
      break; // time is up
    }
    if (tasks.length >= chain) { stopped = `Slayer chain done: ${tasks.length} task${tasks.length > 1 ? "s" : ""} (raise it with Slayer contracts).`; planDone = true; break; }
    elapsed += S.swapMinutes * Math.max(0, mods.bankTripFactor) * MINUTE;
    if (elapsed >= limit) break;
    const next = SlayerAway.nextTask(player, masterId);
    if (next.stop) { stopped = next.stop; break; }
    current = next.task;
    const monster = SlayerAway.monsterFor(player);
    if (!monster) { stopped = `Your next task (${current.name}) is only in the Wilderness: go and do it yourself.`; break; }
    npcId = monster.npcId;
    if (monster.spot) spots[npcId] = monster.spot;
    // The cannon comes along: picked up here, set up at the next task's spot (if it may be).
    if (trip.follows) {
      trip.moved = true;
      cannonSpot = monster.spot ?? false;
    }
  }
  // The chain is over (its tasks done, or the next one can't be done away) with time left: the
  // character keeps fighting the last task's monster, off task, for the rest of the time away
  // (combat XP, loot and tokens; no Slayer XP or task kills).
  let offTask = null;
  const fatal = starvedOn !== null || /can't hurt/.test(stopped ?? "");
  const finished = tasks.length > 0 && tasks[tasks.length - 1].completed || /next task|No Slayer master|No new Slayer task/.test(stopped ?? "");
  if (!fatal && finished && lastFought !== null && elapsed < limit && (killStop === null || totalKills < killStop)) {
    const fight = withCannon(lastFought, SlayerAway.estimate(player, lastFought));
    if (fight.killsPerHour > 0) {
      const msPerKill = (60 * MINUTE) / fight.killsPerHour;
      let kills = Math.floor((limit - elapsed) / msPerKill + 1e-9);
      if (killStop !== null) kills = Math.min(kills, killStop - totalKills);
      const reason = stopped;
      stopped = null;
      const parts = eat(fight, lastFought, kills, limit - elapsed, false);
      kills = sum(parts, "kills");
      if (kills > 0) {
        for (const part of parts) {
          for (const [skillName, perKill] of Object.entries(part.fight.xpPerKill)) {
            if (skillName !== "Slayer") xp.set(skillName, (xp.get(skillName) ?? 0) + perKill * part.kills * S.xpShare);
          }
        }
        killed[lastFought] = (killed[lastFought] ?? 0) + kills;
        totalKills += kills;
        elapsed += sum(parts, "ms");
        offTask = { monster: fight.name, kills };
      }
      if (!stopped) {
        stopped = reason && offTask ? `${reason} Then kept fighting ${fight.name} off task.` : reason;
        if (killStop !== null && totalKills >= killStop) { stopped = `Plan finished (${killStop.toLocaleString()} kills).`; planDone = true; }
      }
    }
  }
  // XP, as the maths gives it (at the world's rate, with its boosts), never past a skill's ceiling
  // for the time it took (AwaySpeeds.IdleWorld.js: Magic's is the only one a fight can reach).
  const capped = [];
  for (const [skillName, amount] of xp) {
    const max = AwaySpeeds.ceiling(skillName);
    if (max !== null && amount > (max * elapsed) / AwaySpeeds.HOUR) {
      xp.set(skillName, (max * elapsed) / AwaySpeeds.HOUR);
      capped.push(skillName);
    }
  }
  const skills = player.getSkillManager();
  const levels = [];
  paying.add(player);
  try {
    for (const [skillName, amount] of xp) {
      const skill = skillByName(skillName);
      if (!skill || amount < 1) continue;
      const before = skills.getMaxLevel(skill);
      skills.addExperience(skill, Math.floor(amount), true);
      levels.push([skillName, Math.floor(amount), before, skills.getMaxLevel(skill)]);
    }
  } finally {
    paying.delete(player);
  }
  const credited = [];
  // "idle-world:away-task-kills" { player, onTask, killed }: a plugin may add kills (a relic's superiors) to `killed`.
  if (totalKills > 0) {
    const before = Object.values(killed).reduce((sum, n) => sum + n, 0);
    api.emitCustomEvent("idle-world:away-task-kills", { player, onTask, killed });
    totalKills += Object.values(killed).reduce((sum, n) => sum + n, 0) - before;
  }
  if (totalKills > 0) {
    const why = rolledLoot(player, killed, totalKills, made, credited);
    if (why && !stopped) stopped = why;
  }
  // The PvM tokens the run's kills earned, per kill.
  const killTokens = {};
  const perKill = (Number(task.kills) || 0) > 0 ? 1 / task.kills : 0;
  for (const [kind, gained] of Object.entries(task.tokens ?? {})) {
    const amount = Math.floor(gained * perKill * totalKills * combatTokenRate());
    if (amount > 0 && TOKEN_ITEMS[kind]) {
      killTokens[kind] = amount;
      api.emitCustomEvent("rewards:give-token", { player, itemId: TOKEN_ITEMS[kind], amount });
    }
  }
  if (starvedOn !== null && stopped?.startsWith("You ran out")) {
    const lost = offlineDeath(player);
    stopped = `${stopped.replace(/: your character stopped.*$/, "")} and died. ${lost > 0 ? "Death has your gear: get it back from the hub menu's Reclaim items." : ""}`.trim();
  }
  const timeUp = !stopped && elapsed >= away - 1000;
  player.setAttribute(LAST_ATTRIBUTE, { at: Date.now(), xp: Object.fromEntries(levels.map(([n, amount]) => [n, amount])) });
  // Where the character is when you come back: at the monster it was fighting last (off task, or
  // the task still going), alive and fed. Null after a death.
  let endAt = null;
  if (starvedOn === null) {
    const endNpc = offTask ? lastFought : (tasks.length && tasks[tasks.length - 1].kills > 0 ? npcId : lastFought ?? npcId);
    const spot = spots[endNpc];
    if (Number.isInteger(endNpc)) endAt = { npcId: endNpc, spot: spot ? { x: spot.getX(), y: spot.getY(), z: spot.getZ() } : null };
  }
  const done = tasks.filter((entry) => entry.completed).length;
  const slayer = { ...last, kills: tasks.reduce((sum, entry) => sum + entry.kills, 0), tasks, done, offTask };
  if (tasks.length > 1) slayer.left = last.left;
  // The cannon's part, and where it is now: moved on with the chain, it's back in your inventory.
  const notes = [...supplies.notes, ...trip.refusals];
  const cannonLine = CannonAway.recapLine(used, cannonXp);
  if (cannonLine) notes.push(cannonLine);
  if (trip.moved && trip.standing && CannonAway.pickUp(player)) notes.push("Your cannon went along the Slayer chain: it's back in your inventory.");
  return {
    away, elapsed: Math.min(elapsed, away), effective: Math.min(elapsed, away), levels, made, used, tokens: 0, bonusKind: "skilling", killTokens,
    stopped, activity: tasks.length > 1 ? `doing ${tasks.length} Slayer tasks` : task.activity, slayer, kills: totalKills, planDone, timeUp, endAt, credited, capped,
    notes,
  };
}

const MAX_ROLLS = 20_000;
/**
 * Offline kills' loot: each kill rolls its NPC's real drop table (split over the NPCs the run killed,
 * in the measured proportions) and lands in the bank, less what the autopilot's ::loot list skips.
 * Very long runs roll MAX_ROLLS kills and scale. The kills then count in full (KillCredit.Idle.js:
 * kill counts, boss mastery, the collection log), listed in `credited`. Returns a stop reason when
 * the bank fills.
 */
function rolledLoot(player, killed, kills, made, credited = [], { boons = true } = {}) {
  if (!(Object.values(killed).reduce((sum, n) => sum + n, 0) > 0)) return null;
  // Sacrifice boons (plugins/sacrifice) may add kills (Twin Kill) and set this run's drop rules.
  const run = { player, killed: { ...killed }, kills };
  if (boons) api.emitCustomEvent("idle:away-kills", run);
  ({ killed, kills } = run);
  const total = Object.values(killed).reduce((sum, n) => sum + n, 0);
  const rolls = Math.min(kills, MAX_ROLLS);
  const scale = kills / rolls;
  const loot = new Map();
  const rolled = {};
  let left = rolls;
  const ids = Object.keys(killed);
  ids.forEach((id, index) => {
    const share = index === ids.length - 1 ? left : Math.round((rolls * killed[id]) / total);
    left -= share;
    const own = rolled[id] = new Map();
    for (let i = 0; i < share; i += 1) {
      const request = { player, npcId: Number(id), drops: [] };
      api.emitCustomEvent("npc-drops:roll-table", request);
      api.emitCustomEvent("mystery-box:offline-roll", request);
      // "npc-drops:offline-add" { player, npcId, drops }: drops beside the table (the Idle World's gear unlocks).
      api.emitCustomEvent("npc-drops:offline-add", request);
      for (const drop of request.drops) {
        if (!(drop?.itemId >= 0)) continue;
        const amount = Number(drop.amount) || 1;
        loot.set(drop.itemId, (loot.get(drop.itemId) ?? 0) + amount);
        own.set(drop.itemId, (own.get(drop.itemId) ?? 0) + amount);
      }
    }
  });
  const { full, banked } = bankLoot(player, loot, scale, made, { boons });
  // Every kill counts, split over the NPCs in the same proportions as the rolls.
  const counted = {};
  let rest = kills;
  ids.forEach((id, index) => {
    const share = index === ids.length - 1 ? rest : Math.round((kills * killed[id]) / total);
    rest -= share;
    if (share > 0) counted[id] = share;
  });
  const name = (id) => core.NpcDefinition.forId(Number(id))?.getName?.()?.replace(/<[^>]*>/g, "") || "Monsters";
  Loot.record(made, Object.keys(counted).map((id) => ({ name: name(id), kills: counted[id], rolled: rolled[id] })), banked);
  credited.push(...KillCredit.credit(player, counted, banked));
  return full;
}

/**
 * Banks rolled away loot (Map itemId -> amount, from `scale` times fewer rolls than kills), less
 * what the autopilot's ::loot list skips and reward items. Returns { full: a stop reason when the
 * bank had no room, banked: Map itemId -> amount }.
 */
function bankLoot(player, rolled, scale, made, { boons = true } = {}) {
  const skip = new Set((player.getAttribute("autopilot:skip") ?? []).map(Number));
  const loot = new Map([...rolled].filter(([id]) => !skip.has(Number(id)) && !isRewardItem(id)));
  // Sacrifice boons may change the loot before it's banked (auto-offer, Sweep, Hoard, Gilded Drops).
  if (boons) api.emitCustomEvent("idle:away-loot", { player, loot, scale });
  let full = null;
  const banked = new Map();
  for (const [id, amount] of loot) {
    const whole = Math.floor(amount * scale + 1e-9);
    if (whole <= 0) continue;
    const bank = bankRoom(player, id);
    if (!bank) { full ??= `Your bank had no room for ${itemName(id)}.`; continue; }
    bank.add(new core.Item(id, whole), true);
    made.set(id, (made.get(id) ?? 0) + whole);
    banked.set(id, whole);
  }
  return { full, banked };
}

/**
 * "idle:plain-loot" { player, killed, kills, loot, scale, made, credited, full }: kills made for the
 * player by someone else (the companion's own trip, plugins/companion), rolled, banked and counted as away
 * kills are, without the boons on the player's own runs. With `loot` (a Map rolled elsewhere) it only
 * banks and logs that.
 */
function plainLoot(request) {
  const { player, killed, kills, loot, scale = 1, made, credited = [] } = request;
  if (!loot) {
    request.full = rolledLoot(player, killed, kills, made, credited, { boons: false });
    return;
  }
  const { full, banked } = bankLoot(player, loot, scale, made, { boons: false });
  KillCredit.credit(player, {}, banked);
  request.full = full;
}

/** A death while away: the items a death keeps stay, the rest of the gear and inventory go to Death's Office. */
function offlineDeath(player) {
  const keepIds = new Set();
  try {
    for (const item of core.PlayerDeathTask.getItemsToKeep(player)) keepIds.add(item);
  } catch {
    // Kept items unavailable: everything goes to Death.
  }
  const lost = [];
  for (const container of [player.getEquipment(), player.getInventory()]) {
    const items = container.getItems();
    for (let slot = 0; slot < items.length; slot += 1) {
      const item = items[slot];
      if (!item || item.getId() < 0) continue;
      const kept = [...keepIds].find((keep) => keep.getId() === item.getId());
      if (kept) {
        keepIds.delete(kept);
        continue;
      }
      lost.push(item.clone());
      container.setItem(slot, new core.Item(-1, 0));
    }
    container.refreshItems?.();
  }
  if (lost.length === 0) return 0;
  const Common = require("../world/gravestones/Common.Gravestones");
  require("../world/gravestones/Storage.Gravestones").sendToOffice(player, lost.map(Common.record));
  player.getUpdateFlag().flag(core.Flag.APPEARANCE);
  return lost.length;
}

function report(player, result) {
  const lines = [
    `You were away ${hours(result.away)}.`,
    `Your character kept ${result.activity} for ${hours(result.elapsed)}.`,
    ...(result.effective && !IdleWorld.active() ? [`Worth ${hours(result.effective)} of playing (idle slows down the longer you're away).`] : []),
    "",
  ];
  for (const [name, amount, before, after] of result.levels) {
    lines.push(`${name}: +${amount.toLocaleString()} XP${after > before ? ` (level ${before} to ${after})` : ""}`);
  }
  if (result.made.size) {
    lines.push("", "Banked:");
    for (const [id, amount] of result.made) lines.push(`  ${amount.toLocaleString()} x ${itemName(id)}`);
  }
  if (result.used.size) {
    lines.push("", "Used:");
    for (const [id, amount] of result.used) lines.push(`  ${amount.toLocaleString()} x ${itemName(id)}`);
  }
  if (result.slayer?.tasks?.length) {
    lines.push("", "Slayer tasks:");
    for (const entry of result.slayer.tasks) {
      const xp = entry.xp > 0 ? `, +${entry.xp.toLocaleString()} Slayer XP` : "";
      lines.push(`  ${entry.name} (${entry.monster}): ${entry.kills.toLocaleString()}/${entry.total.toLocaleString()}${entry.completed ? " - complete!" : ""}${xp}`);
    }
  } else if (result.slayer?.kills > 0) {
    lines.push("", result.slayer.completed
      ? `Slayer task: ${result.slayer.kills} kills - task complete!`
      : `Slayer task: ${result.slayer.kills} kills, ${result.slayer.left} to go.`);
  }
  const tokenLines = [];
  if (result.killTokens?.pvm) tokenLines.push(`PvM tokens from kills: +${result.killTokens.pvm.toLocaleString()}`);
  if (result.killTokens?.boss) tokenLines.push(`Boss tokens from kills: +${result.killTokens.boss.toLocaleString()}`);
  if (result.tokens) tokenLines.push(`Bonus ${result.bonusKind ?? "skilling"} tokens: +${result.tokens.toLocaleString()}`);
  if (tokenLines.length) lines.push("", ...tokenLines);
  if (result.farm) lines.push("", `Farm: ${result.farm.text}`);
  if (result.trade) lines.push("", `Trading: ${result.trade.text}`);
  if (result.extras?.length) lines.push("", ...result.extras);
  // A chain of tasks ends with its own reason (chain done, a boss task next...).
  const finished = result.slayer?.completed && !(result.slayer.tasks?.length && result.stopped);
  lines.push("", finished ? "Done: your Slayer task is complete!" : result.stopped ? `Stopped early: ${result.stopped}` : "It kept going the whole time.");
  if (!result.activity) lines.splice(0, lines.length, `You were away ${hours(result.away)}.`);
  if (result.companion) lines.push("", ...result.companion.lines);
  player.sendMessage(result.activity
    ? `<col=8fd1ff>Welcome back! While you were away you kept ${result.activity} (${hours(result.elapsed)}).</col>`
    : "<col=8fd1ff>Welcome back! Your companion was busy while you were away.</col>");
  const data = Recap.toData(result);
  player.setAttribute(REPORT_ATTRIBUTE, { at: Date.now(), lines, data });
  Recap.show(player, data);
}

/**
 * The page's "Trip loot" button (web/idle/host/idle-host.js): opens Welcome back again for a few
 * minutes after it came up. Shown while no window is open. The hub menu's Inbox opens it too, until
 * the next time away.
 */
const offered = new WeakMap(); // player -> whether the page shows the button now
function offerAgain(player) {
  const show = globalThis.__idleWorldRecap;
  if (typeof show !== "function") return;
  const last = player.getAttribute(REPORT_ATTRIBUTE);
  const on = !!last?.data && Date.now() < last.at + DATA.reopenMinutes * MINUTE && !waiting.has(player) && !((player.getInterfaceId?.() ?? -1) >= 0);
  if (offered.get(player) === on) return;
  offered.set(player, on);
  show(on);
}

/** Token balances, finished achievements and collection log slots, to report what a payout earned. */
function snapshot(player) {
  const balance = (kind) => {
    const request = { player, kind, balance: 0 };
    api.emitCustomEvent("rewards:token-balance", request);
    return request.balance;
  };
  const slots = { player, category: null, count: 0 };
  api.emitCustomEvent("collection-log:slots", slots);
  return {
    tokens: { Boss: balance("boss"), PvM: balance("pvm"), Skilling: balance("skilling") },
    achievements: new Set(player.getAttribute("achievements:done") ?? []),
    slots: slots.count,
  };
}

/** Lines for what changed between two snapshots. */
function differences(player, before, after) {
  const lines = [];
  const tokens = Object.keys(after.tokens).map((kind) => [kind, after.tokens[kind] - before.tokens[kind]]).filter(([, gained]) => gained > 0);
  if (tokens.length) lines.push(`Tokens: ${tokens.map(([kind, gained]) => `+${gained.toLocaleString()} ${kind}`).join(", ")}`);
  const finished = [...after.achievements].filter((key) => !before.achievements.has(key));
  if (finished.length) {
    let names = finished;
    try {
      const Tracker = require("../achievements/achievements/Tracker.Achievements");
      names = finished.map((key) => Tracker.ALL.find((entry) => entry.key === key)?.name ?? key);
    } catch {
      // Achievements not loaded: keep the keys.
    }
    lines.push(`Achievements completed: ${names.join(", ")}`);
  }
  if (after.slots > before.slots) lines.push(`New collection log slots: ${after.slots - before.slots}`);
  return lines;
}

/** ::inbox: the last Welcome back scroll again. */
function inbox({ player }) {
  const report = player.getAttribute(REPORT_ATTRIBUTE);
  if (!report?.lines?.length) {
    player.sendMessage("Your inbox is empty: idle payouts are listed here after you log back in.");
    return true;
  }
  if (report.data) {
    Recap.show(player, report.data, { inbox: true });
    return true;
  }
  const when = new Date(report.at).toISOString().slice(0, 16).replace("T", " ");
  openLongScroll(player, "Inbox", [`Last payout: ${when} UTC`, "", ...report.lines]);
  return true;
}

/** Ids of the last tasks paid out (persisted with the save that holds what they paid). */
function paidIds(player) {
  const ids = player.getAttribute(PAID_ATTRIBUTE);
  return Array.isArray(ids) ? ids : [];
}

/**
 * The task the page kept from when the app was put away (web/idle hands it to the worker at boot),
 * for this player: used when the save lacks it, or holds an older one. A task already paid (its id
 * is in the save) is never paid again; one whose payout wasn't saved either is, as it should be.
 */
function pendingTask(player, saved) {
  const pending = globalThis.__idleWorldPending;
  if (!pending?.task || pending.username !== player.getUsername()) return null;
  globalThis.__idleWorldPending = null;
  const task = pending.task;
  if (!task?.id || !(task.span > 0) || paidIds(player).includes(task.id)) return null;
  if ((Number(player.getAttribute(PAID_UNTIL_ATTRIBUTE)) || 0) >= task.logoutAt) return null; // an older run, paid since
  if (saved && typeof saved === "object" && (saved.id === task.id || (Number(saved.logoutAt) || 0) >= task.logoutAt)) return null;
  return task;
}

/**
 * Whether the save already paid this task: its id is among the paid ones, or a task at least as
 * late was paid. Goes by the save's own record, so a save carried to another device (the Idle
 * World's save sync, web/idle/host/save-sync.js) is paid once, whichever device opens it.
 */
function alreadyPaid(player, task) {
  if (!task || typeof task !== "object") return false;
  if (task.id && paidIds(player).includes(task.id)) return true;
  const logoutAt = Number(task.logoutAt) || 0;
  return logoutAt > 0 && logoutAt <= (Number(player.getAttribute(PAID_UNTIL_ATTRIBUTE)) || 0);
}

const coresFound = new WeakMap(); // player -> the boss cores the run being paid out gave

/** "boss-mastery:cores-found": a run made away banks its cores, for the recap's Loot tab. */
function coresAway(event) {
  const cores = coresFound.get(event.player);
  const bank = cores ? bankRoom(event.player, event.itemId) : null;
  if (!bank) return;
  bank.add(new core.Item(event.itemId, event.amount), true);
  cores.push({ boss: event.boss, itemId: event.itemId, amount: event.amount });
  event.handled = true;
}

function loggedIn({ player }) {
  if (!isTrackable(player)) return;
  const checkpointed = player.getAttribute(CHECKPOINT_ATTRIBUTE);
  player.setAttribute(CHECKPOINT_ATTRIBUTE, undefined);
  const saved = player.getAttribute(TASK_ATTRIBUTE);
  if (alreadyPaid(player, saved)) player.setAttribute(TASK_ATTRIBUTE, undefined);
  const unpaid = alreadyPaid(player, saved) ? null : saved;
  const task = pendingTask(player, saved) ?? unpaid ?? crashTask(player, checkpointed);
  if (!task || typeof task !== "object") return;
  player.setAttribute(TASK_ATTRIBUTE, undefined);
  if (task.id) player.setAttribute(PAID_ATTRIBUTE, [...paidIds(player).filter((id) => id !== task.id), task.id].slice(-10));
  player.setAttribute(PAID_UNTIL_ATTRIBUTE, Math.max(Number(player.getAttribute(PAID_UNTIL_ATTRIBUTE)) || 0, Number(task.logoutAt) || 0));
  // The Slayer task is loaded from the save by its own login hook, which runs after this one:
  // load it now, or the payout sees no task and never counts it down.
  require("../skills/slayer/State.Slayer").restore({ player });
  const before = snapshot(player);
  if (Array.isArray(task.steps)) return; // a queue from the retired planner
  const cores = [];
  coresFound.set(player, cores);
  let result;
  try {
    result = payOut(player, task);
  } finally {
    coresFound.delete(player);
  }
  if (!result) return;
  if (result.made instanceof Map) for (const { boss, itemId, amount } of cores) Loot.add(result.made, boss, itemId, amount);
  arrive(player, result);
  result.extras = [...KillCredit.lines(result.credited), ...differences(player, before, snapshot(player))];
  if (result.longer) result.extras.push(...result.longer);
  if (result.dilated > 0) result.extras.push(`Time Dilation: your time away paid ${hours(result.dilated)} more.`);
  if (result.hourglass > 0) result.extras.push(`Sun King's hourglass: this trip counted as ${hours(result.hourglass)} longer.`);
  for (const name of new Set(result.capped ?? [])) result.extras.push(AwaySpeeds.cappedLine(name, player));
  // What the fight's supplies did (AwaySupplies, FightSupplies): charges spent, a switch, prayer running out.
  for (const [label, amount] of AwaySupplies.chargesUsed(result.used)) result.extras.push(`Used: ${Math.round(amount).toLocaleString("en-US")} ${label}.`);
  result.extras.push(...(result.notes ?? []));
  // The kill-time medal's share of the idle speed (Medals.IdleWorld.js): "Vorkath at 80% idle speed (bronze)".
  if (result.speed) result.extras.push(Medals.recapLine(result.speed.boss, result.speed));
  // Momentum a boss run used (BossAway.IdleWorld.js): its hours at +25% kill speed, and what's left.
  if (result.momentum) result.extras.push(Momentum.recapLine(result.momentum.boss, result.momentum.usedMs, result.momentum.leftMs));
  // A second activity beside the run (Second Self, plugins/relics): "idle-world:second-self-away"
  // { player, task, away, lines, second } pays it for the same time away; `second` is its own
  // section of the recap (Recap.Idle.js), else its lines join the extras.
  if (IdleWorld.active()) {
    const second = { player, task, away: result.away, dilated: Number(result.dilated) || 0, lines: [], second: null };
    api.emitCustomEvent("idle-world:second-self-away", second);
    if (second.second) result.second = second.second;
    else if (second.lines.length) result.extras.push(...second.lines);
    // What the farm manager harvested meanwhile (plugins/farmmanager), as its own row: { text, what, xp, icons }.
    const farm = { player, harvest: null };
    api.emitCustomEvent("idle-world:farm-away", farm);
    if (farm.harvest) result.farm = farm.harvest;
    // What caravans and machines brought (plugins/trading): { name, about, text, icons }.
    const trade = { player, trade: null };
    api.emitCustomEvent("idle-world:trade-away", trade);
    if (trade.trade) result.trade = trade.trade;
    // What the companion did (plugins/companion): beside the player, and on its own trips.
    const companion = { player, companion: null };
    api.emitCustomEvent("idle-world:companion-away", companion);
    if (companion.companion) result.companion = companion.companion;
  }
  api.emitCustomEvent("idle:paid-out", { player, minutes: Math.floor(result.elapsed / MINUTE), result });
  waiting.set(player, result);
  showSoon(player, 2);
}

/**
 * "idle:companion-recap" { player, away, companion }: Welcome back for what only the companion did, when
 * the player's own character had nothing going on (plugins/companion).
 */
function companionRecap({ player, away, companion }) {
  if (!isTrackable(player) || waiting.has(player) || !companion) return;
  waiting.set(player, {
    away, elapsed: 0, effective: 0, activity: null, levels: [], made: new Map(), used: new Map(), stopped: null, extras: [], companion,
  });
  showSoon(player, 2);
}

/**
 * The Idle World: the world opens with the character where the time away left it. A Slayer chain
 * that moved on to another task's monsters puts it there (moved, not teleported: it's been there
 * a while), and the autopilot fights on as soon as the Welcome back recap is closed.
 */
function arrive(player, result) {
  if (!IdleWorld.active() || !result.endAt) return;
  const { npcId, spot } = result.endAt;
  if (spot) {
    const Teleporter = require("../slayerteleporter/SlayerTeleporter.plugin")._test;
    const tile = Teleporter.landingTile(new core.Location(spot.x, spot.y, spot.z));
    player.moveTo(tile);
  }
  const startedAt = Date.now();
  api.emitCustomEvent("autopilot:fight", {
    player, npcId,
    // Waits while the recap is up (a minute at most): fighting would get you hit, which closes it.
    hold: () => Date.now() - startedAt < 60_000 && (waiting.has(player) || Recap.isShowing(player)),
  });
}

/**
 * Opens a waiting recap `ticks` from now, over the game: not under the welcome screen, whose Play
 * button rebuilds the gameframe and closes any window open then ("gameframe:ready" shows it).
 */
function showSoon(player, ticks) {
  const task = new core.Task(ticks, player.getIndex(), false);
  task.execute = () => {
    task.stop();
    const result = waiting.get(player);
    if (!result || !player.isRegistered()) return;
    const query = { player, visible: false };
    api.emitCustomEvent("welcome-screen:query", query);
    if (query.visible) return;
    waiting.delete(player);
    report(player, result);
  };
  api.getTaskManager().submit(task);
}

/**
 * The app went to the background (or is closing): save what would run if the player logged out
 * now, without logging out. If the app is closed, the next login pays it out as usual.
 */
function suspend(player) {
  if (!isTrackable(player) || player.getAttribute(TASK_ATTRIBUTE)) return;
  const task = leavingTask(player);
  postCheckin(player, task);
  if (!task) return;
  // Where the world's clock was: a tab left in the background on a computer keeps ticking (the run
  // goes on live), and only the time it didn't tick is paid as time away.
  task.cycleAt = core.World.getProcessCycle();
  player.setAttribute(TASK_ATTRIBUTE, task);
}

/** The app is back with the player still logged in: pay out the time away, as a login would. */
function resume(player) {
  if (!isTrackable(player)) return;
  const task = player.getAttribute(TASK_ATTRIBUTE);
  if (!task || typeof task !== "object") return;
  if (Number.isFinite(task.cycleAt)) {
    const ticked = Math.max(0, core.World.getProcessCycle() - task.cycleAt) * TICK_MS;
    task.logoutAt = Math.min(Date.now(), task.logoutAt + ticked);
    delete task.cycleAt;
  }
  if (Date.now() - task.logoutAt < DATA.minimumAwayMinutes * MINUTE) {
    player.setAttribute(TASK_ATTRIBUTE, undefined); // back within a minute: nothing to pay
    return;
  }
  sessions.delete(player); // the time away is paid; a new run is measured from here
  loggedIn({ player });
}

/** ::idleundo takes back the XP of the last idle payout (once), for a payout you didn't want. */
function undoLast({ player }) {
  const last = player.getAttribute(LAST_ATTRIBUTE);
  if (!last?.xp || !Object.keys(last.xp).length) {
    player.sendMessage("There's no idle payout to undo.");
    return true;
  }
  const skills = player.getSkillManager();
  const parts = [];
  for (const [name, amount] of Object.entries(last.xp)) {
    const skill = skillByName(name);
    if (!skill) continue;
    const xp = Math.max(0, skills.getExperience(skill) - amount);
    const minimum = skill === core.Skill.HITPOINTS ? 1154 : 0;
    const level = core.SkillManager.getLevelForExperience(Math.max(minimum, xp));
    skills.setExperience(skill, Math.max(minimum, xp)).setMaxLevel(skill, level).setCurrentLevels(skill, level);
    parts.push(`${name} -${amount.toLocaleString()}`);
  }
  player.setAttribute(LAST_ATTRIBUTE, undefined);
  player.sendMessage(`<col=8fd1ff>Idle payout undone: ${parts.join(", ")} XP.</col>`);
  return true;
}

/** ::idle shows what logging out right now would keep doing. */
/** "Uses about 27 Shark and 30 Prayer potion doses an hour: enough for 5h 10m (then out of food)." or null. */
function suppliesLine(card) {
  const used = (card?.items ?? []).filter((entry) => entry.perHour < 0 && -entry.perHour >= 0.5);
  if (!used.length) return card?.killsPerHour > 0 ? "It costs no supplies: your Hitpoints regenerate faster than it hurts you." : null;
  const list = used.map((entry) => `${Math.round(-entry.perHour).toLocaleString()} ${entry.name}`).join(", ");
  const lasts = card.lastsMs != null ? `: enough for ${hours(card.lastsMs)}${card.stopReason ? ` (then ${card.stopReason})` : ""}` : "";
  return `Uses about ${list} an hour${lasts}.`;
}

function idleStatus({ player }) {
  const session = sessions.get(player);
  const task = taskFrom(player, session);
  const notice = !task && session ? awayNotice(player, session) : null;
  if (task) {
    player.sendMessage(`<col=8fd1ff>Log out now and you'll keep ${task.activity} (measured over ${hours(task.span)}).</col>`);
    const line = IdleWorld.active() && task.kills > 0 ? suppliesLine(checkinOf(player, task)) : null;
    if (line) player.sendMessage(`<col=8fd1ff>${line}</col>`);
  } else if (notice) player.sendMessage(`${notice}.`);
  else if (session) player.sendMessage(`Keep going: idle mode needs ${DATA.minimumSessionMinutes} minutes of one activity first.`);
  else player.sendMessage("You aren't training anything idle mode can carry on.");
  return true;
}

module.exports = {
  name: "Idle",
  description: "Idle mode: what you're training when you log out keeps going while you're away (less the longer you're away), paid out at login; time away also leaves you rested (bonus XP and tokens while you play).",
  register(pluginApi) {
    api = pluginApi;
    core = pluginApi.core;
    pluginApi.persistAttribute(TASK_ATTRIBUTE);
    pluginApi.persistAttribute(PAID_ATTRIBUTE);
    pluginApi.persistAttribute(PAID_UNTIL_ATTRIBUTE);
    pluginApi.persistAttribute(LAST_ATTRIBUTE);
    pluginApi.persistAttribute(REPORT_ATTRIBUTE);
    pluginApi.persistAttribute(CHECKPOINT_ATTRIBUTE);
    pluginApi.onCustomEvent("autopilot:stopped", autopilotStopped);
    pluginApi.onCustomEvent("idle:start-boss", startBoss);
    // "idle:busy" { player, busy }: a Welcome back recap is waiting or up (the autopilot holds its fight).
    pluginApi.onCustomEvent("idle:busy", (query) => {
      if (query?.player && (waiting.has(query.player) || Recap.isShowing(query.player))) query.busy = true;
    });
    pluginApi.registerCommand("inbox", inbox, undefined, "Reopen your last idle payout report");
    pluginApi.onCustomEvent("idle:inbox", inbox);
    pluginApi.onCustomEvent("idle:companion-recap", companionRecap);
    pluginApi.onCustomEvent("idle:plain-loot", plainLoot);
    pluginApi.registerCommand("idleundo", undoLast, undefined, "Take back the XP of your last idle payout");
    pluginApi.onExperienceGained(experienceGained);
    SlayerAway.bind(pluginApi);
    GatherAway.bind(pluginApi);
    KillCredit.bind(pluginApi);
    pluginApi.onCustomEvent("boss-mastery:cores-found", coresAway);
    BossAway.bind(pluginApi);
    FightSupplies.bind(pluginApi);
    ProductionAway.attach(pluginApi, sessions);
    Recipe.attach(pluginApi);
    // Rested and the task board ask the same question of their XP.
    pluginApi.onCustomEvent("rewards:lamp-xp", (request) => { if (request?.player && RewardScope.active()) request.lamp = true; });
    // Items a reward hands over (quest items, coins, lamps) count as already held when the run measures what it made.
    RewardScope.listen({
      begin(player) {
        const session = sessions.get(player);
        if (!session) return null;
        const before = totals(player);
        return () => {
          const after = totals(player);
          for (const id of new Set([...before.keys(), ...after.keys()])) {
            const delta = (after.get(id) ?? 0) - (before.get(id) ?? 0);
            if (delta !== 0) session.before.set(id, (session.before.get(id) ?? 0) + delta);
          }
        };
      },
    });
    pluginApi.onPlayerDealtDamage(hitNpc);
    pluginApi.onNpcDeath(npcDied);
    // The Idle World's simulated boss fights (BossFight.IdleWorld.js) have no real hits or deaths:
    // they report both, so a boss run is measured as fighting and its kills roll the boss's loot away.
    pluginApi.onCustomEvent("idle:fighting", ({ player }) => player && hitNpc({ player, target: { isNpc: () => true } }));
    pluginApi.onCustomEvent("idle:damaged", ({ player, damage }) => player && damaged({ player, hit: { getTotalDamage: () => damage } }));
    pluginApi.onPlayerHitModify(damaged);
    pluginApi.onCustomEvent("dwarf-cannon:hit", cannonHit);
    pluginApi.onPlayerLogout(loggedOut);
    pluginApi.onPlayerLogin(loggedIn);
    pluginApi.onCustomEvent("idle:bank-trip", bankTrip);
    pluginApi.onCanBank((event) => { if (event?.source === "open") bankTrip(event); });
    pluginApi.onCustomEvent("gameframe:ready", ({ player }) => player && waiting.has(player) && showSoon(player, 2));
    pluginApi.onPlayerLogout(({ player }) => waiting.delete(player));
    if (!IdleWorld.active()) Rested.attach(pluginApi, (player) => paying.has(player)); // no rested bonus at 1x
    Recap.attach(pluginApi, { core, hours, itemName, skillByName });
    if (IdleWorld.active()) {
      // The browser build (web/idle) has no logout when the app is closed or put away: the page
      // tells the server, which saves what runs while you're away and pays it when you're back.
      globalThis.__idleWorldHooks = { ...globalThis.__idleWorldHooks, suspend, resume, checkpoint, recap: (player) => { if (isTrackable(player)) inbox({ player }); } };
      // The page's "safe to leave" badge: checked every few ticks, sent when it changes.
      pluginApi.onPlayerProcess(({ player }) => {
        if (!isTrackable(player)) return;
        Recipe.snapshot(player);
        offerAgain(player);
        if (core.World.getProcessCycle() % 3 === 0) updateBadge(player);
      });
      pluginApi.onPlayerLogin(({ player }) => updateBadge(player, true));
      pluginApi.onPlayerLogout(({ player }) => { offered.delete(player); globalThis.__idleWorldRecap?.(false); badges.delete(player); globalThis.__idleWorldStatus?.({ safe: false, activity: null }); });
    }
    pluginApi.registerCommand("idle", idleStatus, undefined, "What idle mode would keep doing if you logged out now");
  },
  _test: { offerAgain, alreadyPaid, taskFrom, awayNotice, continuesAway, startBoss, checkpoint, crashTask, carried, CHECKPOINT_ATTRIBUTE, isOutlierDrop, loggedIn, pendingTask, payOut, leavingTask, awayStatus, awayNote, updateBadge, checkinOf, postCheckin, bankTime, experienceGained, sessions, suspend, resume, rateAt, Rested, isActivityItem, isConsumable, trainedXp, undoLast, snapshot, differences, inbox },
};
