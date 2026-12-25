"use strict";
/**
 * The vials the caravans sell. Each keeps the ticks it has left on the player (saved, and only counted
 * down while they play), so a half-used one is still half there after a logout.
 *
 * - An overload (or its endless flask) holds a style's levels at the best boost a real potion gives.
 * - A Prayer overload gives a Prayer point every few ticks.
 * - A Frostfire potion stops dragonfire, poison and venom.
 *
 * Away, the fight maths ask here: `fight` works a fight out with the style's overload when one is
 * running, owned or in the bag or bank, `overloadEntries` and `prayerEntry` are what that costs (taken
 * by the supplies code: ticks, from the running one first, then a new vial), and `frostfire` stands in
 * for the antifire and anti-venom a boss needs, one a trip.
 */
const Common = require("./Common.TradeGoods");

const { DATA } = Common;
const STYLES = DATA.overloads.styles;
const ACTIVE_ATTRIBUTE = "trade-goods:active"; // { ranged | melee | magic | prayer | frostfire: ticks left }
const DRINK_ANIMATION = 829;
const DRINK_SOUND = 2401;

const core = () => Common.state.core;
/** While above 0 no overload counts: someone else (the companion) is fighting with the player's stats. */
let without = 0;

function suspended(fn) {
  without++;
  try { return fn(); } finally { without--; }
}

const stored = (player) => {
  const saved = player.getAttribute?.(ACTIVE_ATTRIBUTE);
  return saved && typeof saved === "object" ? saved : {};
};
const left = (player, key) => Math.max(0, Number(stored(player)[key]) || 0);
function setLeft(player, key, ticks) {
  const next = { ...stored(player) };
  if (ticks > 0) next[key] = ticks; else delete next[key];
  player.setAttribute(ACTIVE_ATTRIBUTE, next);
}

const endless = (player, style) => Common.owns(player, STYLES[style].owned) || Common.owns(player, DATA.overloads.all.owned);

// ---------------------------------------------------------------- overloads

/** The level an overload holds a skill at. */
function target(player, style, skill) {
  const { flat, percent } = STYLES[style];
  const base = player.getSkillManager().getMaxLevel(skill);
  return base + Math.floor(base * percent) + flat;
}
const skillsOf = (style) => STYLES[style].skills.map((name) => core().Skill[name]);

function topUp(player, style) {
  const skills = player.getSkillManager();
  for (const skill of skillsOf(style)) {
    const level = target(player, style, skill);
    if (skills.getCurrentLevel(skill) < level) skills.setCurrentLevel(skill, level, true);
  }
}
/** Its boost is over: back to the player's own levels (a level something else raised higher stays). */
function wearOff(player, style) {
  const skills = player.getSkillManager();
  for (const skill of skillsOf(style)) {
    const now = skills.getCurrentLevel(skill);
    if (now > skills.getMaxLevel(skill) && now <= target(player, style, skill)) skills.setCurrentLevel(skill, skills.getMaxLevel(skill), true);
  }
}

/** Whether a style's overload can be used now: running, never-ending, or a vial in the bag or bank. */
const covers = (player, style) => without === 0 && !!STYLES[style] && Common.works(player)
  && (left(player, style) > 0 || endless(player, style) || Common.held(player, STYLES[style].vial) > 0);

function withLevels(player, style, levelOf, fn) {
  const skills = player.getSkillManager().getSkills();
  const { level } = skills;
  skills.level = [...level];
  for (const skill of skillsOf(style)) skills.level[skill.getIndex()] = levelOf(skill, level[skill.getIndex()]);
  try { return fn(); } finally { skills.level = level; }
}

/**
 * A fight by the maths (`run()` -> { killsPerHour, ... }) with this style's overload when the player has
 * one: `fight.overload` { style, endless, pace (kills an hour against the same fight without) }.
 */
function fight(player, style, run) {
  if (!covers(player, style)) return run();
  const skills = player.getSkillManager();
  const plain = left(player, style) > 0 || endless(player, style)
    ? withLevels(player, style, (skill, now) => (now <= target(player, style, skill) ? Math.min(now, skills.getMaxLevel(skill)) : now), run) : run();
  const boosted = withLevels(player, style, (skill, now) => Math.max(now, target(player, style, skill)), run);
  if (!(boosted.killsPerHour > 0) || boosted.killsPerHour <= plain.killsPerHour) return boosted;
  return { ...boosted, overload: { style, endless: endless(player, style), pace: plain.killsPerHour > 0 ? boosted.killsPerHour / plain.killsPerHour : Infinity } };
}

// ---------------------------------------------------------------- what a trip uses

