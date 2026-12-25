"use strict";
/**
 * The bought things you use once (Idle World, custom): the Drowned chest, the Message in a bottle, the
 * Djinn lamp's wishes, the Smuggler's marker, the Moon mirror, and the starter goods: Camel feed, the
 * Lucky star and the three lessons. Each returns a reason, or null.
 */
const Kingdoms = require("./Kingdoms.Trading");
const Market = require("./Market.Trading");
const Values = require("../../economy/Values");
const RewardScope = require("../../idle/RewardScope.Idle");

const { DATA, KEYS } = Market;
const ID = { chest: 56112, bottle: 56113, lamp: 56132, marker: 56133, mirror: 56156, feed: 56186, star: 56189 };
const MATERIALS = [56114, 56134, 56153];
const between = ([low, high], random) => low + Math.floor(random() * (high - low + 1));
const one = (list, random) => list[Math.floor(random() * list.length)];

/** What a Drowned chest holds: [id, amount]. A treasure is one you could buy at your rank. */
function rollChest(player, random = Math.random) {
  const { odds, materials, goods } = DATA.chest;
  const rank = Math.max(1, Market.bestRank(Kingdoms.stateOf(player)));
  const roll = random();
  if (roll < odds.treasure) return [one(DATA.smuggler.treasures.filter((entry) => entry.rank <= Math.min(rank, 2)), random).id, 1];
  if (roll < odds.treasure + odds.materials) return [one(MATERIALS, random), between(materials, random)];
  return [one(DATA.resell, random).item, between(goods, random)];
}

/** Uses up one `id` and pays `items` into the bank. */
function swap(player, id, items) {
  const reason = Kingdoms.charge(player, [[id, 1]]);
  if (reason) return reason;
  Kingdoms.give(player, Kingdoms.stateOf(player), items);
  for (const [got, amount] of items) Kingdoms.log(player, got, amount);
  return null;
}

/** The lamp's wishes: a boss core of `tier`, `cinders`, or new `stock`. */
function wish(player, what) {
  if (what === "cinders") {
    const [low, high] = DATA.lamp.cinders;
    const amount = Math.round(between([low, high], Math.random) / 50) * 50;
    const reason = swap(player, ID.lamp, [[DATA.kingdoms.sun.coin, amount]]);
    return reason ? { reason } : { said: `The djinn pours out ${amount.toLocaleString("en-US")} cinders.` };
  }
  if (what === "stock") {
    const state = Kingdoms.settle(player);
    if (Market.bestRank(state) < 1) return { reason: "The smuggler doesn't know you yet." };
    const reason = Kingdoms.charge(player, [[ID.lamp, 1]]);
    if (reason) return { reason };
    state.week.roll += 1;
    delete state.week.bought.swap;
    return { said: "The djinn whispers to the smuggler: he has new treasures and a new swap." };
  }
  const core = DATA.lamp.cores.find(([id]) => id === what);
  if (!core) return { reason: "The djinn shakes his head." };
  const reason = swap(player, ID.lamp, [core]);
  return reason ? { reason } : { said: `The djinn grants you ${core[1]} x ${Kingdoms.itemName(core[0])}.` };
}

function useMarker(player) {
  const state = Kingdoms.settle(player);
  if (Market.bestRank(state) < 1) return "The smuggler doesn't know you yet.";
  const reason = Kingdoms.charge(player, [[ID.marker, 1]]);
  if (reason) return reason;
  state.week.marker += 1;
  return null;
}

function openBottle(player) {
  const reason = Kingdoms.charge(player, [[ID.bottle, 1]]);
  if (reason) return reason;
  Kingdoms.stateOf(player).bottles += 1;
  return null;
}

/** Camel feed and the Lucky star wait for the next caravan that leaves. */
function ready(player, what) {
  const reason = Kingdoms.charge(player, [[ID[what], 1]]);
  if (reason) return reason;
  Kingdoms.stateOf(player)[what] += 1;
  return null;
}

/** Reads one lesson: a reward, so idling never counts it. Returns { reason } or { xp, skill }. */
function lesson(core, player, id) {
  const skill = core.Skill[DATA.lessons.skills[id]];
  const manager = player.getSkillManager();
  const reason = Kingdoms.charge(player, [[id, 1]]);
  if (reason) return { reason };
  const xp = manager.getMaxLevel(skill) * DATA.lessons.xpPerLevel;
  RewardScope.run(player, () => manager.addExperience(skill, xp, true));
  return { xp, skill: skill.getName() };
}

/** Whether the mirror copies an item: tradeable, worth up to 5M, and not something from the kingdoms or a coin. */
function copies(core, item) {
  const definition = core.ItemDefinition.forId(item.getId());
  if (!definition || definition.isNoted?.() || item.getId() === Kingdoms.COINS || (item.getId() >= 50000)) return false;
  if (item.isPresetItem?.() || item.isUntradeable?.() || item.isUnbankable?.() || !definition.isTradeable?.()) return false;
  const value = Values.valueOf(item.getId(), 1);
  return value > 0 && value <= DATA.mirrorMost;
}
/** What the mirror can copy from the bank, dearest first: [{ id, value }]. */
function mirrorChoices(core, player, most = 40) {
  const seen = new Map();
  player.getBanks().forEach((tab, index) => {
    if (!tab || index === core.Bank.BANK_SEARCH_TAB_INDEX) return;
    for (const item of tab.getItems()) if (item && item.getId() > 0 && item.getAmount() > 0 && !seen.has(item.getId()) && copies(core, item)) seen.set(item.getId(), Values.valueOf(item.getId(), 1));
  });
  return [...seen].map(([id, value]) => ({ id, value })).sort((a, b) => b.value - a.value).slice(0, most);
}
function copy(core, player, id) {
  if (!mirrorChoices(core, player, Infinity).some((entry) => entry.id === id)) return "The mirror can't copy that.";
  return swap(player, ID.mirror, [[id, 1]]);
}

module.exports = { ID, MATERIALS, KEYS, rollChest, swap, wish, useMarker, openBottle, ready, lesson, mirrorChoices, copy };
