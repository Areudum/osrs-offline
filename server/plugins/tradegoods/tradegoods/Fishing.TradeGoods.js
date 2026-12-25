"use strict";
/**
 * Fishing's trade goods.
 *
 * - Deepwater bait: while you fish, one is opened out of the bag or bank and makes every cast
 *   faster for half an hour of fishing. Away the same, taken as the trip goes (Idle.plugin.js asks
 *   `lasts` how long the rate holds and `spend`s what was fished).
 * - Treasure net: a batch of Sea glass every so often. Live the chance on a catch is the time fished
 *   since the last one, so a slow spot finds as much an hour as a fast one; away it's a find
 *   ("idle-world:gather-modifiers").
 */
const Common = require("./Common.TradeGoods");
const Drinks = require("./Drinks.TradeGoods");

const { bait: BAIT, net: NET } = Common.DATA;
const KEY = "bait"; // in Drinks' ticks left
const TICK_MS = 600;
const TICKS_PER_HOUR = 6000;
const skill = () => require("../../skills/Fishing.plugin");

/** While above 0 the bait does nothing: someone else is fishing by the player's rates (Second Self). */
let without = 0;
function withoutBait(fn) {
  without++;
  try { return fn(); } finally { without--; }
}

const ticksOf = (player) => Drinks.left(player, KEY) + Common.held(player, BAIT.item) * BAIT.ticks;
const baited = (player) => without === 0 && Common.works(player) && ticksOf(player) > 0;

/** "fishing:interval" { player, ticks }: a fraction of a tick is a chance of one. */
function interval(request) {
  if (!baited(request.player)) return;
  const ticks = request.ticks / (1 + BAIT.faster);
  request.ticks = Math.max(1, Math.floor(ticks) + (Math.random() < ticks % 1 ? 1 : 0));
}

/** How long the bait lasts, in ms of fishing; Infinity without any (the rate never changes). */
const lasts = (player, skillName) => (skillName === "Fishing" && baited(player) ? ticksOf(player) * TICK_MS : Infinity);

/** Uses up the bait `ms` of fishing takes; returns the bait opened. */
function spend(player, skillName, ms, used = null) {
  if (skillName !== "Fishing" || !baited(player)) return;
  let left = Drinks.left(player, KEY) - ms / TICK_MS;
  while (left < -1e-6 && Common.take(player, BAIT.item, 1) === 1) {
    Common.note(used, BAIT.item, 1);
    left += BAIT.ticks;
  }
  Drinks.setLeft(player, KEY, Math.max(0, Math.round(left)));
}

const waited = new WeakMap(); // player -> ticks fished since a catch last rolled for the net
function process({ player }) {
  if (!Common.works(player) || !skill().isFishingActive(player)) return;
  waited.set(player, (waited.get(player) ?? 0) + 1);
  const had = Drinks.left(player, KEY);
  spend(player, "Fishing", TICK_MS);
  if (had <= 0 && Drinks.left(player, KEY) > 0) player.sendMessage(`<col=8fd1ff>You bait the water. The fish bite faster for ${Common.minutes(BAIT.ticks)}.</col>`);
}

function caught({ player }) {
  if (!Common.owns(player, NET.owned)) return;
  const ticks = waited.get(player) ?? 0;
  waited.set(player, 0);
  if (!(Math.random() < ticks / (NET.hoursPerFind * TICKS_PER_HOUR))) return;
  if (Common.give(player, NET.item, NET.amount)) player.sendMessage(`<col=8fd1ff>Your treasure net brings up ${NET.amount} ${NET.name}!</col>`);
}

function awayFinds(request) {
  if (request.skillName !== "Fishing" || without > 0 || !Common.owns(request.player, NET.owned)) return;
  request.finds.push({ name: "Treasure net", everyTicks: NET.hoursPerFind * TICKS_PER_HOUR, items: [[NET.item, NET.amount]], xp: [] });
}

function attach(api) {
  api.onCustomEvent("fishing:interval", interval);
  api.onCustomEvent("fishing:catch", caught);
  api.onCustomEvent("idle-world:gather-modifiers", awayFinds);
  api.onPlayerProcess(process);
}

module.exports = { attach, withoutBait, baited, lasts, spend, process, caught };
