/**
 * The task list, built once from game data (data/tasks.json says how):
 * - Skills: every skill at each `skills.levels` level, and the total level milestones.
 * - Quests: every registered quest (the Quest Broker sells them all), its tier by the cache quest
 *   table's difficulty; a bought quest is a completed one.
 * - Bosses: per boss mastery boss, its three trials (Boss trials' `bosstrial:won`) and four stars.
 * - Combat: every combat achievement, at its own tier's points.
 * - Collection: slot milestones (each slot also pays by rarity, Collection.Tasks.js).
 * - General: the achievements left once boss kill counts, talents, prestige and levels go, the feat
 *   tasks that aren't already one of those or another tab's, and the sacrifice ranks.
 * - Trading (under General): the caravans' ranks, wagons, trips, finds, orders and treasures.
 * Each task is { id, name, description, category, tier, points, group } plus what checks it;
 * `satisfied(player, groups)` says which are done now, whether paid or not.
 */
const Common = require("./Common.Tasks");

const { DATA } = Common;
const CATEGORY = { skills: 1, quests: 2, bosses: 3, combat: 4, collection: 5, general: 6, trading: 6 };
const BOSS_PREFIX = { "DK: ": "Dagannoth ", "CM: ": "", "HM: ": "", "EM: ": "", "XM: ": "" };
const BOSS_SUFFIX = { "CM: ": " (Challenge Mode)", "HM: ": " (Hard Mode)", "EM: ": " (Entry Mode)", "XM: ": " (Expert Mode)" };
const TRIAL_ORDER = ["normal", "hard", "master"];

const Tracker = () => require("../../achievements/achievements/Tracker.Achievements");
const Feats = () => require("../../feats/Feats.plugin");
const CaData = () => require("../../achievements/combatachievements/Data.CombatAchievements");
const CaProgress = () => require("../../achievements/combatachievements/Progress.CombatAchievements");
const MasteryData = () => require("../../bossmastery/mastery/Data.BossMastery");
const QuestCatalog = () => require("../../world/hub/QuestCatalog.Hub");

let base = null;
let quests = null;
let all = null;

const slug = (text) => String(text).toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
const fmt = (value) => value.toLocaleString("en-US");

/** "Nightmare, The" -> "The Nightmare", "DK: Rex" -> "Dagannoth Rex", "HM: Theatre of Blood" -> "Theatre of Blood (Hard Mode)". */
function bossName(boss) {
  let name = boss;
  let suffix = "";
  for (const [prefix, replacement] of Object.entries(BOSS_PREFIX)) {
    if (!name.startsWith(prefix)) continue;
    suffix = BOSS_SUFFIX[prefix] ?? "";
    name = replacement + name.slice(prefix.length);
  }
  const trailing = /^(.*), The$/.exec(name);
  if (trailing) name = `The ${trailing[1]}`;
  return name + suffix;
}

function task(group, fields) {
  return { group, category: CATEGORY[group], points: Common.pointsOfTier(fields.tier), ...fields };
}

function skills() {
  const { Skill } = Common.core;
  const excluded = new Set(DATA.skills.excluded.map((key) => Skill[key]));
  const list = [];
  for (const skill of Skill.values()) {
    if (excluded.has(skill)) continue;
    const name = skill.getName();
    for (const [level, tier] of DATA.skills.levels) {
      list.push(task("skills", {
        id: `skill-${slug(name)}-${level}`, name: `Reach ${level} ${name}`, description: `Reach level ${level} in ${name}.`,
        tier, skill, level,
      }));
    }
  }
  for (const [level, tier] of DATA.skills.totalLevels) {
    list.push(task("skills", {
      id: `total-level-${level}`, name: `Reach total level ${fmt(level)}`, description: `Reach a total level of ${fmt(level)}.`,
      tier, totalLevel: level,
    }));
  }
  return list;
}

function bosses() {
  const list = [];
  for (const tier of MasteryData().TIERS) {
    for (const boss of tier.bosses) {
      const name = bossName(boss);
      for (const entry of DATA.bosses.tasks) {
        list.push(task("bosses", {
          id: `boss-${slug(boss)}-${entry.key}`, name: entry.name.replace("{boss}", name), description: entry.description.replace("{boss}", name),
          tier: entry.tier, boss, trial: entry.trial ?? null, stars: entry.stars ?? null,
        }));
      }
    }
  }
  return list;
}

