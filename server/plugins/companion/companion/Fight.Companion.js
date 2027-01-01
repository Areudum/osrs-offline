/**
 * How the companion fights: the maths of a fight with it, away and shown (BossAway's "idle-boss:companion"
 * team), and the same numbers dealt out hit by hit when the player is online.
 *
 * - It deals its Gear power's share (Power.Companion.js) of what the set it wears would deal, added to
 *   the player's own damage. Its level has no part in that. Your mastery damage and the variant picked count for both.
 * - It wears the set that ends the fight soonest: one for a whole set of bosses (Barrows, a raid), and
 *   from `bestSet` the best one for each of them.
 * - Its signature moves are worked out too and the fastest kill is used: Sunder lowers the boss's
 *   Defence for both, Hex adds to every hit, Pierce takes a part of the hitpoints left, at the start and
 *   every so often. The move of the set worn; from `allMoves` any of them, from `twoMoves` two at once.
 * - Beside the player it uses ammo, runes and charges for the damage it deals, from the bank after
 *   what the player's run needs; nothing else. Out of them, it stops fighting.
 * - Slayer tasks go the same way at `slayer.share` of its power, without moves.
 */
const State = require("./State.Companion");
const EchoAccess = require("../../modes/echobosses/Access.EchoBosses");
const Gear = require("./Gear.Companion");
const AwaySupplies = require("../../idleworld/AwaySupplies.IdleWorld");
const BossAway = require("../../idleworld/BossAway.IdleWorld");
const Medals = require("../../idleworld/Medals.IdleWorld");
const RaidRuns = require("../../idleworld/RaidRuns.IdleWorld");
const SlayerAway = () => require("../../idleworld/SlayerAway.IdleWorld");
const Solo = () => require("./Solo.Companion");

const { DATA } = State;
const TICK_SECONDS = 0.6;
const TICKS_PER_HOUR = 6000;
const DEFENCE = 2; // a monster's stats: attack, strength, defence...
/** It attacks what you hurt within this many ticks: not a boss that can't be hurt just now. */
const HURT_TICKS = 17;
const FIGHT_MS = 5 * 60_000;

let api;
let core;
const bind = (pluginApi) => { api = pluginApi; core = pluginApi.core; };

// ---------------------------------------------------------------- the maths

/** A signature move at a level: { kind, name, ... }. */
function moveOf(level, style) {
  const move = DATA.moves[style];
  const at = State.can(level, "strongMoves") ? 1 : 0;
  if (move.kind === "sunder") return { kind: "sunder", name: move.name, defence: move.defence[at] };
  if (move.kind === "hex") return { kind: "hex", name: move.name, hits: move.hits[at] };
  return { kind: "pierce", name: move.name, share: move.share, max: move.max, everyTicks: Math.round(move.seconds[at] / TICK_SECONDS) };
}
/** The moves it could make together in a set of this style: [[], [move], [move, move]]. */
function movesFor(level, style) {
  if (!State.can(level, "move")) return [[]];
  const known = (State.can(level, "allMoves") ? State.STYLES : [style]).map((each) => moveOf(level, each));
  const pairs = State.can(level, "twoMoves") ? known.flatMap((one, index) => known.slice(index + 1).map((other) => [one, other])) : [];
  return [[], ...known.map((move) => [move]), ...pairs];
}
const moveIn = (moves, kind) => moves?.find((move) => move.kind === kind) ?? null;

/** The monster with less Defence, over whatever else is set on it (a raid's scaling). */
function sundered(override, part) {
  return {
    ...(override ?? {}),
    prepare(npc) {
      override?.prepare?.(npc);
      const stats = [...npc.getCurrentDefinition().getStats()];
      stats[DEFENCE] = Math.floor(stats[DEFENCE] * (1 - part));
      npc.setCombatOverride({ ...(npc.combatOverride ?? {}), stats });
    },
  };
}

const piercing = (move, hitpoints) => Math.min(move.max, Math.floor(hitpoints * move.share));

/** The ticks a boss lasts at `perTick` damage, with a Pierce or none: { ticks, pierced }. */
function lasting(hitpoints, perTick, move) {
  if (!move) return { ticks: Math.max(1, hitpoints / perTick), pierced: 0 };
  let left = hitpoints;
  let ticks = 0;
  let pierced = 0;
  for (;;) {
    const taken = piercing(move, left);
    left -= taken;
    pierced += taken;
    const stretch = perTick * move.everyTicks;
    // Too small to pierce any more: the rest is plain damage.
    if (left <= stretch || taken === 0) return { ticks: Math.max(1, ticks + left / perTick), pierced };
    left -= stretch;
    ticks += move.everyTicks;
  }
}

/**
 * One fight: `own(override)` is the player's (null: the companion alone). `scale`: the share of its
 * power it brings here; `styles`: the sets it may wear; `moves`: whether it makes any.
 * Returns { fight, ticks, ownShare, attackTicks, companion: { moves, parts, add } }, or null when it can't
 * help (alone: `fight` with no kills). `parts`: what it did, by set: [{ key: style, damage, use, ... }].
 */
