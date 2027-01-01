#!/usr/bin/env node
/**
 * Works out the gear guide's boss sets: for each boss, style, level and budget the gear that kills
 * it fastest by the Idle World's own fight maths (SlayerAway.IdleWorld.js). Run after `yarn build`:
 *   node tools/gear-guide/build-loadouts.cjs [--boss "Vorkath,Zulrah"] [--part 1/4] [--out file]
 * Rules (tools/gear-guide/rules.json): each budget's coins, and from which budget an item that isn't
 * sold counts as within reach. Low and Mid leave out what the boss itself drops, and gear locked
 * behind bosses of a higher tier. Same inputs, same output.
 */
process.env.IDLE_WORLD = "1";
const fs = require("node:fs");
const path = require("node:path");
const ROOT = path.resolve(__dirname, "../..");
const SERVER = path.join(ROOT, "server");
process.chdir(SERVER);
const arg = (name, fallback = null) => { const at = process.argv.indexOf(`--${name}`); return at < 0 ? fallback : process.argv[at + 1]; };
const RULES = require("./rules.json");

require(path.join(SERVER, "dist/Server")).Server.installProductionPathResolver();
const { CachePipeline } = require(path.join(SERVER, "dist/game/cache/CachePipeline"));
const { PluginManager: PM } = require(path.join(SERVER, "dist/plugins/PluginManager"));
const { Player } = require(path.join(SERVER, "dist/game/entity/impl/player/Player"));
const { PlayerSession } = require(path.join(SERVER, "dist/net/PlayerSession"));
const { NpcDefinitionLoader } = require(path.join(SERVER, "dist/game/definition/loader/impl/NpcDefinitionLoader"));
const plugin = (file) => require(path.join(SERVER, "plugins", file));

const SLOTS = { head: 0, cape: 1, neck: 2, weapon: 3, body: 4, shield: 5, legs: 7, hands: 9, feet: 10, ring: 12, ammo: 13 };
const WORN = ["head", "cape", "neck", "body", "shield", "legs", "hands", "feet", "ring"];
const RUNES = [554, 555, 556, 557, 558, 560, 562, 563, 564, 565, 566, 21880, 28929];

let core, GearSwitch, SlayerAway, BossAway, GearLocks, Measure, Styles, Mastery;
let player;

async function start() {
  await CachePipeline.initialize(SERVER);
  PM.loadFromDirectory(path.join(SERVER, "plugins"));
  core = PM.getCoreApi();
  PM.emitServerStartup({});
  new NpcDefinitionLoader().load();
  GearSwitch = plugin("idleworld/GearSwitch.IdleWorld");
  SlayerAway = plugin("idleworld/SlayerAway.IdleWorld");
  BossAway = plugin("idleworld/BossAway.IdleWorld");
  GearLocks = plugin("bossmastery/mastery/GearLocks.BossMastery");
  Measure = plugin("gearguide/Measure.GearGuide");
  Styles = plugin("bossmastery/data/boss-styles.json").bosses;
  Mastery = plugin("bossmastery/data/boss-mastery.json");
  const channel = { kind: "tool", remoteAddress: "127.0.0.1", isOpen: () => true, send: () => true, close() {}, onData() {}, onError() {}, onClose() {} };
  player = new Player(new PlayerSession(channel));
  player.setIndex(9000); player.setUsername("gearguide"); player.setRegistered(true);
  player.setAttribute("bot-skip-persistence", true);
  player.sendMessage = () => {};
  player.setLocation(new core.Location(3233, 3295, 0));
  for (const rune of RUNES) player.getInventory().adds(rune, 1000000);
}

function setLevel(level) {
  const manager = player.getSkillManager();
  for (const skill of core.Skill.values()) manager.setMaxLevel(skill, level).setCurrentLevel(skill, level, true);
}

// ---------------------------------------------------------------- the items