function combat() {
  const { listTiers } = DATA.combat;
  return [...CaData().tasks().values()].sort((a, b) => a.tier - b.tier || a.id - b.id).map((entry) => task("combat", {
    id: `ca-${entry.id}`, name: entry.name, description: entry.description, tier: listTiers[entry.tier - 1], caId: entry.id,
  }));
}

function collection() {
  return DATA.collection.milestones.map(([slots, tier]) => task("collection", {
    id: `clog-${slots}`, name: `Fill ${fmt(slots)} collection log slots`, description: `Fill ${fmt(slots)} slots in your collection log.`,
    tier, slots,
  }));
}

/** A feat or achievement goal's "same as" key: two goals with one key count once. */
function goalKey(type, what, count) {
  return `${type}:${what ?? ""}:${count}`;
}

function general() {
  const rules = DATA.general;
  const list = [];
  const seen = new Set();
  const types = new Set(rules.achievementTypes);
  for (const entry of Tracker().ALL) {
    if (!types.has(entry.goal.type)) continue;
    seen.add(goalKey(entry.goal.type, null, entry.goal.count));
    list.push(task("general", {
      id: `ach-${entry.key}`, name: entry.name, description: `${entry.name}.`, tier: rules.achievementTiers[entry.tier], achievement: entry,
    }));
  }
  const skipSets = new Set(rules.featSkipSets);
  const skipTypes = new Set(rules.featSkipTypes);
  for (const set of Feats().DATA.sets) {
    if (skipSets.has(set.key)) continue;
    set.steps.forEach((step, stepIndex) => {
      step.tasks.forEach((goal, index) => {
        if (skipTypes.has(goal.type)) return;
        const what = goal.counter ?? goal.match ?? goal.category ?? null;
        const same = rules.featSameAs[`${goal.type}:${what}`];
        const key = same ? goalKey(same, null, goal.count) : goalKey(goal.type, what, goal.count);
        if (seen.has(key)) return;
        seen.add(key);
        list.push(task("general", {
          id: `feat-${set.key}-${stepIndex}-${index}`, name: goal.label, description: `${goal.label} (${set.name}).`,
          tier: rules.featTiers[stepIndex], feat: goal,
        }));
      });
    });
  }
  for (const [rank, tier] of rules.sacrificeRanks) {
    list.push(task("general", {
      id: `sacrifice-rank-${rank}`, name: `Reach sacrifice rank ${rank}`, description: `Reach rank ${rank} at the sacrifice altar.`,
      tier, sacrificeRank: rank,
    }));
  }
  return list;
}

function trading() {
  if (!require("../../idleworld/IdleWorld").active()) return [];
  const { ranks, names, rankNames, goals } = DATA.trading;
  return [
    ...goals.flatMap(({ goal, steps }) => steps.map(([count, tier, name]) => task("trading", { id: `trade-${goal}-${count}`, name, description: `${name} (Trading).`, tier, goal, count }))),
    ...Object.entries(names).flatMap(([key, name]) => ranks.map((rank) => task("trading", {
      id: `trade-${key}-${rank}`, name: `${rankNames[rank - 1]} of ${name}`, description: `Reach ${rankNames[rank - 1]} with ${name} (Trading).`, tier: rank, goal: key, count: rank,
    }))),
  ];
}

/** Registered quests by name with the cache quest table's difficulty. */
function questTasks(player) {
  const request = Common.ask("quests:admin", { player });
  if (!Array.isArray(request.quests) || !request.quests.length) return null;
  const catalog = QuestCatalog();
  const rows = catalog.tableRows?.(Common.core.CacheDefinitions) ?? [];
  const first = (column) => (Array.isArray(column) ? column[0] : undefined);
  const byName = new Map(rows.map((row) => [catalog.normalize(first(row.displayname)), row]));
  return request.quests.map((quest) => {
    const row = byName.get(catalog.normalize(quest.name));
    const miniquest = first(row?.type) === 1;
    const difficulty = catalog.DIFFICULTY[first(row?.difficulty)] ?? null;
    const tier = miniquest ? DATA.quests.miniquestTier : DATA.quests.tiers[difficulty] ?? 1;
    return task("quests", {
      id: `quest-${quest.key}`, name: `Complete ${quest.name}`,
      description: `Complete ${quest.name}${miniquest ? " (miniquest)" : difficulty ? ` (${difficulty})` : ""}. Bought quests count.`,
      tier, questKey: quest.key,
    });
  }).sort((a, b) => a.tier - b.tier || a.name.localeCompare(b.name));
}

