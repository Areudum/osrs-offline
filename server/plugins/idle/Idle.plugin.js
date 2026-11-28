/**
 * Idle mode (custom, not OSRS): whatever you're training when you log out keeps going while
 * you're away, and is paid out when you log back in.
 *
 * - While you play, a session per skill-training run records the XP you gain and how your items
 *   (inventory + bank + equipment) change. A run survives changing trees or spots and bank trips:
 *   it only ends after `sessionGapMinutes` without XP.
 * - Logging out after at least `minimumSessionMinutes` of a run saves it as your idle task.
 *   Combat XP counts only against training dummies; nothing is saved in the Wilderness.
 * - Logging in pays out the time away (up to `capHours`) at `rate` of the measured run: XP, the
 *   items it made (to the bank), the materials it used (from inventory then bank, stopping when
 *   they run out or the bank is full), and AFK points. A scroll shows what happened.
 */
const DATA = require("./data/idle.json");
const { openLongScroll } = require("../quests/QuestRuntime");

const TASK_ATTRIBUTE = "idle:task";
const MINUTE = 60_000;
const COMBAT_SKILLS = ["ATTACK", "STRENGTH", "DEFENCE", "RANGED", "MAGIC", "HITPOINTS"];
const DUMMY = new RegExp(DATA.dummyNamePattern, "i");

let api;
let core;
const sessions = new WeakMap(); // player -> the current training run
const lastDummyHit = new WeakMap(); // player -> Date.now() of the last hit on a training dummy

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

function isTrackable(player) {
  return player?.isPlayer?.() === true && player.isPlayerBot?.() !== true;
}

/** XP gained: starts or extends the run; combat XP only counts against a training dummy. */
function experienceGained({ player, skill, experience }) {
  if (!isTrackable(player) || !(experience > 0)) return;
  if (isCombat(skill) && Date.now() - (lastDummyHit.get(player) ?? 0) > 10_000) return;
  const now = Date.now();
  let session = sessions.get(player);
  if (!session || now - session.last > DATA.sessionGapMinutes * MINUTE) {
    // The run is measured from this first drop: its XP and items are already in `before`.
    session = { start: now, last: now, xp: new Map(), before: totals(player), announced: false };
    sessions.set(player, session);
    return;
  }
  session.last = now;
  session.xp.set(skill.getName(), (session.xp.get(skill.getName()) ?? 0) + experience);
  if (!session.announced && now - session.start >= DATA.minimumSessionMinutes * MINUTE) {
    session.announced = true;
    player.sendMessage(`<col=8fd1ff>Idle mode: log out now and you'll keep ${activityOf(session)} while you're away.</col>`);
  }
}

function hitDummy({ player, target }) {
  const name = target?.getDefinition?.()?.getName?.() ?? "";
  if (isTrackable(player) && DUMMY.test(name)) lastDummyHit.set(player, Date.now());
}

