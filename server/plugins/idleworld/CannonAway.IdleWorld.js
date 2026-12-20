"use strict";

/**
 * The dwarf multicannon while away (Idle World, custom): Slayer chains (Idle.plugin.js slayerPayOut)
 * and plain fights (payRun) count the owner's cannon by the live cannon's rules
 * (plugins/items/dwarfcannon, asked through its "dwarf-cannon:*" events). Bosses and raids don't:
 * OSRS refuses cannons in nearly every boss room.
 *
 * When it counts:
 * - the fight you left on: a whole cannon, fired (and not emptied since), standing within
 *   `AT_SPOT` tiles of where you logged out;
 * - each later task of a Slayer chain: that cannon (the chain picks it up and takes it along; it's
 *   in your inventory when you come back), or a whole cannon's four parts carried in the inventory,
 *   set up at the task's spot;
 * - always: the spot passes the cannon's restricted areas and the monster isn't immune (a kurask,
 *   a Turoth: "Cannon not allowed here" on the card), and you hold cannonballs (in the cannon,
 *   the inventory or the bank).
 *
 * The maths (per tick of a kill's fight):
 * - shots: one rotation is `ROTATION_TICKS` ticks and it shoots each target it faces: one target
 *   in single combat (it only shoots what fights you), `MULTI_TARGETS` in a multi-combat spot (a
 *   modest density: more can stand around it in OSRS) - about 750 or 1,500 shots an hour;
 * - each hits by the owner's accuracy roll against the monster (Ranged, or melee without a ranged
 *   weapon, as a shot rolls it) for 0 to 30 (steel) or 35 (granite), at most the monster's
 *   hitpoints (no overkill), granite and steel weighted by what you hold (granite is fired first);
 * - your damage and the cannon's kill together: a kill's fight is its hitpoints over both. Your
 *   style's XP (and Hitpoints) is your share of the damage, Slayer XP a kill as before, and the
 *   cannon pays 2 Ranged XP a damage (live: Firing.payExperience);
 * - overhead: a reload (`RELOAD_TICKS`) every capacity's worth of balls (30, or 35/45/60 with the
 *   Combat Achievement tiers) and a repair (`REPAIR_TICKS`) every 25 minutes;
 * - balls: one a shot, granite first, from the cannon, then the inventory, then the bank, through
 *   the away supplies ("idle-world:away-supplies", AwaySupplies.IdleWorld.js) as an `optional`
 *   supply: running out stops the cannon, never the fight, which goes on at your own pace
 *   (FightSupplies.consume `state.cannonOut`).
 */
const TICKS_PER_HOUR = 6000;
const ROTATION_TICKS = 8;
const MULTI_TARGETS = 2;
/** A reload: walking to it and "Fire" (about 2.4 s); a repair, about 3 s. */
const RELOAD_TICKS = 4;
const REPAIR_TICKS = 5;
/** How far from where you logged out the cannon can stand and count as yours at the fight. */
const AT_SPOT = 15;
const KEY = "cannonballs";
const DEFAULTS = { capacity: 30, maxHit: { steel: 30, granite: 35 }, xpPerDamage: 2, breakTicks: 2500 };

let api;
let core;

function bind(pluginApi) {
  api = pluginApi;
  core = pluginApi.core;
}

function ask(name, fields) {
  const request = { ...fields };
  api?.emitCustomEvent(name, request);
  return request;
}

/** The owner's cannon (standing now, or saved over a restart), or null. */
const state = (player) => ask("dwarf-cannon:state", { player, cannon: null }).cannon;
// Granite and steel cannonballs (ItemIdentifiers); plain ids, so a recap works before core is set.
const ballIds = () => ({ granite: 21728, steel: 2 });
const containers = (player) => [player.getInventory(), ...(player.getBanks?.() ?? [])];
const held = (player, id) => containers(player).reduce((sum, container) => sum + (container?.getAmount?.(id) ?? 0), 0);

/** Cannonballs held: in the cannon, the inventory and the bank. */
function balls(player, st = state(player)) {
  const ids = ballIds();
  return { granite: (st?.granite ?? 0) + held(player, ids.granite), steel: (st?.steel ?? 0) + held(player, ids.steel) };
}

/** The cannon standing at the fight: whole, fired (not emptied since), within AT_SPOT tiles of `location`. */
function standingAt(location, st) {
  if (!st || !location || st.stage < 4 || !st.fired) return null;
  const centre = st.centre;
  if (centre.getZ() !== location.getZ()) return null;
  return Math.max(Math.abs(centre.getX() - location.getX()), Math.abs(centre.getY() - location.getY())) <= AT_SPOT ? st : null;
}

