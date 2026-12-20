/**
 * The cannon for content that isn't standing next to it (custom): the Idle World's fights while
 * away (plugins/idleworld/CannonAway.IdleWorld.js) and its autopilot (Autopilot.IdleWorld.js) ask
 * about and look after the owner's cannon through these events, by the same rules live play uses.
 *
 * - "dwarf-cannon:state" { player } -> `cannon`: the owner's cannon, standing now or saved on them
 *   (a restart): { kind, centre, stage, steel, granite, fired, broken, live, firing, capacity, maxHit,
 *   xpPerDamage, breakTicks }, or null.
 * - "dwarf-cannon:check" { player, location, npcId } -> `refusal` (why a cannon can't fire at that
 *   monster there: the restricted area's message, or the monster is immune), `multi` (multi-combat
 *   there) and `hitChance` (the owner's accuracy roll, as a shot rolls it, against the monster).
 * - "dwarf-cannon:carried" { player } -> `kind`: a whole cannon's four parts in the inventory ("plain",
 *   "ornament"), or null.
 * - "dwarf-cannon:take-loaded" { player, granite, steel } -> `taken` { granite, steel }: balls used
 *   out of the cannon (live or saved).
 * - "dwarf-cannon:pick-up-away" { player } -> `done`: the cannon's parts and balls back to the
 *   inventory (the bank when it's full), wherever its owner is.
 * - "dwarf-cannon:reload" { player } -> `loaded`: tops the owner's cannon up from the inventory and
 *   starts it firing, as "Fire" does.
 * - "dwarf-cannon:repair" { player } -> `repaired`.
 * - "dwarf-cannon:pick-up" { player } -> `done`: "Pick-up", as the owner clicking it.
 * - "dwarf-cannon:set-up-here" { player } -> `refusal` (why not, as "Set-up" says it) or `started`:
 *   "Set-up" on the carried base where the owner stands.
 */
const Cannon = require("./Common.DwarfCannon");
const Data = require("./Data.DwarfCannon");
const Ammo = require("./Ammo.DwarfCannon");
const Decay = require("./Decay.DwarfCannon");
const Restrictions = require("./Restrictions.DwarfCannon");
const SeaCombat = require("../../skills/sailing/seacombat/Common.SeaCombat");

function snapshot(player) {
  const cannon = Cannon.cannonOf(player);
  const saved = cannon ? null : player.getAttribute(Cannon.STATE_ATTRIBUTE);
  if (!cannon && !(saved && Cannon.KINDS[saved.kind])) return null;
  const { Location } = Cannon.core;
  const centre = cannon ? cannon.centre : new Location(Number(saved.x) + 1, Number(saved.y) + 1, Number(saved.z) || 0);
  const from = cannon ?? saved;
  return {
    kind: from.kind, centre, stage: Number(from.stage ?? 4), steel: Number(from.steel) || 0, granite: Number(from.granite) || 0,
    fired: from.fired === true, broken: from.broken === true, live: !!cannon, firing: cannon?.firing === true, capacity: Cannon.capacity(player),
    maxHit: { ...Data.MAX_HIT }, xpPerDamage: Data.RANGED_XP_PER_DAMAGE, breakTicks: Data.BREAK_TICKS,
  };
}

function state(request) {
  if (request?.player) request.cannon = snapshot(request.player);
}

/** Multi-combat at `location`: its area's, or the Wilderness's multi zones. */
function multiAt(location) {
  const { core } = Cannon;
  const area = core.AreaManager?.get?.(location) ?? Cannon.api?.getAreaManager?.()?.get?.(location) ?? null;
  if (area?.isMulti?.()) return true;
  return core.Wilderness?.isMulti?.(location.getX(), location.getY(), location.getZ()) === true;
}

/** The owner's chance to hit `npc` with a cannonball, as Firing.shoot rolls it (no hit-time hooks). */
function hitChance(player, npc) {
  const { CombatType, AccuracyFormulasDpsCalc: F } = Cannon.core;
  const style = require("./Firing.DwarfCannon").accuracyStyle(player, npc);
  const rolls = F.specialRolls(player, npc, style, CombatType.RANGED, "heavy", undefined, true);
  return rolls ? F.hitChance(rolls.attack, rolls.defence) : 0;
}

function check(request) {
  const { player, location, npcId } = request ?? {};
  if (!player || !location) return;
  const { core } = Cannon;
  request.refusal = Restrictions.restrictionAt(location, null, player);
  const npc = Number.isInteger(npcId) ? new core.NPC(npcId, location.clone()) : null;
  const name = npc?.getDefinition?.()?.getName?.() ?? null;
  if (!request.refusal && npc && (Data.NO_CANNON_NPCS.includes(name) || SeaCombat.creatureOf(npc))) {
    request.refusal = `A cannon can't hit ${name}.`;
  }
  request.multi = multiAt(location) || npc?.isMultiCombat?.() === true;
  request.hitChance = npc ? hitChance(player, npc) : 0;
}