function together(player, own, npcId, override, damage, companion, { scale = 1, styles = Gear.armedStyles(companion), moves = true, level = State.levelOf(companion) } = {}) {
  const sets = styles.map((style) => ({ style, share: Gear.powerOf(companion, style) * scale, plain: Gear.fightOf(player, companion, style, npcId, override) }));
  const able = sets.filter(({ plain, share }) => plain.killsPerHour > 0 && share > 0);
  const alone = own?.() ?? null;
  if (own && !(alone.killsPerHour > 0)) return null;
  if (!able.length) return own ? null : { fight: sets.find(({ plain }) => plain.cannot || plain.loadout?.cannot)?.plain ?? sets[0]?.plain ?? { killsPerHour: 0 } };
  const weak = new Map(); // a Sunder's strength -> the player's fight under it
  const weakened = (part) => {
    if (!weak.has(part)) weak.set(part, own(sundered(override, part)));
    return weak.get(part);
  };
  let best = null;
  for (const set of able) {
    for (const made of moves ? movesFor(level, set.style) : [[]]) {
      const sunder = moveIn(made, "sunder");
      const mine = !own ? null : sunder ? weakened(sunder.defence) : alone;
      const theirs = sunder ? Gear.fightOf(player, companion, set.style, npcId, sundered(override, sunder.defence), `sunder${sunder.defence}`) : set.plain;
      const hits = damage * (1 + (moveIn(made, "hex")?.hits ?? 0));
      const { hitpoints } = mine ?? theirs;
      const ownRate = mine ? (hitpoints / mine.fightTicks) * hits : 0;
      const rate = theirs.killsPerHour > 0 ? (hitpoints / theirs.fightTicks) * set.share * hits : 0;
      const { ticks, pierced } = lasting(hitpoints, ownRate + rate, moveIn(made, "pierce"));
      if (best && ticks >= best.ticks - 1e-9) continue;
      best = { ...set, moves: made, ticks, pierced, mine, theirs, rate, ownRate, hitpoints };
    }
  }
  const { style, share, ticks, pierced, mine, theirs, rate, ownRate, hitpoints } = best;
  const all = ownRate + rate;
  const { loadout, attackTicks } = theirs;
  const part = {
    key: style, style, name: companion.name, level, share, perTick: rate, attackTicks, loadout,
    // Its ammo, runes and charges go by the damage it deals, not by every swing at its side of the fight.
    use: AwaySupplies.forAttacks(loadout, (ticks / Math.max(1, attackTicks)) * share, new Map()),
    damage: (hitpoints - pierced) * (rate / all) + pierced,
  };
  return {
    fight: mine ?? theirs, ticks, ownShare: mine ? ((hitpoints - pierced) * (ownRate / all)) / hitpoints : 0,
    // Alone: BossAway's supplies count its attacks as they are paid for.
    attackTicks: mine ? mine.attackTicks : attackTicks / share,
    companion: tally(best.moves, [part]),
  };
}

/** What it did in a kill; `add` joins a set's monsters (this one fought `weight` times). */
function tally(moves, parts) {
  return {
    moves, parts,
    add(sum, weight) {
      const joined = sum?.parts ?? [];
      for (const part of parts) {
        let into = joined.find(({ key }) => key === part.key);
        if (!into) joined.push(into = { ...part, damage: 0, use: new Map() });
        into.damage += part.damage * weight;
        for (const [key, entry] of part.use) {
          const known = into.use.get(key);
          into.use.set(key, { ...entry, perKill: (known?.perKill ?? 0) + entry.perKill * weight });
        }
      }
      return tally(sum?.moves ?? moves, joined);
    },
  };
}

/**
 * The sets it may wear at a boss, for `together`: all of them where it fights one monster, or once it
 * changes sets mid-fight; else, for a set of monsters, the one that gets through all of them soonest.
 */
function setsFor(player, companion, boss, level = State.levelOf(companion)) {
  const styles = Gear.armedStyles(companion);
  const set = boss && styles.length > 1 && !State.can(level, "bestSet") ? BossAway.setOf(boss) : null;
  if (!set) return styles;
  const damages = set.members.map((member) => {
    const override = member.estimateFor?.(player) ?? null;
    return { weight: member.weight, rates: styles.map((style) => {
      const fight = Gear.fightOf(player, companion, style, member.npcId, override);
      return fight.killsPerHour > 0 ? (Gear.powerOf(companion, style) / fight.fightTicks) : 0;
    }) };
  });
  // The player keeps hitting where it can't: as fast as its best set would there.
  const time = (index) => damages.reduce((sum, { weight, rates }) => sum + weight / Math.max(1e-9, rates[index] + Math.max(...rates)), 0);
  return [styles[styles.map((_, index) => index).sort((a, b) => time(a) - time(b))[0]]];
}