const PRICES = require(path.join(SERVER, "data/definitions/item-prices.json")).data;
const Guide = () => plugin("gearguide/Guide.GearGuide");
const NEVER = new RegExp(RULES.never, "i");
/** From the repository's root: the server moves the working folder. */
const REDO = arg("redo") ? path.resolve(__dirname, "../..", arg("redo")) : null;
let items = null;
/** Every wearable combat item: { id, name, key, bonuses, requirements, price, tier, bosses }. */
function allItems() {
  if (items) return items;
  items = [];
  const names = new Set();
  for (let id = 1; id < core.ItemDefinition.definitions.size + 60000 && id < 60000; id += 1) {
    const definition = core.ItemDefinition.forId(id);
    const slot = definition?.getEquipmentType?.()?.getSlot?.();
    const key = Object.keys(SLOTS).find((name) => SLOTS[name] === slot);
    const name = definition?.getName?.();
    const bonuses = definition?.getBonuses?.();
    if (!key || !name || !bonuses || definition.isNoted?.()) continue;
    const reach = RULES.reach[id];
    if (reach === undefined && (NEVER.test(name) || RULES.echo.includes(id))) continue;
    // Sold on the Grand Exchange at a real price, or listed in the rules: a league's items are neither.
    const price = definition.isTradeable() && PRICES[id] ? Number(definition.getGrandExchangeValue()) || 0 : 0;
    if (!(price > 0) && reach === undefined) continue;
    if (reach === undefined && names.has(`${key} ${name}`)) continue;
    names.add(`${key} ${name}`);
    items.push({ id, name, key, bonuses: [...bonuses], requirements: [...(definition.getRequirements() ?? [])], two: definition.isDoubleHanded() === true, price: reach?.price ?? (Guide().price(id) || price), budget: reach?.from ?? 0, bosses: GearLocks.bossesOf(id) });
  }
  return items;
}

const tierOf = (boss) => Mastery.tiers.findIndex(({ bosses }) => bosses.includes(boss));

function allowed(item, boss, level, budget) {
  const rule = RULES.budgets[budget];
  if (item.price > rule.coins || item.budget > budget) return false;
  if (level < (RULES.reach[item.id]?.level ?? 0)) return false;
  if (item.requirements.some((needed) => needed > level)) return false;
  if (!item.bosses.length || budget === RULES.budgets.length - 1) return true;
  if (item.bosses.includes(boss)) return false;
  if (RULES.everyone.includes(item.id)) return true;
  return item.bosses.some((locking) => tierOf(locking) <= rule.lockTier);
}

const rough = {
  melee: ({ bonuses: b }) => b[10] + Math.max(b[0], b[1], b[2]) / 2,
  ranged: ({ bonuses: b }) => b[11] + b[4] / 2,
  magic: ({ bonuses: b }) => b[12] * 3 + b[3] / 2,
};
const AIDS = { melee: ({ bonuses: b }) => b[10] > 0 || Math.max(b[0], b[1], b[2]) > 0, ranged: ({ bonuses: b }) => b[11] > 0 || b[4] > 0, magic: ({ bonuses: b }) => b[12] > 0 || b[3] > 0 };
/** Whether it is gear for this style: it helps it, or helps none (plain armour, an amulet with an effect). */
const fits = (item, style) => AIDS[style](item) || !Object.values(AIDS).some((aids) => aids(item));
const defence = ({ bonuses: b }) => b[5] + b[6] + b[7] + b[8] + b[9];

/** The items of a slot nothing cheaper beats, best first. */
function front(all, style, most) {
  const list = all.filter((item) => !RULES.notFor[item.id]?.includes(style) && fits(item, style));
  const score = rough[style];
  const kept = [];
  let best = -Infinity;
  for (const item of [...list].sort((a, b) => a.price - b.price || score(b) - score(a) || defence(b) - defence(a) || a.id - b.id)) {
    if (score(item) <= best && kept.length) continue;
    best = score(item);
    kept.push(item);
  }
  // An amulet that only works on some monsters has no stats to be chosen by: it is always tried, as is what the guides recommend.
  const tried = kept.reverse().slice(0, most);
  const always = list.filter((item) => !tried.includes(item) && (RULES.always.includes(item.id) || (RULES.common.includes(item.id) && score(item) > 0)));
  return [...tried, ...always.sort((a, b) => b.price - a.price || a.id - b.id)];
}

// ---------------------------------------------------------------- the maths

