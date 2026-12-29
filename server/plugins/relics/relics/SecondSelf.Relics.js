/**
 * Second Self (a large perk): a second skilling activity at half speed beside the main run. It needs
 * no body in the world: it is the away gathering maths (GatherAway.IdleWorld.js) run for half the
 * time that passes, at your level now, into the bank, bait from the bank.
 *
 * - Its list: every spot worked by hand (a tree, rock, fishing spot, stall, trap or course the
 *   autopilot picked up from your click: "autopilot:began"), saved with the target the away maths
 *   needs, so you don't have to be there. Choose activity in the Relics window picks one.
 * - Live: every minute the autopilot is running something else, 30 seconds of it are paid.
 * - Away: "idle-world:second-self-away" { player, task, away, lines, second } pays half the time
 *   away; `second` is its own section of the Welcome back recap ({ name, skill, xp, otherXp, made,
 *   used, stopped, paused }), `lines` the same in words.
 * - The idle badge's second line ("idle-world:second-self-status" { player, text }): "Second Self ·
 *   Lobsters · 74/h · bait for 6 h".
 * - It pauses while you train that skill yourself (XP in it in the last 2 minutes, or the main run
 *   is that skill), so it never doubles itself. It stops, with a message, when the bait or the
 *   bank runs out.
 * Its copy working at the hub shrine is Shrine.Relics.js.
 */
const Common = require("./Common.Relics");
const GatherAway = require("../../idleworld/GatherAway.IdleWorld");

const NAME = "Second Self";
const SPOTS_ATTRIBUTE = "relics:second-self-spots";
const CHOICE_ATTRIBUTE = "relics:second-self";
const SKILLS = new Set(["Fishing", "Woodcutting", "Mining", "Thieving", "Agility", "Hunter"]);
/** Its numbers (data effects): half speed, paid every 100 ticks, paused 2 minutes after your own XP. */
const NUMBERS = Common.effect(NAME);
const MAX_SPOTS = NUMBERS.maxSpots;
const SPEED = NUMBERS.speed;
const MINUTE_TICKS = NUMBERS.minuteTicks;
const PAUSE_MS = NUMBERS.pauseMinutes * 60 * 1000;
const PAGE = 4;

let api;
/** Per player: fractions owed between payments ({ items: Map, xp, bait }), the last tick paid, a stop said. */
const owed = new WeakMap();
const lastPaid = new WeakMap();
/** Per player: when they last gained XP in each skill themselves (ms). */
const ownXp = new WeakMap();
let paying = false;

const spots = (player) => {
  const saved = player.getAttribute(SPOTS_ATTRIBUTE);
  return Array.isArray(saved) ? saved.filter((spot) => spot && spot.key && spot.target) : [];
};
const choice = (player) => {
  const key = player.getAttribute(CHOICE_ATTRIBUTE);
  return key ? spots(player).find((spot) => spot.key === key) ?? null : null;
};
const skillByName = (name) => api.core.Skill.values().find((skill) => skill.getName() === name) ?? null;

/** Records a spot worked by hand, with the target the away maths reads (newest first). */
function remember({ player, name, target }) {
  if (!Common.isRealPlayer(player) || !target) return;
  let roll = null;
  let full = null;
  try {
    roll = GatherAway.perRoll(player, target);
    full = GatherAway.targetFor(player, roll?.skill, target);
  } catch {
    return;
  }
  if (!roll || !full || !SKILLS.has(roll.skill)) return;
  const key = JSON.stringify(target);
  const label = String(name ?? roll.skill);
  const list = spots(player).filter((spot) => spot.key !== key);
  player.setAttribute(SPOTS_ATTRIBUTE, [{ key, skill: roll.skill, name: label, target: full }, ...list].slice(0, MAX_SPOTS));
}

