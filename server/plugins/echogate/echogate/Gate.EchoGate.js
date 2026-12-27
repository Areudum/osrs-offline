"use strict";
/**
 * The Echo Gate's rules: who may fight which Echo, the orbs that open a fight, and what a win gives.
 * An orb goes to the bank as it drops, and is only used once the Echo is beaten: dying, leaving or
 * a crash costs nothing. Echo equipment and shards go to the bank as well.
 */
const IdleWorld = require("../../idleworld/IdleWorld");
const Access = require("../../modes/echobosses/Access.EchoBosses");
const Progress = require("../../modes/echobosses/Progress.EchoBosses");
const DATA = require("../data/echo-gate.json");

const DRY_ATTRIBUTE = "echo-gate:dry"; // { boss: kills since its last orb }
const HESPORI_LOOT_ATTRIBUTE = "farming:echo-hespori-loot"; // Hespori.Farming.js: a harvest waiting in the patch
const COLOUR = "7a5cd6";
const TICK_MS = 600;

const BOSSES = Object.entries(DATA.bosses).map(([key, boss]) => ({ key, ...boss }));
const byKey = (key) => BOSSES.find((boss) => boss.key === key) ?? null;
const byName = (name) => BOSSES.find((boss) => boss.name === name) ?? null;
const fmt = (value) => Number(value).toLocaleString("en-US");
const shown = (name) => name.replace(/^DK: /, "Dagannoth ");

let api;
let core;
const bind = (pluginApi) => { api = pluginApi; core = pluginApi.core; };
const ask = (name, request) => { api.emitCustomEvent(name, request); return request; };
const say = (player, text) => player.sendMessage(`<col=${COLOUR}>${text}</col>`);

// ---------------------------------------------------------------- items

const banks = (player) => (player.getBanks?.() ?? []).filter(Boolean);

function held(player, itemId) {
  return [player.getInventory(), ...banks(player)].reduce((sum, container) => sum + (container?.getAmount?.(itemId) ?? 0), 0);
}

/** Into the bank, or the inventory when the bank takes no more. */
function toBank(player, itemId, amount) {
  const before = held(player, itemId);
  player.getBank(core.Bank.getTabForItem(player, itemId)).add(new core.Item(itemId, amount), true);
  const missing = amount - (held(player, itemId) - before);
  if (missing > 0) player.getInventory().adds(itemId, missing);
}

function takeOne(player, itemId) {
  const container = [...banks(player), player.getInventory()].find((entry) => (entry?.getAmount?.(itemId) ?? 0) > 0);
  container?.delete(itemId, 1);
  return Boolean(container);
}

const orbsOf = (player, boss) => held(player, boss.orb.id);
const shardsOf = (player) => held(player, DATA.shard.id);

// ---------------------------------------------------------------- who may fight

const rankOf = (player) => require("../../sacrifice/sacrifice/Favour.Sacrifice").rank(player);
const killsOf = (player, boss) => Progress.progress(player)?.kills[boss.key] ?? 0;
const bestOf = (player, boss) => (Progress.progress(player)?.best[boss.key] ?? 0) * TICK_MS;
const normalKills = (player, name) => Number(ask("combat-achievements:count", { player, monster: name, total: null }).total) || 0;

/** What a boss still asks for before its Echo opens: [{ words, done }]. */
function needsOf(player, boss) {
  const rank = rankOf(player);
  const needs = [{ words: `Sacrifice rank ${DATA.rank}`, done: rank >= DATA.rank, now: `rank ${rank}` }];
  const Medals = require("../../idleworld/Medals.IdleWorld");
  for (const name of boss.medals ?? []) {
    const medal = Medals.medalOf(player, name);
    needs.push({ words: `Gold medal: ${shown(name)}`, done: medal === "gold", now: medal ?? "none yet" });
  }
  if (boss.kills) needs.push({ words: `Beat ${shown(boss.boss)}`, done: normalKills(player, boss.boss) >= boss.kills, now: "not yet" });
  return needs;
}

