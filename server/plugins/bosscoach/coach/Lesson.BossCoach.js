"use strict";

/**
 * "Learn this boss" (Idle World, custom): a practice fight in a few short steps, one attack at a
 * time. Each step is one line at the top of the game view (PrayerHint's status line) with its tiles
 * lit, and the next one comes once you've done it right; a step that doesn't come up moves on by
 * itself after a while (later while the boss is still losing health). Nothing can be lost: a boss with a trial is fought as one, and at 0 HP
 * outside it (a raid, the Moons, a general's guards once he's dead) you wake at the hub with your
 * food and potions back, until you leave the boss. The boss stays the real one, so it can die
 * before the last step; the lesson goes on with its next. A boss with several parts (a raid's rooms,
 * the Moons) is learned one part at a time: the parts you finished stay finished, run after run.
 *
 * "boss-coach:start" { player, boss } -> started, "boss-coach:stop" { player },
 * "boss-coach:status" { player, boss } -> has, steps, on, learned, parts, partsDone.
 */
const Data = require("./Data.BossCoach");
const Markers = require("./Markers.BossCoach");
const PrayerHint = require("../../idleworld/PrayerHint.IdleWorld");
const Trial = require("../../idleworld/Trial.IdleWorld");

const LEARNED_ATTRIBUTE = "boss-coach:learned"; // [boss]
const PARTS_ATTRIBUTE = "boss-coach:parts"; // { boss: [names of the parts finished so far] }
/** A step nothing happened in for this long moves on (ticks at the boss, 3 minutes). */
const PATIENCE = 300;
/** While the boss keeps losing health the step may still be on its way (a later phase): it waits this long at most. */
const PATIENCE_MAX = 900;
/** That's progress: every twentieth of its health. */
const HEALTH_PARTS = 20;
/** Away from the boss this long (ticks), the lesson ends. */
const AWAY = 1000;
const AWAY_LINE = 8;
/** An attack can be told twice, as it starts and as it lands (Jad's): no boss attacks sooner than this (ticks). */
const SAME_ATTACK = 4;
const DONE_TICKS = 3; // the green "Good!" before the next step

let api;
let core;
const lessons = new WeakMap(); // player -> lesson
const finished = new WeakMap(); // player -> { boss, food, away }: learned, and still safe until they leave the boss

const lessonOf = (player) => lessons.get(player) ?? null;
const isReal = (player) => player?.isPlayer?.() === true && player.isPlayerBot?.() !== true;
const learnedOf = (player) => (Array.isArray(player.getAttribute(LEARNED_ATTRIBUTE)) ? player.getAttribute(LEARNED_ATTRIBUTE) : []);
const partsDoneOf = (player, boss) => {
  const all = player.getAttribute(PARTS_ATTRIBUTE);
  return Array.isArray(all?.[boss]) ? all[boss] : [];
};
function keepParts(player, boss, names) {
  const { [boss]: _, ...others } = player.getAttribute(PARTS_ATTRIBUTE) ?? {};
  player.setAttribute(PARTS_ATTRIBUTE, names.length > 0 ? { ...others, [boss]: names } : others);
}
const shortName = (boss) => String(boss).replace(/^(.*), The$/, "$1");

const partOf = (lesson) => (lesson.at === null ? null : Data.BOSSES.get(lesson.boss).parts[lesson.at]);
const stepOf = (lesson) => { const part = partOf(lesson); return part ? part.steps[lesson.done[lesson.at]] ?? null : null; };

/** A lesson is fought as a trial to its end: when the boss dies before the last step, its next fight is one too. */
function keepTrial(player, lesson) {
  const attempt = { player, trial: false };
  api.emitCustomEvent("boss-trial:in-attempt", attempt);
  if (!attempt.trial) api.emitCustomEvent("boss-trial:start", { player, boss: lesson.boss, quiet: true });
}

/** Shadow spells on the Ancient Magicks, weakest first: any of them will do. */
const SHADOW_SPELLS = ["SHADOW_RUSH", "SHADOW_BURST", "SHADOW_BLITZ", "SHADOW_BARRAGE"];
/** Whether the spell could be cast now: its book, level and runes. Asked quietly, unlike Spell.canCast. */
function castable(player, name) {
  const spell = core.CombatSpells[name].getSpell();
  if (player.getSpellbook() !== spell.getSpellbook()) return false;
  if (player.getSkillManager().getCurrentLevel(core.Skill.MAGIC) < spell.levelRequired()) return false;
  const short = spell.constructor.inventoryShortfall(player, spell.itemsToConsume(player));
  return short.length === 0 || core.PluginManager.checkSpellRuneSource(player, short);
}
/** What a step can need (`needs`): a check, and what's said when it's passed over for lack of it. */
const NEEDS = {
  "shadow spell": {
    met: (player) => SHADOW_SPELLS.some((name) => castable(player, name)),
    without: "You have no Shadow spell ready (Ancient Magicks and its runes), so the steps for the stun are passed over. Without a stun that part of the fight never comes.",
  },
};