/** The chosen activity's rate per hour at full speed now, or null. */
function rate(player, spot = choice(player)) {
  if (!spot) return null;
  try {
    // Not on your bait (plugins/tradegoods): that goes with your own fishing.
    return require("../../tradegoods/tradegoods/Fishing.TradeGoods").withoutBait(() => GatherAway.perHour(player, spot.target, true));
  } catch {
    return null;
  }
}

function containers(player) {
  return [...(player.getBanks?.() ?? []), player.getInventory()].filter(Boolean);
}

function takeItems(player, id, amount) {
  let left = amount;
  for (const container of containers(player)) {
    if (left <= 0) break;
    const taken = Math.min(left, container.getAmount?.(id) ?? 0);
    if (taken > 0) {
      container.delete(id, taken);
      left -= taken;
    }
  }
  return amount - left;
}

const heldOf = (player, ids) => ids.reduce((sum, id) => sum + containers(player).reduce((n, c) => n + (c.getAmount?.(id) ?? 0), 0), 0);

/**
 * Pays `ms` of the activity itself (already at half speed): { xp, made: Map, used: Map, stopped }.
 * Items into the bank, XP to the skill, bait from the bank; stops at the bait or the bank's end.
 */
function pay(player, ms, spot = choice(player)) {
  const result = { xp: 0, otherXp: new Map(), made: new Map(), used: new Map(), stopped: null, skill: spot?.skill ?? null };
  if (!spot || !(ms > 0)) return result;
  const perHour = rate(player, spot);
  if (!perHour) { result.stopped = `Second Self can't work ${spot.name} now.`; return result; }
  if (perHour.noFood) { result.stopped = "Second Self has no food left."; return result; }
  const core = api.core;
  const state = owed.get(player) ?? { items: new Map(), xp: 0, bait: 0 };
  owed.set(player, state);
  const hours = ms / GatherAway.HOUR;
  let share = 1;
  if (perHour.baitUsed > 0 && perHour.bait.length) {
    const need = state.bait + perHour.baitUsed * hours;
    const have = heldOf(player, perHour.bait);
    if (Math.floor(need) > have) {
      share = need > 0 ? have / need : 0;
      result.stopped = `Second Self ran out of ${core.ItemDefinition.forId(perHour.bait[0])?.getName?.() ?? "bait"}.`;
    }
    let left = Math.floor(need * share);
    state.bait = need * share - left;
    for (const id of perHour.bait) {
      if (left <= 0) break;
      const taken = takeItems(player, id, left);
      left -= taken;
      if (taken > 0) result.used.set(id, (result.used.get(id) ?? 0) + taken);
    }
  }
  const skill = skillByName(perHour.skill);
  const grant = () => {
    for (const [id, perHourAmount] of perHour.items) {
      const amount = (state.items.get(id) ?? 0) + perHourAmount * hours * share;
      const whole = Math.floor(amount);
      state.items.set(id, amount - whole);
      if (whole <= 0) continue;
      const bank = player.getBank?.(core.Bank.getTabForItem(player, id));
      if (!bank || !bankHasRoom(player, id)) { result.stopped ??= "Second Self stopped: your bank is full."; continue; }
      bank.add(new core.Item(id, whole), true);
      result.made.set(id, (result.made.get(id) ?? 0) + whole);
    }
    state.xp += perHour.xp * hours * share;
    const wholeXp = Math.floor(state.xp);
    if (wholeXp > 0 && skill) {
      player.getSkillManager().addExperience(skill, wholeXp, false);
      state.xp -= wholeXp;
      result.xp += wholeXp;
    }
    // XP in other skills (a relic's processing or finds), as the away pay gives it.
    state.other ??= new Map();
    for (const [name, perHourXp] of perHour.otherXp ?? []) {
      const other = skillByName(name);
      if (!other) continue;
      const amount = (state.other.get(name) ?? 0) + perHourXp * hours * share;
      const whole = Math.floor(amount);
      state.other.set(name, amount - whole);
      if (whole <= 0) continue;
      player.getSkillManager().addExperience(other, whole, false);
      result.otherXp.set(name, (result.otherXp.get(name) ?? 0) + whole);
    }
  };
  paying = true;
  try {
    // XP and items from Second Self aren't the main run's training (idle mode measures that).
    require("../../idle/RewardScope.Idle").run(player, grant);
  } finally {
    paying = false;
  }
  return result;
}

