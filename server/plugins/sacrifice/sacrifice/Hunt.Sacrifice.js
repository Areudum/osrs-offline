/**
 * The boons that change kills and drops (custom, not OSRS), for kills you make yourself; the away
 * maths uses the same numbers through Away.Sacrifice.js.
 *
 * - Patron Boss / Second Patron: +25% drop rate and 25% harder hits against the chosen bosses.
 * - Hot Streak: +2% drop rate per 100 kills of the same monster in one run, up to +20%.
 * - Pity: 2x past a unique's drop rate without it, its chance doubles until it drops.
 * - Golden Hour: the first hour of live play each day, live kills +50% drop rate and a gold aura.
 * - Twin Kill: a kill sometimes counts twice: loot, kill count, Slayer, a ghostly second death.
 * - Soul Harvest: each boss kill gives a soul of that boss (Souls.Sacrifice.js spends them).
 * - Gilded Drops: 1 in 200 gear drops worth 50k or more arrives gilded (Gilded.Sacrifice.js).
 *
 * Drop-rate boons answer "npc-drops:chance" (and "drops:chance" for raid chests) with rules tagged
 * "Sacrifice", so they count toward the drop-rate cap with every other bonus. Pity isn't a drop-rate
 * bonus but a rule on one item, so it's left untagged.
 */
const Favour = require("./Favour.Sacrifice");

const PATRONS_ATTRIBUTE = "sacrifice:patrons"; // [boss name, second patron's boss name]
const PATRON_SWITCH_AT_ATTRIBUTE = "sacrifice:patron-switch-at";
const PITY_ATTRIBUTE = "sacrifice:pity"; // { "npcId:itemId": kills without it }
const GOLDEN_ATTRIBUTE = "sacrifice:golden"; // { day: "YYYY-MM-DD", ms: live play counted today }
const COINS = 995;
const BONUS_TAG = "Sacrifice";
const SPECIAL_MAX_CHANCE = 1 / 10;
const UNIQUE_SECTION = /unique/i;
/** Live play counted between two kills at most: a longer gap was time away, not play. */
const LIVE_GAP_MS = 2 * 60_000;

let api;
let core;
let gildedOf = () => null;
const streaks = new WeakMap(); // player -> Map(npc name -> kills this run)
const lastKill = new WeakMap(); // player -> Date.now() of the last live kill
const away = new WeakMap(); // player -> the away run being rolled: { hot: Map(name -> bonus), pity: Map(item name -> multiplier) }
const uniqueCache = new Map(); // npcId -> [{ itemId, name, outOf }]

const lower = (text) => String(text ?? "").toLowerCase();
const escape = (text) => String(text).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const boon = (key) => Favour.boon(key);
const npcName = (npc, npcId) => (npc?.getCurrentDefinition?.() ?? npc?.getDefinition?.())?.getName?.()
  ?? core.CacheDefinitions?.getNpc?.(npcId)?.name ?? null;

// ---------------------------------------------------------------- Patron Boss

function patrons(player) {
  const saved = player.getAttribute(PATRONS_ATTRIBUTE);
  const list = Array.isArray(saved) ? saved.filter((name) => typeof name === "string" && name) : [];
  const slots = (Favour.has(player, "patron-boss") ? 1 : 0) + (Favour.has(player, "second-patron") ? 1 : 0);
  return list.slice(0, slots);
}
const patronSlots = (player) => (Favour.has(player, "patron-boss") ? 1 : 0) + (Favour.has(player, "second-patron") ? 1 : 0);
const isPatron = (player, name) => !!name && patrons(player).some((patron) => lower(patron) === lower(name));

/** When the patron can next be changed (ms), 0 if now. */
function patronReadyAt(player) {
  const last = Number(player.getAttribute(PATRON_SWITCH_AT_ATTRIBUTE)) || 0;
  const ready = last + boon("patron-boss").switchHours * 60 * 60 * 1000;
  return ready > Date.now() ? ready : 0;
}

