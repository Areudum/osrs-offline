/**
 * Relics whose effect the Leagues relic code already has (plugins/modes/leaguerelics): an owner
 * of the relic has that effect ("relics:league-effect" { player, key } -> active), with the Idle
 * World's numbers (data effects[relic].league.fields) read over the Leagues ones for main
 * characters only: they are handed to the Leagues code by effect key, never written into its
 * shared data, so a league character keeps the Leagues numbers. Also here: the Forager's pouch
 * handed out with Friendly Forager, and Superior Tracking (superiors 1 in 50, live and in away
 * Slayer runs).
 */
const Common = require("./Common.Relics");
const LeagueCommon = require("../../modes/leaguerelics/Common.LeagueRelics");

/** League effect key -> the Idle World relic that has it (data effects[relic].league.key). */
const KEYS = Object.fromEntries(Object.entries(Common.DATA.effects).filter(([, effect]) => effect?.league?.key).map(([name, effect]) => [effect.league.key, name]));
/** League effect key -> the Idle World's numbers over the Leagues effect. */
const FIELDS = Object.fromEntries(Object.values(Common.DATA.effects).filter((effect) => effect?.league?.fields).map((effect) => [effect.league.key, effect.league.fields]));

const superiorOneIn = () => Common.effect("Superior Tracking").oneIn;

let api;

/** Hands the Idle World's numbers to the Leagues code (it copies them over its effects per character). */
function applyOverrides() {
  for (const [key, fields] of Object.entries(FIELDS)) LeagueCommon.setIdleWorldFields(key, fields);
}

function leagueEffect(request) {
  const name = KEYS[request.key];
  if (name && Common.has(request.player, name)) request.active = true;
}

/** Friendly Forager's herbs come in the Forager's pouch: handed out with the relic (and kept handed). */
function givePouch(player) {
  const core = api.core;
  const id = core.ItemIdentifiers.FORAGERS_POUCH;
  if (!Number.isInteger(id) || !Common.has(player, "Friendly Forager")) return;
  if (player.getInventory().contains(id) || player.getEquipment().contains(id) || player.getBank?.()?.contains?.(id)) return;
  if (player.getInventory().getFreeSlots() > 0) player.getInventory().add(new core.Item(id, 1));
  else if (!LeagueCommon.bank(player, id, 1)) return;
  player.sendMessage("Friendly Forager: your Forager's pouch finds herbs while you gather.");
}

function superiorChance(request) {
  if (!Common.has(request.player, "Superior Tracking")) return;
  request.unlocked = true;
  request.chance = Math.min(request.chance, superiorOneIn());
}

/** Away Slayer kills on task bring their superiors 1 time in 50 (data): their kills (and drops) join the run's. */
function awaySuperiors({ player, onTask, killed }) {
  if (!Common.has(player, "Superior Tracking")) return;
  let Superiors;
  try {
    Superiors = require("../../skills/slayer/Superiors.Slayer");
  } catch {
    return;
  }
  const ids = Superiors.resolve();
  for (const [npcId, kills] of Object.entries(onTask)) {
    const name = api.core.CacheDefinitions.getNpc(Number(npcId))?.name?.toLowerCase();
    const superiorId = name ? ids.get(name) : null;
    if (superiorId == null) continue;
    const expected = kills / superiorOneIn();
    const superiors = Math.floor(expected) + (Math.random() < expected % 1 ? 1 : 0);
    if (superiors > 0) killed[superiorId] = (killed[superiorId] ?? 0) + superiors;
  }
}

function attach(pluginApi) {
  api = pluginApi;
  applyOverrides();
  pluginApi.onCustomEvent("relics:league-effect", leagueEffect);
  pluginApi.onCustomEvent("relics:unlocked", ({ player, relic }) => relic === "Friendly Forager" && givePouch(player));
  pluginApi.onPlayerLogin(({ player }) => givePouch(player));
  pluginApi.onCustomEvent("slayer:superior-spawn", superiorChance);
  pluginApi.onCustomEvent("idle-world:away-task-kills", awaySuperiors);
}

module.exports = { attach, KEYS, FIELDS, leagueEffect, superiorChance, awaySuperiors, applyOverrides };