const GENERAL = "General";
/** The budget a raid's rooms are tried on, to see which a style can hurt. */
const REACHED = 4;
/** The monsters a kill of the boss fights: [{ npcId, weight, override }]. */
function targetsOf(boss) {
  // The gear by level: a mix of ordinary monsters and bosses, each counting the same.
  if (boss === GENERAL) return Measure.TARGETS.map((npcId) => ({ name: core.NpcDefinition.forId(npcId).getName(), npcId, weight: 100 / core.NpcDefinition.forId(npcId).getHitpoints() }));
  const set = BossAway.setOf(boss);
  if (set) return set.members.map((member) => ({ name: member.name, npcId: member.npcId, weight: member.weight, estimateFor: member.estimateFor }));
  // A boss that can't be idled as one fight: the monsters its sets are measured on (rules.json, fights).
  if (RULES.fights[boss]) return RULES.fights[boss].map((id) => ({ npcId: id, name: core.NpcDefinition.forId(id).getName(), weight: 1 }));
  const npcId = plugin("bossmastery/mastery/BossLog.BossMastery").idleNpcOf(boss);
  const other = Number(plugin("idleworld/data/boss-supplies.json").bosses[boss]?.fightNpc);
  return Number.isInteger(npcId) ? [{ name: boss, npcId: Number.isInteger(other) ? other : npcId, weight: 1 }] : [];
}

let cache = new Map();
let runs = 0;
/** Ticks this set takes for `targets`, one style; Infinity when it can't. */
function ticks(set, style, targets) {
  const key = Object.keys(SLOTS).map((slot) => set[slot] ?? 0).join();
  if (cache.has(key)) return cache.get(key);
  runs += 1;
  const slots = Object.entries(SLOTS).map(([slot, index]) => [index, set[slot] ? Measure.filled(set[slot], index) : null]);
  let options = [{}];
  let best = Infinity;
  GearSwitch.wearing(player, { slots }, () => { options = GearSwitch.attacks(player, { books: true }) ?? [{}]; });
  for (const option of options) {
    const sum = GearSwitch.wearing(player, { slots, ...option }, (method) => {
      if (GearSwitch.styleOfType(method?.type?.()) !== style) return Infinity;
      if (style === "ranged" && !core.CombatFactory.checkAmmo(player, 1, true)) return Infinity;
      return targets.reduce((total, { npcId, weight, estimateFor }) => {
        const { fightTicks } = SlayerAway._test.fightWith(player, npcId, estimateFor?.(player) ?? undefined);
        return total + (fightTicks > 0 ? fightTicks * weight : Infinity);
      }, 0);
    });
    if (sum < best) best = sum;
  }
  cache.set(key, best);
  return best;
}

/** Whether the set's weapon shoots what's in its ammo slot. */
function firesFromSlot(set) {
  const slots = [[SLOTS.weapon, Measure.filled(set.weapon, SLOTS.weapon)], [SLOTS.ammo, Measure.filled(set.ammo, SLOTS.ammo)]];
  return GearSwitch.wearing(player, { slots }, () => core.Ammunition.firesFromAmmoSlot(player));
}

const costOf = (set) => Object.values(set).reduce((sum, id) => sum + (byId.get(id)?.price ?? 0), 0);
const byId = new Map();

/**
 * What counts for an item besides the measured gain: a hair for the cheaper of two that are as good as
 * equal, for bonuses that only raise the maximum hit together with others, for defence, and for what the guides recommend.
 */
const taste = (item, style) => rough[style](item) * RULES.point + Math.max(0, defence(item)) * RULES.defence + (RULES.common.includes(item.id) ? RULES.known : 0) - RULES.thrift * Math.log10((item.price || RULES.effort) / 1000 + 1);

/** Swaps one slot at a time, the best swap first, until nothing better fits in `coins`. */
function polish(set, fixed, choices, coins, style, targets) {
  let now = set;
  for (let round = 0; round < 12; round += 1) {
    const time = ticks(now, style, targets);
    const room = coins === Infinity ? Infinity : coins - costOf(now);
    let best = null;
    for (const slot of WORN) {
      const worn = byId.get(now[slot]);
      if (fixed.has(slot)) continue;
      for (const item of choices[slot]) {
        if (item.id === worn?.id || item.price - (worn?.price ?? 0) > room) continue;
        const next = { ...now, [slot]: item.id };
        const gain = Math.log(time / ticks(next, style, targets)) + taste(item, style) - (worn ? taste(worn, style) : 0);
        if (gain > 0.001 && (!best || gain > best.gain)) best = { gain, next };
      }
    }
    if (!best) break;
    now = best.next;
  }
  return now;
}