/** Every task, in list order: Skills, Quests, Bosses, Combat, Collection, General. */
function tasks(player = null) {
  base ??= { skills: skills(), bosses: bosses(), combat: combat(), collection: collection(), general: general(), trading: trading() };
  if (!quests && player) quests = questTasks(player);
  if (!all || (quests && !all.quests)) {
    all = [...base.skills, ...(quests ?? []), ...base.bosses, ...base.combat, ...base.collection, ...base.general, ...base.trading];
    all.quests = Boolean(quests);
    all.byId = new Map(all.map((entry) => [entry.id, entry]));
  }
  return all;
}

const byId = (id, player = null) => tasks(player).byId.get(id) ?? null;

/** Stars a boss has: boss mastery's answer, else its milestones reached at the boss log count. */
function starsOf(player, boss) {
  const request = Common.ask("boss-mastery:stars", { player, boss, stars: null });
  if (Number.isInteger(request.stars)) return request.stars;
  const kills = Common.ask("combat-achievements:count", { player, monster: boss, total: null }).total;
  return MasteryData().reached(Number(kills) || 0, boss);
}

/** The best trial difficulty won against a boss: what Tasks heard, and Boss trials' own answer. */
function trialOf(player, boss) {
  const saved = player.getAttribute(Common.TRIALS_ATTRIBUTE) ?? {};
  const asked = Common.ask("bosstrial:wins", { player, wins: {} }).wins ?? {};
  const rank = (value) => TRIAL_ORDER.indexOf(String(value ?? ""));
  return Math.max(rank(saved[boss]), rank(asked[boss]));
}

function questStates(player) {
  const request = Common.ask("quests:admin", { player });
  return new Map((request.quests ?? []).map((quest) => [quest.key, quest.complete === true]));
}

/** The ids of tasks done now in the given groups (all when none given). */
function satisfied(player, groups = null) {
  const wanted = groups ? new Set(groups) : null;
  const list = tasks(player).filter((entry) => !wanted || wanted.has(entry.group));
  const skills = player.getSkillManager();
  const total = skills.getTotalLevel();
  let questsDone = null;
  let slots = null;
  let trials = null;
  const stars = new Map();
  const done = new Set();
  for (const entry of list) {
    let ok = false;
    switch (entry.group) {
      case "skills":
        ok = entry.totalLevel ? total >= entry.totalLevel : skills.getMaxLevel(entry.skill) >= entry.level;
        break;
      case "quests":
        questsDone ??= questStates(player);
        ok = questsDone.get(entry.questKey) === true;
        break;
      case "bosses":
        if (entry.trial) {
          trials ??= new Map();
          if (!trials.has(entry.boss)) trials.set(entry.boss, trialOf(player, entry.boss));
          ok = trials.get(entry.boss) >= TRIAL_ORDER.indexOf(entry.trial);
        } else {
          if (!stars.has(entry.boss)) stars.set(entry.boss, starsOf(player, entry.boss));
          ok = stars.get(entry.boss) >= entry.stars;
        }
        break;
      case "combat":
        ok = CaProgress().isComplete(player, entry.caId);
        break;
      case "collection":
        slots ??= Common.ask("collection-log:slots", { player, category: null, count: 0 }).count;
        ok = slots >= entry.slots;
        break;
      case "general":
        ok = generalDone(player, entry);
        break;
      case "trading":
        ok = Common.ask("trading:done", { player, goal: entry.goal, count: entry.count, answer: {} }).answer.done === true;
        break;
      default:
        ok = false;
    }
    if (ok) done.add(entry.id);
  }
  return done;
}

function generalDone(player, entry) {
  if (entry.achievement) {
    const [have, need] = Tracker().progress(player, entry.achievement);
    return have >= need;
  }
  if (entry.feat) {
    const [have, need] = Feats().progress(player, entry.feat);
    return have >= need;
  }
  if (entry.sacrificeRank) return (Number(player.getAttribute(Common.SACRIFICE_ATTRIBUTE)) || 0) >= entry.sacrificeRank;
  return false;
}

/** Hard-or-better trials won: the bosses whose best win is Hard or Master. */
function hardTrialWins(player) {
  const hard = TRIAL_ORDER.indexOf("hard");
  return MasteryData().TIERS.flatMap((tier) => tier.bosses).filter((boss) => trialOf(player, boss) >= hard).length;
}

module.exports = { tasks, byId, satisfied, hardTrialWins, bossName, starsOf, CATEGORY, TRIAL_ORDER };