const lootTicks = (level) => (State.can(level, "looter") ? DATA.loot.seconds / TICK_SECONDS : 0);

/** A BossAway team of the companion beside the player, or null. */
/** Brothers in Arms (plugins/relics). */
const tripPower = (player) => require("../../relics/relics/World.Relics").companionPower(player);
function teamBeside(player, companion, boss = null) {
  if (!companion || !Gear.armedStyles(companion).length) return null;
  const styles = setsFor(player, companion, boss);
  return {
    fight: (own, npcId, override, damage) => together(player, own, npcId, override, damage, companion, { styles, scale: tripPower(player) }),
    lootTicks: lootTicks(State.levelOf(companion)),
  };
}
/** The companion on its own: a trip. `scale` 1: at the full power of its gear. */
function teamAlone(player, companion, boss = null, level = State.levelOf(companion)) {
  const styles = setsFor(player, companion, boss, level);
  return {
    trip: true,
    fight: (_own, npcId, override, damage) => together(player, null, npcId, override, damage, companion, { styles, level, scale: (State.can(level, "master") ? DATA.solo.master : DATA.solo.share) * tripPower(player) }),
    lootTicks: lootTicks(level),
  };
}

/** Why it can't join when this boss is idled, whatever the switch says: "weapon", "first" (not beaten yet), or null. */
const cantIdle = (player, boss) => (BossAway.isInside(boss) ? "inside" : !ready(player) ? "weapon" : !State.isBeaten(player, boss) ? "first" : null);
/** Whether it comes along when the player idles this boss: able to, and switched on (the Boss log, ::companion). */
const joinsIdle = (player, boss) => !!boss && State.isReal(player) && State.hasOne(player) && State.stateOf(player).idles && !cantIdle(player, boss);

/** "idle-boss:companion" (BossAway's estimate): whether it fights this boss beside the player while idling. */
function answerTeam(request) {
  const { player, boss, without } = request;
  if (without?.size || !joinsIdle(player, boss)) return;
  request.team = teamBeside(player, State.companionOf(player), boss);
}

/**
 * "companion:idle-side" { player, boss, set } -> side: the Boss log's view of it, null without a companion:
 * { name, joins, why (cantIdle), team (it beside the player there, whatever the switch) }. `set`: turns the switch.
 */
function idleSide(request) {
  const { player, boss, set } = request;
  if (!State.isReal(player) || !State.hasOne(player)) return;
  if (typeof set === "boolean") State.stateOf(player).idles = set;
  const companion = State.companionOf(player);
  const why = cantIdle(player, boss);
  request.side = { name: companion.name, joins: joinsIdle(player, boss), why, team: why ? null : teamBeside(player, companion, boss) };
}

// ---------------------------------------------------------------- Slayer tasks

const slayerPart = (player, companion, npcId, own) => together(player, own, npcId, null, 1, companion, { scale: DATA.slayer.share, moves: false });

/** The Boss log's boss a monster is (or is one of), or null. */
const bossFor = (player, npcId) => BossAway.masteryOf(player, npcId)?.boss ?? BossAway.setOf(npcId)?.boss ?? null;

/** Whether it joins the player's Slayer tasks. */
function slayerPartner(player) {
  const companion = State.isReal(player) && State.hasOne(player) ? State.companionOf(player) : null;
  return companion && State.can(State.levelOf(companion), "slayer") && Gear.armedStyles(companion).length ? companion : null;
}

/**
 * "idle-world:slayer-partner" { player, npcId, fight } -> fight: a Slayer task's fight with the companion in it
 * (Idle.plugin.js): the monster dies sooner, the player's combat XP and the hits taken go by that, and all of the
 * Slayer XP is the player's. `fight.partner`: { companion, alone (the fight without), fightTicks }.
 */
function slayerFight(request) {
  const { player, npcId, fight } = request;
  if (!(fight?.killsPerHour > 0) || fight.partner || !State.isReal(player) || !State.hasOne(player)) return;
  // A task done at a boss is a boss fight: all of its power, from level 1, once it's beaten.
  const boss = bossFor(player, npcId);
  const companion = !boss ? slayerPartner(player) : State.isBeaten(player, boss) ? ready(player) : null;
  if (!companion) return;
  const own = (override) => (override ? SlayerAway().estimate(player, npcId, override) : fight);
  const joint = boss ? teamBeside(player, companion, boss).fight(own, npcId, null, 1) : slayerPart(player, companion, npcId, own);
  if (!joint?.companion) return;
  const ticksPerKill = joint.ticks + SlayerAway().overheadTicks(player);
  const killsPerHour = TICKS_PER_HOUR / ticksPerKill;
  const xpPerKill = Object.fromEntries(Object.entries(fight.xpPerKill).map(([skill, xp]) => [skill, skill === "Slayer" ? xp : xp * joint.ownShare]));
  request.fight = {
    ...fight, killsPerHour, xpPerKill, fightTicks: joint.ticks,
    damagePerHour: (fight.damagePerHour / fight.killsPerHour) * (joint.ticks / fight.fightTicks) * killsPerHour,
    partner: { companion: joint.companion, alone: fight, share: 1 - joint.ownShare, boss },
  };
}

