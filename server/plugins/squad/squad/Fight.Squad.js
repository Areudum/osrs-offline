/**
 * How the companions fight: the maths of a fight with them, away and shown (BossAway's "idle-boss:squad"
 * team), and the same numbers dealt out hit by hit when the player is online.
 *
 * - Each companion deals its `share` of what its gear would deal (Gear.Squad.js fightOf); shares add
 *   up with the player's own damage. Your mastery damage and the variant picked count for all.
 * - One signature move works in a fight. Every move the companions there have is worked out and the
 *   fastest kill is used: Sunder lowers the boss's Defence for everyone, Hex adds to every hit, Pierce
 *   takes a part of the hitpoints left, at the start and every so often.
 * - Beside the player the companions use ammo, runes and charges for the damage they deal, from the
 *   bank after what the player's run needs; nothing else. One that runs out stops fighting.
 */
const Roster = require("./Roster.Squad");
const Gear = require("./Gear.Squad");
const AwaySupplies = require("../../idleworld/AwaySupplies.IdleWorld");
const BossAway = require("../../idleworld/BossAway.IdleWorld");
const Medals = require("../../idleworld/Medals.IdleWorld");
const RaidRuns = require("../../idleworld/RaidRuns.IdleWorld");

const { DATA } = Roster;
const TICK_SECONDS = 0.6;
const DEFENCE = 2; // a monster's stats: attack, strength, defence...
/** A companion attacks what you hurt within this many ticks: not a boss that can't be hurt just now. */
const HURT_TICKS = 17;
const FIGHT_MS = 5 * 60_000;

let api;
let core;
const bind = (pluginApi) => { api = pluginApi; core = pluginApi.core; };

// ---------------------------------------------------------------- the maths

/** A companion's signature move with a weapon of this style, or null: { kind, name, ... }. */
function moveOf(level, style) {
  const move = DATA.moves[style];
  if (level < DATA.moves.level || !move) return null;
  const at = level >= DATA.moves.strongLevel ? 1 : 0;
  if (move.kind === "sunder") return { kind: "sunder", name: move.name, defence: move.defence[at] };
  if (move.kind === "hex") return { kind: "hex", name: move.name, hits: move.hits[at] };
  return { kind: "pierce", name: move.name, share: move.share, max: move.max, everyTicks: Math.round(move.seconds[at] / TICK_SECONDS) };
}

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
  if (move?.kind !== "pierce") return { ticks: Math.max(1, hitpoints / perTick), pierced: 0 };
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
 * One fight: `own(override)` is the player's (null: a companion alone), `helpers` [{ member, share }].
 * Returns { fight, ticks, ownShare, attackTicks, squad: { move, parts, add } }, or null when nobody
 * but the player can hurt it (or, alone, nobody at all: `fight` with no kills).
 * `squad.parts`: [{ key, name, level, damage (hitpoints a kill), use: Map of supplies a kill }].
 */
