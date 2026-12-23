/**
 * A save from before the companion had a Squad of up to three: `convert` turns its saved object into
 * the companion's, moving data only, so it can't fail halfway or need the bank. The member with the most
 * XP stays. Each stored item ends up in exactly one place: in the companion's sets, with a member who
 * is leaving, or in `owed`.
 *
 * `finish` does the rest once the bank may be used (after the player's own away run, which has first
 * call on it): the trips that were running are paid up to now, those who leave give everything back,
 * and what the bank has no room for stays in `owed` until it has.
 */
const State = require("./State.Companion");

/** A squad member in the companion's form: worn gear in its weapon's set, the backpack where it helps. */
function member(old) {
  const Gear = require("./Gear.Companion");
  const one = { ...State.fresh(String(old.key), String(old.name ?? old.key)), xp: Math.max(0, Number(old.xp) || 0), debt: { ...(old.debt ?? {}) }, last: old.last ?? null };
  if (old.news) one.news = { used: {}, made: {}, ...old.news };
  // Its trip runs to now and ends: sending it out works differently from here on.
  if (old.trip) one.trip = { ...old.trip, last: true };
  const owed = [];
  const real = (stored) => stored?.id > 0 && !(Number(stored.amount) <= 0);
  const worn = Object.entries(old.worn ?? {}).filter(([, stored]) => real(stored));
  const weapon = worn.find(([slot]) => Number(slot) === Gear.weaponSlot())?.[1];
  const style = weapon ? Gear.weaponStyle(weapon.id) : "melee";
  const take = (stored) => {
    if (one.items[stored.id]) {
      owed.push(stored); // a second one of the same
      return false;
    }
    one.items[stored.id] = stored;
    return true;
  };
  for (const [slot, stored] of worn) if (take(stored)) one.sets[style][slot] = stored.id;
  const pack = (old.pack ?? []).filter(real);
  for (const stored of pack) take(stored);
  // The backpack, and worn pieces that help another style too, go where they add power; the rest is owed.
  Gear.spread(one, Object.keys(one.items).map(Number));
  for (const stored of Gear.unused(one)) {
    delete one.items[stored.id];
    owed.push(stored);
  }
  return { one, owed };
}

/** `known`: a companion's state the save has already (an older version ran in between): nothing in it is lost. */
function convert(old, known = null) {
  const members = (old.members ?? []).filter((entry) => entry?.key).map(member);
  members.sort((a, b) => b.one.xp - a.one.xp);
  const [stays, ...leaves] = members;
  if (known?.companion) {
    const everyone = members.map(({ one }) => one);
    return { ...known, leaving: [...(known.leaving ?? []), ...everyone], owed: [...(known.owed ?? []), ...members.flatMap(({ owed }) => owed)], moved: known.moved || members.length > 0 };
  }
  return {
    ...known,
    companion: stays?.one ?? null,
    leaving: leaves.map(({ one }) => one),
    owed: [...(known?.owed ?? []), ...members.flatMap(({ owed }) => owed)],
    farewell: known?.farewell ?? [],
    alone: old.alone !== false,
    target: typeof old.target === "string" ? old.target : null,
    raid: old.raid?.day ? { day: String(old.raid.day), count: Number(old.raid.count) || 0 } : { day: "", count: 0 },
    seenAt: old.seenAt,
    moved: members.length > 0,
  };
}

/** The part of the move that needs the bank. Safe to run again: what's done is gone from the lists. */
function finish(player, now = Date.now()) {
  const Gear = require("./Gear.Companion");
  const Solo = require("./Solo.Companion");
  const state = State.stateOf(player);
  if (!state.moved) return;
  for (const one of [state.companion, ...state.leaving]) if (one?.trip?.last) Solo.settleLast(player, one, now);
  const names = state.leaving.map(({ name }) => name);
  for (const one of state.leaving) {
    // Into `owed` first: from here on its things are the player's, wherever they are.
    state.owed.push(...Object.values(one.items));
    one.items = {};
    if (one.news) state.farewell.push({ name: one.name, news: one.news });
  }
  state.leaving = [];
  state.moved = false;
  const left = Gear.returnOwed(player);
  State.say(player, `Your squad is now one companion: ${state.companion.name}, with a set of gear for each combat style.`);
  if (names.length) State.say(player, `${names.join(" and ")} said goodbye. ${left ? "" : "Their gear is in your bank."}`.trim());
  if (left) State.say(player, Gear.owedLine(player));
}

module.exports = { convert, finish };