/** Half the XP of bossing, for the time a kill takes. */
const slayerXp = (ticksPerKill) => (DATA.level.xpPerHour * DATA.level.slayerShare * ticksPerKill) / TICKS_PER_HOUR;

// ---------------------------------------------------------------- its ammo and runes

const bankHas = (player, entry) => (typeof entry.have === "function" ? Math.max(0, Number(entry.have(player)) || 0) : Gear.amountIn(player, Number(entry.id)));

/** The kills its ammo, runes and charges last, at most `kills`, after what's reserved for the player. */
function lasts(player, tallied, kills, reserved) {
  const { debt } = State.companionOf(player);
  let able = kills;
  for (const part of tallied.parts) {
    for (const [key, entry] of part.use) {
      const left = Math.max(0, bankHas(player, entry) - (reserved?.get(Number(entry.id)) ?? 0));
      able = Math.min(able, Math.max(0, Math.floor((left - (debt[key] ?? 0)) / entry.perKill + 1e-9)));
    }
  }
  return able;
}
/** "idle-boss:companion-covers": how many of the run's kills it can join. */
function covers(request) {
  const { player, fight, kills, reserved } = request;
  const able = lasts(player, fight.companion, kills, reserved);
  if (able >= Math.min(kills, request.covers)) return;
  request.covers = able;
  request.key = "companion";
}

/**
 * Takes what `kills` kills use of an entry: whole items, the fraction kept as `debt` for the next
 * time, so many small payments take what one big one does.
 */
function spend(player, companion, entry, kills, used) {
  const due = entry.perKill * kills + (companion.debt[entry.key] ?? 0);
  const whole = Math.ceil(due - 1e-9);
  const taken = whole <= 0 ? 0 : BossAway.fromBank(() => takeEntry(player, entry, whole, used));
  companion.debt[entry.key] = taken < whole ? 0 : due - whole;
  return whole <= 0 || taken >= whole;
}
function takeEntry(player, entry, amount, used) {
  if (typeof entry.take === "function") return AwaySupplies.take(player, entry, amount, used);
  let left = amount;
  for (const tab of Gear.tabs(player)) {
    const taken = Math.min(left, tab.getAmount(entry.id));
    if (!(taken > 0)) continue;
    tab.delete(entry.id, taken);
    left -= taken;
  }
  if (amount > left) used?.set(Number(entry.id), (used.get(Number(entry.id)) ?? 0) + amount - left);
  return amount - left;
}
/** Pays its supplies for `kills` kills. */
function spendAll(player, companion, tallied, kills, used) {
  for (const part of tallied.parts) for (const entry of part.use.values()) spend(player, companion, entry, kills, used);
  Gear.keepItems(companion);
}

const awayNews = new WeakMap(); // player -> { name, damage, from, to }: what it did beside the player's last away run
function awayPaid(player, companion, tallied, kills, xp) {
  const { from, to } = State.addXp(player, companion, xp, { quiet: true });
  const known = awayNews.get(player) ?? { damage: 0, from };
  const damage = tallied.parts.reduce((sum, part) => sum + part.damage, 0) * kills;
  awayNews.set(player, { name: companion.name, damage: known.damage + damage, from: known.from, to });
}
/** What it did beside the player's away run, once: { name, damage, from, to } or null. */
function takeAwayNews(player) {
  const news = awayNews.get(player) ?? null;
  awayNews.delete(player);
  return news;
}

/** "idle-boss:companion-paid": an away boss run's kills together: its supplies, XP and damage. */
function paid({ player, boss, fight, kills, used }) {
  const companion = State.companionOf(player);
  if (!companion) return;
  Solo().besideAway(player, companion);
  spendAll(player, companion, fight.companion, kills, used);
  awayPaid(player, companion, fight.companion, kills, State.xpPerKill(boss, fight.npcId) * kills);
}

/** "idle-world:slayer-partner-covers" { player, fight, kills } -> covers. */
function slayerCovers(request) {
  const { player, fight, kills } = request;
  const own = AwaySupplies.forAttacks(fight.loadout, fight.fightTicks / Math.max(1, fight.attackTicks), new Map());
  const reserved = new Map([...own.values()].filter(({ id }) => id > 0).map((entry) => [Number(entry.id), Math.ceil(entry.perKill * kills)]));
  request.covers = lasts(player, fight.partner.companion, kills, reserved);
}
const huntedAway = new WeakMap(); // player -> { npcId: kills made together on the away run being paid }
/** "idle-world:slayer-partner-paid" { player, npcId, fight, kills, used }. */
function slayerPaid({ player, npcId, fight, kills, used }) {
  const companion = State.companionOf(player);
  if (!companion || !(kills > 0)) return;
  Solo().besideAway(player, companion);
  spendAll(player, companion, fight.partner.companion, kills, used);
  awayPaid(player, companion, fight.partner.companion, kills, (fight.partner.boss ? State.xpPerKill(fight.partner.boss, npcId) : slayerXp(TICKS_PER_HOUR / fight.killsPerHour)) * kills);
  const known = huntedAway.get(player) ?? {};
  known[npcId] = (known[npcId] ?? 0) + kills;
  huntedAway.set(player, known);
}