function together(player, own, npcId, override, damage, helpers) {
  const able = helpers.map((helper) => ({ ...helper, level: Roster.levelOf(helper.member), plain: Gear.fightOf(player, helper.member, npcId, override) }))
    .filter(({ plain }) => plain.killsPerHour > 0);
  const alone = own?.() ?? null;
  if (own ? !(alone.killsPerHour > 0) || !able.length : !able.length) {
    return own ? null : { fight: helpers[0] ? Gear.fightOf(player, helpers[0].member, npcId, override) : { killsPerHour: 0 } };
  }
  const moves = [null];
  for (const { level, plain, member } of able) {
    const move = moveOf(level, plain.loadout?.style);
    if (!move) continue;
    const same = moves.findIndex((other) => other?.kind === move.kind);
    // Two of a kind: the stronger one.
    const better = same >= 0 && ((move.defence ?? 0) > (moves[same].defence ?? 0) || (move.hits ?? 0) > (moves[same].hits ?? 0) || (move.everyTicks ?? 0) < (moves[same].everyTicks ?? 0));
    if (same < 0) moves.push({ ...move, by: member.key });
    else if (better) moves[same] = { ...move, by: member.key };
  }
  let best = null;
  for (const move of moves) {
    const weakened = move?.kind === "sunder" ? sundered(override, move.defence) : override;
    const mine = !own ? null : move?.kind === "sunder" ? own(weakened) : alone;
    const theirs = able.map((helper) => (move?.kind === "sunder" ? Gear.fightOf(player, helper.member, npcId, weakened, `sunder${move.defence}`) : helper.plain));
    const hitpoints = (mine ?? theirs[0]).hitpoints;
    const hits = damage * (move?.kind === "hex" ? 1 + move.hits : 1);
    const ownRate = mine ? (hitpoints / mine.fightTicks) * hits : 0;
    const rates = theirs.map((fight, index) => (fight.killsPerHour > 0 ? (hitpoints / fight.fightTicks) * able[index].share * hits : 0));
    const { ticks, pierced } = lasting(hitpoints, ownRate + rates.reduce((sum, rate) => sum + rate, 0), move);
    if (best && ticks >= best.ticks) continue;
    best = { move, ticks, pierced, mine, theirs, rates, ownRate, hitpoints };
  }
  const { move, ticks, pierced, mine, theirs, rates, ownRate, hitpoints } = best;
  const all = ownRate + rates.reduce((sum, rate) => sum + rate, 0);
  const parts = able.map(({ member, level, share }, index) => {
    const { loadout, attackTicks } = theirs[index];
    // Its ammo, runes and charges go by the damage it deals, not by every swing at its side of the fight.
    const use = AwaySupplies.forAttacks(loadout, (ticks / Math.max(1, attackTicks)) * share, new Map());
    return {
      key: member.key, name: member.name, level, share, perTick: rates[index], attackTicks, loadout, use,
      damage: (hitpoints - pierced) * (rates[index] / all) + (move?.by === member.key ? pierced : 0),
    };
  });
  const fight = mine ?? theirs[0];
  return {
    fight, ticks, ownShare: mine ? ((hitpoints - pierced) * (ownRate / all)) / hitpoints : 0,
    // A companion alone: BossAway's supplies count its attacks as they are paid for.
    attackTicks: mine ? mine.attackTicks : theirs[0].attackTicks / able[0].share,
    squad: tally(move, parts),
  };
}

/** Who dealt what in a kill; `add` joins a set's monsters (this one fought `weight` times). */
function tally(move, parts) {
  return {
    move, parts,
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
      return tally(sum?.move ?? move, joined);
    },
  };
}

/** A BossAway team of these companions beside the player. */
function teamBeside(player, members) {
  if (!members.length) return null;
  const helpers = members.map((member) => ({ member, share: Roster.besideShare(Roster.levelOf(member)) }));
  return {
    fight: (own, npcId, override, damage) => together(player, own, npcId, override, damage, helpers),
    lootTicks: Roster.hasLooter(members) ? DATA.loot.seconds / TICK_SECONDS : 0,
  };
}
/** The team of one companion on its own trip. */
function teamAlone(player, member, level = Roster.levelOf(member)) {
  return {
    trip: true,
    fight: (_own, npcId, override, damage) => together(player, null, npcId, override, damage, [{ member, share: Roster.tripShare(level) }]),
    lootTicks: level >= DATA.loot.level ? DATA.loot.seconds / TICK_SECONDS : 0,
  };
}

/** "idle-boss:squad" (BossAway's estimate): who would fight this boss beside the player while idling. */
function answerTeam(request) {
  const { player, boss, without } = request;
  if (!Roster.isReal(player) || !boss || !Roster.isBeaten(player, boss)) return;
  request.team = teamBeside(player, Roster.besideOf(player).filter(({ key }) => !without?.has(key)));
}

// ---------------------------------------------------------------- their ammo and runes

const bankHas = (player, entry) => (typeof entry.have === "function" ? Math.max(0, Number(entry.have(player)) || 0) : Gear.amountIn(player, Number(entry.id)));

/** "idle-boss:squad-covers": the companion whose ammo or runes run out first, after what's reserved for the player. */
function covers(request) {
  const { player, fight, kills, reserved } = request;
  const left = new Map(); // item -> what the companions before haven't spoken for
  for (const part of fight.squad.parts) {
    const member = Roster.memberOf(player, part.key);
    for (const [key, entry] of part.use) {
      if (!left.has(key)) left.set(key, Math.max(0, bankHas(player, entry) - (reserved?.get(Number(entry.id)) ?? 0)));
      const able = Math.max(0, Math.floor((left.get(key) - (member?.debt[key] ?? 0)) / entry.perKill + 1e-9));
      if (able < Math.min(kills, request.covers)) {
        request.covers = able;
        request.key = part.key;
      }
      left.set(key, Math.max(0, left.get(key) - entry.perKill * kills));
    }
  }
}