/** Passes over the steps the player can't do with what they have on them. */
function passOver(player, lesson) {
  let told = null;
  for (let step = stepOf(lesson); step?.needs && !NEEDS[step.needs].met(player); step = stepOf(lesson)) {
    if (told !== step.needs) player.sendMessage(NEEDS[step.needs].without);
    told = step.needs;
    lesson.done[lesson.at] += 1;
  }
}

/** Starts the lesson; the Boss log then teleports there. */
function start(request) {
  const { player, boss } = request ?? {};
  const entry = Data.BOSSES.get(boss);
  if (!isReal(player) || !entry || Data.stepsOf(boss) === 0) return;
  const status = { player, boss, hasTrial: false };
  api.emitCustomEvent("boss-trial:status", status);
  const known = entry.parts.length > 1 ? partsDoneOf(player, boss) : [];
  const lesson = { boss, trial: status.hasTrial === true, at: null, done: entry.parts.map((part) => (known.includes(part.name) ? part.steps.length : 0)), count: 0, held: 0, quiet: 0, shown: 0, low: null, away: 0, cheer: 0, clock: 0, prayedAt: -SAME_ATTACK, tiles: [], line: null, food: Trial._test.consumables(player) };
  lessons.set(player, lesson);
  finished.delete(player);
  if (lesson.trial) keepTrial(player, lesson);
  api.emitCustomEvent("autopilot:stop", { player, why: null });
  const total = Data.stepsOf(boss);
  const size = entry.parts.length > 1
    ? `${entry.parts.length} parts, one at a time${known.length > 0 ? ` (${known.length} learned)` : ". A part you've learned stays learned"}`
    : `${total} short step${total === 1 ? "" : "s"}`;
  player.sendMessage(`<col=a35400>${boss} lesson: ${size}.</col> You can't lose anything. Green: stand here. Blue: go here next. Red: stay off.`);
  if (entry.bring) player.sendMessage(entry.bring);
  request.started = true;
}

/** Ends it: `learned` when every step is done. */
function stop(player, { learned = false, quiet = false } = {}) {
  const lesson = lessons.get(player);
  if (!lesson) return;
  lessons.delete(player);
  if (PrayerHint.statusOf(player) === lesson.line) PrayerHint.clearStatus(player);
  Markers.refresh(player);
  if (!learned) {
    if (lesson.trial) api.emitCustomEvent("boss-trial:cancel", { player, quiet: true });
    if (!quiet) player.sendMessage(`<col=a35400>${lesson.boss} lesson stopped.</col>`);
    return;
  }
  finished.set(player, { boss: lesson.boss, food: lesson.food, away: 0 });
  const known = learnedOf(player);
  const first = !known.includes(lesson.boss);
  keepParts(player, lesson.boss, []);
  if (first) player.setAttribute(LEARNED_ATTRIBUTE, [...known, lesson.boss]);
  player.sendMessage(`<col=2f8f2f>${lesson.boss} lesson done!</col> ${lesson.trial ? "Finish this fight for practice, then kill it for real to idle it." : "You're still safe until you leave. After that, beat it for real."}`);
  require("../../interface/celebrate").celebrate(api, player, { title: `${shortName(lesson.boss)} lesson done`, text: "You know this fight now", big: true });
}

function write(player, lesson, text) {
  PrayerHint.setStatus(player, text);
  lesson.line = PrayerHint.statusOf(player);
}

/** Shows the step: "2/4 Move off the red tiles", its tiles, and its sentence in the chat once. */
function showStep(player, lesson) {
  const part = partOf(lesson);
  const step = stepOf(lesson);
  if (!part || !step) return;
  lesson.tiles = Array.isArray(step.stand) ? step.stand : [];
  const at = `${lesson.done[lesson.at] + 1}/${part.steps.length}`;
  write(player, lesson, `${at} ${step.text}`);
  if (lesson.told !== step) {
    lesson.told = step;
    player.sendMessage(`<col=1f5fbf>${part.name ? `${part.name} ` : ""}${at}: ${step.text}.</col>${step.more ? ` ${step.more}` : ""}`);
  }
  Markers.refresh(player);
}