/** Sets patron `slot` (0 or 1) to a boss; the reason it can't, or null. The first choice of a slot is free. */
function setPatron(player, slot, name) {
  if (slot >= patronSlots(player)) return slot === 0 ? "You need the Patron Boss boon." : "You need the Second Patron boon.";
  const list = Array.isArray(player.getAttribute(PATRONS_ATTRIBUTE)) ? [...player.getAttribute(PATRONS_ATTRIBUTE)] : [];
  if (list.some((patron, index) => index !== slot && lower(patron) === lower(name))) return `${name} is already your patron.`;
  const switching = !!list[slot];
  if (switching) {
    const ready = patronReadyAt(player);
    if (ready) return `You can change patron again in ${Math.ceil((ready - Date.now()) / 60_000)} minutes.`;
    const cost = boon("patron-boss").switchCost;
    const inventory = player.getInventory();
    if (inventory.getAmount(COINS) < cost) return `Changing your patron costs ${Favour.fmt(cost)} coins, in your inventory.`;
    inventory.delete(COINS, cost);
  }
  list[slot] = name;
  player.setAttribute(PATRONS_ATTRIBUTE, list);
  if (switching) player.setAttribute(PATRON_SWITCH_AT_ATTRIBUTE, Date.now());
  return null;
}

/** "combat:hit-rolled": patron bosses take 25% harder hits, so they die about 25% faster. */
function patronHit(event) {
  const player = event.attacker;
  if (!Favour.isReal(player) || !event.target?.isNpc?.() || !(event.damage > 0)) return;
  if (!isPatron(player, npcName(event.target))) return;
  event.damage = Math.floor(event.damage * (1 + boon("patron-boss").values[0]));
}

// ---------------------------------------------------------------- Hot Streak and Golden Hour

/** Hot Streak's bonus after `kills` kills of one monster in a run (0.02 per 100, up to 0.2). */
function hotStreakBonus(kills) {
  const entry = boon("hot-streak");
  return Math.min(entry.max, Math.floor(Math.max(0, kills) / entry.per) * entry.step);
}

/** The run's average bonus over `kills` kills from `start`: what an away run's rolls use. */
function hotStreakAverage(kills, start = 0) {
  if (!(kills > 0)) return 0;
  const entry = boon("hot-streak");
  let sum = 0;
  // In whole steps of `per` kills: each step at its own bonus.
  for (let done = 0; done < kills;) {
    const at = start + done;
    const step = Math.min(kills - done, entry.per - (at % entry.per));
    sum += step * hotStreakBonus(at);
    done += step;
  }
  return sum / kills;
}

const today = () => new Date().toISOString().slice(0, 10);
function goldenState(player) {
  const saved = player.getAttribute(GOLDEN_ATTRIBUTE);
  return saved?.day === today() ? { day: saved.day, ms: Number(saved.ms) || 0 } : { day: today(), ms: 0 };
}
/** Whether Golden Hour is running for the player now: the boon, and under an hour of live play today. */
const goldenActive = (player) => Favour.has(player, "golden-hour") && goldenState(player).ms < boon("golden-hour").minutes * 60_000;
const goldenLeftMs = (player) => Math.max(0, boon("golden-hour").minutes * 60_000 - goldenState(player).ms);

/** Counts a live kill's play time toward today's Golden Hour (gaps over 2 minutes were time away). */
function countLivePlay(player, now = Date.now()) {
  const last = lastKill.get(player);
  lastKill.set(player, now);
  if (!Favour.has(player, "golden-hour")) return;
  const state = goldenState(player);
  const wasActive = state.ms < boon("golden-hour").minutes * 60_000;
  if (last && now - last > 0) state.ms += Math.min(LIVE_GAP_MS, now - last);
  player.setAttribute(GOLDEN_ATTRIBUTE, state);
  if (wasActive) aura(player);
  if (wasActive && state.ms >= boon("golden-hour").minutes * 60_000) player.sendMessage("<col=ffd27a>Golden Hour is over for today.</col>");
}

function aura(player) {
  const id = core.CacheDefinitions.getSpotanimId?.("premier_club_emote_spotanim_gold");
  if (Number.isInteger(id)) player.performGraphic(new core.Graphic(id));
}

// ---------------------------------------------------------------- Pity

/**
 * The NPC's uniques: rare rows (under 1 in 10) in a unique section or the boss collection log,
 * with their rate. Read once per NPC from its drop table.
 */