const isOpen = (player, boss) => needsOf(player, boss).every((need) => need.done);

/** Why the player can't fight this Echo now, or null. */
function refusal(player, boss) {
  const missing = needsOf(player, boss).find((need) => !need.done);
  if (missing) return `${boss.name} is locked. You still need: ${missing.words.toLowerCase()} (${missing.now}).`;
  if (orbsOf(player, boss) < 1) return `You need its echo orb. ${shown(boss.boss)} drops one about every ${boss.orb.rate === 1 ? "kill" : `${boss.orb.rate} kills`}.`;
  return null;
}

/** "echo-boss:admit" (Access.EchoBosses.js): may this fight start, and does it still hold? */
function admit(request) {
  const boss = byKey(request?.boss);
  if (boss && Access.inIdleWorld(request.player)) request.admitted = refusal(request.player, boss) === null;
}

/** Straight into the fight, from anywhere. Returns why not, or null once it started. */
function fight(player, key) {
  const boss = byKey(key);
  if (!boss) return "There's no such Echo.";
  const reason = refusal(player, boss);
  if (reason) return reason;
  // Hunllef puts the inventory aside for its own kit, so the orb has to be in the bank.
  const inventory = player.getInventory();
  const carried = inventory.getAmount(boss.orb.id);
  if (carried > 0) {
    inventory.delete(boss.orb.id, carried);
    toBank(player, boss.orb.id, carried);
  }
  ask("autopilot:stop", { player, why: null });
  const { handled } = ask("echo-boss:start", { player, boss: key, direct: true, handled: false });
  return handled ? null : `${boss.name} can't be reached from here.`;
}

// ---------------------------------------------------------------- orbs from normal kills

const matches = (boss, name) => boss.orb.npcs.some((entry) => entry.toLowerCase() === String(name ?? "").toLowerCase());

/** A live kill's roll: 1 in the rate, certain by twice that many kills. */
function rollOrb(player, boss, random = Math.random) {
  const dry = { ...(player.getAttribute(DRY_ATTRIBUTE) ?? {}) };
  const kills = (Number(dry[boss.key]) || 0) + 1;
  const dropped = kills >= boss.orb.rate * 2 || random() * boss.orb.rate < 1;
  dry[boss.key] = dropped ? 0 : kills;
  player.setAttribute(DRY_ATTRIBUTE, dry);
  if (!dropped) return false;
  toBank(player, boss.orb.id, 1);
  const open = isOpen(player, boss);
  say(player, `An echo orb! It's in your bank: ${open ? `fight ${boss.name} from the Boss log's Echo tab.` : `it opens ${boss.name} once you've unlocked it (Boss log, Echo tab).`}`);
  return true;
}

/** "npc-drops:add" { player, npc, drops }: a kill of a boss with an Echo. */
function killed({ player, npc, echo }) {
  if (!npc || echo || Access.isEcho(npc) || !Access.inIdleWorld(player)) return;
  const name = npc.getDefinition?.()?.getName?.();
  const boss = BOSSES.find((entry) => matches(entry, name));
  if (boss) rollOrb(player, boss);
}

/** "npc-drops:roll" { player, source } without an NPC: the Gauntlet's reward chest. */
function chestOpened({ player, npc, source, echo }) {
  if (npc || echo || !source || !Access.inIdleWorld(player)) return;
  const boss = BOSSES.find((entry) => matches(entry, source));
  if (boss) rollOrb(player, boss);
}

/** "npc-drops:offline-add" { npcId, drops }: one kill made away. */
function killedAway({ player, npcId, drops }) {
  if (!Access.inIdleWorld(player) || !Array.isArray(drops)) return;
  const name = core.NpcDefinition.forId(Number(npcId))?.getName?.();
  const boss = BOSSES.find((entry) => matches(entry, name));
  if (boss && Math.random() * boss.orb.rate < 1) drops.push({ itemId: boss.orb.id, amount: 1 });
}