/** A kill made online with it: supplies and XP. Out of something, it stays out until restocked (`due` says so). */
function killed(player, tallied, xp, kills = 1) {
  const companion = State.companionOf(player);
  if (!companion || !tallied) return;
  spendAll(player, companion, tallied, kills);
  State.addXp(player, companion, xp);
}
/** Whether the bank still has what it fires or casts. */
const supplied = (player, part) => [...part.use.values()].every((entry) => bankHas(player, entry) >= 1);

// ---------------------------------------------------------------- fights online

/** player -> Map(boss -> { helping, done, target, hitAt, at, plans }) */
const fightsOf = new WeakMap();
const decisions = (player) => {
  if (!fightsOf.has(player)) fightsOf.set(player, new Map());
  return fightsOf.get(player);
};
const newFight = (helping) => ({ helping, done: false, target: null, hitAt: -Infinity, at: Date.now(), plans: new Map() });

const running = (player) => {
  const run = State.ask("autopilot:running", { player, run: null }).run;
  return run?.kind === "boss" || !!run?.boss;
};
const inTrial = (player) => State.ask("boss-trial:in-attempt", { player, npc: null, trial: false }).trial === true;

/**
 * Why the player fights this boss alone, or null: "first" (never beaten), "medal" (a medal still to win
 * while "Fight alone" is on), "trial", "home" (idled, with the switch for that off). The autopilot's kills earn no medals: it always brings the companion.
 */
function aloneFor(player, boss) {
  if (inTrial(player)) return "trial";
  if (!State.isBeaten(player, boss)) return "first";
  if (running(player) && !State.stateOf(player).idles) return "home";
  if (!State.stateOf(player).alone || running(player) || !Medals.timesOf(boss)) return null;
  const order = Medals.MEDALS;
  return order.indexOf(Medals.medalOf(player, boss)) < order.indexOf(DATA.soloMedal) ? "medal" : null;
}

const ready = (player) => {
  const companion = State.isReal(player) && State.hasOne(player) ? State.companionOf(player) : null;
  return companion && Gear.armedStyles(companion).length ? companion : null;
};

/** Settles, for a whole fight, whether the companion joins, and says it. */
function decide(player, boss) {
  const companion = ready(player);
  const why = companion ? aloneFor(player, boss) : null;
  const helping = !!companion && !why;
  decisions(player).set(boss, newFight(helping));
  if (!companion) return false;
  Solo().fought(player);
  if (helping) State.say(player, `${companion.name} fights beside you. This kill can't earn a medal.`);
  else if (why === "medal") State.say(player, "You fight alone: this kill can earn a medal. (Change it in ::companion.)");
  else if (why === "first") State.say(player, `You fight alone: ${companion.name} joins once you've beaten it yourself.`);
  return helping;
}

/** "companion:helping" { player, boss, start } -> helping: `start` a new fight, settled now. */
function helping(request) {
  const { player, boss, start } = request;
  if (!State.isReal(player) || !State.hasOne(player)) return;
  // A raid run's bosses are one fight, settled at its first room.
  const run = start ? RaidRuns.runOf(player) : null;
  const known = decisions(player).get(run ? run.raid : boss);
  request.helping = start && !(run && known) ? decide(player, boss) : known?.helping === true;
}

/** The Boss log's name for what the player fights here: a raid run's raid, the boss, or a set's (Barrows). */
function bossOf(player, npc) {
  const run = RaidRuns.runOf(player);
  if (run) return run.finished ? null : run.raid;
  const name = npc?.getDefinition?.()?.getName?.();
  if (!name) return null;
  return State.ask("combat-achievements:monster-for-npc", { npcName: name, monster: null }).monster ?? BossAway.setOf(npc.getId())?.boss ?? null;
}

const active = new Map(); // player -> the fight it is in now
const TASK = "slayer task"; // the player's Slayer kills, among the fights
const partnered = new WeakSet(); // monsters of the task it hurt