/** A whole cannon's parts in the inventory: its kind, or null. */
const carried = (player) => ask("dwarf-cannon:carried", { player, kind: null }).kind;

/** The mean of min(U, hp), U uniform over 0..max: a hit's damage, never past the monster's hitpoints. */
function meanHit(max, hp) {
  let sum = 0;
  for (let damage = 0; damage <= max; damage++) sum += Math.min(damage, hp);
  return sum / (max + 1);
}

/**
 * The fight (SlayerAway.estimate's) with the cannon firing at `location` too: { fight, refusal }.
 * `fight.cannon` = { base (the fight without it), shotsPerKill, xpPerKill, ownShare, multi,
 * hitChance, perHit } when it fires; `refusal` says why it can't there ("Cannon not allowed here").
 */
function apply(player, npcId, fight, location, st = state(player)) {
  if (!(fight?.killsPerHour > 0) || !location || fight.cannon) return { fight, refusal: null };
  const have = balls(player, st);
  const total = have.granite + have.steel;
  if (!(total > 0)) return { fight, refusal: null };
  const check = ask("dwarf-cannon:check", { player, location, npcId, refusal: null, multi: false, hitChance: 0 });
  if (check.refusal) return { fight, refusal: check.refusal };
  const hp = Math.max(1, Number(fight.hitpoints) || 1);
  const max = st?.maxHit ?? DEFAULTS.maxHit;
  const granite = have.granite / total;
  const perHit = granite * meanHit(max.granite, hp) + (1 - granite) * meanHit(max.steel, hp);
  const targets = check.multi ? MULTI_TARGETS : 1;
  const shotsPerTick = targets / ROTATION_TICKS;
  const cannonPerTick = shotsPerTick * Math.max(0, Number(check.hitChance) || 0) * perHit;
  if (!(cannonPerTick > 0)) return { fight, refusal: null };
  const ownTicks = Math.max(1, Number(fight.fightTicks) || 1);
  const ownPerTick = hp / ownTicks;
  const fightTicks = Math.max(1, hp / (ownPerTick + cannonPerTick));
  const ownShare = ownPerTick / (ownPerTick + cannonPerTick);
  const shotsPerKill = shotsPerTick * fightTicks;
  // The kill's overhead as the maths had it (finding and looting the next), then reloads and repairs.
  const overhead = Math.max(0, TICKS_PER_HOUR / fight.killsPerHour - ownTicks);
  let ticksPerKill = fightTicks + overhead + (shotsPerKill / Math.max(1, st?.capacity ?? DEFAULTS.capacity)) * RELOAD_TICKS;
  ticksPerKill += (ticksPerKill / Math.max(1, st?.breakTicks ?? DEFAULTS.breakTicks)) * REPAIR_TICKS;
  const killsPerHour = TICKS_PER_HOUR / ticksPerKill;
  const cannonXp = cannonPerTick * fightTicks * (st?.xpPerDamage ?? DEFAULTS.xpPerDamage);
  const xpPerKill = {};
  for (const [skill, xp] of Object.entries(fight.xpPerKill ?? {})) xpPerKill[skill] = skill === "Slayer" ? xp : xp * ownShare;
  xpPerKill.Ranged = (xpPerKill.Ranged ?? 0) + cannonXp;
  // Its hits only while a kill's fight lasts: shorter fights, fewer hits a kill.
  const damagePerHour = ((Number(fight.damagePerHour) || 0) / fight.killsPerHour) * (fightTicks / ownTicks) * killsPerHour;
  return {
    fight: {
      ...fight, killsPerHour, fightTicks, xpPerKill, damagePerHour,
      cannon: { base: fight, shotsPerKill, xpPerKill: cannonXp, ownShare, multi: check.multi, hitChance: check.hitChance, perHit },
    },
    refusal: null,
  };
}

// ---------------------------------------------------------------- Slayer chains and plain fights

/**
 * The cannon for a trip away: where it stands at the fight you left (`standing`), and whether it
 * goes along to later tasks (`follows`: that cannon, or a whole cannon carried). `moved` once the
 * chain took it on; `refusals` the spots it couldn't fire at, for the recap and the card.
 */
function plan(player, location = player.getLocation()) {
  const st = state(player);
  const standing = standingAt(location, st);
  return { standing, follows: !!standing || !!carried(player), moved: false, refusals: [], shots: 0, xp: 0 };
}

/** Whether the trip has a cannon at all (or one that was refused): worth a line. */
const hasCannon = (trip) => !!trip && (trip.follows || trip.refusals.length > 0);

/**
 * The fight at a task's spot with the trip's cannon: `spot` null is the spot you left at (where the
 * cannon stands), a Location a later task's (set up there when it follows).
 */
