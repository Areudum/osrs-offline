"use strict";

/**
 * The Boss trial (Idle World, custom): win it once and idling that boss unlocks. You fight the
 * real boss yourself, with its real attacks and no autopilot, but losing costs nothing:
 * - at 0 HP you're knocked out and wake at the entrance (where the attempt began) instead of
 *   dying, with your items, and the food and potions you used that attempt are given back;
 * - damage you deal stays on the boss for `stickyMinutes` across attempts: the next attempt's
 *   boss starts with that much less HP;
 * - attack hints (on unless switched off): before each of the boss's attacks the prayer that
 *   blocks it shows over the boss's head, and on one slim line at the top of the game view
 *   (PrayerHint.IdleWorld.js). Read from the attack being started (onCombatHitPrepare); a
 *   boss script that attacks by itself can tell us with "boss-trial:attack-style"
 *   { player, npc, style: "melee" | "ranged" | "magic" }.
 * Difficulties: Normal (any win), Hard (no hints, live tiles, lesson or auto-prayer on any attempt that counted),
 * Master (Hard and no carried damage: one attempt). Each newly won one is saved and announced with
 * "bosstrial:won" { player, boss, difficulty, first }; "bosstrial:wins" { player, wins } is filled with
 * each boss's best difficulty won.
 *
 * A trial is practice: "boss-trial:start" { player, boss } (the Boss log's Trial button) readies one,
 * the next fight with the boss is it, and a knock-out readies it again until it's cancelled. Winning
 * one doesn't unlock idling: one real kill of your own does (the gear locks' "gear-locks:beaten").
 * Bosses killed before trials stay unlocked (migrated once); bosses with no working trial yet
 * (data/boss-trial.json `byKillCount`) unlock by kill count. Idling a boss, live or away, asks
 * "boss-trial:can-idle" { player, boss, since } -> allowed, reason. A boss behind a quest
 * (plugins/bossmastery Quests.BossMastery.js) has no trial until the quest is done.
 *
 * A trial's kill time doesn't count for kill-time medals (Medals.IdleWorld.js): while an attempt
 * runs, the fight's line at the top says so ("Boss trial (Normal): not timed for medals") and
 * "boss-trial:in-attempt" { player, npc } -> trial tells the fight timer. A readied trial is
 * cancelled by "boss-trial:cancel" { player } -> cancelled (the Boss log's Cancel, Teleport and
 * Idle), so the next fight is a normal, timed kill. A trial's winning kill doesn't unlock the
 * boss's gear either ("boss-trial:kill-is-trial", plugins/bossmastery GearLock.BossMastery.js).
 */
const IdleWorld = require("./IdleWorld");
const EchoAccess = require("../modes/echobosses/Access.EchoBosses");
const PrayerHint = require("./PrayerHint.IdleWorld");
const AutoPrayer = require("./AutoPrayer.IdleWorld");
const DATA = require("./data/boss-trial.json");

const WINS_ATTRIBUTE = "boss-trial:wins"; // { boss: { normal, hard, master } } (when each was first won)
const UNLOCKED_ATTRIBUTE = "boss-trial:unlocked"; // [boss]: unlocked without a trial (killed before trials)
const MIGRATED_ATTRIBUTE = "boss-trial:migrated";
const HINTS_ATTRIBUTE = "boss-trial:hints-off";
const STICKY_ATTRIBUTE = "boss-trial:sticky"; // { boss, damage, until, hinted }
const DIFFICULTIES = ["normal", "hard", "master"];
const DIFFICULTY_NAMES = { normal: "Boss trial", hard: "Hard trial", master: "Master trial" };
const DIFFICULTY_TITLES = { normal: "Normal", hard: "Hard", master: "Master" };
const HEAD_ICON = { melee: 0, ranged: 1, magic: 2 }; // headicons_prayer frames
const MINUTE = 60_000;

let api;
let core;
const trials = new WeakMap(); // player -> the attempt in progress
const readied = new WeakMap(); // player -> boss log name readied from the Boss log
/** A won attempt whose kill the Boss log hadn't counted yet when the boss died: { boss, until }. */
const wonUncounted = new WeakMap();
const UNCOUNTED_MS = 30_000;

const isEchoName = (boss) => / \(Echo\)$/.test(String(boss));
const isRealPlayer = (player) => player?.isPlayer?.() === true && player.isPlayerBot?.() !== true;
const npcName = (npc) => npc?.getCurrentDefinition?.()?.getName?.() ?? npc?.getDefinition?.()?.getName?.() ?? null;