/** "combat:hit-queued" { player, target, hit }: a boss or a monster of your task that you hurt is what it attacks. */
function hitQueued({ player, target, hit }) {
  if (EchoAccess.isEcho(target)) return; // an Echo is yours alone (plugins/echogate)
  if (target?.isNpc?.() !== true || !((hit?.getTotalDamage?.() ?? 0) > 0) || !State.isReal(player) || !State.hasOne(player)) return;
  Solo().hurt(player);
  const fights = decisions(player);
  const boss = bossOf(player, target);
  let fight = boss ? fights.get(boss) : null;
  if (!fight && onTask(player, target)) {
    Solo().fought(player);
    if (!slayerPartner(player) || inTrial(player)) return;
    if (!fights.has(TASK)) fights.set(TASK, newFight(true));
    fight = fights.get(TASK);
    partnered.add(target);
  }
  if (!fight?.helping || fight.done) return;
  Solo().fought(player);
  fight.at = Date.now();
  fight.hitAt = core.World.getProcessCycle();
  if (fight.target !== target) {
    fight.target = target;
    fight.plan = planFor(player, fight, target, boss);
  }
  active.set(player, fight);
}
/** A monster of the player's Slayer task that is no boss of the Boss log. */
function onTask(player, npc) {
  return State.ask("slayer:counts-for-task", { player, npc, counts: false }).counts === true && !bossFor(player, npc.getId());
}

/** The numbers of this fight, for the attacks one by one: { moves, parts: [{ ...part, nextAt }], pierceAt }. */
function planFor(player, fight, npc, boss) {
  const task = fight === decisions(player).get(TASK);
  const key = task ? npc.getId() : npc;
  if (fight.plans.has(key)) return fight.plans.get(key);
  const id = npc.getId();
  // As it stands there: a raid's scaling, a variant's hitpoints.
  const stats = npc.getCurrentDefinition(player)?.getStats?.();
  const override = { hitpoints: npc.getMaxHitpoints?.() ?? undefined, prepare: (dummy) => stats && dummy.setCombatOverride({ stats: [...stats] }) };
  const companion = ready(player);
  const plan = task ? slayerPlan(player, companion, id) : simulate(player, id, override, BossAway.masteryOf(player, id, boss), companion, boss);
  fight.plans.set(key, plan);
  return plan;
}
const attacksOf = (joint, extra) => (joint?.companion ? { ...joint.companion, ...extra, ticks: joint.ticks, parts: joint.companion.parts.map((part) => ({ ...part, nextAt: 0 })), pierceAt: 0 } : null);
function slayerPlan(player, companion, npcId) {
  return companion ? attacksOf(slayerPart(player, companion, npcId, () => SlayerAway().estimate(player, npcId)), { lootTicks: 0 }) : null;
}

/** together() for a fight that's going on, or null. `mastery` as BossAway has it. */
function simulate(player, npcId, override, mastery, companion, boss) {
  const team = teamBeside(player, companion, boss);
  if (!team) return null;
  // Your mastery damage is in your own hits already; a variant's hitpoints are the boss's here.
  const damage = 1 + (Number(mastery?.damage) || 0) / 100;
  return attacksOf(team.fight((changed = override) => SlayerAway().estimate(player, npcId, changed), npcId, override, damage), { lootTicks: team.lootTicks });
}

const spread = (mean) => Math.floor(Math.random() * 2 * mean + Math.random());
/** The damage of its attacks and Pierce due at `now`, against a monster with `hitpoints` left. */
function due(player, plan, now, hitpoints) {
  const out = [];
  let fights = false;
  for (const part of plan.parts) {
    const has = supplied(player, part);
    fights ||= has;
    if (now < part.nextAt) continue;
    part.nextAt = now + part.attackTicks;
    if (has) plan.fought = true;
    else if (!plan.told) {
      plan.told = true;
      State.say(player, `${part.name} is out of ${[...part.use.values()].find((entry) => !(bankHas(player, entry) >= 1)).label}.`);
    }
    if (has) out.push(Math.max(0, spread(part.perTick * part.attackTicks)));
  }
  const pierce = moveIn(plan.moves, "pierce");
  if (pierce && fights && now >= plan.pierceAt) {
    plan.pierceAt = now + pierce.everyTicks;
    out.unshift(piercing(pierce, hitpoints));
  }
  return out;
}

/** Each tick: beside a player fighting for real, it attacks what the player hurt. */
function process({ player }) {
  const fight = active.get(player);
  if (!fight) return;
  const npc = fight.target;
  const now = core.World.getProcessCycle();
  if (fight.done || Date.now() - fight.at > FIGHT_MS || npc?.isRegistered?.() !== true || npc.getHitpoints() <= 0) {
    active.delete(player);
    return;
  }
  if (!fight.plan || now - fight.hitAt > HURT_TICKS || npc.isUntargetable?.() || npc.isDyingFunction?.()) return;
  const splats = due(player, fight.plan, now, npc.getHitpoints()).filter((damage) => damage > 0).map((damage) => {
    const splat = new core.HitDamage(damage, core.HitMask.RED);
    splat.setSource?.(player);
    return splat;
  });
  if (splats.length) npc.getCombat().getHitQueue().addPendingDamage(splats);
}

