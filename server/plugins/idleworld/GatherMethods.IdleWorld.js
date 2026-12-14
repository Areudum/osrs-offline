"use strict";

/**
 * The Idle World's fixed away rates for gathering methods the skills' own away formulas don't
 * cover (custom; data/away-gathering.json): Motherlode Mine, implings, bird houses, chests, Pyramid
 * Plunder, the Hallowed Sepulchre and the rest of the audit (docs/away-gathering-audit.md).
 *
 * Playing only says WHICH method you were doing: the last object or NPC option of one of these
 * (`match`), kept for the session. How fast it goes away is fixed: ticks an attempt, the success
 * chance at your level, XP and loot a success, each method's overheads (`cycle`), and for some
 * the method's own rolls from its plugin. Nothing measured while you played ever sets the pace.
 *
 * `awayRate` answers as the skills' `awayRate`s do (GatherAway.IdleWorld.js perRoll): { skill,
 * intervalTicks, perRoll, xpPerRoll, otherXpPerRoll, bait, baitPerRoll, damagePerRoll } or null.
 */
const DATA = require("./data/away-gathering.json");
const IdleWorld = require("./IdleWorld");
const { sampled, SAMPLES } = require("./Sampling.IdleWorld");

const FIXED_ONLY = new Set(DATA.fixedOnly);
const METHODS = new Map(DATA.methods.map((method) => [method.id, method]));

let api = null;
let core = null;
const seen = new WeakMap(); // player -> Map(method id -> { at, npcId, objectId })
const recent = new WeakMap(); // player -> the last few object and NPC options, newest first
const RECENT = 8;

function attach(pluginApi) {
  api = pluginApi;
  core = pluginApi.core;
  pluginApi.onBeforeObjectInteraction(objectUsed);
  pluginApi.onBeforeNpcInteraction(npcUsed);
}

// ---------------------------------------------------------------- what is being done

const patterns = new Map();
/** A match field: "*" anything, "/regex/" a pattern, a list any of them, else the exact text. */
function fits(pattern, value) {
  if (pattern === undefined) return true;
  if (Array.isArray(pattern)) return pattern.some((entry) => fits(entry, value));
  if (pattern === "*") return true;
  if (value == null) return false;
  const text = String(value);
  if (pattern.length > 2 && pattern.startsWith("/") && pattern.endsWith("/")) {
    if (!patterns.has(pattern)) patterns.set(pattern, new RegExp(pattern.slice(1, -1)));
    return patterns.get(pattern).test(text);
  }
  return pattern === text;
}

function matches(rule, used) {
  if (rule.object !== undefined && (used.type !== "object" || !fits(rule.object, used.name))) return false;
  if (rule.loc !== undefined && (used.type !== "object" || !fits(rule.loc, used.loc))) return false;
  if (rule.npc !== undefined && (used.type !== "npc" || !fits(rule.npc, used.name))) return false;
  return fits(rule.option, used.option);
}

/** The methods an interaction is one of, recorded for the player with when. */
function note(player, used) {
  if (!IdleWorld.active() || player?.isPlayerBot?.() === true) return;
  const list = recent.get(player) ?? [];
  list.unshift({ ...used, at: Date.now() });
  recent.set(player, list.slice(0, RECENT));
  for (const method of DATA.methods) {
    if (!method.match.some((rule) => matches(rule, used))) continue;
    let mine = seen.get(player);
    if (!mine) seen.set(player, mine = new Map());
    mine.set(method.id, { at: Date.now(), npcId: used.npcId ?? null, objectId: used.objectId ?? null });
  }
}

function objectUsed(event) {
  const definition = event.definition ?? event.object?.getDefinition?.();
  note(event.player, {
    type: "object",
    name: definition?.getName?.() ?? definition?.name ?? null,
    option: event.option ?? definition?.getActions?.()?.[event.clickType - 1] ?? null,
    loc: core?.CacheDefinitions?.getLocName?.(event.objectId) ?? null,
    objectId: event.objectId,
    location: event.location ?? null,
  });
}

function npcUsed(event) {
  const definition = event.definition ?? event.npc?.getCurrentDefinition?.(event.player) ?? event.npc?.getDefinition?.();
  note(event.player, {
    type: "npc",
    name: definition?.getName?.() ?? null,
    option: definition?.getActions?.()?.[event.clickType - 1] ?? null,
    npcId: event.npcId,
    clickType: event.clickType,
  });
}