function carried(request) {
  const inventory = request?.player?.getInventory?.();
  if (!inventory) return;
  request.kind = Object.keys(Cannon.KINDS).find((kind) => Cannon.KINDS[kind].parts.every((part) => inventory.contains(part))) ?? null;
}

function takeLoaded(request) {
  const { player } = request ?? {};
  if (!player) return;
  const cannon = Cannon.cannonOf(player);
  const saved = cannon ? null : player.getAttribute(Cannon.STATE_ATTRIBUTE);
  const from = cannon ?? (saved && Cannon.KINDS[saved.kind] ? { ...saved } : null);
  if (!from) return;
  const granite = Math.min(Number(from.granite) || 0, Math.max(0, Math.floor(Number(request.granite) || 0)));
  const steel = Math.min(Number(from.steel) || 0, Math.max(0, Math.floor(Number(request.steel) || 0)));
  from.granite = (Number(from.granite) || 0) - granite;
  from.steel = (Number(from.steel) || 0) - steel;
  if (cannon) {
    Cannon.save(cannon);
    Cannon.sendVars(cannon);
  } else player.setAttribute(Cannon.STATE_ATTRIBUTE, from);
  request.taken = { granite, steel };
}

/** Parts and balls back to the owner: the inventory, the bank for what doesn't fit. */
function pickUpAway(request) {
  const { player } = request ?? {};
  if (!player) return;
  const { core } = Cannon;
  const cannon = Cannon.cannonOf(player);
  const saved = cannon ? null : player.getAttribute(Cannon.STATE_ATTRIBUTE);
  const from = cannon ?? (saved && Cannon.KINDS[saved.kind] ? saved : null);
  if (!from) return;
  const Items = core.ItemIdentifiers;
  const returns = [
    ...Cannon.KINDS[from.kind].parts.slice(0, Number(from.stage ?? 4)).map((id) => [id, 1]),
    [Items.GRANITE_CANNONBALL, Number(from.granite) || 0], [Items.STEEL_CANNONBALL, Number(from.steel) || 0],
  ].filter(([, amount]) => amount > 0);
  if (cannon) Cannon.forget(cannon);
  player.setAttribute(Cannon.STATE_ATTRIBUTE, null);
  try { Cannon.clearVars(player); } catch { /* no client yet */ }
  const inventory = player.getInventory();
  for (const [id, amount] of returns) {
    const item = new core.Item(id, amount);
    const fits = Math.min(amount, inventory.getAddableAmount?.(item) ?? 0);
    if (fits > 0) inventory.add(new core.Item(id, fits), false);
    if (amount - fits > 0) player.getBank(core.Bank.getTabForItem(player, id)).add(new core.Item(id, amount - fits), false);
  }
  inventory.refreshItems?.();
  request.done = true;
}

function reload(request) {
  const { player } = request ?? {};
  const cannon = player ? Cannon.cannonOf(player) : null;
  if (!cannon || cannon.gone || cannon.broken || cannon.stage < 4) return;
  request.loaded = Ammo.loadFromInventory(cannon, Cannon.capacity(player));
  if (Cannon.balls(cannon) > 0 && !cannon.firing) Ammo.fire({ player, object: cannon.object });
}

function repair(request) {
  const { player } = request ?? {};
  const cannon = player ? Cannon.cannonOf(player) : null;
  if (!cannon?.broken) return;
  request.repaired = Decay.repair({ player, object: cannon.object }) === true;
}

function pickUp(request) {
  const { player } = request ?? {};
  const cannon = player ? Cannon.cannonOf(player) : null;
  if (!cannon) return;
  Decay.pickUp({ player, object: cannon.object });
  request.done = Cannon.cannonOf(player) === null;
}

function setUpHere(request) {
  const { player } = request ?? {};
  const inventory = player?.getInventory?.();
  if (!inventory) return;
  const kind = Object.keys(Cannon.KINDS).find((name) => Cannon.KINDS[name].parts.every((part) => inventory.contains(part)));
  const Setup = require("./Setup.DwarfCannon");
  request.refusal = Setup.refusal(player, kind ?? "plain");
  if (request.refusal) return;
  Setup.setUp({ player, itemId: Cannon.KINDS[kind].parts[0] });
  request.started = Cannon.core.World.getProcessCycle();
}

module.exports = function attachAway(api) {
  api.onCustomEvent("dwarf-cannon:state", state);
  api.onCustomEvent("dwarf-cannon:check", check);
  api.onCustomEvent("dwarf-cannon:carried", carried);
  api.onCustomEvent("dwarf-cannon:take-loaded", takeLoaded);
  api.onCustomEvent("dwarf-cannon:pick-up-away", pickUpAway);
  api.onCustomEvent("dwarf-cannon:reload", reload);
  api.onCustomEvent("dwarf-cannon:repair", repair);
  api.onCustomEvent("dwarf-cannon:pick-up", pickUp);
  api.onCustomEvent("dwarf-cannon:set-up-here", setUpHere);
};

Object.assign(module.exports, { snapshot, state, check, carried, setUpHere, multiAt, hitChance, takeLoaded, pickUpAway, reload, repair, pickUp });