const movesIn = (player, target) => {
  const fight = active.get(player);
  return fight && !fight.done && fight.target === target ? fight.plan?.moves ?? null : null;
};
/** The share of its defence roll a boss keeps under Sunder (the roll is on its Defence level + 9). */
function rollLeft(npc, part) {
  const level = Number(npc.getCurrentDefinition?.()?.getStats?.()?.[DEFENCE]) || 0;
  return (level * (1 - part) + 9) / (level + 9);
}
/** Sunder on your own rolls. */
function defenceRoll(request) {
  const move = request.attacker?.isPlayer?.() ? moveIn(movesIn(request.attacker, request.target), "sunder") : null;
  if (move && request.combatType !== core.CombatType.MAGIC) request.defenceRoll *= rollLeft(request.target, move.defence);
}
/** Hex on your own hits. */
function hitDamage(event) {
  const move = event.attacker?.isPlayer?.() && event.damage ? moveIn(movesIn(event.attacker, event.target), "hex") : null;
  if (move) event.damage.setDamage(Math.floor(event.damage.getDamage() * (1 + move.hits) + Math.random()));
}

/** "combat-achievements:kill-added": a boss you beat with it. (A raid run pays as it's completed.) */
function killAdded({ player, monster, previous, total, idle }) {
  if (idle === true || !(total > previous) || RaidRuns.runOf(player)) return;
  finished(player, monster);
}
const runCompleted = ({ player, raid }) => finished(player, raid);
/** A raid run's first room settles whether it comes along. */
function roomEntered({ player, raid, index }) {
  if (index === 0 && State.isReal(player) && State.hasOne(player)) decide(player, raid);
}
function finished(player, boss) {
  const fight = fightsOf.get(player)?.get(boss);
  if (!fight?.helping || fight.done) return;
  fight.done = true;
  active.delete(player);
  // What every monster it fought took, together.
  const sum = [...fight.plans.values()].filter((plan) => plan?.fought).reduce((into, plan) => plan.add(into, 1), null);
  killed(player, sum, State.xpPerKill(boss, fight.target?.getId?.()));
  fight.plans.clear();
}
/** "slayer:task-kill": a monster of the task you killed with it. */
function taskKill({ player, npc }) {
  const plan = npc && partnered.has(npc) ? fightsOf.get(player)?.get(TASK)?.plans.get(npc.getId()) : null;
  if (!plan?.fought) return;
  plan.fought = false;
  killed(player, plan, slayerXp(plan.ticks + SlayerAway().overheadTicks(player)));
}

// ---------------------------------------------------------------- what it finds

/** "slayer:superior-spawn" { player, npc, chance }: superiors come twice as often to a task's kill made together. */
function superiorChance(rule) {
  const companion = State.isReal(rule?.player) && partnered.has(rule.npc) ? State.companionOf(rule.player) : null;
  if (companion && State.can(State.levelOf(companion), "superiors")) rule.times *= DATA.superiorTimes;
}
/**
 * "idle-world:away-task-kills" { player, onTask, killed }: and to those made together while away, as often as
 * they come to a kill made online together; kept to double where a relic already brings them away.
 */
function awaySuperiors({ player, killed: list }, random = Math.random) {
  const together = huntedAway.get(player);
  huntedAway.delete(player);
  const companion = together ? State.companionOf(player) : null;
  if (!companion || !State.can(State.levelOf(companion), "superiors")) return;
  const Superiors = require("../../skills/slayer/Superiors.Slayer");
  const ids = Superiors.resolve();
  for (const [npcId, kills] of Object.entries(together)) {
    const superior = ids.get(core.CacheDefinitions.getNpc(Number(npcId))?.name?.toLowerCase());
    const rule = superior == null ? null : Superiors.spawnRule(player, new core.NPC(Number(npcId), player.getLocation().clone()));
    if (!rule?.unlocked) continue;
    const relic = State.ask("relics:owned", { player, owned: null }).owned?.has?.("Superior Tracking") === true;
    const expected = (kills / rule.chance) * (relic ? DATA.superiorTimes - 1 : DATA.superiorTimes);
    const more = Math.floor(expected) + (random() < expected % 1 ? 1 : 0);
    if (more > 0) list[superior] = (list[superior] ?? 0) + more;
  }
}

const lootTogether = new WeakMap(); // player -> the share of the away run's kills made together, while its loot is rolled
/** "idle-boss:companion-loot" { player, share }: the away boss run's loot is rolled next (null: it has been). */
const lootShare = ({ player, share }) => { if (share > 0) lootTogether.set(player, Math.min(1, share)); else lootTogether.delete(player); };
/** "npc-drops:tertiary-chance" { player, npc, rules }: clue scrolls come twice as often from bosses beaten together. */
function clueChance({ player, npc, rules }) {
  if (!State.isReal(player) || !State.hasOne(player) || !State.can(State.levelOf(State.companionOf(player)), "clues")) return;
  let share = lootTogether.get(player) ?? 0;
  if (!share && npc) {
    const boss = bossOf(player, npc);
    share = boss && (decisions(player).get(boss)?.helping || simulatedNow(player)?.npc === npc && simulatedNow(player).names.length) ? 1 : 0;
  }
  if (share > 0) rules.push({ pattern: /^clue scroll/i, multiplier: 1 + (DATA.clueTimes - 1) * share });
}

