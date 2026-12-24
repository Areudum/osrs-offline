/**
 * What the companion has to say: a line now and then about what just happened (data/comments.json).
 * Words only: nothing here changes a fight, a trip or a drop.
 *
 * - While you play: a new collection log item, a level, a personal best, a death. In chat, and over its
 *   head where it can be seen (Visible.Companion.js). Never two within `quiet` seconds (a log item: `together`).
 * - In the hub: a greeting, once in a while.
 * - In Welcome back: one line about its trip, or about the fights beside you.
 *
 * Out on a trip it can't comment on what you do. What an away run logs as it's paid is the recap's to tell
 * (Companion.plugin.js only passes on what happens after that).
 */
const { quiet, together, greeting, dryKills, lines } = require("../data/comments.json");
const State = require("./State.Companion");
const Gear = require("./Gear.Companion");
const Visible = require("./Visible.Companion");
const RewardScope = require("../../idle/RewardScope.Idle");

const spoke = new WeakMap(); // player -> when it last said something
const greeted = new WeakMap(); // player -> when it last greeted them
const before = new WeakMap(); // player -> { kind: the line used last }

let core;
const bind = (pluginApi) => { core = pluginApi.core; };

/** A line of a kind, filled in; not the one used last time. */
function pick(player, kind, facts = {}) {
  const last = before.get(player) ?? {};
  before.set(player, last);
  const choice = lines[kind].filter((line) => line !== last[kind]);
  last[kind] = choice[Math.floor(Math.random() * choice.length)];
  return last[kind].replace(/\{(\w+)\}/g, (_all, key) => String(facts[key] ?? ""));
}

/** It says a line to the player: in chat, and overhead when it's there. */
function speak(player, words, now) {
  spoke.set(player, now);
  State.say(player, `${State.companionOf(player).name}: ${words}`);
  overhead(player, words);
}
function overhead(player, words) {
  for (const { bot } of Visible.copies.get(player)?.values() ?? []) if (bot.isRegistered?.() === true) bot.forceChat(words);
}

const listening = (player) => State.isReal(player) && State.hasOne(player) && !State.companionOf(player).trip && !RewardScope.active();
function comment(player, kind, facts, seconds = quiet, now = Date.now()) {
  if (!listening(player) || now - (spoke.get(player) ?? -Infinity) < seconds * 1000) return false;
  speak(player, pick(player, kind, facts), now);
  return true;
}

// Handlers give nothing back: a death event takes an answer for "handled".
/** Several at once (a chest) are one comment. */
const newItem = ({ player, itemId }) => { comment(player, "newItem", { item: Gear.itemName(itemId) }, together); };
const died = ({ player }) => { comment(player, "death"); };
const personalBest = ({ player, boss }) => { comment(player, "best", { boss: State.shown(boss) }); };
/** Every tenth level, and 99. */
function levelled({ player, skill, newLevel }) {
  if (newLevel === 99 || newLevel % 10 === 0) comment(player, newLevel === 99 ? "maxed" : "level", { level: newLevel, skill: skill.getName() });
}

/** In the hub, seen: a greeting over its head only, once in a while. */
function greet(player, now = Date.now()) {
  if (now - (greeted.get(player) ?? -Infinity) < greeting * 60_000 || !listening(player)) return false;
  const seen = [...(Visible.copies.get(player)?.values() ?? [])].some((copy) => copy.place === "hub" && copy.placed);
  if (!seen) return false;
  greeted.set(player, now);
  overhead(player, pick(player, Gear.armedStyles(State.companionOf(player)).length ? "greeting" : "unarmed"));
  return true;
}

const priceOf = (id) => Number(core.ItemDefinition.forId(Number(id))?.getValue?.()) || 0;
const isLogged = (itemId) => State.ask("collection-log:is-item", { itemId, logged: false }).logged === true;

/** One line for Welcome back: { name, words }, or null. `trips`: [{ name, news }]; `beside`: its fights with you. */
function recapLine(player, trips, beside) {
  const trip = trips.find(({ news }) => news.kills > 0);
  if (!trip) return beside ? { name: beside.name, words: pick(player, "beside") } : null;
  const { name, news } = trip;
  const facts = { kills: news.kills.toLocaleString("en-US"), boss: State.shown(news.boss), level: news.to };
  const found = Object.keys(news.made).map(Number).filter(isLogged).sort((a, b) => priceOf(b) - priceOf(a))[0];
  const kind = found ? "tripLog"
    : /out of /i.test(news.stopped ?? "") ? "tripSupplies"
      : news.to > news.from ? "tripLevel"
        : news.kills >= dryKills ? "tripDry" : "trip";
  return { name, words: pick(player, kind, { ...facts, item: found ? Gear.itemName(found) : "" }) };
}

module.exports = { bind, newItem, died, personalBest, levelled, greet, recapLine, lines };