/**
 * Takes what `kills` kills use of an entry: whole items, the fraction kept as `debt` for the next
 * time, so many small payments take what one big one does.
 */
function spend(player, member, entry, kills, used) {
  const due = entry.perKill * kills + (member.debt[entry.key] ?? 0);
  const whole = Math.ceil(due - 1e-9);
  const taken = whole <= 0 ? 0 : BossAway.fromBank(() => takeEntry(player, entry, whole, used));
  member.debt[entry.key] = taken < whole ? 0 : due - whole;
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

/** "idle-boss:squad-paid": an away run's kills with companions: their supplies, XP and damage. */
function paid({ player, boss, fight, kills, used }) {
  const xp = Roster.xpPerKill(boss, fight.npcId) * kills;
  for (const part of fight.squad.parts) {
    const member = Roster.memberOf(player, part.key);
    if (!member) continue;
    for (const entry of part.use.values()) spend(player, member, entry, kills, used);
    Gear.keepItems(member);
    const { from, to } = Roster.addXp(player, member, xp, { quiet: true });
    const news = awayNews(player);
    const known = news.get(part.key) ?? { damage: 0, from };
    news.set(part.key, { name: member.name, damage: known.damage + part.damage * kills, from: known.from, to });
  }
}
const away = new WeakMap(); // player -> Map(key -> what they did beside the player's last away run)
function awayNews(player) {
  if (!away.has(player)) away.set(player, new Map());
  return away.get(player);
}
/** What the companions did beside the player's away run, once: [{ name, damage, from, to }]. */
function takeAwayNews(player) {
  const news = [...awayNews(player).values()];
  away.delete(player);
  return news;
}

/** A kill made online with them: supplies and XP. One that ran out says so, and stays out until restocked. */
function killed(player, boss, npcId, parts, kills = 1) {
  const xp = Roster.xpPerKill(boss, npcId) * kills;
  for (const part of parts) {
    const member = Roster.memberOf(player, part.key);
    if (!member) continue;
    let short = false;
    for (const entry of part.use.values()) if (!spend(player, member, entry, kills)) short = entry.label;
    Gear.keepItems(member);
    Roster.addXp(player, member, xp);
    if (short) Roster.say(player, `${member.name} is out of ${short}.`);
  }
}
/** Whether the bank still has what this companion fires or casts. */
const supplied = (player, part) => [...part.use.values()].every((entry) => bankHas(player, entry) >= 1);

// ---------------------------------------------------------------- fights online

/** player -> Map(boss -> { helping, members: [key], done, target, hitAt, plan }) */
const fightsOf = new WeakMap();
const decisions = (player) => {
  if (!fightsOf.has(player)) fightsOf.set(player, new Map());
  return fightsOf.get(player);
};

const running = (player) => {
  const run = Roster.ask("autopilot:running", { player, run: null }).run;
  return run?.kind === "boss" || !!run?.boss;
};
const inTrial = (player) => Roster.ask("boss-trial:in-attempt", { player, npc: null, trial: false }).trial === true;

/**
 * Why the player fights this boss alone, or null: "first" (never beaten), "medal" (a medal still to win
 * while "Fight alone" is on), "trial". The autopilot's kills earn no medals: it always brings the squad.
 */
function aloneFor(player, boss) {
  if (inTrial(player)) return "trial";
  if (!Roster.isBeaten(player, boss)) return "first";
  if (!Roster.stateOf(player).alone || running(player) || !Medals.timesOf(boss)) return null;
  const order = Medals.MEDALS;
  return order.indexOf(Medals.medalOf(player, boss)) < order.indexOf(DATA.soloMedal) ? "medal" : null;
}

const listed = (names) => (names.length < 2 ? names.join("") : `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`);

/** Settles, for a whole fight, whether the companions join, and says it. */
function decide(player, boss) {
  const members = Roster.isReal(player) ? Roster.besideOf(player) : [];
  const why = members.length ? aloneFor(player, boss) : null;
  const helping = members.length > 0 && !why;
  decisions(player).set(boss, { helping, members: members.map(({ key }) => key), done: false, target: null, hitAt: -Infinity, at: Date.now(), plans: new Map() });
  if (helping) Roster.say(player, `${listed(members.map(({ name }) => name))} fight${members.length === 1 ? "s" : ""} beside you. This kill can't earn a medal.`);
  else if (why === "medal") Roster.say(player, "You fight alone: this kill can earn a medal. (Change it in ::squad.)");
  else if (why === "first") Roster.say(player, "You fight alone: your squad joins once you've beaten it yourself.");
  return helping;
}

/** "squad:helping" { player, boss, start } -> helping: `start` a new fight, settled now. */
function helping(request) {
  const { player, boss, start } = request;
  if (!Roster.isReal(player) || !Roster.membersOf(player).length) return;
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
  return Roster.ask("combat-achievements:monster-for-npc", { npcName: name, monster: null }).monster ?? BossAway.setOf(npc.getId())?.boss ?? null;
}

/** "combat:hit-queued" { player, target, hit }: a boss you hurt is what the companions attack. */
function hitQueued({ player, target, hit }) {
  const known = fightsOf.get(player);
  if (!known?.size || target?.isNpc?.() !== true || !((hit?.getTotalDamage?.() ?? 0) > 0)) return;
  const boss = bossOf(player, target);
  const fight = boss ? known.get(boss) : null;
  if (!fight?.helping || fight.done) return;
  fight.at = Date.now();
  fight.hitAt = core.World.getProcessCycle();
  if (fight.target !== target) {
    fight.target = target;
    fight.plan = planFor(player, fight, target);
  }
  active.set(player, fight);
}
const active = new Map(); // player -> the fight the companions are in now

/** The numbers of this fight, for the attacks one by one: { move, parts: [{ ...part, nextAt }], pierceAt }. */
function planFor(player, fight, npc) {
  if (fight.plans.has(npc)) return fight.plans.get(npc);
  const id = npc.getId();
  const members = fight.members.map((key) => Roster.memberOf(player, key)).filter((member) => member && !member.trip && Roster.armed(member));
  const boss = bossOf(player, npc);
  // As it stands there: a raid's scaling, a variant's hitpoints.
  const stats = npc.getCurrentDefinition(player)?.getStats?.();
  const override = { hitpoints: npc.getMaxHitpoints?.() ?? undefined, prepare: (dummy) => stats && dummy.setCombatOverride({ stats: [...stats] }) };
  const mastery = BossAway.masteryOf(player, id, boss);
  const plan = simulate(player, id, override, mastery, members);
  fight.plans.set(npc, plan);
  return plan;
}

/** together() for a fight that's going on, or null. `mastery` as BossAway has it. */
function simulate(player, npcId, override, mastery, members) {
  if (!members.length) return null;
  const { estimate } = require("../../idleworld/SlayerAway.IdleWorld");
  // Your mastery damage is in your own hits already; a variant's hitpoints are the boss's here.
  const damage = 1 + (Number(mastery?.damage) || 0) / 100;
  const team = teamBeside(player, members);
  const joint = team.fight((changed = override) => estimate(player, npcId, changed), npcId, override, damage);
  if (!joint?.squad) return null;
  return { ...joint.squad, lootTicks: team.lootTicks, parts: joint.squad.parts.map((part) => ({ ...part, nextAt: 0 })), pierceAt: 0 };
}

const spread = (mean) => Math.floor(Math.random() * 2 * mean + Math.random());
/** The damage of the companions' attacks and Pierce due at `now`, against a boss with `hitpoints` left. */
function due(player, plan, now, hitpoints) {
  const out = [];
  for (const part of plan.parts) {
    if (now < part.nextAt) continue;
    part.nextAt = now + part.attackTicks;
    if (supplied(player, part)) out.push(Math.max(0, spread(part.perTick * part.attackTicks)));
  }
  if (plan.move?.kind === "pierce" && now >= plan.pierceAt) {
    plan.pierceAt = now + plan.move.everyTicks;
    out.unshift(piercing(plan.move, hitpoints));
  }
  return out;
}

/** Each tick: the companions beside a player fighting for real attack what the player hurt. */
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
  return fight && !fight.done && fight.target === target ? fight.plan?.move ?? null : null;
};
/** The share of its defence roll a boss keeps under Sunder (the roll is on its Defence level + 9). */
function rollLeft(npc, part) {
  const level = Number(npc.getCurrentDefinition?.()?.getStats?.()?.[DEFENCE]) || 0;
  return (level * (1 - part) + 9) / (level + 9);
}
/** Sunder on your own rolls. */
function defenceRoll(request) {
  const move = request.attacker?.isPlayer?.() ? movesIn(request.attacker, request.target) : null;
  if (move?.kind === "sunder" && request.combatType !== core.CombatType.MAGIC) request.defenceRoll *= rollLeft(request.target, move.defence);
}
/** Hex on your own hits. */
function hitDamage(event) {
  const move = event.attacker?.isPlayer?.() && event.damage ? movesIn(event.attacker, event.target) : null;
  if (move?.kind === "hex") event.damage.setDamage(Math.floor(event.damage.getDamage() * (1 + move.hits) + Math.random()));
}