// ---------------------------------------------------------------- the autopilot's fights

/** "idle-boss:sim-companion" (BossFight.IdleWorld.js): the companion in the autopilot's simulated fights. */
function simulated(request) {
  const { player, npc } = request;
  if (!State.isReal(player) || !State.hasOne(player)) return;
  const npcId = npc.getId();
  const mastery = BossAway.masteryOf(player, npcId);
  const boss = mastery?.boss ?? npc.getDefinition()?.getName?.();
  let plan = null;
  const side = {
    defence: 1, hits: 1, lootTicks: 0, names: [],
    /** When the fight last went on (Visible.Companion.js shows it meanwhile). */
    seenAt: core.World.getProcessCycle(),
    npc,
    boss,
    speed: () => plan?.parts[0]?.attackTicks ?? 0,
    style: () => plan?.parts[0]?.style ?? null,
    spawned() {
      Solo().fought(player);
      const companion = ready(player);
      plan = companion && joinsIdle(player, boss) ? simulate(player, npcId, null, mastery, companion, boss) : null;
      const sunder = moveIn(plan?.moves, "sunder");
      side.defence = sunder ? rollLeft(npc, sunder.defence) : 1;
      side.hits = 1 + (moveIn(plan?.moves, "hex")?.hits ?? 0);
      side.lootTicks = plan?.lootTicks ?? 0;
      side.names = plan ? [companion.key] : [];
    },
    tick(now, hitpoints) {
      side.seenAt = core.World.getProcessCycle();
      Solo().fought(player);
      return plan ? due(player, plan, now, hitpoints).filter((damage) => damage > 0) : [];
    },
    killed: () => { if (plan?.fought) killed(player, plan, State.xpPerKill(boss, npcId)); },
  };
  side.spawned();
  request.companion = side;
  shown.set(player, side);
}
/** player -> the autopilot's fight it was last in. */
const shown = new WeakMap();
const SHOWN_TICKS = 20;
/** The autopilot's boss fight that goes on now, or null. */
function simulatedNow(player) {
  const side = shown.get(player);
  return side && core.World.getProcessCycle() - side.seenAt <= SHOWN_TICKS ? side : null;
}
/** Whether it is fighting beside the player this moment. */
const fighting = (player) => active.has(player) || !!simulatedNow(player)?.names.length;
/** The boss it fights beside the player this moment, or null. */
function fightingAt(player) {
  const fight = active.get(player);
  if (fight) return bossOf(player, fight.target);
  const side = simulatedNow(player);
  return side?.names.length ? side.boss : null;
}

/**
 * The autopilot's fight it should be seen in, or null: a boss's, a set boss's (Barrows), or the one it
 * was just sent to (`landed`: the player has arrived, nothing to hit yet).
 */
function sceneNow(player) {
  const side = simulatedNow(player);
  if (side?.names.length) return { ...side, landed: true };
  const { boss: heading } = State.ask("autopilot:heading-for", { player, boss: null });
  if (heading) {
    const boss = bossFor(player, heading.npcId);
    const style = () => setsFor(player, State.companionOf(player), boss).at(0) ?? null;
    return joinsIdle(player, boss) ? { names: [State.companionOf(player).key], npc: null, speed: () => 0, style, landed: heading.landed } : null;
  }
  const { run } = State.ask("autopilot:running", { player, run: null });
  if (!run?.boss || !joinsIdle(player, run.boss)) return null;
  const fight = active.get(player);
  const part = fight?.plan?.parts?.[0] ?? null;
  return { names: [State.companionOf(player).key], npc: fight?.target ?? null, speed: () => part?.attackTicks ?? 0, style: () => part?.style ?? null, landed: true };
}

const forget = (player) => { active.delete(player); fightsOf.delete(player); awayNews.delete(player); shown.delete(player); huntedAway.delete(player); lootTogether.delete(player); };

module.exports = {
  bind, moveOf, movesFor, sundered, lasting, together, setsFor, teamBeside, teamAlone, answerTeam, joinsIdle, idleSide, sceneNow, slayerPartner, slayerFight, slayerCovers, slayerPaid, slayerXp, covers, spend, paid, takeAwayNews,
  aloneFor, decide, helping, bossOf, hitQueued, process, defenceRoll, hitDamage, killAdded, runCompleted, roomEntered, taskKill, superiorChance, awaySuperiors, lootShare, clueChance,
  simulated, simulatedNow, fighting, fightingAt, active, decisions, forget,
};