/** The tiered boss an NPC belongs to (boss mastery), or null. */
function bossOf(player, npc) {
  if (EchoAccess.isEcho(npc)) return null; // an Echo is a fight of its own (plugins/echogate)
  const request = { player, npcName: npcName(npc), boss: null };
  api.emitCustomEvent("boss-mastery:against-npc", request);
  return request.boss;
}

/** In a lesson (plugins/bosscoach), which lights up every attack before it lands. */
function inLesson(player) {
  const request = { player, on: false };
  api.emitCustomEvent("boss-coach:in-lesson", request);
  return request.on;
}
/** Hints (and the live tiles that go with them), auto-prayer or a lesson: a win is a Normal one. */
const helped = (player) => hintsOn(player) || AutoPrayer.isOn(player) || inLesson(player);

const wins = (player) => ({ ...(player.getAttribute(WINS_ATTRIBUTE) ?? {}) });
const unlockedList = (player) => (Array.isArray(player.getAttribute(UNLOCKED_ATTRIBUTE)) ? player.getAttribute(UNLOCKED_ATTRIBUTE) : []);
const hintsOn = (player) => player.getAttribute(HINTS_ATTRIBUTE) !== true;

function killsOf(player, boss) {
  const request = { player, monster: boss, total: null };
  api.emitCustomEvent("combat-achievements:count", request);
  return Number(request.total) || 0;
}

const hasTrial = (boss) => !DATA.byKillCount.includes(boss);
/** What unlocks a boss with no trial: "kill all six brothers once" for Barrows, else "N kills". */
const unlockWords = (boss) => DATA.unlockText?.[boss] ?? `${DATA.unlockKills} kill${DATA.unlockKills === 1 ? "" : "s"}`;

/** Runs started before this still count a trial's win as the unlock: that was the rule then. */
const TRIAL_UNLOCKED_UNTIL = Date.UTC(2027, 0, 1);

/** Whether the player killed `boss` for real themselves (boss gear's own record). */
function beaten(player, boss) {
  const request = { player, boss, beaten: false };
  api.emitCustomEvent("gear-locks:beaten", request);
  return request.beaten === true;
}

/** Whether idling `boss` is unlocked: a real kill, killed before trials, or (no trial yet) enough kills. */
function isUnlocked(player, boss) {
  if (!IdleWorld.active()) return true;
  if (beaten(player, boss) || unlockedList(player).includes(boss)) return true;
  return !hasTrial(boss) && killsOf(player, boss) >= DATA.unlockKills;
}

/** The difficulties of `boss` won: { normal, hard, master } -> time first won. */
const winsOf = (player, boss) => wins(player)[boss] ?? {};

/** Once: every tiered boss already killed stays unlocked. */
function migrate(player) {
  if (player.getAttribute(MIGRATED_ATTRIBUTE) === true) return;
  const request = { bosses: [] };
  api.emitCustomEvent("boss-mastery:bosses", request);
  const unlocked = new Set(unlockedList(player));
  for (const boss of request.bosses) if (killsOf(player, boss) > 0) unlocked.add(boss);
  player.setAttribute(UNLOCKED_ATTRIBUTE, [...unlocked]);
  player.setAttribute(MIGRATED_ATTRIBUTE, true);
}

/** Food and potions in the inventory, by id (with empty vials, which drinking makes). */
function consumables(player) {
  const counts = new Map();
  for (const item of player.getInventory().getItems?.() ?? []) {
    const id = item?.getId?.() ?? -1;
    if (id <= 0 || !isConsumable(id)) continue;
    counts.set(id, (counts.get(id) ?? 0) + item.getAmount());
  }
  return counts;
}

const VIAL = 229;
function isConsumable(id) {
  if (id === VIAL) return true;
  const actions = core.CacheDefinitions.getItem(Number(id))?.inventoryActions ?? [];
  return actions.some((action) => /^(eat|drink)$/i.test(String(action ?? "")));
}

