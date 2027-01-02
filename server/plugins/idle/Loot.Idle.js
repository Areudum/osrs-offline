/**
 * Which monster an away run's loot came from, for the Welcome back recap's Loot tab (Recap.Idle.js):
 * a section per monster with its kills, as a loot tracker shows it. Kept beside the run's `made` map
 * (what it banked), so every payout that makes one is told apart without passing more around.
 */
const groups = new WeakMap(); // made (Map itemId -> amount) -> Map name -> { name, kills, items: Map }

/** `amount` over `weights` ([key, weight]) in whole items that add up to it. */
function shareOut(amount, weights) {
  const total = weights.reduce((sum, [, weight]) => sum + weight, 0);
  const parts = weights.map(([key, weight]) => ({ key, exact: (amount * weight) / total }));
  let left = amount;
  for (const part of parts) left -= part.whole = Math.floor(part.exact);
  parts.sort((a, b) => (b.exact - b.whole) - (a.exact - a.whole));
  for (const part of parts) if (left > 0) { part.whole += 1; left -= 1; }
  return parts.filter(({ whole }) => whole > 0).map(({ key, whole }) => [key, whole]);
}

/**
 * Notes what a roll banked: `sources` [{ name, kills, rolled: Map itemId -> amount }] and `banked`, a
 * Map of what reached the bank. An item several monsters drop is split as they rolled it; one no table
 * rolled (a sacrifice boon's) goes to the monster killed most. Names that match share a section.
 */
function record(made, sources, banked) {
  if (!sources.length) return;
  if (!groups.has(made)) groups.set(made, new Map());
  const byName = groups.get(made);
  const most = sources.reduce((best, source) => (source.kills > best.kills ? source : best));
  for (const { name, kills } of sources) {
    const group = byName.get(name) ?? { name, kills: 0, items: new Map() };
    group.kills += kills;
    byName.set(name, group);
  }
  for (const [id, amount] of banked) {
    const weights = sources.filter((source) => source.rolled.get(id) > 0).map((source) => [source.name, source.rolled.get(id)]);
    for (const [name, whole] of shareOut(amount, weights.length ? weights : [[most.name, 1]])) {
      const { items } = byName.get(name);
      items.set(id, (items.get(id) ?? 0) + whole);
    }
  }
}

/** Adds something a boss gave beside its drops (a boss core) to the run and to that boss's section, or to the one killed most. */
function add(made, source, id, amount) {
  made.set(id, (made.get(id) ?? 0) + amount);
  const sections = [...(groups.get(made)?.values() ?? [])];
  if (!sections.length) return;
  const named = sections.find(({ name }) => name.toLowerCase() === String(source ?? "").toLowerCase());
  const { items } = named ?? sections.reduce((best, section) => (section.kills > best.kills ? section : best));
  items.set(id, (items.get(id) ?? 0) + amount);
}

/** The sections of a run, as plain data: [{ name, kills, items: [[id, amount]] }]. */
const of = (made) => [...(groups.get(made)?.values() ?? [])].map(({ name, kills, items }) => ({ name, kills, items: [...items] }));

module.exports = { record, add, of, shareOut };