/** A vial by the tick for the supplies code: the running one first, then a new one out of the bag or bank. */
function entry(key, { vial, name, ticks }, perKill, outNote) {
  return {
    key: `trade-goods-${key}`, id: vial, label: name, kind: "trade-goods", unit: ticks, optional: true, records: true, perKill, outNote,
    have: (player) => left(player, key) + Common.held(player, vial) * ticks,
    take: (player, amount, used) => {
      const before = left(player, key);
      let need = amount - before;
      let rest = -need;
      while (need > 0 && Common.take(player, vial, 1) === 1) {
        Common.note(used, vial, 1);
        need -= ticks;
        rest = -need;
      }
      setLeft(player, key, Math.max(0, rest));
      if (STYLES[key] && !(rest > 0) && Common.held(player, vial) <= 0) wearOff(player, key);
      return amount - Math.max(0, need);
    },
  };
}

/** The overloads a fight's kill uses, by how long it's fought in each style: its members' for a set boss. */
function overloadEntries(player, whole, ticksPerKill) {
  const members = whole.members ?? [whole];
  const all = members.reduce((sum, member) => sum + (Number(member.fightTicks) || 0), 0);
  const byStyle = new Map();
  for (const member of members) {
    const { overload } = member;
    if (!overload || overload.endless) continue;
    byStyle.set(overload.style, (byStyle.get(overload.style) ?? 0) + (all > 0 ? member.fightTicks / all : 1 / members.length));
  }
  return [...byStyle].map(([style, share]) => entry(style, { ...STYLES[style], ticks: DATA.overloads.ticks }, ticksPerKill * share,
    `Your ${STYLES[style].name} ran out: your character fought on without it.`));
}

const prayerCovers = (player) => without === 0 && Common.works(player) && (left(player, "prayer") > 0 || Common.held(player, DATA.prayer.vial) > 0);
/** The Prayer points one gives over this many ticks (0 without one). */
const prayerOver = (player, ticks) => (prayerCovers(player) ? ticks / DATA.prayer.ticksPerPoint : 0);
const prayerEntry = (ticksPerKill) => entry("prayer", DATA.prayer, ticksPerKill, "Your Prayer overload ran out: your character fought on without it.");

const frostfireCovers = (player) => without === 0 && Common.works(player) && (left(player, "frostfire") > 0 || Common.held(player, DATA.frostfire.vial) > 0);
/** One for the whole trip: the one still running, or a new one. */
function useFrostfire(player, used) {
  if (left(player, "frostfire") > 0) setLeft(player, "frostfire", 0);
  else Common.note(used, DATA.frostfire.vial, Common.take(player, DATA.frostfire.vial, 1));
}

// ---------------------------------------------------------------- drinking

const say = (player, words) => player.sendMessage(`<col=8fd1ff>${words}</col>`);
function gulp(player) {
  player.performAnimation?.(new (core().Animation)(DRINK_ANIMATION));
  player.getPacketSender?.().sendSoundEffect?.(DRINK_SOUND, 1, 0);
}

function start(player, key, ticks) {
  setLeft(player, key, left(player, key) + ticks);
  if (STYLES[key]) topUp(player, key);
  if (key === "frostfire") {
    player.setPoisonDamage?.(0);
    player.setVenomed?.(false);
  }
}

/** Opens a vial (or drinks from the flask) for a style, "prayer" or "frostfire", from the bag or the bank. */
function open(player, key) {
  if (STYLES[key] && endless(player, key)) {
    setLeft(player, key, DATA.overloads.ticks);
    topUp(player, key);
    return true;
  }
  const { vial, ticks = DATA.overloads.ticks } = STYLES[key] ?? DATA[key];
  if (Common.take(player, vial, 1) !== 1) return false;
  start(player, key, ticks);
  return true;
}

const drinkVial = (key) => (event) => {
  const { player } = event;
  if (!Common.works(player)) return;
  event.handled = true;
  const { vial, name, ticks = DATA.overloads.ticks } = STYLES[key] ?? DATA[key];
  if (player.getInventory().getAmount(vial) < 1) return;
  player.getInventory().delete(vial, 1);
  start(player, key, ticks);
  gulp(player);
  say(player, `You drink the ${name}. It lasts another ${Common.minutes(left(player, key))}.`);
};
const drinkFlask = (styles) => (event) => {
  const { player } = event;
  if (!Common.works(player)) return;
  event.handled = true;
  for (const style of styles) {
    setLeft(player, style, DATA.overloads.ticks);
    topUp(player, style);
  }
  gulp(player);
  say(player, "You drink from the flask. It's as full as before.");
};