function bankHasRoom(player, id) {
  try {
    return require("../../modes/leaguerelics/Common.LeagueRelics").bankHasRoom(player, id);
  } catch {
    return true;
  }
}

/** Why it is paused now (live), or null when it runs. */
function pausedWhy(player, spot) {
  const run = Common.ask("autopilot:running", { player, run: null }).run;
  if (!run) return "autopilot is off";
  const doing = rate(player, { target: run.target ?? null })?.skill ?? null;
  if (doing === spot.skill) return `you're training ${spot.skill} yourself`;
  if (Date.now() - (ownXp.get(player)?.get(spot.skill) ?? 0) < PAUSE_MS) return `you're training ${spot.skill} yourself`;
  return null;
}

const hoursText = (value) => (value >= 99 ? "99+ h" : value >= 10 ? `${Math.floor(value)} h` : value >= 1 ? `${Math.round(value * 10) / 10} h` : `${Math.max(1, Math.round(value * 60))} min`);

/** How long its supplies last at half speed: "bait for 6 h", "food for 2 h", or nothing to use. */
function limitText(player, perHour) {
  if (perHour.noFood) return "no food left";
  if (!(perHour.baitUsed > 0) || !perHour.bait?.length) return "no supplies needed";
  const held = heldOf(player, perHour.bait);
  const food = perHour.skill === "Thieving";
  return `${food ? "food" : "bait"} for ${hoursText(held / (perHour.baitUsed * SPEED))}`;
}

/** The idle badge's second line, or null: worked out at most every 30 seconds (the rate rolls loot). */
const BADGE_MS = 30_000;
const badgeCache = new WeakMap();
function badgeLine(player) {
  if (!Common.has(player, NAME)) return null;
  const spot = choice(player);
  if (!spot) return null;
  const cached = badgeCache.get(player);
  if (cached && cached.key === spot.key && Date.now() - cached.at < BADGE_MS) return cached.text;
  let text;
  if (pausedWhy(player, spot)) text = `Second Self · ${spot.name} · paused`;
  else {
    const perHour = rate(player, spot);
    const each = perHour?.items?.[0];
    text = perHour
      ? `Second Self · ${spot.name} · ${each ? `${Common.fmt(each[1] * SPEED)}/h` : `${Common.fmt(perHour.xp * SPEED)} XP/h`} · ${limitText(player, perHour)}`
      : `Second Self · ${spot.name} · can't work it now`;
  }
  badgeCache.set(player, { key: spot.key, at: Date.now(), text });
  return text;
}

function statusText(player) {
  const spot = choice(player);
  if (!spot) return "Choose an activity: any spot you've worked by hand.";
  const perHour = rate(player, spot);
  const each = perHour?.items?.[0];
  const per = each ? ` ${Common.fmt(each[1] * SPEED)}/h` : "";
  const why = pausedWhy(player, spot);
  return `${spot.name}${per}${why ? ` (paused: ${why})` : ""}.`;
}

/** Live: every minute, 30 seconds of the activity while the autopilot works on something else. */
function process({ player }) {
  if (!Common.has(player, NAME)) return;
  const cycle = api.core.World.getProcessCycle();
  if (cycle % MINUTE_TICKS !== 0 || lastPaid.get(player) === cycle) return;
  lastPaid.set(player, cycle);
  const spot = choice(player);
  if (!spot || pausedWhy(player, spot)) return;
  const result = pay(player, MINUTE_TICKS * 600 * SPEED, spot);
  if (result.stopped) {
    player.setAttribute(CHOICE_ATTRIBUTE, null);
    player.sendMessage(`<col=a35400>${result.stopped} Choose its activity again in your perk web.</col>`);
  }
}

