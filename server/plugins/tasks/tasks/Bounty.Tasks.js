/**
 * The Rested bounty (replaces the task board's dailies in the Idle World): each day adds a bounty
 * on one boss, up to `bounty.max` waiting at once. A bounty asks for a few kills of its boss (by
 * the boss's mastery tier, `bounty.kills`); kills while away count like any other boss log kill.
 * Finished bounties wait until you cash them in, whenever you like, for loot keys (`bounty.keys` by
 * the boss's tier: the Idle World has no tokens). Missing a day costs nothing: there are no streaks, and the
 * days you were away fill the board up to its limit.
 * The boss is one you have killed before where there is one, else a tier I boss.
 */
const Common = require("./Common.Tasks");
const Catalog = require("./Catalog.Tasks");
const { createProgressWindow } = require("../../interface/progressWindow");

const GROUP_ID = 30147;
const DAY_MS = 86_400_000;
const { bounty: RULES } = Common.DATA;
const MasteryData = () => require("../../bossmastery/mastery/Data.BossMastery");

const today = (now = Date.now()) => Math.floor(now / DAY_MS);

function state(player) {
  const saved = player.getAttribute(Common.BOUNTY_ATTRIBUTE);
  const list = Array.isArray(saved?.list) ? saved.list.map((entry) => ({ ...entry })) : [];
  return { day: Number.isInteger(saved?.day) ? saved.day : null, list };
}

function save(player, value) {
  player.setAttribute(Common.BOUNTY_ATTRIBUTE, { day: value.day, list: value.list });
}

function tierOf(boss) {
  return MasteryData().tierOf(boss)?.index ?? 0;
}

/** A boss for a new bounty: one you have killed (not one already on the board where others exist), else a tier I boss. */
function pickBoss(player, taken, random = Math.random) {
  const tiers = MasteryData().TIERS;
  const killed = tiers.flatMap((tier) => tier.bosses).filter((boss) => {
    const total = Common.ask("combat-achievements:count", { player, monster: boss, total: null }).total;
    return Number(total) > 0;
  });
  const pool = killed.length ? killed : tiers[0].bosses;
  const fresh = pool.filter((boss) => !taken.has(boss));
  const choices = fresh.length ? fresh : pool;
  return choices[Math.floor(random() * choices.length)];
}

function newBounty(player, taken, random) {
  const boss = pickBoss(player, taken, random);
  return { boss, need: RULES.kills[tierOf(boss)] ?? RULES.kills[0], kills: 0 };
}

/** Adds a bounty for each day since the last one, up to the limit; the first visit adds one. */
function refresh(player, now = Date.now(), random = Math.random) {
  const value = state(player);
  const day = today(now);
  const days = value.day === null ? 1 : Math.max(0, day - value.day);
  if (days === 0) return value;
  const taken = new Set(value.list.map((entry) => entry.boss));
  for (let added = 0; added < days && value.list.length < RULES.max; added++) {
    const entry = newBounty(player, taken, random);
    taken.add(entry.boss);
    value.list.push(entry);
  }
  value.day = day;
  save(player, value);
  return value;
}

/** The loot keys a bounty pays: [[itemId, amount]]. */
function rewardFor(entry) {
  return RULES.keys[tierOf(entry.boss)] ?? RULES.keys[0];
}

/** Kills of a boss count toward its oldest unfinished bounty first. */
function killAdded({ player, monster, previous, total }) {
  if (!Common.isRealPlayer(player)) return;
  let kills = Math.max(0, (Number(total) || 0) - (Number(previous) || 0));
  if (!kills) return;
  const value = refresh(player);
  let changed = false;
  for (const entry of value.list) {
    if (kills <= 0) break;
    if (entry.boss !== monster || entry.kills >= entry.need) continue;
    const used = Math.min(kills, entry.need - entry.kills);
    entry.kills += used;
    kills -= used;
    changed = true;
    if (entry.kills >= entry.need) player.sendMessage(`<col=a35400>Rested bounty done: ${Catalog.bossName(entry.boss)}. Cash it in from the hub menu.</col>`);
  }
  if (changed) save(player, value);
}

/** Pays every finished bounty; returns the keys paid, Map(itemId -> amount) (empty when none were finished). */
function cashIn(player) {
  const value = refresh(player);
  const ready = value.list.filter((entry) => entry.kills >= entry.need);
  const paid = new Map();
  if (!ready.length) return paid;
  for (const entry of ready) for (const [itemId, amount] of rewardFor(entry)) paid.set(itemId, (paid.get(itemId) ?? 0) + amount);
  value.list = value.list.filter((entry) => entry.kills < entry.need);
  save(player, value);
  for (const [itemId, amount] of paid) Common.give(player, itemId, amount);
  return paid;
}

function rows(player) {
  const value = refresh(player);
  return value.list.map((entry) => {
    const done = entry.kills >= entry.need;
    return {
      name: `${Catalog.bossName(entry.boss)}: ${entry.need} kill${entry.need === 1 ? "" : "s"}`,
      about: done ? "Done. Cash it in whenever you like." : "Kills while you're away count too.",
      have: Math.min(entry.kills, entry.need), need: entry.need, done,
      rewards: rewardFor(entry),
      button: done ? "Cash in" : null,
    };
  });
}

function summary(player) {
  const value = refresh(player);
  const ready = value.list.filter((entry) => entry.kills >= entry.need).length;
  return `${value.list.length}/${RULES.max} bounties  -  ${ready} ready  -  a new one each day`;
}

function cashInClick(player) {
  const paid = cashIn(player);
  const names = [...paid].map(([itemId, amount]) => `${Common.fmt(amount)} x ${Common.core.ItemDefinition.forId(itemId)?.getName?.() ?? "loot key"}`);
  player.sendMessage(names.length
    ? `<col=a35400>You cash in your Rested bounties for ${names.join(", ")}.</col>`
    : "Finish a bounty first: kill its boss.");
}

const WINDOW = createProgressWindow(GROUP_ID, {
  title: "Rested bounty",
  tabs: ["Bounties"],
  footer: "Cash in",
  rows: (player) => rows(player),
  summary: (player) => summary(player),
  onButton: (player) => cashInClick(player),
  onFooter: (player) => cashInClick(player),
});

function open({ player }) {
  if (!Common.isRealPlayer(player)) return true;
  WINDOW.open(player, 0);
  return true;
}

function login({ player }) {
  if (Common.isRealPlayer(player)) refresh(player);
}

function attach(api) {
  WINDOW.attach(api);
  api.persistAttribute(Common.BOUNTY_ATTRIBUTE, {});
  api.registerCommand("bounty", open, undefined, "Open your Rested bounties");
  api.onCustomEvent("tasks:bounty-open", open);
  api.onCustomEvent("combat-achievements:kill-added", killAdded);
  api.onPlayerLogin(login);
}

module.exports = { attach, refresh, cashIn, rows, rewardFor, state, GROUP_ID, today };