/** Whether away pay of `skill` only ever comes from a fixed rate (never from what was measured). */
function fixedOnly(skill) {
  return FIXED_ONLY.has(skill);
}

/**
 * The method of `skill` the player last did since `since` (ms), as an away target, or null.
 * { kind: "method", method, skill, npcId }.
 */
function targetFor(player, skill, since = 0) {
  let best = null;
  for (const [id, entry] of seen.get(player) ?? []) {
    const method = METHODS.get(id);
    if (!method || !skillsOf(method).includes(skill) || entry.at < since) continue;
    if (!best || entry.at > best.entry.at) best = { method, entry };
  }
  if (!best) return null;
  return { kind: "method", method: best.method.id, skill, npcId: best.entry.npcId, objectId: best.entry.objectId };
}

/**
 * What the player last clicked since `since`, as the skills' own away targets (a rock, tree or
 * stall by name, a fishing spot or pickpocket by NPC and option, an agility obstacle), newest
 * first: gathering by hand with the autopilot off is paid by the same formulas.
 */
function recentTargets(player, since = 0) {
  const out = [];
  for (const used of recent.get(player) ?? []) {
    if (used.at < since) continue;
    if (used.type === "npc") out.push({ kind: "spot", npcId: used.npcId, clickType: used.clickType });
    else {
      if (used.name) out.push({ kind: "object", objectName: used.name });
      out.push({ kind: "course", objectId: used.objectId, location: used.location });
    }
  }
  return out;
}

// ---------------------------------------------------------------- shared maths

const skillsOf = (method) => [method.skill, ...Object.keys(method.otherXp ?? {}), ...(method.alsoSkill ? [method.alsoSkill] : [])];
const skillOf = (name) => core.Skill.values().find((skill) => skill.getName() === name) ?? null;
const levelOf = (player, name) => player.getSkillManager().getCurrentLevel(skillOf(name));
const itemOf = (key) => (typeof key === "number" ? key : core.ItemIdentifiers[key] ?? core.CacheDefinitions.getObjId?.(key) ?? null);

/** Carried, worn or banked. */
function owns(player, id) {
  if (id == null) return false;
  if (player.getInventory().contains(id)) return true;
  if (player.getEquipment().getItems().some((item) => item?.getId?.() === id)) return true;
  return (player.getBanks?.() ?? []).some((tab) => (tab?.getAmount?.(id) ?? 0) > 0);
}

/**
 * A success chance at `level`: the OSRS skilling roll out of 256 between `low` (level `from`, 1)
 * and `high` (99), or for `of` 1 / 100 a plain line between them. No spec: always.
 */
function chanceAt(spec, level) {
  if (!spec) return 1;
  const from = spec.from ?? 1;
  const to = 99;
  const l = Math.max(from, Math.min(to, level));
  const span = Math.max(1, to - from);
  const of = spec.of ?? 256;
  if (of === 256) {
    const rolls = 1 + Math.floor((spec.low * (to - l)) / span + (spec.high * (l - from)) / span + 0.5);
    return Math.max(0, Math.min(1, rolls / 256));
  }
  return Math.max(0, Math.min(1, (spec.low + ((spec.high - spec.low) * (l - from)) / span) / of));
}

/** XP of one success at `level`: a number, `byLevel` points (a line between them), `perLevel`, or `perTenLevels`. */
function xpAt(spec, level) {
  if (typeof spec === "number") return spec;
  if (!spec) return 0;
  if (Array.isArray(spec.byLevel)) {
    const points = spec.byLevel;
    if (level <= points[0][0]) return points[0][1];
    for (let i = 1; i < points.length; i++) {
      const [l1, x1] = points[i];
      const [l0, x0] = points[i - 1];
      if (level <= l1) return x0 + ((x1 - x0) * (level - l0)) / Math.max(1, l1 - l0);
    }
    return points.at(-1)[1];
  }
  if (spec.perLevel) return spec.perLevel * level;
  if (spec.perTenLevels) return Math.min(spec.max ?? Infinity, spec.perTenLevels * Math.floor(level / 10)) + (spec.plus ?? 0);
  return 0;
}

/** One weighted row [key, weight, min, max] from a table. */
function rollTable(table) {
  let pick = Math.random() * table.reduce((sum, row) => sum + row[1], 0);
  const row = table.find((entry) => (pick -= entry[1]) < 0) ?? table.at(-1);
  return [itemOf(row[0]), row[2] + Math.floor(Math.random() * (row[3] - row[2] + 1))];
}