/** The step's goal happened once (`amount` times). */
function progress(player, amount = 1) {
  const lesson = lessons.get(player);
  const step = lesson ? stepOf(lesson) : null;
  if (!step || lesson.cheer > 0) return;
  lesson.count += amount;
  lesson.quiet = 0;
  const times = step.times ?? 1;
  if (lesson.count < times) {
    write(player, lesson, `${lesson.done[lesson.at] + 1}/${partOf(lesson).steps.length} ${step.text} (${lesson.count}/${times})`);
    return;
  }
  lesson.cheer = DONE_TICKS;
  lesson.tiles = [];
  write(player, lesson, "<col=3ddc5a>Good!</col>");
  Markers.refresh(player);
}

/** The next step of this part, or the end of the lesson when every part is done. */
function advance(player, lesson) {
  lesson.done[lesson.at] += 1;
  Object.assign(lesson, { count: 0, held: 0, quiet: 0, shown: 0, cheer: 0, tiles: [] });
  passOver(player, lesson);
  const parts = Data.BOSSES.get(lesson.boss).parts;
  const done = parts.filter((part, index) => lesson.done[index] >= part.steps.length).map((part) => part.name);
  if (done.length === parts.length) return stop(player, { learned: true });
  if (stepOf(lesson)) return showStep(player, lesson);
  keepParts(player, lesson.boss, done);
  write(player, lesson, `<col=3ddc5a>${partOf(lesson).name} learned! (${done.length}/${parts.length})</col>`);
  return undefined;
}

// ---------------------------------------------------------------- where you stand

/** The real-world tile an instance's tile was copied from (the tile itself elsewhere). */
function sourceTile(player) {
  const at = player.getLocation();
  const area = player.getPrivateArea?.() ?? null;
  const plain = [at.getX(), at.getY(), at.getZ()];
  if (typeof area?.getChunk !== "function" || typeof area.getBaseX !== "function") return plain;
  const dx = at.getX() - area.getBaseX();
  const dy = at.getY() - area.getBaseY();
  const chunk = area.getChunk(at.getZ(), dx >> 3, dy >> 3);
  if (!chunk) return plain;
  const [x, y] = [dx & 7, dy & 7];
  const turned = [[x, y], [7 - y, x], [7 - x, 7 - y], [y, 7 - x]][chunk.rotation & 3];
  return [chunk.sourceChunkX * 8 + turned[0], chunk.sourceChunkY * 8 + turned[1], chunk.sourcePlane];
}

function onTiles(player, tiles) {
  const here = String(sourceTile(player));
  return tiles.some((tile) => String(tile) === here);
}

/** Tiles between the player and the NPC's nearest edge (1 = right beside it). */
function gap(player, npc) {
  const [x, y] = [player.getLocation().getX(), player.getLocation().getY()];
  const at = npc.getLocation();
  const size = Math.max(1, npc.getSize?.() ?? 1);
  const off = (value, from) => (value < from ? from - value : value > from + size - 1 ? value - (from + size - 1) : 0);
  return Math.max(off(x, at.getX()), off(y, at.getY()));
}

/** A goal about where you stand, met this tick (null: the step has another kind of goal). */
function placed(player, step, here) {
  if (step.stand !== undefined) return onTiles(player, step.stand === "fixed" ? here.part.fixed?.stand ?? [] : step.stand);
  if (step.far !== undefined) return gap(player, here.npc) >= step.far;
  if (step.near !== undefined) return gap(player, here.npc) <= step.near;
  return null;
}

/** The boss's health left, in twentieths. */
function healthPart(npc) {
  const full = Math.max(1, npc.getMaxHitpoints?.() ?? npc.getDefinition?.()?.getHitpoints?.() ?? 1);
  return Math.ceil((Math.max(0, npc.getHitpoints()) / full) * HEALTH_PARTS);
}

/** After a finished lesson you're safe until you've left the boss for a moment. */
function leaving(player) {
  const after = finished.get(player);
  if (!after) return;
  after.away = Markers.hereOf(player)?.boss === after.boss ? 0 : after.away + 1;
  if (after.away > AWAY_LINE) finished.delete(player);
}