/** Three flasks into one: any of them used on another, with all three carried. */
function combine(event) {
  const { player } = event;
  if (!Common.works(player)) return;
  event.handled = true;
  const inventory = player.getInventory();
  const flasks = Object.values(STYLES).map(({ flask }) => flask);
  if (!flasks.every((id) => inventory.getAmount(id) > 0)) {
    say(player, "You need the ranged, melee and magic flask together in your bag.");
    return;
  }
  for (const id of flasks) inventory.delete(id, 1);
  inventory.adds(DATA.overloads.all.flask, 1);
  Common.state.api?.emitCustomEvent("collection-log:obtain", { player, itemId: DATA.overloads.all.flask, amount: 1 });
  Common.Owned.give(player, DATA.overloads.all.owned);
  say(player, "The three flasks run together into one: an Endless overload.");
}

// ---------------------------------------------------------------- each tick

function process({ player }) {
  if (!Common.works(player)) return;
  const saved = stored(player);
  const keys = Object.keys(saved);
  if (!keys.length) return;
  const next = { ...saved };
  for (const key of keys) {
    next[key] -= 1;
    if (STYLES[key]) {
      if (next[key] <= 0 && endless(player, key)) next[key] = DATA.overloads.ticks;
      if (next[key] > 0 && next[key] % DATA.overloads.topUpTicks === 0) topUp(player, key);
    }
    if (key === "prayer" && next[key] % DATA.prayer.ticksPerPoint === 0) {
      const skills = player.getSkillManager();
      const now = skills.getCurrentLevel(core().Skill.PRAYER);
      if (now < skills.getMaxLevel(core().Skill.PRAYER)) skills.setCurrentLevel(core().Skill.PRAYER, now + 1, true);
    }
    if (next[key] > 0) continue;
    delete next[key];
    if (STYLES[key]) wearOff(player, key);
    say(player, `Your ${(STYLES[key] ?? DATA[key]).name} wears off.`);
  }
  player.setAttribute(ACTIVE_ATTRIBUTE, next);
}

/**
 * The autopilot's sip: this style's overload when it isn't running, and a Prayer overload once Prayer
 * gets low, out of the bag or the bank. Returns whether it drank.
 */
function autopilot(player, style) {
  if (!Common.works(player)) return false;
  if (STYLES[style] && left(player, style) <= 0 && covers(player, style) && open(player, style)) {
    gulp(player);
    return true;
  }
  const skills = player.getSkillManager();
  const prayer = core().Skill.PRAYER;
  if (left(player, "prayer") <= 0 && prayerCovers(player) && skills.getCurrentLevel(prayer) < skills.getMaxLevel(prayer) * DATA.prayer.autopilotBelow && open(player, "prayer")) {
    gulp(player);
    return true;
  }
  return false;
}

// ---------------------------------------------------------------- Frostfire

const protectedNow = (player) => Common.works(player) && left(player, "frostfire") > 0;
function status(request) {
  if (["poison", "venom", "dragonfire"].includes(request.kind) && protectedNow(request.target)) request.allow = false;
}
const poison = (request) => { if (protectedNow(request.target)) request.damage = 0; };
const dragonfire = (request) => { if (protectedNow(request.player)) request.damage = 0; };

/** "idle-world:away-supplies": the overloads a fight away was worked out with. */
function supplies(request) {
  if (request.ticksPerKill > 0) request.items.push(...overloadEntries(request.player, request.fight, request.ticksPerKill));
}

function attach(api) {
  api.persistAttribute(ACTIVE_ATTRIBUTE, null);
  for (const [style, { name, flaskName }] of Object.entries(STYLES)) {
    api.onItemAction(name, { Drink: drinkVial(style) });
    api.onItemAction(flaskName, { Drink: drinkFlask([style]) });
  }
  api.onItemAction(DATA.overloads.all.name, { Drink: drinkFlask(Object.keys(STYLES)) });
  api.onItemAction(DATA.prayer.name, { Drink: drinkVial("prayer") });
  api.onItemAction(DATA.frostfire.name, { Drink: drinkVial("frostfire") });
  const flasks = Object.values(STYLES).map(({ flaskName }) => flaskName);
  flasks.forEach((one, index) => flasks.slice(index + 1).forEach((other) => api.onItemOnItem(one, other, combine)));
  api.onPlayerProcess(process);
  api.onCustomEvent("combat:status-apply", status);
  api.onCustomEvent("combat:poison-damage", poison);
  api.onCustomEvent("combat:dragonfire-damage", dragonfire);
  api.onCustomEvent("idle-world:away-supplies", supplies);
}

module.exports = {
  ACTIVE_ATTRIBUTE, attach, suspended, left, setLeft, endless, covers, fight, target, open, autopilot, process, wearOff,
  overloadEntries, prayerCovers, prayerOver, prayerEntry, frostfireCovers, useFrostfire,
};