/** The average loot of `count` samples of `roll()` -> [[itemId, amount]], each per sample. */
function average(roll) {
  const loot = new Map();
  sampled(SAMPLES, () => {
    for (const [id, amount] of roll() ?? []) if (id != null && amount > 0) loot.set(id, (loot.get(id) ?? 0) + amount);
  });
  return [...loot].map(([id, amount]) => [id, amount / SAMPLES]);
}

const itemPairs = (item) => (item ? [[item.getId(), item.getAmount()]] : []);

/**
 * The rate per attempt, put together: `xp` { skill name: XP an attempt } is split into the main
 * skill (the one the session trained, else the method's) and the rest.
 */
function rate(target, method, { intervalTicks, xp, perRoll = [], bait = [], baitPerRoll = 0, damagePerRoll = 0, caughtPerRoll, banked = false }) {
  if (!(intervalTicks > 0)) return null;
  const skill = target.skill && xp[target.skill] !== undefined ? target.skill : method.skill;
  // What fills the inventory: unstackable loot, none where the method's own trips are in its pace.
  const unstackable = (id) => core.ItemDefinition.forId(id)?.isStackable?.() !== true;
  const loadPerRoll = banked ? 0 : perRoll.reduce((sum, [id, amount]) => sum + (id != null && unstackable(id) ? amount : 0), 0);
  return {
    loadPerRoll,
    skill,
    intervalTicks,
    perRoll: perRoll.filter(([id, amount]) => id != null && amount > 0),
    xpPerRoll: xp[skill] ?? 0,
    otherXpPerRoll: Object.entries(xp).filter(([name, amount]) => name !== skill && amount > 0),
    bait,
    baitPerRoll,
    damagePerRoll,
    ...(caughtPerRoll !== undefined ? { caughtPerRoll } : {}),
    method: method.id,
  };
}

function pickaxeOf(player) {
  return require("../skills/Mining.plugin").findBestPickaxe(player);
}

// ---------------------------------------------------------------- the formulas

/** The table-driven method: ticks an attempt, the chance, XP and loot a success, the overheads. */
function fixed(player, method, target) {
  const level = levelOf(player, method.skill);
  if (level < (method.level ?? 1)) return null;
  const needs = method.requires ?? {};
  if (needs.pickaxe && !pickaxeOf(player)) return null;
  if ((needs.items ?? []).some((key) => !owns(player, itemOf(key)))) return null;
  const ticks = method.ticks === "pickaxe" ? pickaxeOf(player)?.attemptIntervalTicks : Number(method.ticks);
  if (!(ticks > 0)) return null;
  const chance = method.formula === "chest" ? chestChance(player, method, level) : chanceAt(method.chance, level);
  if (!(chance > 0)) return null;
  const cycle = method.cycle ? (method.cycle.ticks * chance) / Math.max(1, method.cycle.every) : 0;
  const xp = { [method.skill]: chance * xpAt(method.xp, level) };
  for (const [name, spec] of Object.entries(method.otherXp ?? {})) xp[name] = chance * xpAt(spec, levelOf(player, name));
  let perRoll = (method.items ?? []).map(([key, amount]) => [itemOf(key), chance * amount]);
  if (method.table) perRoll = perRoll.concat(average(() => [rollTable(method.table)]).map(([id, amount]) => [id, amount * chance]));
  if (method.formula === "chest") perRoll = perRoll.concat(average(() => chestLoot(player, method.loot)).map(([id, amount]) => [id, amount * chance]));
  const [baitKey, baitAmount] = method.bait?.[0] ?? [];
  const bait = baitKey ? [itemOf(baitKey)] : [];
  if (bait.length && !owns(player, bait[0])) return null;
  return rate(target, method, {
    intervalTicks: ticks + cycle,
    xp,
    perRoll,
    bait,
    baitPerRoll: bait.length ? chance * baitAmount : 0,
    damagePerRoll: (1 - chance) * (method.failDamage ?? 0),
  });
}