/** Puts the inventory's food and potions back as they were when the attempt began. */
function giveBack(player, snapshot) {
  const inventory = player.getInventory();
  const now = consumables(player);
  let returned = 0;
  for (const [id, amount] of now) {
    const extra = amount - (snapshot.get(id) ?? 0);
    if (extra > 0) inventory.delete(id, extra);
  }
  for (const [id, amount] of snapshot) {
    const missing = amount - (now.get(id) ?? 0);
    if (missing <= 0) continue;
    const room = Math.min(missing, inventory.getAddableAmount?.(new core.Item(id, missing)) ?? missing);
    if (room > 0) inventory.adds(id, room);
    if (missing > room) player.getBank(core.Bank.getTabForItem(player, id)).add(new core.Item(id, missing - room), true);
    if (id !== VIAL) returned += missing;
  }
  inventory.refreshItems?.();
  return returned;
}

/** The damage still on `boss` from earlier attempts (0 once `stickyMinutes` have passed). */
function sticky(player, boss) {
  const saved = player.getAttribute(STICKY_ATTRIBUTE);
  if (!saved || saved.boss !== boss || !(saved.until > Date.now())) return { damage: 0, hinted: false };
  return { damage: Math.max(0, Number(saved.damage) || 0), hinted: saved.hinted === true };
}

/** The best difficulty an attempt can still win: hints or auto-prayer used -> normal; carried damage -> hard. */
const difficultyOf = (attempt) => (attempt.hinted ? "normal" : attempt.carried > 0 ? "hard" : "master");

/** The difficulty the readied trial would be, as it starts now (hints and auto-prayer as they are). */
function readyDifficulty(player, boss) {
  const carried = sticky(player, boss);
  if (carried.hinted || helped(player)) return "normal";
  return carried.damage > 0 ? "hard" : "master";
}

/** The fight's line at the top, for the attempt's difficulty now. */
function showAttempt(player, attempt) {
  const difficulty = difficultyOf(attempt);
  attempt.shownAs = difficulty;
  PrayerHint.setStatus(player, `Boss trial (${DIFFICULTY_TITLES[difficulty]}): not timed for medals`);
}

/** Starts an attempt on this boss NPC; returns the attempt. */
function begin(player, npc, boss) {
  const carried = sticky(player, boss);
  const max = npc.getMaxHitpoints?.() ?? npc.getDefinition().getHitpoints();
  const damage = Math.min(carried.damage, max - 1);
  if (damage > 0) npc.setHitpoints(Math.max(1, max - damage));
  const attempt = {
    boss, npc, npcId: npc.getId(), entrance: player.getLocation().clone(), snapshot: consumables(player),
    carried: damage, dealt: 0, hints: hintsOn(player), hinted: carried.hinted || helped(player), lastHit: Date.now(),
  };
  trials.set(player, attempt);
  readied.delete(player);
  api.emitCustomEvent("autopilot:stop", { player, why: null });
  const carriedText = damage > 0 ? ` It starts ${damage.toLocaleString("en-US")} HP down.` : "";
  player.sendMessage(`<col=a35400>${boss} trial (${DIFFICULTY_TITLES[difficultyOf(attempt)]}): at 0 HP you wake at the entrance with everything.${carriedText} Its kill time doesn't count for medals.</col>`);
  showAttempt(player, attempt);
  return attempt;
}

/** The attempt `player` has going on this NPC, ended once it went quiet too long. */
function current(player, npc = null) {
  const attempt = trials.get(player);
  if (!attempt) return null;
  if (Date.now() - attempt.lastHit > DATA.idleMinutes * MINUTE) {
    end(player, attempt);
    return null;
  }
  if (npc && attempt.npc !== npc) return null;
  return attempt;
}

/** Ends an attempt without a win: its damage stays on the boss. */
function end(player, attempt) {
  trials.delete(player);
  PrayerHint.clearStatus(player);
  attempt.npc?.setHeadIcon?.(-1);
  const total = attempt.carried + attempt.dealt;
  if (total > 0) player.setAttribute(STICKY_ATTRIBUTE, { boss: attempt.boss, damage: total, until: Date.now() + DATA.stickyMinutes * MINUTE, hinted: attempt.hinted });
}

/**
 * "boss-trial:attack" { player, npc } -> claimed: attacking this NPC is a trial attempt (the
 * boss readied from the Boss log). The autopilot then leaves the fight to you.
 */
function attack(request) {
  const { player, npc } = request ?? {};
  if (!IdleWorld.active() || !isRealPlayer(player) || !npc) return;
  if (current(player, npc)) { request.claimed = true; return; }
  const boss = bossOf(player, npc);
  if (!boss || !hasTrial(boss)) return;
  if (readied.get(player) !== boss) return;
  const previous = trials.get(player);
  if (previous) end(player, previous);
  begin(player, npc, boss);
  request.claimed = true;
}

