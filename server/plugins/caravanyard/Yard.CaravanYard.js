"use strict";

/**
 * What stands in the yard right now: a caravan or an empty bay, a machine or a covered plinth, an
 * animal or an empty paddock. The trading plugin calls show() whenever something changes
 * (docs/trading.md); until it does, every bay and plinth is empty.
 */
const { PIECES } = require("./Scenery.CaravanYard");

const TIERS = ["handcart", "muleCart", "coveredWagon", "merchantWagon", "grandCaravan", "royalCaravan"];
/** The bays, west to east: their index is the caravan's in state.caravans and in trading:open. */
const BAYS = [{ x: 4350, y: 5034 }, { x: 4354, y: 5034 }, { x: 4358, y: 5034 }];
/** Where each machine stands, on its kingdom's side of the court. */
const PLINTHS = {
  crab_pots: { x: 4352, y: 5016 }, giant_oyster: { x: 4352, y: 5012 }, scarab_miners: { x: 4356, y: 5010 },
  rune_loom: { x: 4360, y: 5016 }, potion_still: { x: 4360, y: 5012 },
};
const PADDOCKS = {
  sea_turtle: { x: 4348, y: 5019 }, fire_camel: { x: 4368, y: 5010 }, frost_elk: { x: 4364, y: 5040 },
};
/** Where a teleport puts you, a step from what it's named after. */
const LANDINGS = {
  caravans: { x: 4355, y: 5032, z: 0 }, tide: { x: 4349, y: 5029, z: 0 }, sun: { x: 4365, y: 5020, z: 0 },
  moon: { x: 4364, y: 5035, z: 0 }, smuggler: { x: 4344, y: 5038, z: 0 }, machines: { x: 4356, y: 5009, z: 0 },
};

let core = null;
let last = { caravans: [null, null, null], machines: [], animals: [] };
/** What stands on each changing spot now: "x,y" -> the object. */
const standing = new Map();

/** The piece for every changing spot in this state; null where nothing stands. */
function plan(state) {
  const spots = [];
  BAYS.forEach((spot, i) => {
    const caravan = state?.caravans?.[i];
    const tier = caravan && caravan.home !== false ? TIERS[Math.min(TIERS.length, Math.max(1, Math.trunc(caravan.tier) || 1)) - 1] : null;
    spots.push({ ...spot, piece: tier ?? "emptyBay" });
  });
  const machines = new Set(state?.machines ?? []), animals = new Set(state?.animals ?? []);
  for (const [key, spot] of Object.entries(PLINTHS)) spots.push({ ...spot, piece: machines.has(key) ? key : "covered" });
  for (const [key, spot] of Object.entries(PADDOCKS)) spots.push({ ...spot, piece: animals.has(key) ? key : null });
  return spots;
}

/** Puts the state on the map: only spots that change are touched. */
function show(state) {
  last = state ?? last;
  if (!core) return;
  for (const { x, y, piece } of plan(last)) {
    const key = `${x},${y}`, old = standing.get(key), id = piece ? PIECES[piece].id : null;
    if ((old?.getId() ?? null) === id) continue;
    if (old) core.ObjectManager.deregister(old, true);
    standing.delete(key);
    if (id === null) continue;
    const object = new core.GameObject(id, new core.Location(x, y, 0), PIECES[piece].type, 0, null);
    core.ObjectManager.register(object, true);
    standing.set(key, object);
  }
}

/** The yard is on the map: show what was asked for before that, or empty bays. */
function open(gameCore) {
  core = gameCore;
  standing.clear();
  show(last);
}

const bayAt = (x, y) => BAYS.findIndex((bay) => x >= bay.x && x < bay.x + 3 && y >= bay.y && y < bay.y + 5);

module.exports = { show, open, plan, bayAt, LANDINGS, BAYS, PLINTHS, PADDOCKS, TIERS, standing: () => new Map(standing) };