/** A chest's unlock chance from its plugin (a lockpick owned counts), else the method's chart. */
function chestChance(player, method, level) {
  const thieving = (name) => require(`../skills/thieving/${name}.Thieving`)._test;
  const lockpick = owns(player, core.ItemIdentifiers.LOCKPICK);
  if (method.loot === "soul") return Math.max(0, Math.min(1, thieving("SoulChest").successChance(level, lockpick)));
  const kind = thieving("PicklockChests").KINDS.find((entry) => entry.key === method.loot);
  if (kind) return Math.max(0, Math.min(1, thieving("PicklockChests").successChance(kind, level, lockpick)));
  return chanceAt(method.chance, level);
}

/** One loot of a chest, from its plugin's own table: [[itemId, amount]]. */
function chestLoot(player, kind) {
  const thieving = (name) => require(`../skills/thieving/${name}.Thieving`);
  switch (kind) {
    case "dark": return itemPairs(thieving("DarkChest")._test.rollLoot());
    case "soul": return itemPairs(thieving("SoulChest")._test.rollLoot(player));
    case "dorgesh-rich":
    case "dorgesh-average": {
      const tables = thieving("DorgeshKaanChests")._test;
      const table = kind === "dorgesh-rich" ? tables.LOOT : tables.AVERAGE_LOOT;
      const [name, amount] = table[Math.floor(Math.random() * table.length)];
      const count = Array.isArray(amount) ? amount[0] + Math.floor(Math.random() * (amount[1] - amount[0] + 1)) : amount;
      return [[core.CacheDefinitions.getObjId(name), count]];
    }
    default: {
      const chests = thieving("PicklockChests")._test;
      const entry = chests.KINDS.find((candidate) => candidate.key === kind);
      return entry ? itemPairs(chests.rollLoot(player, { kind: entry, name: entry.closed?.[0] })) : [];
    }
  }
}

/** Motherlode Mine: pay-dirt rolls at the pickaxe's pace, each one cleaned into the plugin's ore roll. */
function motherlode(player, method, target) {
  const Mine = require("../areas/motherlode/State.MotherlodeMine");
  const level = Mine.miningLevel(player);
  const pickaxe = pickaxeOf(player);
  if (!pickaxe || level < Mine.PAY_DIRT_LEVEL) return null;
  const spec = DATA.motherlode;
  const chance = Mine.successChance(spec.payDirtLow, spec.payDirtHigh, level);
  let oreXp = 0;
  const ores = average(() => {
    const ore = Mine.rollOre(level);
    oreXp += ore.xp;
    return [[ore.item, 1]];
  });
  const overhead = spec.loadTicks / spec.load + spec.sackTicks / spec.sack + spec.veinTicks;
  return rate(target, method, {
    intervalTicks: pickaxe.attemptIntervalTicks + chance * overhead,
    xp: { Mining: chance * (spec.payDirtXp + oreXp / SAMPLES) },
    perRoll: ores.map(([id, amount]) => [id, amount * chance]),
    banked: true,
  });
}

/** Implings, butterflies and falconry: the creature last tried, its catch chart and its pace. */
function catching(player, method, target) {
  const Hunter = require("../skills/hunter/Context.Hunter");
  const data = Hunter.H.data;
  if (!data || target.npcId == null) return null;
  const I = core.ItemIdentifiers;
  const level = levelOf(player, "Hunter");
  const net = owns(player, I.BUTTERFLY_NET) || owns(player, I.MAGIC_BUTTERFLY_NET);
  const tries = (creature, required = creature.level) => {
    let caught = 0;
    sampled(SAMPLES, () => { if (Hunter.chance(player, creature, 0, required)) caught += 1; });
    return caught / SAMPLES;
  };
  const impling = data.implings.find((entry) => entry.npcs.includes(target.npcId));
  if (impling) {
    if (level < impling.level || (!net && level < impling.hands)) return null;
    if (!owns(player, I.IMPLING_JAR)) return null;
    const chance = tries(impling, net ? impling.level : impling.hands);
    return rate(target, method, {
      intervalTicks: DATA.catchTicks.impling[impling.key] ?? 60,
      xp: { Hunter: chance * impling.puroXp },
      perRoll: [[impling.jar, chance]],
      bait: [I.IMPLING_JAR],
      baitPerRoll: chance,
      caughtPerRoll: chance,
    });
  }
  const butterfly = data.butterflies.find((entry) => entry.npc === target.npcId);
  if (butterfly) {
    const bare = !net || !owns(player, I.BUTTERFLY_JAR);
    if (level < (bare ? butterfly.hands : butterfly.level)) return null;
    const curve = bare && butterfly.handsLow !== undefined ? { ...butterfly, low: butterfly.handsLow, high: butterfly.handsHigh } : butterfly;
    const chance = tries(curve, bare ? butterfly.hands : butterfly.level);
    return rate(target, method, {
      intervalTicks: DATA.catchTicks.butterfly,
      xp: { Hunter: chance * (bare ? butterfly.handsXp : butterfly.xp) },
      perRoll: bare ? [] : [[butterfly.jar, chance]],
      bait: bare ? [] : [I.BUTTERFLY_JAR],
      baitPerRoll: bare ? 0 : chance,
      caughtPerRoll: chance,
    });
  }
  const kebbit = data.falconry.find((entry) => entry.npc === target.npcId);
  if (kebbit) {
    if (level < kebbit.level) return null;
    const chance = tries(kebbit);
    return rate(target, method, {
      intervalTicks: DATA.catchTicks.falconry,
      xp: { Hunter: chance * kebbit.xp },
      perRoll: [[kebbit.fur, chance], [I.BONES, chance], ...(kebbit.meat ? [[kebbit.meat, chance]] : [])],
      caughtPerRoll: chance,
    });
  }
  return null;
}