/** onNpcAttackOption: the same, with the autopilot off. Never handles the click: the fight is real. */
function attackOption(event) {
  attack({ player: event.player, npc: event.npc, claimed: false });
}

/** Damage you deal in an attempt. */
function dealt({ player, target, hit }) {
  const attempt = trials.get(player);
  if (!attempt || target !== attempt.npc) return;
  const damage = Number(hit?.getTotalDamage?.()) || 0;
  if (damage > 0) attempt.dealt += damage;
  attempt.lastHit = Date.now();
}

/** At 0 HP in an attempt: knocked out at the entrance, healed, with your food and potions back. */
function knockedOut(event) {
  const player = event.player;
  const attempt = trials.get(player);
  if (!attempt) return;
  event.preventDeath = true;
  end(player, attempt);
  readied.set(player, attempt.boss); // the trial goes on: its next attack is no real death either
  player.getCombat().reset();
  // The boss stops its fight too: the entrance is often within its reach.
  const bossCombat = attempt.npc?.getCombat?.();
  if (bossCombat && bossCombat.getTarget?.() === player) bossCombat.reset();
  const skills = player.getSkillManager();
  skills.setCurrentLevel(core.Skill.HITPOINTS, skills.getMaxLevel(core.Skill.HITPOINTS), true);
  skills.setCurrentLevel(core.Skill.PRAYER, skills.getMaxLevel(core.Skill.PRAYER), true);
  api.emitCustomEvent("combat:clear-burn", { target: player });
  const returned = giveBack(player, attempt.snapshot);
  player.moveTo(attempt.entrance);
  const total = attempt.carried + attempt.dealt;
  player.sendMessage(`<col=a35400>You're knocked out and wake at the entrance${returned > 0 ? ", with your food and potions back" : ""}.${total > 0 ? ` ${attempt.boss} stays ${total.toLocaleString("en-US")} HP down for ${DATA.stickyMinutes} minutes.` : ""}</col>`);
}

/** A trial boss killed in an attempt: the trial is won. */
function npcDied({ killer, npc }) {
  const attempt = isRealPlayer(killer) ? trials.get(killer) : null;
  if (!attempt || npc !== attempt.npc) return;
  trials.delete(killer);
  if (!attempt.killCounted) wonUncounted.set(killer, { boss: attempt.boss, until: Date.now() + UNCOUNTED_MS });
  PrayerHint.clearStatus(killer);
  npc.setHeadIcon?.(-1);
  killer.setAttribute(STICKY_ATTRIBUTE, undefined);
  const earned = ["normal"];
  if (!attempt.hinted) earned.push("hard");
  if (!attempt.hinted && attempt.carried === 0) earned.push("master");
  record(killer, attempt.boss, earned);
}

/** Saves the difficulties won, announces the new ones and tells "bosstrial:won". */
function record(player, boss, earned) {
  const all = wins(player);
  const before = { ...(all[boss] ?? {}) };
  const now = Date.now();
  all[boss] = { ...before };
  for (const difficulty of earned) all[boss][difficulty] ??= now;
  player.setAttribute(WINS_ATTRIBUTE, all);
  for (const difficulty of earned) {
    const first = !before[difficulty];
    api.emitCustomEvent("bosstrial:won", { player, boss, difficulty, first });
  }
  const best = earned[earned.length - 1];
  const fresh = earned.filter((difficulty) => !before[difficulty]);
  if (!before.normal) {
    const idles = isUnlocked(player, boss);
    player.sendMessage(`<col=2f8f2f>${boss} trial won!${idles ? "" : ` Now kill ${boss} for real once to idle it.`}</col>`);
    celebrate(player, `${boss} trial won`, idles ? "Well practised" : "Now kill it for real to idle it");
  }
  if (fresh.includes("hard") || fresh.includes("master")) {
    player.sendMessage(`<col=2f8f2f>${boss}: ${DIFFICULTY_NAMES[best]} won!</col>`);
    celebrate(player, `${boss}: ${DIFFICULTY_NAMES[best]} won`, best === "master" ? "No hints, one attempt" : "No hints");
  }
}

function celebrate(player, title, text) {
  require("../interface/celebrate").celebrate(api, player, { title, text, big: true });
}