function uniquesOf(npcId) {
  if (!Number.isInteger(npcId)) return [];
  if (uniqueCache.has(npcId)) return uniqueCache.get(npcId);
  const request = { npcId, player: null, npc: null, source: null };
  api.emitCustomEvent("npc-drops:describe", request);
  const table = request.source?.table;
  const seen = new Map();
  const add = (entry) => {
    const outOf = Number(entry.out_of);
    const weight = Number.isFinite(entry.weight) && entry.weight > 0 ? entry.weight : 1;
    if (!Number.isInteger(entry.item_id) || entry.always || entry.shared_table || !(outOf > 0)) return;
    const chance = weight / outOf;
    if (!(chance > 0 && chance < SPECIAL_MAX_CHANCE)) return;
    const logged = { itemId: entry.item_id, logged: false };
    api.emitCustomEvent("collection-log:is-item", logged);
    if (!UNIQUE_SECTION.test(entry.section || "") && !logged.logged) return;
    const name = entry.name || Favour.nameOf(entry.item_id);
    const rate = Math.round(1 / chance);
    const had = seen.get(entry.item_id);
    // An item on two rows (two sections): its combined chance.
    if (had) had.outOf = Math.round(1 / (1 / had.outOf + chance));
    else seen.set(entry.item_id, { itemId: entry.item_id, name, outOf: rate });
  };
  for (const entry of table?.entries ?? []) {
    if (Array.isArray(entry.entries)) {
      const outOf = Number(entry.out_of);
      const stageWeight = Number.isFinite(entry.weight) && entry.weight > 0 ? entry.weight : 1;
      const total = entry.entries.reduce((sum, row) => sum + (Number(row.weight) || 0), 0);
      for (const row of entry.entries) if (outOf > 0 && total > 0) add({ ...row, out_of: Math.round(outOf * total / (stageWeight * (Number(row.weight) || 1))), weight: 1 });
    } else add(entry);
  }
  for (const entry of table?.tertiary ?? []) add(entry);
  const list = [...seen.values()];
  uniqueCache.set(npcId, list);
  return list;
}

function pityCounts(player) {
  const saved = player.getAttribute(PITY_ATTRIBUTE);
  return saved && typeof saved === "object" && !Array.isArray(saved) ? { ...saved } : {};
}
const pityKey = (npcId, itemId) => `${npcId}:${itemId}`;
/** Kills past which an item's pity starts: 2x its drop rate. */
const pityAfter = (unique) => unique.outOf * boon("pity").past;

/** Pity rules for one kill of `npcId` now (live): items past 2x their rate are twice as likely. */
function pityRules(player, npcId) {
  if (!Favour.has(player, "pity")) return [];
  const counts = pityCounts(player);
  return uniquesOf(npcId)
    .filter((unique) => (Number(counts[pityKey(npcId, unique.itemId)]) || 0) >= pityAfter(unique))
    .map((unique) => ({ pattern: new RegExp(`^${escape(unique.name)}$`, "i"), multiplier: boon("pity").multiplier }));
}

/** After a kill of `npcId` (live, or `kills` of them away): counts up each unique, back to 0 for one that dropped. */
function countPity(player, npcId, droppedIds, kills = 1) {
  if (!Favour.has(player, "pity")) return;
  const list = uniquesOf(npcId);
  if (!list.length) return;
  const counts = pityCounts(player);
  for (const unique of list) {
    const key = pityKey(npcId, unique.itemId);
    counts[key] = droppedIds.has(unique.itemId) ? 0 : (Number(counts[key]) || 0) + kills;
  }
  player.setAttribute(PITY_ATTRIBUTE, counts);
}

/** For an away run of `kills` kills: each unique's average multiplier over the run (pity covers the share past its line). */
function pityAverage(player, npcId, kills) {
  const result = new Map();
  if (!Favour.has(player, "pity") || !(kills > 0)) return result;
  const counts = pityCounts(player);
  for (const unique of uniquesOf(npcId)) {
    const before = Number(counts[pityKey(npcId, unique.itemId)]) || 0;
    const pitied = Math.max(0, Math.min(kills, before + kills - pityAfter(unique)));
    if (pitied > 0) result.set(unique.name, 1 + (boon("pity").multiplier - 1) * (pitied / kills));
  }
  return result;
}

// ---------------------------------------------------------------- Drop rules