/** Spends `coins` over the worn slots for the most speed: gains of single swaps, then a knapsack over them. */
function dress(base, fixed, choices, coins, style, targets) {
  const start = ticks(base, style, targets);
  if (!Number.isFinite(start)) return null;
  const steps = 200;
  let table = Array.from({ length: steps + 1 }, () => ({ gain: 0, picks: {} }));
  for (const slot of WORN) {
    if (fixed.has(slot) || !(choices[slot]?.length)) continue;
    const swaps = choices[slot].map((item) => ({ item, gain: Math.log(start / ticks({ ...base, [slot]: item.id }, style, targets)) }))
      .filter(({ gain }) => Number.isFinite(gain));
    table = table.map((_, room) => {
      let best = null;
      for (const { item, gain } of swaps) {
        const cost = coins === Infinity ? 0 : Math.ceil((item.price / Math.max(1, coins)) * steps - 1e-9);
        if (cost > room) continue;
        const under = table[room - cost];
        const total = under.gain + gain + taste(item, style);
        if (!best || total > best.gain) best = { gain: total, picks: { ...under.picks, [slot]: item.id } };
      }
      return best ?? table[room];
    });
  }
  return { ...base, ...table[steps].picks };
}

/** Void and elite void tops. */
const VOID = [8839, 13072];

/**
 * What else to wear in each slot: { slot: [[id, share], ...] }, `share` the set's speed with it in
 * percent. Up to two that cost no more and come closest, and the next one up that is faster.
 */
function swapsOf(best, boss, style, level, budget, targets) {
  const { set, time } = best;
  const top = RULES.budgets.length - 1;
  const pool = allItems().filter((item) => allowed(item, boss, level, top) && !(item.bosses.includes(boss) && budget < top) && !RULES.onlyTogether.includes(item.id));
  const inOutfit = new Set(RULES.outfits.filter(({ gear }) => Object.entries(gear).every(([slot, id]) => set[slot] === id)).flatMap(({ gear }) => Object.keys(gear)));
  const found = {};
  for (const slot of WORN) {
    const worn = byId.get(set[slot]);
    if (!worn || inOutfit.has(slot)) continue;
    const list = pool.filter((item) => item.key === slot && item.id !== worn.id && !RULES.notFor[item.id]?.includes(style) && fits(item, style) && (rough[style](item) > 0 || RULES.always.includes(item.id)));
    const near = list.sort((a, b) => rough[style](b) - rough[style](a) || a.id - b.id);
    const tried = [...new Set([...near.filter((item) => item.price <= Math.max(worn.price, 1e6)).slice(0, 10), ...near.filter((item) => item.price > worn.price).slice(0, 6), ...near.filter((item) => RULES.common.includes(item.id))])]
      .map((item) => ({ item, share: (100 * time) / ticks({ ...set, [slot]: item.id }, style, targets) }));
    const liked = ({ item, share }) => share + (RULES.common.includes(item.id) ? 1.5 : 0);
    const less = tried.filter(({ item, share }) => item.price <= Math.max(worn.price, 1e6) && share >= 85).sort((a, b) => liked(b) - liked(a) || a.item.price - b.item.price).slice(0, 2);
    const more = tried.filter(({ item, share }) => item.price > worn.price && share >= 100.9).sort((a, b) => a.item.price - b.item.price)[0];
    const rows = [...less, ...(more && !less.includes(more) ? [more] : [])].map(({ item, share }) => [item.id, Math.round(share)]);
    if (rows.length) found[slot] = rows;
  }
  return found;
}