/** Bird house runs: the best house your levels and banked logs allow, four every run. */
function birdhouse(player, method, target) {
  const Hunter = require("../skills/hunter/Context.Hunter");
  const Birdhouses = require("../skills/hunter/Birdhouses.Hunter");
  const tiers = Hunter.H.data?.birdhouses ?? [];
  const hunter = levelOf(player, "Hunter");
  const crafting = levelOf(player, "Crafting");
  const tier = [...tiers].reverse().find((entry) => hunter >= entry.level && crafting >= entry.crafting && owns(player, entry.logs));
  if (!tier) return null;
  const clockwork = core.ItemIdentifiers.CLOCKWORK; // reused for the next house
  const loot = average(() => Birdhouses.loot(player, { tier: tier.index, seeds: 10, filled: 0 }).filter(([id]) => id !== clockwork));
  return rate(target, method, {
    intervalTicks: DATA.birdhouse.runTicks / DATA.birdhouse.houses,
    xp: { Hunter: tier.xp },
    perRoll: loot,
    bait: [tier.logs],
    baitPerRoll: 1,
    caughtPerRoll: 1,
    banked: true,
  });
}

/** Aerial fishing: the plugin's combined-level fish roll, a cast every few ticks. */
function aerial(player, method, target) {
  const fish = require("../skills/hunter/Context.Hunter").H.data?.aerialFish ?? [];
  const hunter = levelOf(player, "Hunter");
  const fishing = levelOf(player, "Fishing");
  if (!fish.length || hunter < fish[0].hunter || fishing < fish[0].fishing) return null;
  const I = core.ItemIdentifiers;
  const bait = [I.KING_WORM, I.FISH_OFFCUTS].filter((id) => owns(player, id));
  if (!bait.length) return null;
  const combined = Math.floor((fishing * 2 + hunter) / 3);
  let hunterXp = 0;
  let fishingXp = 0;
  const caught = average(() => {
    const sample = Math.floor(Math.random() * Math.max(1, combined));
    const def = [...fish].reverse().find((entry, i) => sample >= [82, 67, 52, 0][i] && hunter >= entry.hunter && fishing >= entry.fishing) ?? fish[0];
    hunterXp += def.hunterXp;
    fishingXp += def.fishingXp;
    return [[def.item, 1]];
  });
  return rate(target, method, {
    intervalTicks: DATA.aerial.ticks,
    xp: { Hunter: hunterXp / SAMPLES, Fishing: fishingXp / SAMPLES },
    perRoll: caught,
    bait,
    baitPerRoll: DATA.aerial.baitPerCatch,
    caughtPerRoll: 1,
  });
}