/**
 * The drop-rate bonus against a monster, for other plugins and the window: { patron, hotStreak,
 * golden, total } as fractions (0.25 = +25%). `live` false leaves out Golden Hour.
 */
function dropBonus(player, name, { live = true, kills = null } = {}) {
  const patron = isPatron(player, name) ? boon("patron-boss").values[0] : 0;
  let hotStreak = 0;
  if (Favour.has(player, "hot-streak")) {
    const run = away.get(player);
    if (run) hotStreak = run.hot.get(lower(name)) ?? 0;
    else hotStreak = hotStreakBonus(kills ?? streaks.get(player)?.get(lower(name)) ?? 0);
  }
  const golden = live && !away.has(player) && goldenActive(player) ? boon("golden-hour").values[0] : 0;
  return { patron, hotStreak, golden, total: patron + hotStreak + golden };
}

/** "npc-drops:chance" and "drops:chance" (raid chests, named by `source`). */
function dropChance({ player, npc, npcId, source, rules }) {
  if (!Favour.isReal(player) || !Array.isArray(rules)) return;
  const name = source ?? npcName(npc, npcId);
  const bonus = dropBonus(player, name);
  if (bonus.total > 0) rules.push({ pattern: /./, multiplier: 1 + bonus.total, bonus: BONUS_TAG });
  const run = away.get(player);
  if (run) {
    for (const [itemName, multiplier] of run.pity) rules.push({ pattern: new RegExp(`^${escape(itemName)}$`, "i"), multiplier });
  } else {
    const id = Number.isInteger(npcId) ? npcId : npc?.getId?.();
    rules.push(...pityRules(player, id));
  }
}

/** Away.Sacrifice.js sets this while an away run's kills are rolled, and clears it after. */
function beginAwayRolls(player, run) { away.set(player, run); }
function endAwayRolls(player) { away.delete(player); }

// ---------------------------------------------------------------- Live kills

/** "npc-drops:roll": a live kill's loot. Pity counts it; Gilded Drops may gild a drop. */
function lootRolled(event) {
  const { player, npcId } = event;
  if (!Favour.isReal(player) || !Array.isArray(event.drops) || away.has(player)) return;
  const ids = new Set(event.drops.map((drop) => Number(drop?.itemId)));
  if (Number.isInteger(npcId)) countPity(player, npcId, ids);
  gild(player, event.drops, event.npc?.getLocation?.());
}

/** Gilded Drops: a gear drop worth 50k or more has a 1 in 200 chance to land gilded, under a gold beam. */
function gild(player, drops, location) {
  if (!Favour.has(player, "gilded-drops")) return;
  const entry = boon("gilded-drops");
  for (const drop of drops) {
    const gilded = gildedOf(Number(drop?.itemId));
    if (gilded === null || Favour.geValue(drop.itemId) < entry.minimumValue || Math.random() >= 1 / entry.chance) continue;
    const name = Favour.nameOf(drop.itemId);
    drop.itemId = gilded;
    player.sendMessage(`<col=ffd27a>Gilded Drops! Your ${name.toLowerCase()} lands gilded.</col>`);
    const beam = core.CacheDefinitions.getSpotanimId?.("vfx_huey_loot_beam");
    if (Number.isInteger(beam) && location) player.getPacketSender().sendGraphic(new core.Graphic(beam), location);
  }
}

/** Twin Kill's chance for the player (0 without it). */
const twinChance = (player) => Favour.valueOf(player, "twin-kill");

/** A live kill: Hot Streak counts it, Golden Hour its play time; Twin Kill may count it twice. */
function npcKilled({ killer, npc, npcId }) {
  const player = killer;
  if (!Favour.isReal(player) || !npc) return;
  const id = Number.isInteger(npcId) ? npcId : npc.getId?.();
  const name = lower(npcName(npc, id));
  if (!streaks.has(player)) streaks.set(player, new Map());
  const counts = streaks.get(player);
  counts.set(name, (counts.get(name) ?? 0) + 1);
  countLivePlay(player);
  const harvest = { player, npcId: id, name: npcName(npc, id), kills: 1 };
  if (Math.random() < twinChance(player)) {
    twinKill(player, npc, id);
    harvest.kills += 1;
  }
  api.emitCustomEvent("sacrifice:boss-kills", harvest);
}