function bestSet(boss, style, level, budget, targets, each = false) {
  setLevel(level);
  cache = new Map();
  const pool = allItems().filter((item) => allowed(item, boss, level, budget));
  const of = (slot) => pool.filter((item) => item.key === slot);
  const choices = Object.fromEntries(WORN.map((slot) => [slot, front(of(slot).filter((item) => !RULES.onlyTogether.includes(item.id) && (rough[style](item) > 0 || defence(item) > 0)), style, 7)]));
  const coins = RULES.budgets[budget].coins;
  const cheap = (slot) => choices[slot].at(-1)?.id;
  const base = Object.fromEntries(WORN.map((slot) => [slot, cheap(slot)]).filter(([, id]) => id));
  const middle = Object.fromEntries(WORN.map((slot) => [slot, choices[slot][Math.min(2, choices[slot].length - 1)]?.id]).filter(([, id]) => id));
  const ammo = style === "ranged" ? RULES.ammo.filter((id) => pool.some((item) => item.id === id)) : [];
  const armed = [];
  for (const weapon of of("weapon")) {
    let found = null;
    for (const shot of [null, ...ammo]) {
      const set = { ...middle, weapon: weapon.id, ...(shot ? { ammo: shot } : {}) };
      if (weapon.two) delete set.shield;
      const time = ticks(set, style, targets);
      if (shot && Number.isFinite(time) && !firesFromSlot(set)) break;
      if (Number.isFinite(time) && (!found || time < found.time * 0.995)) found = { weapon, shot, time };
    }
    if (found) armed.push(found);
  }
  armed.sort((a, b) => a.time - b.time || a.weapon.price - b.weapon.price || a.weapon.id - b.weapon.id);
  const starts = armed.slice(0, 4).map(({ weapon, shot }) => ({ weapon: weapon.id, ...(shot ? { ammo: shot } : {}) }));
  const plain = starts.length;
  for (const outfit of RULES.outfits) if (outfit.style === style && Object.values(outfit.gear).every((id) => pool.some((item) => item.id === id))) starts.push(...(outfit.gear.weapon ? [outfit.gear] : starts.slice(0, 2).map((begin) => ({ ...begin, ...outfit.gear }))));
  let best = null;
  let robes = null;
  for (const [index, begin] of starts.entries()) {
    const left = coins === Infinity ? Infinity : coins - costOf(begin);
    if (left < 0) continue;
    const from = { ...base, ...begin };
    const fixed = new Set(Object.keys(begin));
    if (byId.get(begin.weapon).two) { delete from.shield; fixed.add("shield"); }
    const dressed = dress(from, fixed, choices, left, style, targets);
    if (!dressed) continue;
    const set = polish(dressed, fixed, choices, coins, style, targets);
    const time = ticks(set, style, targets);
    // Void gives up defence and the Slayer helmet: it is the set only where it is clearly faster (`voidEdge`), else it is named next to it.
    if (index >= plain && VOID.includes(set.body)) { if (!robes || time < robes.time) robes = { set, time }; continue; }
    if (!best || time < best.time * 0.995) best = { set, time, fixed };
  }
  // Once more with more to choose from: what has little on paper can still be the best on this monster.
  if (best) {
    const wide = Object.fromEntries(WORN.map((slot) => [slot, [...new Set([...choices[slot], ...of(slot).filter((item) => fits(item, style) && !RULES.onlyTogether.includes(item.id) && !RULES.notFor[item.id]?.includes(style) && rough[style](item) > 0).sort((a, b) => rough[style](b) - rough[style](a) || a.id - b.id).slice(0, 12)])]]));
    const set = polish(best.set, best.fixed, wide, coins, style, targets);
    best = { set, time: ticks(set, style, targets) };
  }
  const edge = RULES.voidEdge[style];
  if (robes && (!best || (edge && best.time > robes.time * edge))) best = robes;
  if (!best) return null;
  const swaps = each === "fast" ? {} : swapsOf(best, boss, style, level, budget, targets);
  const named = robes && robes !== best && robes.time < best.time * 1.05 ? { void: { share: Math.round((100 * best.time) / robes.time), elite: robes.set.body !== VOID[0], cost: costOf(robes.set) } } : {};
  // A boss of several monsters (not the general mix): the weapon that is best on each, where one other than the set's is.
  // `saved`: the ticks each of those takes off the whole.
  let saved = 0;
  const rooms = [];
  const switches = targets.length < 2 || boss === GENERAL ? [] : targets.map((target) => {
    const time = ({ weapon, shot }) => { cache = new Map(); const set = { ...best.set, weapon: weapon.id, ...(shot ? { ammo: shot } : {}) }; if (weapon.two) delete set.shield; return ticks(set, style, [target]); };
    const own = time(armed.find(({ weapon }) => weapon.id === best.set.weapon));
    const [other] = armed.slice(0, 40).map((entry) => ({ entry, time: time(entry) })).sort((a, b) => a.time - b.time || a.entry.weapon.id - b.entry.weapon.id);
    rooms.push([target.name, Math.round(Math.min(own, other.time) * 10) / 10]);
    if (other.time < own * 0.93 && Number.isFinite(own)) saved += own - other.time;
    return other.time < own * 0.93 ? { for: target.name, id: other.entry.weapon.id, ...(other.entry.shot ? { ammo: other.entry.shot } : {}), share: Math.round((100 * own) / other.time) } : null;
  }).filter(Boolean);
  return { gear: best.set, swaps, ...named, ...(each && each !== "fast" ? { rooms } : {}), ...(switches.length ? { switches } : {}), ticks: Math.round((best.time - saved) * 10) / 10, cost: costOf(best.set), others: armed.filter(({ weapon }) => weapon.id !== best.set.weapon).slice(0, 5).map(({ weapon, shot, time }) => ({ id: weapon.id, ...(shot ? { ammo: shot } : {}), share: Math.round((100 * armed.find((entry) => entry.weapon.id === best.set.weapon)?.time) / time) || null })) };
}