/** Pyramid Plunder: a run through the doors to the last two rooms open, their urns and gold chests. */
function plunder(player, method, target) {
  const Plunder = require("../minigames/pyramidplunder/Common.PyramidPlunder");
  const spec = DATA.plunder;
  const level = Plunder.baseThievingLevel?.(player) ?? levelOf(player, "Thieving");
  const rooms = Plunder.DATA.rooms.filter((room) => level >= room.level);
  if (!rooms.length) return null;
  const top = rooms.at(-1).room;
  const looted = rooms.filter((room) => room.room >= top - 1);
  let ticks = 0;
  let xp = 0;
  let damage = 0;
  const items = new Map();
  const add = (gameval, amount) => {
    const id = core.CacheDefinitions.getObjId(gameval);
    if (id != null) items.set(id, (items.get(id) ?? 0) + amount);
  };
  // The tomb doors of each room before the looted ones.
  for (const room of rooms.filter((entry) => entry.room < looted[0].room)) {
    const chance = Plunder.chanceOf("door", level, room.room);
    if (!(chance > 0)) return null;
    ticks += spec.doorTicks / chance;
    xp += room.doorXp;
  }
  for (const room of looted) {
    if (ticks >= spec.runTicks) break;
    const chance = Plunder.chanceOf("urnSearch", level, room.room);
    if (!(chance > 0)) continue;
    const perUrn = spec.urnTicks / chance;
    const urns = Math.min(spec.urnsPerRoom, Math.max(0, (spec.runTicks - ticks) / perUrn));
    ticks += urns * perUrn;
    xp += urns * room.urnXp + room.chestXp;
    damage += urns * ((1 - chance) / chance) * spec.biteDamage;
    const artefacts = Plunder.DATA.artefacts;
    sampled(SAMPLES, () => {
      add(artefacts[Plunder.rollUrnArtefact(room.room)]?.gameval, urns / SAMPLES);
      add(artefacts[Plunder.rollChestArtefact(room.room)]?.gameval, 1 / SAMPLES);
    });
  }
  return rate(target, method, {
    intervalTicks: Math.min(spec.runTicks, ticks) + spec.entryTicks,
    xp: { Thieving: xp },
    perRoll: [...items],
    damagePerRoll: damage,
    banked: true,
  });
}

/** Hallowed Sepulchre: every floor your Agility opens, a coffin each once your Thieving can. */
function sepulchre(player, method, target) {
  const data = require("../minigames/data/hallowed-sepulchre.json");
  const spec = DATA.sepulchre;
  const agility = levelOf(player, "Agility");
  const floors = data.floors.filter((floor) => agility >= floor.agility);
  if (!floors.length) return null;
  const coffins = levelOf(player, "Thieving") >= spec.coffinThieving;
  let ticks = spec.lobbyTicks;
  let agilityXp = 0;
  for (const floor of floors) {
    ticks += spec.floorTicks[floor.floor - 1];
    agilityXp += spec.floorXp[floor.floor - 1];
  }
  const mark = core.ItemIdentifiers.HALLOWED_MARK;
  const loot = coffins ? average(() => {
    const out = [];
    for (const floor of floors) {
      const [min, max] = data.loot.marks[floor.floor];
      out.push([mark, min + Math.floor(Math.random() * (max - min + 1))]);
      const weights = data.loot.tiers[floor.floor];
      let pick = Math.random() * weights.reduce((sum, weight) => sum + weight, 0);
      const tier = ["low", "mid", "high"][weights.findIndex((weight) => (pick -= weight) < 0)] ?? "high";
      const [id, lo, hi] = data.loot[tier][Math.floor(Math.random() * data.loot[tier].length)];
      out.push([id, lo + Math.floor(Math.random() * (hi - lo + 1))]);
    }
    if (floors.length === data.floors.length) {
      const [min, max] = data.loot.grand.marks;
      out.push([mark, min + Math.floor(Math.random() * (max - min + 1))]);
    }
    return out;
  }) : [];
  return rate(target, method, {
    intervalTicks: ticks,
    xp: { Agility: agilityXp, ...(coffins ? { Thieving: floors.length * data.xp.coffinThieving } : {}) },
    perRoll: loot,
    banked: true,
  });
}

const FORMULAS = { motherlode, catch: catching, birdhouse, aerial, plunder, sepulchre };

/** The away rate per attempt for a method target, or null (not one, or you can't do it now). */
function awayRate(player, target) {
  if (target?.kind !== "method" || !core) return null;
  const method = METHODS.get(target.method);
  if (!method) return null;
  if (method.members && !core.WorldDefinition?.isMembersWorld?.()) return null;
  return (FORMULAS[method.formula] ?? fixed)(player, method, target);
}

module.exports = { attach, awayRate, targetFor, recentTargets, fixedOnly, note, chanceAt, xpAt, METHODS, DATA, _test: { seen, matches } };
