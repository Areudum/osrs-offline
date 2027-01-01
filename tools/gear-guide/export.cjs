#!/usr/bin/env node
/**
 * Joins the gear guide's parts: the sets of build-loadouts.cjs (sets/*.json), the hand-written boss
 * notes (notes/*.json, items by name) and the gear by level (server/plugins/gearguide/data/gear-guide.json).
 *   node tools/gear-guide/export.cjs
 * Writes server/plugins/gearguide/data/boss-guide.json for the game and web/idle/gear/data.js for the
 * web page, and draws the page's pictures (pictures.ts).
 */
process.env.IDLE_WORLD = "1";
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { execFileSync } = require("node:child_process");
const ROOT = path.resolve(__dirname, "../..");
const SERVER = path.join(ROOT, "server");
const PAGE = path.join(ROOT, "web/idle/gear");
process.chdir(SERVER);
const json = (file) => JSON.parse(fs.readFileSync(file, "utf8"));
const every = (dir) => Object.assign({}, ...fs.readdirSync(path.join(__dirname, dir)).filter((name) => name.endsWith(".json")).sort().map((name) => json(path.join(__dirname, dir, name))));
const plugin = (file) => require(path.join(SERVER, "plugins", file));
const RULES = require("./rules.json");
/** The dearest item in a middling inventory, and what a set costs at most to get the cheap and the middling one. */
const MID_ITEM = 45e6;
const BAG_COINS = [50e6, 400e6];
/** How much faster the next set up has to be to be shown. */
const STEP = 1.015;
/** And when it costs more than four times as much. */
const LEAP = 1.08;
const LEFT_OUT = / ?Automatic kills don't use special attacks[^.]*\./;

require(path.join(SERVER, "dist/Server")).Server.installProductionPathResolver();
const { CachePipeline } = require(path.join(SERVER, "dist/game/cache/CachePipeline"));
const { PluginManager: PM } = require(path.join(SERVER, "dist/plugins/PluginManager"));

/**
 * The sets worth showing of one level, a list by price: [[set, budget]]. A budget that buys next to
 * nothing more is left out. `whole`: a raid's time with a budget, which has to drop too.
 */
function ladder(budgets, whole = null) {
  const list = [];
  budgets.forEach((set, budget) => {
    if (!set) return;
    while (list.length && set.cost <= list.at(-1)[0].cost && set.ticks <= list.at(-1)[0].ticks) list.pop();
    const [last, before] = list.at(-1) ?? [];
    if (last && last.ticks < set.ticks * (set.cost > 4 * last.cost && last.cost > 1e8 ? LEAP : STEP)) return;
    if (last && whole && whole(budget) >= whole(before)) return;
    list.push([set, budget]);
  });
  return list;
}
const bagFor = (cost) => { const at = BAG_COINS.findIndex((coins) => cost <= coins); return at < 0 ? BAG_COINS.length : at; };
/** What the guide shows of a set besides its numbers: other weapons, other pieces a slot, void next to it. */
const around = (set) => ({ others: set.others.filter(({ share }) => share >= 70 && share <= 100).slice(0, 4), ...(Object.keys(set.swaps ?? {}).length ? { swaps: set.swaps } : {}), ...(set.void ? { void: set.void } : {}) });
const idsOf = (set, { others }) => [...Object.values(set.gear), ...others.map(({ id }) => id), ...Object.values(set.swaps ?? {}).flat().map(([id]) => id)];