// ---------------------------------------------------------------- a win

/** "echo-boss:deliver" { player, items }: the Echo equipment a win drops. */
function deliver(request) {
  if (!Access.inIdleWorld(request?.player)) return;
  request.handled = true;
  for (const { itemId, amount } of request.items) {
    toBank(request.player, itemId, amount);
    say(request.player, `${core.ItemDefinition.forId(itemId).getName()}! ${byKey(request.boss)?.name ?? "The Echo"} dropped it: it's in your bank.`);
  }
}

/** "echo-boss:credited": the orb is used, shards are paid and the time counts for a medal. */
function credited({ player, boss: key, ticks }) {
  const boss = byKey(key);
  if (!boss || !Access.inIdleWorld(player)) return;
  takeOne(player, boss.orb.id);
  toBank(player, DATA.shard.id, boss.shards);
  const left = orbsOf(player, boss);
  say(player, `${boss.shards} Echo shards are in your bank. ${left ? `${fmt(left)} echo orb${left === 1 ? "" : "s"} left.` : "That was your last orb for it."}`);
  if (killsOf(player, boss) <= 1) say(player, `You can idle ${boss.name} from now on: each kill uses one orb.`);
  if (ticks > 0) ask("idle-medals:run-timed", { player, boss: boss.name, ms: ticks * TICK_MS });
  if (key === "hespori") later(2, () => harvest(player));
}

function later(ticks, action) {
  core.TaskManager.submit(new (class extends core.Task {
    constructor() { super(ticks, null, false); }
    execute() { this.stop(); action(); }
  })());
}

/** Hespori's harvest without the spade: straight to the bank. */
function harvest(player) {
  const waiting = player.getAttribute(HESPORI_LOOT_ATTRIBUTE) ?? [];
  if (!waiting.length) return;
  player.setAttribute(HESPORI_LOOT_ATTRIBUTE, []);
  for (const { itemId, amount } of waiting) toBank(player, itemId, amount);
  say(player, "Its harvest is in your bank.");
}

// ---------------------------------------------------------------- better odds on the boss's own drops

let away = false; // while an idle run's loot is rolled
function whileAway(action) {
  away = true;
  try { return action(); } finally { away = false; }
}
/** "npc-drops:chance" { npc, rules } and "drops:chance" { echo, rules }. */
function chance(request) {
  if (!Array.isArray(request?.rules) || !Access.inIdleWorld(request.player)) return;
  if (away || request.echo === true || Access.isEcho(request.npc)) request.rules.push({ pattern: /./, multiplier: DATA.uniqueBoost, bonus: "Echo boss" });
}

/** "combat-achievements:count" and "gear-locks:beaten", for the names the Boss log calls Echoes by. */
function count(request) {
  const boss = byName(request?.monster);
  if (boss && request.player) request.total = killsOf(request.player, boss);
}
function beaten(request) {
  const boss = byName(request?.boss);
  if (boss && request.player) request.beaten = killsOf(request.player, boss) > 0;
}

function attach() {
  api.persistAttribute(DRY_ATTRIBUTE, {});
  api.onCustomEvent("echo-boss:admit", admit);
  api.onCustomEvent("echo-boss:deliver", deliver);
  api.onCustomEvent("echo-boss:credited", credited);
  api.onCustomEvent("npc-drops:add", killed);
  api.onCustomEvent("npc-drops:roll", chestOpened);
  api.onCustomEvent("npc-drops:offline-add", killedAway);
  api.onCustomEvent("npc-drops:chance", chance);
  api.onCustomEvent("drops:chance", chance);
  api.onCustomEvent("combat-achievements:count", count);
  api.onCustomEvent("gear-locks:beaten", beaten);
}

module.exports = {
  bind, attach, DATA, BOSSES, byKey, byName, ask, say, fmt, held, toBank, orbsOf, shardsOf, rankOf, killsOf, bestOf, needsOf, isOpen, refusal, fight, rollOrb, whileAway, later,
};