function playerTick({ player }) {
  const lesson = lessons.get(player);
  if (!lesson) { leaving(player); return; }
  lesson.clock++;
  const here = Markers.hereOf(player);
  if (!here || here.boss !== lesson.boss) {
    // Taken off to a place of its own by the attack you're learning (Sotetseg's maze): still that step.
    const now = stepOf(lesson);
    if (now && Markers.showing(player, now.reach ?? now.dodge)) { lesson.away = 0; return; }
    if (++lesson.away > AWAY) { stop(player); return; }
    // The way in is yours to walk (through bars, down a rope): the line says what to do there.
    if (lesson.away % AWAY_LINE === 0) {
      const text = Data.startOf(lesson.boss, Boolean(player.getPrivateArea?.())) ?? `Lesson starts at ${shortName(lesson.boss)}`;
      if (PrayerHint.statusOf(player) !== text) write(player, lesson, text);
    }
    return;
  }
  if (lesson.away >= AWAY_LINE && lesson.at === here.index && stepOf(lesson)) showStep(player, lesson);
  lesson.away = 0;
  if (lesson.trial) keepTrial(player, lesson);
  if (lesson.at !== here.index) {
    Object.assign(lesson, { at: here.index, count: 0, held: 0, quiet: 0, shown: 0, cheer: 0, tiles: [], told: null });
    if (stepOf(lesson)) showStep(player, lesson);
  }
  const step = stepOf(lesson);
  if (!step) return;
  if (lesson.cheer > 0) {
    if (--lesson.cheer === 0) advance(player, lesson);
    return;
  }
  // Another line (the trial's own) took the place: the step's comes back.
  if (PrayerHint.statusOf(player) !== lesson.line) showStep(player, lesson);
  const met = placed(player, step, here);
  if (met !== null) {
    lesson.held = met ? lesson.held + 1 : 0;
    if (lesson.held >= (step.ticks ?? 3)) { lesson.held = 0; progress(player); }
  }
  lesson.shown += 1;
  const left = healthPart(here.npc);
  if (lesson.low === null || lesson.low.npc !== here.npc) lesson.low = { npc: here.npc, left };
  else if (left < lesson.low.left) {
    lesson.low.left = left;
    if (lesson.shown < PATIENCE_MAX) lesson.quiet = 0;
  }
  if (++lesson.quiet > PATIENCE) {
    player.sendMessage("On to the next step: you can practise that one another time.");
    advance(player, lesson);
  }
}

// ---------------------------------------------------------------- goals that happen

const STYLES = () => new Map([[core.CombatType.MELEE, "melee"], [core.CombatType.RANGED, "ranged"], [core.CombatType.MAGIC, "magic"]]);
function praying(player, style) {
  const P = core.PrayerHandler;
  const prayer = { melee: P.PROTECT_FROM_MELEE, ranged: P.PROTECT_FROM_MISSILES, magic: P.PROTECT_FROM_MAGIC }[style];
  return prayer !== undefined && P.isActivated(player, prayer);
}

/** The boss attacks with `style`: a tick later, was the prayer right? */
function attacked(player, style) {
  const lesson = lessons.get(player);
  const step = lesson ? stepOf(lesson) : null;
  if (!step || step.pray !== style) return;
  const task = new core.Task(1, `boss-coach-pray-${player.getIndex()}`, false);
  task.execute = () => {
    task.stop();
    if (lessons.get(player) !== lesson || stepOf(lesson) !== step || !praying(player, style)) return;
    if (lesson.clock - lesson.prayedAt < SAME_ATTACK) return;
    lesson.prayedAt = lesson.clock;
    progress(player);
  };
  api.getTaskManager().submit(task);
}

function hitPrepare({ attacker, target, combatType }) {
  if (!attacker?.isNpc?.() || !lessons.has(target)) return;
  const here = Markers.hereOf(target);
  if (here?.part?.npcs.includes(attacker.getId())) attacked(target, STYLES().get(combatType));
}

function dealt({ player, target, hit }) {
  const lesson = lessons.get(player);
  const step = lesson ? stepOf(lesson) : null;
  if (!step?.hit || !partOf(lesson).npcs.includes(target?.getId?.()) || !((Number(hit?.getTotalDamage?.()) || 0) > 0)) return;
  const style = STYLES().get(hit.getCombatType?.() ?? hit.getCombatMethod?.()?.type?.());
  if (step.hit === "any" || step.hit === style) progress(player);
}