/** "combat-achievements:kill-added": a boss you beat with them. (A raid run pays as it's completed.) */
function killAdded({ player, monster, previous, total, idle }) {
  if (idle === true || !(total > previous)) return;
  const fight = fightsOf.get(player)?.get(monster);
  if (!fight?.helping || fight.done || RaidRuns.runOf(player)) return;
  fight.done = true;
  active.delete(player);
  finished(player, monster, fight);
}
function runCompleted({ player, raid }) {
  const fight = fightsOf.get(player)?.get(raid);
  if (!fight?.helping || fight.done) return;
  fight.done = true;
  active.delete(player);
  finished(player, raid, fight);
}
/** A raid run's first room settles whether they come along. */
function roomEntered({ player, raid, index }) {
  if (index === 0 && Roster.isReal(player) && Roster.membersOf(player).length) decide(player, raid);
}

function finished(player, boss, fight) {
  // What the parts of it used, all monsters of the fight together.
  const sum = [...fight.plans.values()].filter(Boolean).reduce((into, plan) => plan.add(into, 1), null);
  const npcId = fight.target?.getId?.();
  if (sum) killed(player, boss, npcId, sum.parts);
  fight.plans.clear();
}

/** "idle-boss:sim-squad" (BossFight.IdleWorld.js): the companions in the autopilot's simulated fights. */
function simulated(request) {
  const { player, npc } = request;
  if (!Roster.isReal(player) || !Roster.membersOf(player).length) return;
  const npcId = npc.getId();
  const mastery = BossAway.masteryOf(player, npcId);
  const boss = mastery?.boss ?? npc.getDefinition()?.getName?.();
  let plan = null;
  const ready = () => {
    const members = Roster.isBeaten(player, boss) ? Roster.besideOf(player) : [];
    plan = simulate(player, npcId, null, mastery, members);
    squad.defence = plan?.move?.kind === "sunder" ? rollLeft(npc, plan.move.defence) : 1;
    squad.hits = plan?.move?.kind === "hex" ? 1 + plan.move.hits : 1;
    squad.lootTicks = plan?.lootTicks ?? 0;
    squad.names = plan ? plan.parts.map(({ key }) => key) : [];
  };
  const squad = {
    defence: 1, hits: 1, lootTicks: 0, names: [],
    spawned: () => ready(),
    /** When the fight last went on (Visible.Squad.js shows the companions meanwhile). */
    seenAt: core.World.getProcessCycle(),
    npc,
    speed: (key) => plan?.parts.find((part) => part.key === key)?.attackTicks ?? 0,
    tick(now, hitpoints) {
      squad.seenAt = core.World.getProcessCycle();
      return plan ? due(player, plan, now, hitpoints).filter((damage) => damage > 0) : [];
    },
    killed: () => { if (plan) killed(player, boss, npcId, plan.parts); },
  };
  ready();
  request.squad = squad;
  shown.set(player, squad);
}
/** player -> the autopilot's fight they were last in. */
const shown = new WeakMap();
const SHOWN_TICKS = 20;
/** The autopilot's boss fight that goes on now, or null. */
function simulatedNow(player) {
  const squad = shown.get(player);
  return squad && core.World.getProcessCycle() - squad.seenAt <= SHOWN_TICKS ? squad : null;
}

const forget = (player) => { active.delete(player); fightsOf.delete(player); away.delete(player); shown.delete(player); };

module.exports = {
  bind, moveOf, sundered, lasting, together, teamBeside, teamAlone, answerTeam, covers, spend, paid, takeAwayNews, killed, aloneFor, decide, helping,
  bossOf, hitQueued, process, defenceRoll, hitDamage, killAdded, runCompleted, roomEntered, simulated, simulatedNow, active, decisions, forget, listed,
};
