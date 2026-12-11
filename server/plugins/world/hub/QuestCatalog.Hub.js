/**
 * The Idle World's quest catalogue for the Quest Broker (custom, not OSRS): every registered quest
 * is bought instead of played. Requirements are OSRS's own, read from the cache quest table (table
 * 0: requirement_stats as skill id/level pairs, requirement_quests as quest row ids,
 * requirement_questpoints, requirement_combat). The price is a coin sink set by the quest's
 * difficulty and length (PRICE), a miniquest at half; the hub's key quests keep their `unlocks`
 * text and icon (data/edgeville-hub.json).
 */
/** OSRS skill ids, as the cache quest table numbers them. */
const SKILL_NAMES = [
  "Attack", "Defence", "Strength", "Hitpoints", "Ranged", "Prayer", "Magic", "Cooking", "Woodcutting",
  "Fletching", "Fishing", "Firemaking", "Crafting", "Smithing", "Mining", "Herblore", "Agility", "Thieving",
  "Slayer", "Farming", "Runecraft", "Hunter", "Construction", "Sailing",
];
/** Coins by difficulty (Novice, Intermediate, Experienced, Master, Grandmaster, Special) and length (very short .. very long). */
const PRICE = {
  difficulty: [6_250, 37_500, 375_000, 3_750_000, 7_812_500, 500_000],
  length: [0.6, 1, 1.5, 2.2, 3],
  miniquest: 0.5,
  fallback: 62_500,
};
const DIFFICULTY = ["Novice", "Intermediate", "Experienced", "Master", "Grandmaster", "Special"];
const QUEST_TABLE = 0;
const normalize = (value) => String(value).toLowerCase().replace(/[^a-z0-9]/g, "");
const first = (column) => (Array.isArray(column) ? column[0] : undefined);

/** Two significant figures: 1,320,000 -> 1,300,000. */
function round(value) {
  if (value <= 0) return 0;
  const step = 10 ** Math.max(0, Math.floor(Math.log10(value)) - 1);
  return Math.round(value / step) * step;
}

function priceOf(row) {
  if (!row) return PRICE.fallback;
  const difficulty = PRICE.difficulty[first(row.difficulty)] ?? PRICE.fallback;
  const length = PRICE.length[first(row.length)] ?? 1;
  return round(difficulty * length * (first(row.type) === 1 ? PRICE.miniquest : 1));
}

function tableRows(cache) {
  if (!cache?.getDbTableRows) return [];
  const columns = cache.getDbColumns(QUEST_TABLE);
  return cache.getDbTableRows(QUEST_TABLE).map((row) => {
    const data = { rowId: row.id };
    for (const name of columns) data[name] = row.column(cache.getDbColumn(QUEST_TABLE, name));
    return data;
  });
}

function skillsOf(row) {
  const pairs = row?.requirement_stats ?? [];
  const skills = {};
  for (let index = 0; index + 1 < pairs.length; index += 2) {
    const name = SKILL_NAMES[pairs[index]];
    if (name) skills[name] = Math.max(skills[name] ?? 0, pairs[index + 1]);
  }
  return skills;
}

/**
 * Every registered quest as a broker entry: { name, difficulty, price, unlocks, icon, skills, requires,
 * questPoints, combat }, cheapest first. `registered` is [{ name }]; `keyQuests` the hub's list.
 */
function build(cache, registered, keyQuests) {
  const rows = tableRows(cache);
  const byName = new Map(rows.map((row) => [normalize(first(row.displayname)), row]));
  // requirement_quests holds the required quests' db row ids (not their `id` column).
  const nameById = new Map(rows.map((row) => [row.rowId, first(row.displayname)]));
  const hub = new Map(keyQuests.map((quest) => [quest.name, quest]));
  const entries = registered.map(({ name }) => {
    const row = byName.get(normalize(name));
    const key = hub.get(name);
    const points = Number(first(row?.questpoints_override) ?? 0);
    const difficulty = DIFFICULTY[first(row?.difficulty)];
    const reason = first(row?.cr_recommendation_reason);
    const kind = first(row?.type) === 1 ? "Miniquest" : `${difficulty ?? "Quest"}${points ? `, ${points} QP` : ""}`;
    return {
      name,
      difficulty: first(row?.type) === 1 ? "Miniquest" : difficulty ?? null,
      price: priceOf(row),
      unlocks: key?.unlocks ?? (reason ? `${kind}. ${reason}` : `${kind}.`),
      icon: key?.icon,
      skills: skillsOf(row),
      requires: (row?.requirement_quests ?? []).map((id) => nameById.get(id)).filter(Boolean),
      questPoints: Number(first(row?.requirement_questpoints)) || 0,
      combat: Number(first(row?.requirement_combat)) || 0,
    };
  });
  return entries.sort((a, b) => a.price - b.price || a.name.localeCompare(b.name));
}

module.exports = { build, priceOf, skillsOf, tableRows, normalize, SKILL_NAMES, PRICE, DIFFICULTY };