async function main() {
  await CachePipeline.initialize(SERVER);
  PM.loadFromDirectory(path.join(SERVER, "plugins"));
  const core = PM.getCoreApi();
  PM.emitServerStartup({});
  const Guide = plugin("gearguide/Guide.GearGuide");
  const GearLocks = plugin("bossmastery/mastery/GearLocks.BossMastery");
  const BossLog = plugin("bossmastery/mastery/BossLog.BossMastery");
  const mastery = plugin("bossmastery/data/boss-mastery.json");
  const BossAway = plugin("idleworld/BossAway.IdleWorld");
  const styles = plugin("bossmastery/data/boss-styles.json").bosses;
  const quests = plugin("bossmastery/data/boss-quests.json").bosses;
  const supplies = plugin("idleworld/data/boss-supplies.json");
  const prices = json(path.join(SERVER, "data/definitions/item-prices.json")).data;
  const sets = every("sets");
  const notes = every("notes");

  const byName = new Map();
  for (let id = 1; id < 60000; id += 1) {
    const definition = core.ItemDefinition.forId(id);
    const name = definition?.getName?.();
    if (!name || definition.isNoted?.()) continue;
    const known = byName.get(name.toLowerCase());
    if (known === undefined || (!prices[known] && prices[id])) byName.set(name.toLowerCase(), id);
  }
  const missing = new Set();
  const idOf = (name) => { const id = RULES.names?.[name] ?? byName.get(name.toLowerCase()); if (!id) missing.add(name); return id; };
  const priceOf = (id) => RULES.reach[id]?.price ?? Guide.price(id);

  function bagsOf(note) {
    const bag = (list) => (list ?? []).map(([name, amount, stack]) => [idOf(name), amount, ...(stack ? [1] : [])]).filter(([id]) => id);
    const low = bag(note.inventory?.budget);
    const high = bag(note.inventory?.best);
    // Mid packs like High, without what costs more than its share of the budget.
    return [low, high.filter(([id]) => priceOf(id) <= MID_ITEM && (priceOf(id) || !fromHardest(id))), high];
  }
  /** The weapons to switch to, each once with all it is for (and its best share); in a raid only for the rooms its style is used in. */
  function switchesOf(switches, rooms) {
    const byWeapon = new Map();
    for (const entry of switches ?? []) {
      if (rooms && !rooms.includes(entry.for)) continue;
      const known = byWeapon.get(entry.id);
      if (known) { known.for += `, ${entry.for}`; known.share = Math.max(known.share, entry.share); } else byWeapon.set(entry.id, { ...entry });
    }
    return byWeapon.size ? { switches: [...byWeapon.values()] } : {};
  }
  /** Whether it comes from the hardest bosses only (an Infernal cape: no price, but not for a middling budget). */
  const fromHardest = (id) => { const from = GearLocks.bossesOf(id); return from.length > 0 && from.every((key) => mastery.tiers[2].bosses.includes(key)); };
  const used = new Set();
  const use = (ids) => { for (const id of ids) if (id) used.add(id); };
  const bosses = [];
  mastery.tiers.forEach(({ bosses: names }, tier) => names.forEach((key) => {
    if (!sets[key] && !notes[key]) return;
    // A full raid (entry, hard...) has its own page, with the sets of the short one (rules.json, setsAs).
    const setsAs = RULES.setsAs[key];
    const byHand = BossAway.setOf(key) === null && !Number.isInteger(BossLog.idleNpcOf(key));
    const settings = { ...supplies.defaults, ...(supplies.bosses[key] ?? {}) };
    // The walks between a set's monsters or a raid's rooms (BossAway.IdleWorld.js setEstimate).
    const walks = settings.set ? (settings.set.walks ?? BossAway.setOf(key)?.members.length ?? 0) * (settings.set.walkSeconds ?? 0) : 0;
    const overhead = walks / 0.6 + settings.respawnSeconds / 0.6 + settings.bankTripSeconds / 0.6 / settings.killsPerTrip;
    const boss = { key, name: BossLog.shortName(key).replace(/^EM: (.*)$/, "$1 (Entry mode)").replace(/^(CM|HM|XM): (.*)$/, (_, mode, name) => `${name} (${{ CM: "Challenge", HM: "Hard", XM: "Expert" }[mode]} mode)`), tier, quest: quests[key]?.quest ?? null, bring: styles[key]?.bring ?? [], ...(RULES.shortNames[key] ? { short: RULES.shortNames[key] } : {}), ...(setsAs ? { setsAs } : {}), ...(byHand ? { byHand } : {}), ...(settings.set ? { run: true } : {}), sets: {} };
    // A raid's run takes the fastest style in every room: [[room, ticks, style]] of the sets of one level and budget.
    const roomsOf = (level, budget) => {
      const fastest = new Map();
      for (const [style, levels] of Object.entries(sets[key])) for (const [room, ticks] of levels[level][budget]?.rooms ?? []) if (!(fastest.get(room)?.ticks <= ticks)) fastest.set(room, { ticks, style });
      return [...fastest].map(([room, { ticks, style }]) => [room, ticks, style]);
    };
    const runOf = (level, budget) => Math.round(roomsOf(level, budget).reduce((sum, [, time]) => sum + time, 0));
    for (const [style, levels] of Object.entries(sets[key] ?? {})) {
      if (RULES.noSet[key]?.includes(style)) continue;
      if (!Object.values(levels).some((budgets) => budgets.some(Boolean))) continue;
      boss.sets[style] = Object.fromEntries(Object.entries(levels).map(([level, budgets]) => [level, ladder(budgets, budgets.some((set) => set?.rooms) ? (budget) => runOf(level, budget) : null).map(([set, budget]) => {
        const more = around(set);
        const rooms = set.rooms ? roomsOf(level, budget) : null;
        const ticks = rooms ? runOf(level, budget) : set.ticks;
        use([...idsOf(set, more), ...(set.switches ?? []).map(({ id }) => id)]);
        return { gear: set.gear, ticks, ...(rooms ? { rooms: rooms.filter(([, , fastest]) => fastest === style).map(([room]) => room) } : {}), kph: Math.round((6000 / (ticks + overhead)) * 10) / 10, cost: set.cost, bag: bagFor(set.cost), ...more, ...switchesOf(set.switches, rooms && rooms.filter(([, , fastest]) => fastest === style).map(([room]) => room)) };
      })]));
    }
    const note = notes[key];
    if (note) {
      const named = (list) => (list ?? []).map(({ item, why, optional, budget }) => ({ id: idOf(item), why, ...(optional ? { optional: true } : {}), ...(budget ? { budget } : {}) })).filter(({ id }) => id);
      boss.notes = { prayers: note.prayers ?? [], prayerNote: note.prayerNote ?? null, tips: note.tips ?? [], idle: note.idleNote?.replace(LEFT_OUT, "").trim() || null, avoid: note.avoid ?? null, bring: named(note.mustBring), specials: named(note.specialWeapons), bags: bagsOf(note), levels: note.levels ?? null };
      use([...boss.notes.bring, ...boss.notes.specials].map(({ id }) => id));
      for (const bag of boss.notes.bags) use(bag.map(([id]) => id));
    }
    bosses.push(boss);
  }));
  // Gear by level: the sets for a mix of monsters, with the hand-picked other weapons of that level.
  const extras = require("./extras.json");
  const general = Object.fromEntries(Object.entries(sets.General ?? {}).map(([style, levels]) => [style, Object.fromEntries(Object.entries(levels).map(([level, budgets]) => {
    const shown = ladder(budgets);
    const best = shown.at(-1)[0].ticks;
    return [level, { sets: shown.map(([set]) => { const more = around(set); use(idsOf(set, more)); return { gear: set.gear, cost: set.cost, share: Math.round((100 * best) / set.ticks), ...more }; }), weapons: (extras.weapons[style][level] ?? []).map(({ id, for: why, ammo }) => ({ id, why, ...(ammo ? { ammo } : {}) })) }];
  }))]));
  for (const levels of Object.values(general)) for (const { weapons } of Object.values(levels)) use(weapons.map(({ id }) => id));
  const rows = (list) => list.map(({ item, why }) => ({ id: idOf(item), why })).filter(({ id }) => id);
  const outfit = (gear) => Object.fromEntries(Object.entries(gear).map(([slot, item]) => [slot, idOf(item)]).filter(([, id]) => id));
  const more = {
    slayer: extras.slayer.map(({ kind, note, groups }) => ({ kind, note, groups: groups.map(({ title, items: list }) => ({ title, items: rows(list) })) })),
    tank: [outfit(extras.tank.cheap), outfit(extras.tank.best)], prayer: [outfit(extras.prayer.cheap), outfit(extras.prayer.best)],
    specials: extras.specials.map(({ title, items: list }) => ({ title, items: rows(list) })),
  };
  use([...more.slayer.flatMap(({ groups }) => groups), ...more.specials].flatMap(({ items: list }) => list.map(({ id }) => id)));
  const upgrades = require("./upgrades.json");
  for (const { paths } of Object.values(upgrades)) for (const { steps } of Object.values(paths)) for (const { gear, replaces } of steps) use([...Object.values(gear), ...replaces]);
  for (const gear of [...more.tank, ...more.prayer]) use(Object.values(gear));
  if (missing.size) console.log(`No item by these names: ${[...missing].join(", ")}`);

  const game = { $comment: "The gear guide's boss sets and notes. Generated by tools/gear-guide/export.cjs from its sets/ and notes/; don't edit by hand.", levels: RULES.levels, general, upgrades, more, bosses };
  fs.writeFileSync(path.join(SERVER, "plugins/gearguide/data/boss-guide.json"), `{\n${Object.entries(game).map(([key, value]) => (key === "bosses" ? `"bosses": [\n${value.map((boss) => JSON.stringify(boss)).join(",\n")}\n]` : `${JSON.stringify(key)}: ${JSON.stringify(value)}`)).join(",\n")}\n}\n`);

  const skills = ["Attack", "Defence", "Strength", "Hitpoints", "Ranged", "Prayer", "Magic"];
  const items = {};
  for (const id of [...used].sort((a, b) => a - b)) {
    const definition = core.ItemDefinition.forId(id);
    const needs = skills.map((skill, index) => [skill, Number(definition.getRequirements?.()?.[index]) || 0]).filter(([, level]) => level > 1).sort((a, b) => b[1] - a[1]).slice(0, 2);
    // Of a raid's difficulties ("EM: ..."), the raid itself: any of them opens it.
    const locks = [...GearLocks.bossesOf(id)].sort((one, other) => /^(EM|HM|XM|CM): /.test(one) - /^(EM|HM|XM|CM): /.test(other));
    const { text } = Guide.source(null, id);
    items[id] = { n: definition.getName(), ...(priceOf(id) ? { p: priceOf(id) } : {}), ...(needs.length ? { q: needs.map(([skill, level]) => `${level} ${skill}`).join(", ") } : {}), ...(text ? { f: text.replace(/^EM: (.*)$/, "$1 (Entry mode)") } : {}), ...(locks.length ? { b: BossLog.shortName(locks[0]).replace(/^EM: (.*)$/, "$1 (Entry mode)") } : {}) };
  }
  const list = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "gear-")), "list.json");
  fs.writeFileSync(list, JSON.stringify({ items: [...used], bosses: bosses.map(({ key }) => ({ key, npcId: RULES.portraits?.[key] ?? BossLog.modelOf(key) ?? BossLog.idleNpcOf(key) })) }));
  console.log(execFileSync(process.execPath, ["node_modules/tsx/dist/cli.mjs", "../tools/gear-guide/pictures.ts", list, PAGE], { cwd: path.join(ROOT, "client"), encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim());
  const picturesFile = path.join(PAGE, "pictures.json");
  const pictures = json(picturesFile);
  fs.rmSync(picturesFile);
  const shown = bosses.map(({ quest, ...boss }) => ({ ...boss, needs: quest ? `Needs ${quest}` : "" }));
  fs.writeFileSync(path.join(PAGE, "data.js"), `window.GEAR=${JSON.stringify({ levels: RULES.levels, tiers: ["Easier bosses", "Hard bosses", "Hardest bosses and raids"], bosses: shown, items, pictures, general, upgrades: Object.fromEntries(Object.entries(upgrades).map(([style, { paths }]) => [style, paths])), more })};\n`);
  console.log(`${bosses.length} bosses, ${used.size} items, ${Math.round(fs.statSync(path.join(PAGE, "data.js")).size / 1024)} KB`);
  process.exit(0);
}
main().catch((error) => { console.error(error); process.exit(1); });