const STYLE_OF = () => new Map([[core.CombatType.MELEE, "melee"], [core.CombatType.RANGED, "ranged"], [core.CombatType.MAGIC, "magic"]]);

/** Before each of the boss's attacks: the prayer that blocks it, over its head. */
function hint(player, npc, style) {
  const attempt = trials.get(player);
  if (!attempt || !attempt.hints || npc !== attempt.npc || HEAD_ICON[style] === undefined || !PrayerHint.helpsAgainst(npc)) return;
  npc.setHeadIcon(HEAD_ICON[style]);
  // Auto-prayer shows its own line ("Auto: Magic") as it switches.
  if (!AutoPrayer.isOn(player)) PrayerHint.show(player, style);
  attempt.lastHint = style;
}

function attackStarting({ attacker, target, combatType }) {
  if (!attacker?.isNpc?.() || !isRealPlayer(target)) return;
  // A boss whose trial is ready attacking first (an aggressive one, or again after a knock-out)
  // starts the attempt as well, so its hits don't kill you for real.
  if (!current(target, attacker)) attack({ player: target, npc: attacker, claimed: false });
  const attempt = trials.get(target);
  if (attempt && attempt.npc === attacker && AutoPrayer.isOn(target)) attempt.hinted = true;
  if (attempt && attempt.npc === attacker && attempt.shownAs !== difficultyOf(attempt)) showAttempt(target, attempt);
  if (!PrayerHint.tellsStyle(attacker)) hint(target, attacker, STYLE_OF().get(combatType));
}

function questLock(player, boss) {
  const request = { player, boss, lock: null };
  api.emitCustomEvent("boss-quest:lock", request);
  return request;
}

/** "boss-trial:start" { player, boss, quiet }: ready a trial on a boss whose quest is done. */
function ready({ player, boss, quiet = false }) {
  if (!player || !boss) return;
  const { lock } = questLock(player, boss);
  if (lock) {
    player.sendMessage(`<col=a35400>${boss} needs ${lock.quest}.</col> Buy it at the Quest Broker in the hub.`);
    return;
  }
  if (!hasTrial(boss)) {
    player.sendMessage(DATA.unlockText?.[boss] ? `${boss} has no trial: to unlock it, ${unlockWords(boss)}.` : `${boss} has no trial yet: it unlocks at ${unlockWords(boss)}.`);
    return;
  }
  readied.set(player, boss);
  if (!quiet) player.sendMessage(`<col=a35400>${boss} trial ready: your next fight with it is a trial (not timed for medals). Attack hints are ${hintsOn(player) ? "on" : "off (Hard trial)"}. Cancel it in the Boss log.</col>`);
}

/** "boss-trial:cancel" { player, quiet } -> cancelled: the boss whose readied trial was dropped, or null. */
function cancel(request) {
  const player = request?.player;
  if (!player) return;
  const boss = readied.get(player) ?? null;
  request.cancelled = boss;
  if (!boss) return;
  readied.delete(player);
  if (!request.quiet) player.sendMessage(`<col=a35400>${boss} trial cancelled: your next fight with it is a normal kill, timed for medals.</col>`);
}

/** "boss-trial:in-attempt" { player, npc } -> trial: the player is in a trial attempt (on that NPC, when given). */
function inAttempt(request) {
  const attempt = request?.player ? trials.get(request.player) : null;
  if (attempt && (!request.npc || attempt.npc === request.npc)) request.trial = true;
}

/**
 * "boss-trial:kill-is-trial" { player, boss } -> trial: the Boss log kill just counted for `boss` is
 * a trial's winning kill (boss gear locks don't count it). Answered once per kill: the attempt is
 * still running when the boss's death counts first, else its win is remembered for a moment.
 */
function killIsTrial(request) {
  const { player, boss } = request ?? {};
  if (!player || !boss) return;
  const attempt = trials.get(player);
  if (attempt && attempt.boss === boss && !attempt.killCounted) {
    attempt.killCounted = true;
    request.trial = true;
    return;
  }
  const won = wonUncounted.get(player);
  if (won && won.boss === boss && won.until > Date.now()) {
    wonUncounted.delete(player);
    request.trial = true;
  }
}

/** "boss-trial:toggle-hints" { player } -> on. */
function toggleHints(request) {
  const player = request?.player;
  if (!player) return;
  player.setAttribute(HINTS_ATTRIBUTE, hintsOn(player) ? true : undefined);
  request.on = hintsOn(player);
  if (!request.quiet) player.sendMessage(request.on ? "Attack hints on." : "Attack hints off: a win now counts as the Hard trial.");
}