/** The second kill: its own loot (logged, so the collection log counts it), a Slayer kill, a ghostly death. */
function twinKill(player, npc, npcId) {
  const drops = [];
  api.emitCustomEvent("npc-drops:roll-table", { player, npcId, npc, drops });
  api.emitCustomEvent("npc-drops:roll", { player, npc, npcId, drops, damagers: [player] });
  const location = npc.getLocation?.();
  if (drops.length && location) api.emitCustomEvent("npc-drops:place", { player, drops, location, npcId });
  const counts = { player, npc, counts: false };
  api.emitCustomEvent("slayer:counts-for-task", counts);
  if (counts.counts) api.emitCustomEvent("slayer:idle-kills", { player, kills: 1, pointsMultiplier: 1 });
  const ghost = core.CacheDefinitions.getSpotanimId?.("resurrect_ghost_impact_spotanim");
  if (Number.isInteger(ghost) && location) player.getPacketSender().sendGraphic(new core.Graphic(ghost), location);
  player.sendMessage("<col=b8c8ff>Twin Kill! Its ghost falls too: the kill counts twice.</col>");
}

/** "slayer:idle-kills" for away kills: Twin Kill counts some of them twice. Loaded before Slayer, so the task sees the twins. */
function idleSlayerKills(request) {
  if (!Favour.isReal(request?.player) || !(request.kills > 0) || request.sacrificeTwins !== undefined) return;
  const twins = twinsOf(request.kills, twinChance(request.player));
  request.sacrificeTwins = twins;
  request.kills += twins;
}

/** How many of `kills` kills come twice at `chance` each (binomial; a normal draw for big runs). */
function twinsOf(kills, chance, random = Math.random) {
  if (!(chance > 0) || !(kills > 0)) return 0;
  if (kills <= 200) {
    let twins = 0;
    for (let i = 0; i < kills; i++) if (random() < chance) twins++;
    return twins;
  }
  const mean = kills * chance;
  const deviation = Math.sqrt(kills * chance * (1 - chance));
  const gauss = Math.sqrt(-2 * Math.log(Math.max(1e-12, random()))) * Math.cos(2 * Math.PI * random());
  return Math.max(0, Math.min(kills, Math.round(mean + gauss * deviation)));
}

function runEnded({ player }) {
  if (player) streaks.delete(player);
}

function loggedIn({ player }) {
  if (!Favour.isReal(player) || !goldenActive(player)) return;
  const minutes = Math.ceil(goldenLeftMs(player) / 60_000);
  player.sendMessage(`<col=ffd27a>Golden Hour: your own kills get +50% drop rate for ${minutes} more minute${minutes === 1 ? "" : "s"} of play today.</col>`);
}

function attach(pluginApi, gilded) {
  api = pluginApi;
  core = pluginApi.core;
  if (gilded) gildedOf = gilded;
  pluginApi.persistAttribute(PATRONS_ATTRIBUTE, []);
  pluginApi.persistAttribute(PATRON_SWITCH_AT_ATTRIBUTE, 0);
  pluginApi.persistAttribute(PITY_ATTRIBUTE, {});
  pluginApi.persistAttribute(GOLDEN_ATTRIBUTE, {});
  pluginApi.onCustomEvent("npc-drops:chance", dropChance);
  pluginApi.onCustomEvent("drops:chance", dropChance);
  pluginApi.onCustomEvent("npc-drops:roll", lootRolled);
  pluginApi.onCustomEvent("combat:hit-rolled", patronHit);
  pluginApi.onCustomEvent("slayer:idle-kills", idleSlayerKills);
  pluginApi.onCustomEvent("autopilot:stopped", runEnded);
  pluginApi.onNpcDeath(npcKilled);
  pluginApi.onPlayerLogout(runEnded);
  pluginApi.onPlayerLogin(loggedIn);
}

module.exports = {
  attach, patrons, patronSlots, isPatron, setPatron, patronReadyAt, hotStreakBonus, hotStreakAverage,
  goldenActive, goldenLeftMs, uniquesOf, pityAverage, countPity, dropBonus, twinChance, twinsOf,
  beginAwayRolls, endAwayRolls, npcName,
  _test: { gild, dropChance, npcKilled, idleSlayerKills, patronHit, countLivePlay, pityRules, streaks, away },
};