function forTask(player, trip, npcId, fight, spot = null) {
  if (!trip || !(fight?.killsPerHour > 0)) return fight;
  const location = spot ?? (trip.standing ? trip.standing.centre : null);
  if (!location || (spot && !trip.follows)) return fight;
  const result = apply(player, npcId, fight, location);
  if (result.refusal) {
    const line = `Cannon not allowed here (${fight.name}): ${result.refusal}`;
    if (!trip.refusals.includes(line)) trip.refusals.push(line);
  }
  return result.fight;
}

/**
 * The cannon where you stood when you left, for the check-in card: { fight, line } with `line`
 * "Cannon: ~1,240 steel cannonballs/h, +18,400 Ranged XP/h" or "Cannon not allowed here", or null.
 */
function checkin(player, npcId, fight, location = player.getLocation()) {
  const st = state(player);
  if (!standingAt(location, st)) return null;
  const result = apply(player, npcId, fight, st.centre, st);
  if (result.refusal) return { fight, line: `Cannon not allowed here: ${result.refusal}` };
  const cannon = result.fight.cannon;
  if (!cannon) return { fight, line: "Cannon: no cannonballs left" };
  const have = balls(player, st);
  const kind = have.granite > 0 ? "granite" : "steel";
  const perHour = cannon.shotsPerKill * result.fight.killsPerHour;
  const xp = cannon.xpPerKill * result.fight.killsPerHour;
  return { fight: result.fight, line: `Cannon: ${Math.round(perHour).toLocaleString("en-US")} ${kind} cannonballs/h, +${Math.round(xp).toLocaleString("en-US")} Ranged XP/h` };
}

/** The recap's line: "Cannon: 1,240 steel cannonballs, +18,400 Ranged XP", from what the run used. */
function recapLine(used, xp) {
  const ids = ballIds();
  const granite = used?.get?.(ids.granite) ?? 0;
  const steel = used?.get?.(ids.steel) ?? 0;
  if (!(granite + steel > 0)) return null;
  const parts = [granite > 0 ? `${granite.toLocaleString("en-US")} granite` : null, steel > 0 ? `${steel.toLocaleString("en-US")} steel` : null].filter(Boolean);
  return `Cannon: ${parts.join(" and ")} cannonballs, +${Math.floor(xp).toLocaleString("en-US")} Ranged XP`;
}

/** After a chain moved on from the cannon's spot: its parts and balls back in the inventory (or bank). */
function pickUp(player) {
  return ask("dwarf-cannon:pick-up-away", { player, done: false }).done;
}

// ---------------------------------------------------------------- the balls as a supply

/** Takes `amount` balls, granite first: the cannon's, the inventory's, then the bank's. Records each. */
function takeBalls(player, amount, used) {
  const ids = ballIds();
  let left = Math.max(0, Math.floor(amount));
  for (const kind of ["granite", "steel"]) {
    if (left <= 0) break;
    const id = ids[kind];
    const loaded = ask("dwarf-cannon:take-loaded", { player, granite: kind === "granite" ? left : 0, steel: kind === "steel" ? left : 0, taken: null });
    let taken = Number(loaded.taken?.[kind]) || 0;
    for (const container of containers(player)) {
      if (taken >= left || !container) continue;
      const take = Math.min(left - taken, container.getAmount?.(id) ?? 0);
      if (take > 0) {
        container.delete(id, take);
        taken += take;
      }
    }
    if (taken > 0 && used) used.set(id, (used.get(id) ?? 0) + taken);
    left -= taken;
  }
  return Math.max(0, Math.floor(amount)) - left;
}

/** "idle-world:away-supplies": a fight with the cannon firing (`fight.cannon`) uses a ball a shot. */
function supplies(request) {
  const cannon = request?.fight?.cannon;
  if (!cannon || !(cannon.shotsPerKill > 0) || !Array.isArray(request.items)) return;
  const ids = ballIds();
  request.items.push({
    key: KEY, id: balls(request.player).granite > 0 ? ids.granite : ids.steel, label: "cannonballs", kind: "cannonballs",
    perKill: cannon.shotsPerKill, optional: true, records: true,
    have: (player) => {
      const held = balls(player);
      return held.granite + held.steel;
    },
    take: takeBalls,
  });
}

function attach(pluginApi) {
  bind(pluginApi);
  pluginApi.onCustomEvent("idle-world:away-supplies", supplies);
}

module.exports = {
  bind, attach, state, balls, standingAt, carried, meanHit, apply, plan, hasCannon, forTask, checkin, recapLine, pickUp, takeBalls, supplies,
  ROTATION_TICKS, MULTI_TARGETS, RELOAD_TICKS, REPAIR_TICKS, AT_SPOT, KEY,
};