function experience({ player, skill }) {
  if (paying || !Common.isRealPlayer(player)) return;
  const name = skill?.getName?.() ?? String(skill);
  if (!SKILLS.has(name)) return;
  if (!ownXp.has(player)) ownXp.set(player, new Map());
  ownXp.get(player).set(name, Date.now());
}

/** Away: half the time away, unless the main run was this same skill. */
function away(request) {
  const { player, task } = request;
  if (!Common.has(player, NAME)) return;
  const spot = choice(player);
  if (!spot || !(request.away > 0)) return;
  if (task?.gather?.skill === spot.skill) {
    request.lines.push(`Second Self (${spot.name}): paused, your main run was ${spot.skill}.`);
    request.second = { name: spot.name, skill: spot.skill, xp: 0, otherXp: [], made: [], used: [], stopped: null, paused: `your main run was ${spot.skill}` };
    return;
  }
  // Time Dilation's extra time is the main run's alone, unless Double Shift shares it.
  const time = Common.has(player, "Double Shift") ? request.away : request.away - (Number(request.dilated) || 0);
  const result = pay(player, time * SPEED, spot);
  const name = (id) => api.core.ItemDefinition.forId(Number(id))?.getName?.() ?? `item ${id}`;
  const made = [...result.made].map(([id, amount]) => `${Common.fmt(amount)} ${name(id)}`).join(", ");
  request.lines.push(`Second Self (${spot.name}): ${Common.fmt(result.xp)} ${spot.skill} XP${made ? `, ${made}` : ""}.`);
  request.second = {
    name: spot.name, skill: spot.skill, xp: result.xp, otherXp: [...result.otherXp], made: [...result.made], used: [...result.used],
    stopped: result.stopped ?? null, paused: null,
  };
  if (result.stopped) {
    request.lines.push(result.stopped);
    player.setAttribute(CHOICE_ATTRIBUTE, null);
  }
}

/** The Choose activity list: the spots worked by hand, four a page. */
function choose(player, page = 0) {
  if (!Common.has(player, NAME)) return;
  const list = spots(player);
  if (!list.length) {
    player.sendMessage("Second Self: work a fishing spot, tree, rock, stall, trap or course by hand first; it shows up here.");
    return;
  }
  const shown = list.slice(page * PAGE, page * PAGE + PAGE);
  const options = shown.flatMap((spot) => [`${spot.name} (${spot.skill})`, () => pick(player, spot)]);
  if (list.length > (page + 1) * PAGE) options.push("More...", () => choose(player, page + 1));
  else if (page > 0) options.push("Back to the start", () => choose(player, 0));
  api.sendMultiChatboxPrompt(player, "Second Self: choose an activity", ...options);
}

function pick(player, spot) {
  player.setAttribute(CHOICE_ATTRIBUTE, spot.key);
  owed.delete(player);
  player.sendMessage(`<col=2f8f2f>Second Self now works ${spot.name} at half speed beside your main run.</col>`);
  api.emitCustomEvent("relics:redraw", { player });
}

function attach(pluginApi) {
  api = pluginApi;
  pluginApi.persistAttribute(SPOTS_ATTRIBUTE, []);
  pluginApi.persistAttribute(CHOICE_ATTRIBUTE, null);
  pluginApi.onCustomEvent("autopilot:began", remember);
  pluginApi.onCustomEvent("idle-world:second-self-away", away);
  pluginApi.onCustomEvent("idle-world:second-self-status", (request) => {
    if (request?.player) request.text = badgeLine(request.player);
  });
  pluginApi.onPlayerProcess(process);
  pluginApi.onExperienceGained(experience);
}

module.exports = {
  attach, NAME, SPEED, SPOTS_ATTRIBUTE, CHOICE_ATTRIBUTE, statusText, badgeLine, choose, pick, pay, remember, away, process, choice, spots, pausedWhy,
};