function mainSkill(session) {
  return [...session.xp.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? "training";
}

function activityOf(session) {
  const skill = mainSkill(session);
  const verb = {
    Woodcutting: "chopping", Mining: "mining", Fishing: "fishing", Hunter: "hunting", Smithing: "smithing",
    Cooking: "cooking", Fletching: "fletching", Crafting: "crafting", Herblore: "mixing potions", Firemaking: "burning logs",
    Runecrafting: "crafting runes", Thieving: "thieving", Agility: "running laps", Prayer: "training Prayer",
  }[skill];
  return verb ?? `training ${skill}`;
}

/**
 * Whether an item's change belongs to the activity (made or used up at a rate) rather than a
 * one-off: tools and other unstackable gear (an axe swapped, banked or picked up mid-run never
 * "runs out" or multiplies) and changes of fewer than `minimumItemChange` (one fish eaten).
 * Stackable gear (arrows, darts) can be the activity's product, so it counts.
 */
function isActivityItem(id, delta) {
  if (Math.abs(delta) < DATA.minimumItemChange) return false;
  const definition = core.ItemDefinition.forId(Number(id));
  const base = definition?.isNoted?.() ? core.ItemDefinition.forId(definition.unNote()) : definition;
  const wearable = (base?.getEquipmentType?.()?.getSlot?.() ?? -1) >= 0;
  return !(wearable && base?.isStackable?.() !== true);
}

/** The run as an idle task, or null when it doesn't qualify. */
function taskFrom(player, session) {
  const now = Date.now();
  if (!session || now - session.last > DATA.sessionGapMinutes * MINUTE) return null;
  const span = session.last - session.start;
  if (span < DATA.minimumSessionMinutes * MINUTE) return null;
  if (core.Wilderness?.isIn?.(player)) return null;
  const after = totals(player);
  const items = {};
  for (const id of new Set([...session.before.keys(), ...after.keys()])) {
    const delta = (after.get(id) ?? 0) - (session.before.get(id) ?? 0);
    // Coins spent mid-run (a shop, a toll) aren't part of the activity.
    if (delta === 0 || (id === core.ItemIdentifiers.COINS && delta < 0)) continue;
    if (!isActivityItem(id, delta)) continue;
    items[id] = delta;
  }
  return { logoutAt: now, span, xp: Object.fromEntries(session.xp), items, activity: activityOf(session) };
}

function loggedOut({ player }) {
  if (!isTrackable(player)) return;
  const task = taskFrom(player, sessions.get(player));
  player.setAttribute(TASK_ATTRIBUTE, task ?? undefined);
  sessions.delete(player);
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

/** Pays out an idle task: one simulated minute at a time until the time, the materials or the bank runs out. */
function payOut(player, task) {
  const away = Math.min(Date.now() - task.logoutAt, DATA.capHours * 60 * MINUTE);
  if (away < DATA.minimumAwayMinutes * MINUTE || !(task.span > 0)) return null;
  const perMs = DATA.rate / task.span;
  // Saved tasks from before the one-off filter are cleaned the same way.
  const entries = Object.entries(task.items).filter(([id, delta]) => isActivityItem(id, delta));
  const inputs = entries.filter(([, delta]) => delta < 0).map(([id, delta]) => [Number(id), -delta]);
  const outputs = entries.filter(([, delta]) => delta > 0).map(([id, delta]) => [Number(id), delta]);
  const owedIn = new Map();
  const owedOut = new Map();
  const used = new Map();
  const made = new Map();
  const xp = new Map();
  let elapsed = 0;
  let stopped = null;
  while (elapsed < away && !stopped) {
    const step = Math.min(MINUTE, away - elapsed);
    let share = 1;
    for (const [id, amount] of inputs) {
      const need = (owedIn.get(id) ?? 0) + amount * perMs * step;
      const have = totals(player).get(id) ?? 0;
      if (Math.floor(need) > have) {
        share = Math.min(share, have / need);
        stopped = `You ran out of ${itemName(id)}.`;
      }
    }
    for (const [id, amount] of inputs) {
      const need = (owedIn.get(id) ?? 0) + amount * perMs * step * share;
      const whole = Math.floor(need);
      const taken = take(player, id, whole);
      owedIn.set(id, need - whole);
      used.set(id, (used.get(id) ?? 0) + taken);
    }
    for (const [id, amount] of outputs) {
      const owed = (owedOut.get(id) ?? 0) + amount * perMs * step * share;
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
    for (const [name, gained] of Object.entries(task.xp)) xp.set(name, (xp.get(name) ?? 0) + gained * perMs * step * share);
    elapsed += step * share;
    if (share < 1) break;
  }
  const skills = player.getSkillManager();
  const levels = [];
  for (const [name, amount] of xp) {
    const skill = skillByName(name);
    if (!skill || amount < 1) continue;
    const before = skills.getMaxLevel(skill);
    // Measured XP already has the XP rate and boosts in it.
    skills.addExperience(skill, Math.floor(amount), false);
    const after = skills.getMaxLevel(skill);
    levels.push([name, Math.floor(amount), before, after]);
  }
  const afkPoints = Math.floor((elapsed / MINUTE) * DATA.afkPointsPerMinute * DATA.rate);
  if (afkPoints > 0) api.emitCustomEvent("rewards:afk-points", { player, points: afkPoints });
  return { away, elapsed, levels, made, used, afkPoints, stopped, activity: task.activity };
}

function report(player, result) {
  const lines = [
    `You were away ${hours(result.away)}.`,
    `Your character kept ${result.activity} for ${hours(result.elapsed)}.`,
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
  if (result.afkPoints) lines.push("", `AFK points: +${result.afkPoints.toLocaleString()}`);
  lines.push("", result.stopped ? `Stopped early: ${result.stopped}` : "It kept going the whole time.");
  player.sendMessage(`<col=8fd1ff>Welcome back! While you were away you kept ${result.activity} (${hours(result.elapsed)}).</col>`);
  openLongScroll(player, "Welcome back", lines);
}

function loggedIn({ player }) {
  if (!isTrackable(player)) return;
  const task = player.getAttribute(TASK_ATTRIBUTE);
  if (!task || typeof task !== "object") return;
  player.setAttribute(TASK_ATTRIBUTE, undefined);
  const result = payOut(player, task);
  if (!result) return;
  api.emitCustomEvent("idle:paid-out", { player, minutes: Math.floor(result.elapsed / MINUTE) });
  // A tick later, so the scroll opens over the game rather than the login screen.
  const show = new core.Task(2, player.getIndex(), false);
  show.execute = () => {
    show.stop();
    if (player.isRegistered()) report(player, result);
  };
  api.getTaskManager().submit(show);
}

/** ::idle shows what logging out right now would keep doing. */
function idleStatus({ player }) {
  const session = sessions.get(player);
  const task = taskFrom(player, session);
  if (task) player.sendMessage(`<col=8fd1ff>Log out now and you'll keep ${task.activity} (measured over ${hours(task.span)}).</col>`);
  else if (session) player.sendMessage(`Keep going: idle mode needs ${DATA.minimumSessionMinutes} minutes of one activity first.`);
  else player.sendMessage("You aren't training anything idle mode can carry on.");
  return true;
}

module.exports = {
  name: "Idle",
  description: "Idle mode: what you're training when you log out keeps going while you're away, at half the rate, paid out at login.",
  register(pluginApi) {
    api = pluginApi;
    core = pluginApi.core;
    pluginApi.persistAttribute(TASK_ATTRIBUTE);
    pluginApi.onExperienceGained(experienceGained);
    pluginApi.onPlayerDealtDamage(hitDummy);
    pluginApi.onPlayerLogout(loggedOut);
    pluginApi.onPlayerLogin(loggedIn);
    pluginApi.registerCommand("idle", idleStatus, undefined, "What idle mode would keep doing if you logged out now");
  },
  _test: { payOut, isActivityItem },
};