/** "boss-trial:status" { player, boss } -> unlocked, hasTrial, wins, sticky, hints. */
function status(request) {
  const { player, boss } = request ?? {};
  if (!player || !boss) return;
  Object.assign(request, {
    unlocked: isUnlocked(player, boss), hasTrial: hasTrial(boss), wins: winsOf(player, boss),
    sticky: sticky(player, boss).damage, hints: hintsOn(player), unlockKills: DATA.unlockKills, unlockText: DATA.unlockText?.[boss] ?? null,
    readied: readied.get(player) === boss, readyDifficulty: readied.get(player) === boss ? DIFFICULTY_TITLES[readyDifficulty(player, boss)] : null,
  });
}

/** "bosstrial:wins" { player, wins } -> wins[boss] = the best difficulty won ("normal", "hard", "master"). */
function winsQuery(request) {
  if (!request?.player) return;
  request.wins ??= {};
  for (const [boss, won] of Object.entries(wins(request.player))) {
    const best = [...DIFFICULTIES].reverse().find((difficulty) => won?.[difficulty]);
    if (best) request.wins[boss] = best;
  }
}

/** "boss-trial:can-idle" { player, boss } -> allowed, reason. */
function canIdle(request) {
  const { player, boss } = request ?? {};
  if (!player || !boss || isEchoName(boss) || isUnlocked(player, boss)) return; // an Echo's own rule: plugins/echogate
  if (Number(request.since) < TRIAL_UNLOCKED_UNTIL && wins(player)[boss]) return;
  request.allowed = false;
  request.reason = hasTrial(boss)
    ? `You haven't unlocked idling ${boss} yet: kill it yourself once first (a trial is only practice).`
    : DATA.unlockText?.[boss] ? `You haven't unlocked idling ${boss} yet: ${unlockWords(boss)}.` : `You haven't unlocked idling ${boss} yet: it unlocks at ${unlockWords(boss)}.`;
}

function attach(pluginApi) {
  api = pluginApi;
  core = pluginApi.core;
  PrayerHint.attach(pluginApi);
  pluginApi.persistAttribute(WINS_ATTRIBUTE, {});
  pluginApi.persistAttribute(UNLOCKED_ATTRIBUTE, []);
  pluginApi.persistAttribute(MIGRATED_ATTRIBUTE, false);
  pluginApi.persistAttribute(HINTS_ATTRIBUTE, false);
  pluginApi.persistAttribute(STICKY_ATTRIBUTE);
  pluginApi.onPlayerLogin(({ player }) => isRealPlayer(player) && migrate(player));
  pluginApi.onPlayerLogout(({ player }) => { const attempt = trials.get(player); if (attempt) end(player, attempt); });
  pluginApi.onCustomEvent("boss-trial:attack", attack);
  pluginApi.onNpcAttackOption(attackOption);
  pluginApi.onPlayerDealtDamage(dealt);
  pluginApi.onPlayerBeforeDeath(knockedOut);
  pluginApi.onNpcDeath(npcDied);
  pluginApi.onCombatHitPrepare(attackStarting);
  pluginApi.onCustomEvent("boss-trial:attack-style", ({ player, npc, style }) => player && hint(player, npc, style));
  pluginApi.onCustomEvent("boss-trial:start", ready);
  pluginApi.onCustomEvent("boss-trial:cancel", cancel);
  pluginApi.onCustomEvent("boss-trial:in-attempt", inAttempt);
  pluginApi.onCustomEvent("boss-trial:kill-is-trial", killIsTrial);
  pluginApi.onCustomEvent("boss-trial:toggle-hints", toggleHints);
  pluginApi.onCustomEvent("boss-trial:status", status);
  pluginApi.onCustomEvent("boss-trial:can-idle", canIdle);
  pluginApi.onCustomEvent("bosstrial:wins", winsQuery);
}

module.exports = {
  attach, isUnlocked, winsOf, migrate, DIFFICULTIES, WINS_ATTRIBUTE, UNLOCKED_ATTRIBUTE, STICKY_ATTRIBUTE,
  _test: { trials, readied, begin, attack, dealt, knockedOut, npcDied, giveBack, consumables, hint, record, attackStarting, ready, cancel, inAttempt, difficultyOf, killIsTrial, wonUncounted },
};