async function main() {
  await start();
  for (const item of allItems()) byId.set(item.id, item);
  const wanted = arg("boss")?.split(/,(?! )/);
  const [part, parts] = (arg("part") ?? "1/1").split("/").map(Number);
  const bosses = [GENERAL, ...Mastery.tiers.flatMap((tier) => tier.bosses)].filter((boss) => !wanted || wanted.includes(boss)).filter((_, index) => index % parts === part - 1);
  // --redo <sets file>: only the sets in it that wear or name an item rules.json has since ruled out (never).
  if (REDO) {
    const sets = JSON.parse(fs.readFileSync(REDO, "utf8"));
    let jobs = [];
    for (const boss of Object.keys(sets)) for (const style of Object.keys(sets[boss])) for (const level of RULES.levels) RULES.budgets.forEach((_, budget) => {
      const set = sets[boss][style][level][budget];
      if (set && [...Object.values(set.gear), ...(set.switches ?? []).map(({ id }) => id), ...set.others.map(({ id }) => id)].some((id) => !byId.has(id))) jobs.push({ boss, style, level, budget });
    });
    jobs = jobs.filter((_, index) => index % parts === part - 1);
    for (const { boss, style, level, budget } of jobs) {
      const targets = targetsOf(boss);
      const raid = Number(plugin("idleworld/data/boss-supplies.json").bosses[boss]?.set?.walks) > 0;
      const reached = raid ? targets.filter((target) => bestSet(GENERAL, style, 99, REACHED, [target], "fast")) : targets;
      process.stdout.write(`REDO ${JSON.stringify({ boss, style, level, budget, set: bestSet(boss, style, level, budget, reached, raid) })}\n`);
    }
    process.stderr.write(`OUT redone ${jobs.length}\n`);
    process.exit(0);
  }
  const result = {};
  for (const boss of bosses) {
    const at = Date.now();
    const targets = targetsOf(boss);
    const styles = boss === GENERAL ? ["melee", "ranged", "magic"] : [...(Styles[boss]?.bring ?? []), ...(Styles[boss]?.also ?? [])];
    if (!targets.length || !styles.length) { process.stderr.write(`OUT ${boss}: nothing to measure\n`); continue; }
    result[boss] = {};
    // A raid is fought with every style: each style's sets are for the rooms it can hurt (`rooms`: the ticks in each).
    const raid = Number(plugin("idleworld/data/boss-supplies.json").bosses[boss]?.set?.walks) > 0;
    for (const style of styles) {
      result[boss][style] = {};
      const reached = raid ? targets.filter((target) => bestSet(GENERAL, style, 99, REACHED, [target], "fast")) : targets;
      for (const level of RULES.levels) result[boss][style][level] = RULES.budgets.map((_, budget) => bestSet(boss, style, level, budget, reached, raid));
    }
    process.stderr.write(`OUT ${boss}: ${styles.join(", ")}, ${((Date.now() - at) / 1000).toFixed(1)} s, ${runs} runs\n`);
    runs = 0;
  }
  const out = arg("out");
  if (out) fs.writeFileSync(out, JSON.stringify(result));
  if (process.argv.includes("--show")) for (const [boss, styles] of Object.entries(result)) for (const [style, levels] of Object.entries(styles)) for (const [level, sets] of Object.entries(levels)) sets.forEach((set, budget) => set && process.stderr.write(`OUT ${boss} ${style} ${level} ${RULES.budgets[budget].key} ${set.ticks}t ${(set.cost / 1e6).toFixed(1)}M: ${Object.entries(set.gear).map(([slot, id]) => byId.get(id)?.name ?? `${slot} ${id}`).join(", ")}\n`));
  process.exit(0);
}
if (require.main === module) main().catch((error) => { console.error(error); process.exit(1); });

module.exports = { bestSet, ticks, targetsOf, GENERAL, byId, start, setLevel, allItems, front, rough, RULES, WORN, ROOT, SERVER, player: () => player };