function npcDied({ killer, npc }) {
  const lesson = isReal(killer) ? lessons.get(killer) : null;
  const step = lesson ? stepOf(lesson) : null;
  if (step?.kill?.includes(npc.getId())) progress(killer);
}

/** At 0 HP outside a trial attempt (that has its own way back): at the hub, healed, nothing lost; the lesson goes on. */
function saved(event) {
  const player = event.player;
  const lesson = lessons.get(player) ?? finished.get(player);
  if (!lesson || event.preventDeath) return;
  const attempt = { player, trial: false };
  api.emitCustomEvent("boss-trial:in-attempt", attempt);
  if (attempt.trial) return;
  event.preventDeath = true;
  finished.delete(player);
  player.getCombat().reset();
  const skills = player.getSkillManager();
  for (const skill of [core.Skill.HITPOINTS, core.Skill.PRAYER]) skills.setCurrentLevel(skill, skills.getMaxLevel(skill), true);
  api.emitCustomEvent("combat:clear-burn", { target: player });
  Trial._test.giveBack(player, lesson.food);
  api.emitCustomEvent("boss-coach:knocked-out", { player }); // a raid takes you off its party
  const home = { location: null };
  api.emitCustomEvent("home:destination", home);
  player.moveTo((home.location ?? core.GameConstants.DEFAULT_LOCATION).clone());
  player.sendMessage(`<col=a35400>You're knocked out and wake at the hub with everything.</col>${lessons.has(player) ? ` Teleport back to go on with the ${lesson.boss} lesson.` : ""}`);
}

function status(request) {
  const { player, boss } = request ?? {};
  if (!player) return;
  const lesson = lessons.get(player);
  const parts = Data.BOSSES.get(boss)?.parts ?? [];
  Object.assign(request, {
    parts: parts.length, partsDone: partsDoneOf(player, boss).length,
    has: Data.stepsOf(boss) > 0, steps: Data.stepsOf(boss), on: lesson?.boss === boss, learned: learnedOf(player).includes(boss),
  });
}

function attach(pluginApi) {
  api = pluginApi;
  core = pluginApi.core;
  pluginApi.persistAttribute(LEARNED_ATTRIBUTE, []);
  pluginApi.persistAttribute(PARTS_ATTRIBUTE, {});
  pluginApi.onCustomEvent("boss-coach:start", start);
  pluginApi.onCustomEvent("boss-coach:stop", ({ player }) => player && stop(player));
  pluginApi.onCustomEvent("boss-coach:status", status);
  pluginApi.onCustomEvent("boss-coach:in-lesson", (request) => { if (request?.player && lessons.has(request.player)) request.on = true; });
  // A fight in a lesson is yours: the autopilot leaves it alone.
  pluginApi.onCustomEvent("boss-trial:attack", (request) => { if (lessons.get(request?.player)?.boss && Markers.hereOf(request.player)?.part?.npcs.includes(request.npc?.getId?.())) request.claimed = true; });
  pluginApi.onCombatHitPrepare(hitPrepare);
  pluginApi.onCustomEvent("boss-trial:attack-style", ({ player, style }) => player && attacked(player, style));
  pluginApi.onPlayerDealtDamage(dealt);
  pluginApi.onNpcDeath(npcDied);
  pluginApi.onPlayerBeforeDeath(saved);
  pluginApi.onPlayerProcess(playerTick);
  pluginApi.onPlayerLogout(({ player }) => { lessons.delete(player); finished.delete(player); });
  const events = new Set();
  for (const { parts } of Data.BOSSES.values()) for (const part of parts) for (const step of part.steps) if (step.event) events.add(step.event);
  for (const name of events) pluginApi.onCustomEvent(name, ({ player } = {}) => { if (player && lessons.has(player) && stepOf(lessons.get(player))?.event === name) progress(player); });
  Markers.onLanded((player, marker, hit) => {
    const lesson = lessons.get(player);
    if (!hit && lesson && stepOf(lesson)?.dodge === marker.key) progress(player);
  });
  Markers.onReached((player, marker) => {
    const lesson = lessons.get(player);
    if (lesson && stepOf(lesson)?.reach === marker.key) progress(player);
  });
}

module.exports = { attach, NEEDS, lessonOf, learnedOf, sourceTile, gap, LEARNED_ATTRIBUTE, PARTS_ATTRIBUTE, _test: { lessons, finished, start, stop, playerTick, progress, attacked, dealt, npcDied, saved, stepOf, PATIENCE, PATIENCE_MAX } };
