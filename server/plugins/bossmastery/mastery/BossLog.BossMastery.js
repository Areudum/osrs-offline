/**
 * The Boss log (Idle World, custom; the hub menu's "Boss log", ::bosslog): a grid of boss cards in
 * tabs by tier (raids and waves on their own), and a picked boss's details in their place. Drawn
 * with the design kit (designKit.js).
 *
 * - The cards: the boss's model (dimmed, with a padlock, while locked), its name, four stars and its
 *   kills; green with every star, its momentum on the model. As many as fit a page, with arrows. A
 *   symbols on the model are the combat styles to bring (Styles.BossMastery.js, a box in the details). A
 *   bar on top counts the bosses you can idle; under the cards a "?" explains the log (stars,
 *   momentum, drop rates) and a button sets the fight help: attack hints and live tiles, fixed tiles only, or off (a card's second option too).
 * - The details: the model with its stars, kills, kill-time medals (Medals.IdleWorld.js: the earned
 *   ones lit, your best, the next target), trial and momentum; Idling (what idling it is worth from
 *   your gear now: BossAway.IdleWorld.js kills an hour at the medal's idle speed (Barrows: full sets
 *   of the six brothers on their mounds an hour), supplies an hour, the gear switches from your
 *   inventory it fights with (GearSwitch.IdleWorld.js), how long your bank lasts and what runs out
 *   first, the next star at that rate); its uniques (Loot.BossMastery.js: its collection log page
 *   with drop rates and how many of each you have); the gear its first kill lets you wear
 *   (GearLock.BossMastery.js: a padlock on each until then, a tick after); and its other notable
 *   drops. No loot per hour: you judge that yourself.
 * - Trial readies the boss's trial (a locked boss's trial starts by attacking it), and reads Cancel
 *   while one is readied (Teleport and Idle cancel it too: the next fight is a normal, timed kill);
 *   Teleport goes there; Idle (an unlocked boss you can idle now) goes there, starts the autopilot on
 *   it and makes it safe to log out at once.
 */
const { createKitWindow, tint, fmt, fit, wrap, textWidth, SPRITE } = require("../../interface/designKit");
const Data = require("./Data.BossMastery");
const Styles = require("./Styles.BossMastery");
const Kills = require("./Kills.BossMastery");
const Loot = require("./Loot.BossMastery");
const IdleWorld = require("../../idleworld/IdleWorld");

const GROUP_ID = 30076;
const TAB_NAMES = [...Data.TIERS.map((tier) => `Tier ${tier.numeral}`), "Raids"];
const RAIDS_TAB = TAB_NAMES.length - 1;
/** The Echo bosses' tab, drawn by plugins/echogate (Idle World only). */
const ECHO_TAB = TAB_NAMES.length;
const echoView = () => (IdleWorld.active() ? require("../../echogate/echogate/View.EchoGate") : null);
const onEcho = (view) => view.tab === ECHO_TAB && !view.help && echoView() !== null;
const echoParts = () => ({ planOf, besideOf, drawMedals, drawHour, drawDrop });
const HOUR = 3_600_000;
const MOMENTUM_HOURS = 24;
/** Cards a page holds at most, and the uniques and other drops a boss lists. */
const CARD_SLOTS = 24;
const UNIQUE_SLOTS = 24;
const OTHER_SLOTS = Loot.OTHER_LIMIT;
const GEAR_SLOTS = 24;
const STARS = 4;
/** A card: `foot` px under the model for its name (two lines) and its row of stars and kills. */
const CARD = { height: 138, minHeight: 112, minWidth: 108, gap: 6, foot: 54 };
const COUNT_BAR = 18;
/** A list of uniques longer than this shows as icons with their rates. */
const NAMED_UNIQUES = 10;

const COLOR = { orange: 0xff981f, gold: 0xffe45c, muted: 0xa79c84, red: 0xff6a5a, green: 0x58d158, bronze: 0xd08a4a, silver: 0xc8ccd4, golden: 0xffd700 };
const colour = tint;
const label = (text) => tint("muted", text);
const clamp = (value, low, high) => Math.max(low, Math.min(high, value));
/** The cache's tick sprite (unlocked gear's mark). */
const tickSprite = () => api?.core?.CacheDefinitions?.getSpriteId?.("tick") ?? -1;

// ---------------------------------------------------------------- the bosses

const BOSSES = Data.TIERS.flatMap((tier) => tier.bosses.map((name) => ({ name, tier, tab: Data.isRaid(name) ? RAIDS_TAB : tier.index })))
  .map((boss, index) => ({ ...boss, key: index + 1 }));
const byKey = (key) => BOSSES.find((boss) => boss.key === key);
const onTab = (tab) => BOSSES.filter((boss) => boss.tab === tab);
let api;

const plural = (count, word) => `${fmt(count)} ${word}${count === 1 ? "" : "s"}`;
const hoursText = (ms) => {
  const minutes = Math.round(ms / 60_000);
  return minutes >= 60 ? `${Math.floor(minutes / 60)}h ${minutes % 60}m` : `${minutes}m`;
};

function ask(name, request) {
  api.emitCustomEvent(name, request);
  return request;
}

/** Momentum stored for the boss (ms), 0 outside the Idle World. */
const momentumOf = (player, boss) => Number(ask("idleworld:momentum", { player, boss, ms: 0 }).ms) || 0;
const trialOf = (player, boss) => ask("boss-trial:status", { player, boss, unlocked: true, hasTrial: false, wins: {}, sticky: 0, hints: true, readied: false, readyDifficulty: null });
/** The quest the boss is still locked behind (Quests.BossMastery.js), or null. */
const questOf = (player, boss) => ask("boss-quest:lock", { player, boss, lock: null }).lock?.quest ?? null;
/** Kill-time medals (Idle World): Medals.IdleWorld.js, or null when it can't load. */
const Medals = () => {
  try {
    return require("../../idleworld/Medals.IdleWorld");
  } catch {
    return null;
  }
};
const hintsOn = (player) => trialOf(player, BOSSES[0].name).hints !== false;
/** The boss coach (plugins/bosscoach): a boss's lesson, and the fixed tiles' switch. */
const lessonOf = (player, boss) => ask("boss-coach:status", { player, boss, has: false, steps: 0, on: false, learned: false, parts: 1, partsDone: 0 });
const tilesOn = (player) => ask("boss-coach:tiles", { player, on: null }).on === true;
/** How much help fights give: everything, only the fixed tiles (Hard trials allow them), or nothing. */
const HELP_LEVELS = [
  { words: "all", hints: true, tiles: true, says: "Fight help: all. Attack hints, and tiles for where to stand and what to dodge." },
  { words: "tiles", hints: false, tiles: true, says: "Fight help: tiles only. No hints or warnings, so a trial win counts as Hard." },
  { words: "off", hints: false, tiles: false, says: "Fight help: off. A trial win counts as Hard." },
];
const helpLevel = (player) => (hintsOn(player) ? 0 : tilesOn(player) ? 1 : 2);
/** The boss's NPC: the monster its name stands for (the Dagannoth Kings), else its teleport's. */
const npcOf = (boss) => (Data.DATA.npcs?.[boss] ? ask("teleports:boss-npc", { boss: Data.DATA.npcs[boss], byName: true, npcId: null }).npcId : null)
  ?? ask("teleports:boss-npc", { boss: Data.teleportName(boss), npcId: null }).npcId
  ?? ask("teleports:boss-npc", { boss, npcId: null }).npcId;

/** The monster whose model a card shows: the boss's own, else a stand-in (`models`) for a raid, wave or chest. */
function modelOf(boss) {
  const own = npcOf(boss);
  if (Number.isInteger(own)) return own;
  const stand = Data.DATA.models?.[boss];
  if (Number.isInteger(stand)) return stand;
  return stand ? ask("teleports:boss-npc", { boss: stand, byName: true, npcId: null }).npcId : null;
}
const shortName = (boss) => boss.replace(/^(.*), The$/, "The $1");
const itemName = (itemId) => api.core.ItemDefinition.forId(itemId)?.getName?.() ?? `Item ${itemId}`;

/**
 * The NPC an idle run of the boss fights: its own, else a set boss's first member (Barrows: the
 * brothers on their mounds, BossAway.IdleWorld.js `setOf`, Idle World only); null when it has none.
 */
function idleNpcOf(boss) {
  const own = npcOf(boss);
  if (Number.isInteger(own)) return own;
  try {
    return require("../../idleworld/BossAway.IdleWorld").setOf(boss)?.npcId ?? null;
  } catch {
    return null;
  }
}

/** A switch line's room: one line of the Idling block on a phone upright (its blocks side by side). */
const SWITCH_WIDTH = 205;

/**
 * The inventory switches an idle plan's fight uses (GearSwitch.IdleWorld.js), each on one line: as
 * many of the fights it's for as fit ("Trident of the Swamp for the Olm's right claw (+2 more)"); [] when none.
 */
function switchTextsOf(fight) {
  let GearSwitch;
  try {
    GearSwitch = require("../../idleworld/GearSwitch.IdleWorld");
  } catch {
    return [];
  }
  return GearSwitch.switchEntries(fight).map((entry) => {
    const more = entry.names.length > 1 ? ` +${entry.names.length - 1}` : "";
    const first = String(entry.names[0]).replace(/^the /, "");
    // Short of room: the weapon's name before "of" ("Trident" for the Trident of the Swamp).
    const short = entry.label.split(" of ")[0];
    const forms = entry.all ? [entry.label] : [
      GearSwitch.entryText(entry, 2), GearSwitch.entryText(entry, 1), `${entry.label}: ${first}${more}`,
      ...(short !== entry.label ? [`${short}: ${first}${more}`] : []), `${entry.label} (${entry.names.length} fights)`,
    ];
    return forms.find((text) => textWidth(`Switch: ${text}`) <= SWITCH_WIDTH) ?? fit(entry.label, SWITCH_WIDTH - textWidth("Switch: "));
  });
}

/** What idling the boss is worth now (BossAway.IdleWorld.js), or null when there's no NPC to work it out on. */
function planOf(player, boss, options = {}, npcId = idleNpcOf(boss)) {
  if (!Number.isInteger(npcId)) return null;
  try {
    return require("../../idleworld/BossAway.IdleWorld").plan(player, npcId, options);
  } catch {
    return null;
  }
}

/**
 * The companion's part in idling this boss ("companion:idle-side", plugins/companion), or null without one:
 * { name, joins, why, alone, together } with `alone` and `together` the plans without and with it.
 */
function besideOf(player, boss, plan, npcId = idleNpcOf(boss)) {
  const { side } = ask("companion:idle-side", { player, boss, side: null });
  if (!side) return null;
  if (!side.team) return { ...side, alone: plan, together: null };
  return { ...side, alone: side.joins ? planOf(player, boss, { team: null }, npcId) : plan, together: side.joins ? plan : planOf(player, boss, { team: side.team }, npcId) };
}

const amount = (value) => (value >= 10 ? fmt(value) : value > 0 && value < 0.1 ? "<0.1" : value.toFixed(1).replace(/\.0$/, ""));
const POTION = /potion|restore|antifire|anti-?venom|antidote|brew/i;
/**
 * The comparison table's rows: [{ name, cells, best }], a cell per plan. Supplies by the item: whole
 * potions (4 doses) and the best food in the bank. The companion's own ammo and runes come last.
 */
function tableOf(plans, name) {
  const rows = [
    { name: plans[0].fight.set && !/ \(Echo\)$/.test(plans[0].fight.boss) ? "Sets" : "Kills", cells: plans.map((plan) => plan.fight.killsPerHour.toFixed(1)), strong: true },
  ];
  const keys = [...new Set(plans.flatMap((plan) => plan.perHour.map((entry) => entry.key)))];
  for (const key of keys) {
    const entries = plans.map((plan) => plan.perHour.find((entry) => entry.key === key) ?? null);
    const one = entries.find(Boolean);
    const words = key === "food" ? (one.itemId ? itemName(one.itemId) : "Food (hitpoints)") : one.label.split(" and ")[0];
    rows.push({ name: POTION.test(words) && one.itemId ? `${words.replace(/ potion$/i, "")} potions` : words, cells: entries.map((entry) => (entry ? amount(entry.perHour / entry.each) : "0")) });
  }
  const theirs = new Map();
  plans.forEach((plan, index) => {
    for (const part of plan.fight.companion?.parts ?? []) for (const entry of part.use.values()) {
      const words = entry.label ?? (entry.id > 0 ? itemName(entry.id) : "charges");
      if (!theirs.has(words)) theirs.set(words, plans.map(() => 0));
      theirs.get(words)[index] += (entry.perKill * plan.fight.killsPerHour) / (entry.unit ?? 1);
    }
  });
  for (const [words, cells] of theirs) rows.push({ name: `${name}: ${words}`, cells: cells.map((cell) => (cell > 0 ? amount(cell) : "-")) });
  rows.push({ name: "Bank lasts", cells: plans.map((plan) => (plan.lastsMs === null ? "for good" : hoursText(plan.lastsMs))) });
  return rows;
}

/** The supplies an hour, short, in the unit each pool counts. */
function suppliesLine(plan) {
  if (!plan?.perHour?.length) return "none";
  return plan.perHour.map((entry) => {
    if (entry.label === "food") return `${fmt(entry.perHour)} HP of food`;
    if (/restore|Prayer potion/.test(entry.label)) return `${fmt(entry.perHour)} prayer points`;
    // A weapon's charges (a trident's, a tome's), short: the switch line already names the weapon.
    if (/ charges$/.test(entry.label)) return `${fmt(entry.perHour)} charges`;
    return `${fmt(entry.perHour)} ${entry.label}`;
  }).join(", ");
}

function trialLine(trial, unlocked, lesson = false) {
  if (lesson) return "lesson running";
  if (trial.readied) return colour(COLOR.orange, `ready (${trial.readyDifficulty ?? "Normal"}), next fight is a trial`);
  if (!trial.hasTrial) return unlocked ? "unlocked by kill count" : (trial.unlockText ? `unlock: ${trial.unlockText}` : `no trial yet: unlocks at ${plural(trial.unlockKills, "kill")}`);
  const won = ["master", "hard", "normal"].find((difficulty) => trial.wins?.[difficulty]);
  if (won) return `won${won === "normal" ? "" : ` (${won === "hard" ? "Hard" : "Master"})`}`;
  return `not won yet${trial.sticky > 0 ? ` (it's ${fmt(trial.sticky)} HP down)` : ""}`;
}

/** The star rewards, short: what stars 2, 3 and 4 give in the Idle World (the (?) help). */
function rewardsLine() {
  const hard = Data.STARS.variantStars?.Hard ?? 2;
  return `${hard} stars: its Hard variant and fewer supplies. ${Data.STARS.trophy?.star ?? 3}: its Elite variant and trophy. `
    + `${Data.STARS.shinyStar ?? 4}: a shiny pet (a Shiny pet dye for a boss with no pet).`;
}

/**
 * The kill-time medals line for the Status block: "Bronze Silver Gold  Best 1:58, silver at 1:45",
 * the earned medals lit; null for a boss with no medals (and outside the Idle World).
 */
function medalsLine(player, boss) {
  return Medals()?.boardLine(player, boss) ?? null;
}

/**
 * A boss's details: its title, the Status and Idling blocks' lines (unwrapped), the idle plan the
 * Idle button goes by, and `description` (every line, for the tests and anything that wants text).
 */
function panelOf(player, boss, withPlan = true) {
  const kills = Kills.killsOf(player, boss.name);
  const line = Data.milestonesOf(boss.name);
  const stars = Data.reached(kills, boss.name);
  const veteran = Data.veteranMark(kills, boss.name);
  const trial = trialOf(player, boss.name);
  const unlocked = trial.unlocked !== false;
  const quest = questOf(player, boss.name);
  const next = Data.nextMilestone(kills, boss.name);
  const momentum = momentumOf(player, boss.name);
  const status = [
    ...(quest ? [`${label("Quest:")} ${colour(COLOR.red, `needs ${quest}`)}`] : []),
    `${label("Trial:")} ${trialLine(trial, unlocked, lessonOf(player, boss.name).on)}`,
    `${label("Kills:")} ${fmt(kills)}${veteran ? `  ${colour(COLOR.green, `Veteran's Mark +${veteran}% drops`)}` : ""}`,
    `${label("Stars:")} ${stars} of ${line.length}${next === null ? ", all reached" : `, next at ${fmt(next)} kills`}`,
  ];
  if (momentum > 0) status.push(`${label("Momentum:")} ${colour(COLOR.green, hoursText(momentum))} of +25% idle kill speed`);
  const plan = withPlan && unlocked ? planOf(player, boss.name) : null;
  const beside = plan?.canIdle ? besideOf(player, boss.name, plan) : null;
  const idling = [];
  // The kill-time medal's share of the idle speed (Medals.IdleWorld.js), null for a boss with no medals.
  const speed = unlocked ? Medals()?.speedOf(player, boss.name) ?? null : null;
  if (quest) {
    idling.push(`Locked: buy ${quest} at the Quest Broker first. Then you can teleport here, practise its trial and kill it.`);
  } else if (!unlocked) {
    idling.push(trial.hasTrial === false
      ? `To unlock idling: ${trial.unlockText ?? `get ${plural(trial.unlockKills, "kill")}`}.`
      : "Kill it yourself once to idle it. Its trial is only practice: you can't lose, but a win there doesn't count.");
  } else if (plan && !plan.canIdle) {
    idling.push(`${colour(COLOR.red, "Idle locked:")} ${plan.reason}`);
    if (speed) idling.push(`${label("Idle speed:")} ${speed.text}`);
  } else if (plan) {
    const rate = plan.fight.killsPerHour;
    if (speed) idling.push(`${label("Idle speed:")} ${speed.text}`);
    idling.push(`${label(plan.fight.set ? "Sets an hour:" : "Kills an hour:")} ${rate.toFixed(1)}${momentum > 0 ? ` (${(rate * 1.25).toFixed(1)} with momentum)` : ""}`);
    idling.push(`${label("Supplies an hour:")} ${suppliesLine(plan)}`);
    // Gear switches from the inventory the idle maths fight with (GearSwitch.IdleWorld.js).
    for (const text of switchTextsOf(plan.fight)) idling.push(`${label("Switch:")} ${text}`);
    idling.push(`${label("Bank lasts:")} ${plan.lastsMs === null ? "for good" : `${hoursText(plan.lastsMs)}${plan.runsOut ? ` (${/ charges$/.test(plan.runsOut) ? "charges" : plan.runsOut} first)` : ""}`}`);
    if (next !== null && rate > 0) idling.push(`${label("Next star:")} in ${hoursText(((next - kills) / rate) * HOUR)}`);
  } else if (withPlan) {
    idling.push("Can't be idled here.");
  }
  // Lines other content adds to a boss's details (a raid run's best tier and time, its purple chances).
  ask("boss-log:details", { player, boss: boss.name, status, idling, unlocked });
  const medals = medalsLine(player, boss.name);
  return {
    title: shortName(boss.name), kills, stars, starsOf: line.length, next, momentum, veteran, trial, speed,
    from: stars ? line[stars - 1] : 0,
    status, idling, medals,
    description: [...status, ...(medals ? [medals] : []), ...idling].join("<br>"),
    plan,
    beside,
    unlocked,
    quest,
  };
}

/** What a card shows: whether it has every star, its name, stars, kills, lock and momentum. */
function cardOf(player, boss) {
  const kills = Kills.killsOf(player, boss.name);
  const line = Data.milestonesOf(boss.name);
  const stars = Data.reached(kills, boss.name);
  const trial = trialOf(player, boss.name);
  const locked = trial.unlocked === false;
  const momentum = locked ? 0 : momentumOf(player, boss.name);
  return {
    maxed: stars >= line.length,
    name: shortName(boss.name),
    quest: questOf(player, boss.name),
    stars, starsOf: line.length, kills, locked, momentum,
    npcId: modelOf(boss.name),
  };
}

/** All the cards in the log (for the tests and anything that wants the whole list). */
function rows(player) {
  return BOSSES.map((boss) => ({ id: boss.key, tab: boss.tab, ...cardOf(player, boss) }));
}

const unlockedOn = (player, bosses) => bosses.filter((boss) => trialOf(player, boss.name).unlocked !== false).length;

// ---------------------------------------------------------------- the cards

/** Cards across and down for the room under the count bar. */
function gridFor(width, room) {
  const columns = clamp(Math.floor((width + CARD.gap) / (CARD.minWidth + CARD.gap)), 3, 8);
  const lower = room - COUNT_BAR - CARD.gap;
  const rows = clamp(Math.round((lower + CARD.gap) / (CARD.height + CARD.gap)), 1, Math.floor(CARD_SLOTS / columns));
  return { columns, rows, perPage: columns * rows, height: clamp(Math.floor((lower - (rows - 1) * CARD.gap) / rows), CARD.minHeight, CARD.height + 20) };
}

/** A card's kills: "160 kc" when that fits beside the stars, else the number. */
function killsText(kills, room) {
  const long = `${fmt(kills)} kc`;
  return textWidth(long) <= room ? long : fit(fmt(kills), room);
}

function drawCard(cell, player, boss) {
  const card = cardOf(player, boss);
  const { width, height } = cell;
  cell.panel(0, 0, width, height, card.maxed ? "done" : "card");
  cell.npc(card.npcId, 4, 4, width - 8, height - CARD.foot, { locked: card.locked });
  Styles.drawSymbols(cell, boss.name, width - 5, height - CARD.foot + 1);
  if (card.quest) cell.badge("Quest", 6, 6, { look: "danger" });
  else if (card.momentum > 0) cell.badge(`+${Math.ceil(card.momentum / HOUR)}h`, 6, 6);
  cell.text(card.name, 3, height - CARD.foot + 5, width - 6, 28, { font: "small", color: "orange", align: "centre", lines: 2 });
  cell.stars(card.stars, STARS, 6, height - 18, 13);
  const left = 6 + STARS * 14 + 2;
  cell.text(killsText(card.kills, width - left - 6), left, height - 19, width - left - 6, 15, { font: "small", align: "right", color: card.kills ? "text" : "muted" });
  cell.hit(0, 0, width, height, () => pick(player, boss), { go: true, second: () => { pick(player, boss); changeHelp(player); } });
}

function drawCards(pen, ctx) {
  const { player, view } = ctx;
  const unlocked = unlockedOn(player, BOSSES);
  pen.bar(0, 0, pen.width, COUNT_BAR, unlocked / BOSSES.length, { words: `${unlocked} of ${BOSSES.length} bosses unlocked for idling` });
  pen.space(COUNT_BAR + CARD.gap);
  const grid = view.grid = gridFor(ctx.width, ctx.room);
  const list = onTab(view.tab);
  view.page = clamp(view.page ?? 0, 0, Math.ceil(list.length / grid.perPage) - 1);
  pen.grid(list.slice(view.page * grid.perPage, (view.page + 1) * grid.perPage), { ...grid, gap: CARD.gap }, (cell, boss) => drawCard(cell, player, boss));
  return pen.y - CARD.gap;
}

// ---------------------------------------------------------------- a boss's details

/** A label and its value on one line; a value too long for that goes under its label. */
function row(pen, name, value, { color = "text" } = {}) {
  const words = String(value);
  if (textWidth(name, 495) + textWidth(words, 495) + 16 <= pen.width) return pen.line(name, { color: "muted", right: words, rightColor: color });
  return pen.line(`${label(name)} ${words}`, { color, lines: 3 });
}

/** The detail lines "Name: value" (the ones other content adds too), each as a row. */
function rowOf(pen, line) {
  const found = /^<col=[0-9a-f]+>([^<:]{2,24}):<\/col>\s*(.+)$/s.exec(line);
  return found ? row(pen, found[1], found[2]) : pen.line(line, { lines: 3 });
}

/** Three medals side by side, the earned ones lit, each over its time. */
function drawMedals(pen, player, boss) {
  const times = Medals()?.timesOf(boss);
  if (!times || !medalsLine(player, boss)) return;
  const names = ["bronze", "silver", "gold"];
  const have = names.indexOf(Medals().medalOf(player, boss));
  pen.grid(names, { columns: 3, height: 34, gap: 4 }, (cell, name, index) => {
    const lit = index <= have;
    cell.framed(0, 0, cell.width, 34, lit ? 0x332a19 : 0x1a1713, lit ? COLOR[name === "gold" ? "golden" : name] : 0x4a4235);
    cell.text(name[0].toUpperCase() + name.slice(1), 2, 3, cell.width - 4, 14, { font: "small", align: "centre", color: lit ? COLOR[name === "gold" ? "golden" : name] : "muted" });
    cell.text(Medals().clock(times[name], true), 2, 17, cell.width - 4, 14, { font: "small", align: "centre", color: lit ? "text" : "muted" });
  });
  pen.space(-2);
  const best = Medals().bestOf(player, boss);
  row(pen, "Your best", best ? Medals().clock(best) : "none yet");
}

function drawHero(pen, player, boss, panel) {
  const wide = pen.width >= 600;
  const well = wide ? 200 : 164;
  pen.card({ pad: 8 }, (card) => {
    const c = card.at(well + 12, 0);
    c.stars(panel.stars, panel.starsOf, 0, 0, 20);
    c.text(panel.next === null ? "All stars" : `Next at ${fmt(panel.next)}`, 90, 0, c.width - 90, 20, { align: "right", color: panel.next === null ? "lime" : "muted" });
    c.space(26);
    c.progress(panel.next === null ? 1 : (panel.kills - panel.from) / (panel.next - panel.from), { tone: "gold", height: 16, words: `${fmt(panel.kills)} kills` });
    if (panel.veteran) c.line(`Veteran's Mark: +${panel.veteran}% drops`, { color: "lime" });
    c.space(2);
    drawMedals(c, player, boss.name);
    // The trial, then what other content says (a raid's best run and purple chance).
    for (const line of panel.status) if (!/(Kills|Stars|Momentum):/.test(line)) rowOf(c, line);
    if (panel.momentum > 0) {
      c.space(4);
      c.progress(panel.momentum / (MOMENTUM_HOURS * HOUR), { height: 16, words: `Momentum +25%: ${hoursText(panel.momentum)}` });
    }
    const height = Math.max(140, c.y);
    card.npc(modelOf(boss.name), 0, 0, well, height, { locked: !panel.unlocked });
    return height;
  });
}

/** Why the companion doesn't come, or that it does. */
function besideText({ name, joins, why }) {
  if (why === "inside") return `${name} can't come inside.`;
  if (why === "first") return `${name} joins once you've killed it yourself.`;
  if (why) return `${name} needs a weapon first (::companion).`;
  return joins ? `${name} teleports there with you.` : `${name} stays home.`;
}

/** The companion's switch, then what an hour gives and uses: alone, and with it when it could come. */
function drawHour(pen, player, boss, panel) {
  const { beside, plan } = panel;
  if (beside) {
    const wide = 96;
    const top = pen.y;
    if (!beside.why) {
      pen.button(`Joins: ${beside.joins ? "on" : "off"}`, pen.width - wide, top, wide, 30, () => ask("companion:idle-side", { player, boss, set: !beside.joins, side: null }), { go: true, font: "body", tone: beside.joins ? "primary" : "normal" });
    }
    pen.text(besideText(beside), 0, top, pen.width - (beside.why ? 0 : wide + 8), 30, { color: beside.joins ? "lime" : "muted", lines: 2 });
    pen.space(36);
  }
  const both = beside?.alone?.canIdle && beside.together?.canIdle;
  const plans = both ? [beside.alone, beside.together] : [plan];
  const column = both ? 74 : 90;
  const left = pen.width - column * plans.length;
  pen.text("Every hour", 0, pen.y, left - 4, 15, { font: "small", color: "muted" });
  if (both) {
    const now = beside.joins ? 1 : 0;
    ["Alone", "Together"].forEach((words, index) => pen.text(words, left + index * column, pen.y, column, 15, { font: "small", align: "right", color: index === now ? "orange" : "muted" }));
  }
  pen.space(16);
  for (const { name, cells, strong } of tableOf(plans, beside?.name)) {
    pen.text(name, 0, pen.y, left - 4, 16, { color: "muted", cut: true });
    cells.forEach((cell, index) => pen.text(cell, left + index * column, pen.y, column, 16, {
      align: "right", font: strong ? "bold" : "body", color: both && index !== (beside.joins ? 1 : 0) ? "muted" : strong ? "yellow" : "text",
    }));
    pen.space(17);
  }
  pen.space(3);
}

function drawIdling(pen, player, boss, panel) {
  if (!panel.idling.length) return;
  pen.card({ look: panel.plan?.canIdle ? "card" : "off" }, (c) => {
    c.heading("Idling", panel.speed ? `${panel.speed.percent}% speed` : null, { rightColor: (panel.speed?.percent ?? 100) >= 100 ? "lime" : "muted" });
    if (panel.plan?.canIdle) drawHour(c, player, boss, panel);
    for (const line of panel.idling) {
      if (/Idle speed:/.test(line)) continue;
      // In the table.
      if (panel.plan?.canIdle && /(Supplies an hour|Sets an hour|Kills an hour|Bank lasts):/.test(line)) continue;
      rowOf(c, line);
    }
    if (panel.plan?.canIdle && panel.plan.lastsKills < 1) c.line(`Not enough ${panel.plan.runsOut} for one kill yet. Bank more first.`, { color: "red", lines: 2 });
    else if (panel.plan?.canIdle && panel.plan.runsOut) c.line(`${panel.plan.runsOut} runs out first.`, { color: "muted", lines: 2 });
    if (panel.plan?.canIdle && panel.momentum > 0) c.line("Momentum adds 25% to kills while it lasts.", { color: "muted", lines: 2 });
  });
}

/** A drop on its own card: picture, name, rate and how many you have. */
function drawDrop(cell, player, drop, counted) {
  const count = counted ? obtained(player, drop.itemId) : 0;
  cell.panel(0, 0, cell.width, cell.height, count > 0 ? "done" : "card");
  cell.item(drop.itemId, 4, Math.floor((cell.height - 32) / 2));
  const x = 46;
  cell.text(itemName(drop.itemId), x, 4, cell.width - x - 5, 15, { cut: true });
  cell.text(Loot.rateText(drop.rate), x, 20, cell.width - x - 5, 13, { font: "small", color: "muted" });
  if (count > 0) cell.text(`${fmt(count)} got`, x + 50, 20, cell.width - x - 55, 13, { font: "small", color: "lime", align: "right" });
}

/** A drop as its picture over its rate (a long list). */
function drawIcon(cell, player, drop, counted, rated) {
  const have = counted && obtained(player, drop.itemId) > 0;
  cell.panel(0, 0, cell.width, cell.height, have ? "done" : "card");
  cell.item(drop.itemId, Math.floor((cell.width - 36) / 2), rated ? 2 : 4);
  if (rated) cell.text(Loot.rateText(drop.rate), 1, 34, cell.width - 2, 14, { font: "small", align: "centre", color: have ? "lime" : "muted", cut: true });
}

function drawLoot(pen, ctx, loot, gear) {
  const { player } = ctx;
  const uniques = loot.uniques.slice(0, UNIQUE_SLOTS);
  const others = loot.others.slice(0, OTHER_SLOTS);
  // Rates that all vary (a chest's) aren't worth a word each.
  const drops = (list, named, counted, rated = list.some((drop) => drop.rate)) => (named
    ? pen.grid(list, { minWidth: 210, height: 38, gap: 4 }, (cell, drop) => drawDrop(cell, player, drop, counted))
    : pen.grid(list, { minWidth: 54, height: rated ? 50 : 40, gap: 4 }, (cell, drop) => drawIcon(cell, player, drop, counted, rated)));
  const have = loot.items.filter((itemId) => obtained(player, itemId) > 0).length;
  pen.space(4).heading("Uniques", loot.items.length ? `${have} / ${loot.items.length} logged` : null, { rightColor: have && have === loot.items.length ? "lime" : "muted" });
  if (uniques.length) drops(uniques, uniques.length <= NAMED_UNIQUES, true);
  else pen.line("None known", { color: "muted", gap: 4 });
  if (gear) {
    pen.space(4).heading("Unlocks gear", gear.beaten ? "Unlocked" : "On your first kill", { rightColor: gear.beaten ? "lime" : "muted" });
    pen.grid(gear.items.slice(0, GEAR_SLOTS), { minWidth: 44, height: 40, gap: 4 }, (cell, itemId) => {
      cell.panel(0, 0, cell.width, cell.height, gear.beaten ? "done" : "card");
      cell.item(itemId, Math.floor((cell.width - 36) / 2), 4, { faint: !gear.beaten });
      cell.sprite(gear.beaten ? tickSprite() : SPRITE.lock, cell.width - 16, 2, 14, 14);
    });
  }
  if (others.length) {
    pen.space(4).heading("Other drops");
    drops(others, uniques.length <= NAMED_UNIQUES, false);
  }
}

function obtained(player, itemId) {
  return ask("collection-log:obtained", { player, itemId, count: 0 }).count || 0;
}

/** The boss's gear and whether it's unlocked ("gear-locks:boss"), or null when it has none. */
function gearOf(player, boss) {
  const request = ask("gear-locks:boss", { player, boss, items: null, beaten: false });
  return request.items?.length ? { items: request.items, beaten: request.beaten === true } : null;
}

/** "Learn this boss": how long its lesson is, and the button that takes you there and starts it. */
function drawLesson(pen, player, boss, panel) {
  const lesson = lessonOf(player, boss.name);
  if (!lesson.has || panel.quest) return;
  pen.card({ pad: 8 }, (card) => {
    const wide = 96;
    card.button(lesson.on ? "Stop" : "Learn", card.width - wide, 0, wide, 30, () => clickLearn(player), { go: true, font: "body", tone: lesson.on ? "danger" : "primary" });
    card.text(lesson.on ? "Lesson running" : lessonLine(lesson), 0, 0, card.width - wide - 8, 30, { lines: 2 });
    return 30;
  });
}

function drawBoss(pen, ctx, boss) {
  const panel = ctx.panel = panelOf(ctx.player, boss);
  drawHero(pen, ctx.player, boss, panel);
  drawLesson(pen, ctx.player, boss, panel);
  Styles.drawBring(pen, boss.name);
  drawIdling(pen, ctx.player, boss.name, panel);
  drawLoot(pen, ctx, Loot.lootOf(api, boss.name, npcOf(boss.name)), gearOf(ctx.player, boss.name));
  return pen.y - 4;
}

/** The (?) help: what the log's numbers mean, once instead of on every boss. */
function helpLines() {
  return [
    `${label("Trials:")} practice. Tap Trial, then attack the boss: you can't lose, and its damage stays for 30 minutes. A win doesn't unlock idling.`,
    `${label("Idle:")} kill a boss yourself once and it opens. It sends you to the boss and keeps fighting it while you're away, on your bank's supplies.`,
    `${label("Quest:")} a boss marked Quest opens once you buy that quest at the Quest Broker.`,
    `${label("Stars:")} they come with kills. ${rewardsLine()} Past the last, Veteran's Mark adds to its drop rates.`,
    `${label("Momentum:")} each kill you make yourself stores 1h of +25% idle kill speed for that boss (up to 24h).`,
    ...(Medals() ? [`${label("Medals:")} ${Medals().helpLine()}`] : []),
    `${label("Symbols:")} the sword, bow and hat on a boss are the styles to bring: melee, Ranged, Magic. More than one: bring them all.`,
    `${label("Drop rates:")} these are base rates per kill, before drop-rate bonuses; a chest's or reward roll's vary.`,
    `${label("Tiles:")} green is stand here, blue is go here next, red is stay off. Red lights up just before an attack lands.`,
    `${label("Learn:")} a practice fight in a few short steps, one attack at a time. You can't lose anything.`,
    `${label("Fight help:")} under the cards: all, tiles only, or off. A Hard or Master trial win needs tiles only or off.`,
  ];
}

function drawHelp(pen) {
  for (const line of helpLines()) {
    const [, name, words] = /^<col=[0-9a-f]+>([^<]+):<\/col> (.*)$/s.exec(line);
    pen.card({}, (c) => c.line(name, { font: "bold", color: "orange", gap: 2 }).line(words, { lines: 6 }));
  }
}

// ---------------------------------------------------------------- the window

const kit = createKitWindow({
  groupId: GROUP_ID,
  title: (player, { view }) => (view.help ? "How it works" : onEcho(view) ? echoView().title(view) ?? "Boss log" : byKey(view.selected)?.name ? shortName(byKey(view.selected).name) : "Boss log"),
  desktop: { maxWidth: 760, maxHeight: 700 },
  secondAction: "Fight help",
  pools: {
    view: { card: 110, well: CARD_SLOTS, box: 30, model: CARD_SLOTS, shade: CARD_SLOTS, sprite: CARD_SLOTS * (STARS + 4) + GEAR_SLOTS, item: UNIQUE_SLOTS + OTHER_SLOTS + GEAR_SLOTS, over: CARD_SLOTS * 2, text: 120, hit: 0, go: CARD_SLOTS },
    fixed: { sprite: 2, item: 0 },
  },
  tabs(player, { view }) {
    if (view.selected || view.help || (onEcho(view) && view.echo)) return null;
    const label = (name, some, all) => `${name}  ${tint("muted", `${some}/${all}`)}`;
    const tabs = TAB_NAMES.map((name, key) => ({ key, label: label(name, unlockedOn(player, onTab(key)), onTab(key).length) }));
    const echo = echoView();
    return echo ? [...tabs, { key: ECHO_TAB, label: label("Echo", echo.openCount(player), echo.COUNT) }] : tabs;
  },
  onTab: (player, tab, { show }) => show({ tab, page: 0, echo: null }),
  back: (player, { view }) => (view.selected || view.help || (onEcho(view) && view.echo) ? () => back(player) : null),
  draw(pen, ctx) {
    const { view } = ctx;
    const boss = byKey(view.selected);
    if (view.help) return drawHelp(pen);
    if (onEcho(view)) return view.echo ? echoView().drawBoss(pen, ctx, echoParts()) : echoView().drawCards(pen, ctx, echoParts());
    return boss ? drawBoss(pen, ctx, boss) : drawCards(pen, ctx);
  },
  footHeight: (player, { view }) => (view.help ? 0 : 36),
  foot(pen, { player, view, panel }) {
    if (onEcho(view) && view.echo) {
      echoView().drawFoot(pen, { player, view }, { close: () => player.getPacketSender().closeInterface?.(GROUP_ID), normal: (name) => showBoss(player, name) });
      return;
    }
    const boss = byKey(view.selected);
    if (boss) {
      // Locked behind its quest: nothing to do here but buy it.
      if (panel.quest) {
        pen.buttons([
          { words: "Trial", fn: () => clickTrial(player), dim: true },
          ...(inGuide(boss.name) ? [{ words: "Gear", fn: () => openGear(player, boss.name) }] : []),
          { words: "Teleport", fn: () => clickTeleport(player), dim: true },
          { words: "Buy quest", fn: () => buyQuest(player, panel.quest), tone: "primary" },
        ]);
        return;
      }
      const readied = trialOf(player, boss.name).readied && !lessonOf(player, boss.name).on;
      const can = panel.unlocked && !!panel.plan;
      pen.buttons([
        { words: readied ? "Cancel trial" : "Trial", fn: () => clickTrial(player), tone: readied ? "danger" : "normal" },
        ...(inGuide(boss.name) ? [{ words: "Gear", fn: () => openGear(player, boss.name) }] : []),
        { words: "Teleport", fn: () => clickTeleport(player) },
        // Greyed out while a requirement is missing (the details say which, and so does a click).
        { words: "Idle", fn: () => clickIdle(player), tone: "primary", dim: !can || panel.plan.canIdle !== true },
      ]);
      return;
    }
    pen.button("?", 0, 0, 36, 36, () => { view.help = true; }, { go: true });
    const level = helpLevel(player);
    pen.button(`Fight help: ${HELP_LEVELS[level].words}`, 42, 0, 140, 36, () => changeHelp(player), { font: "body", tone: level === 2 ? "danger" : "normal" });
    if (!onEcho(view)) pen.pager(view.page, Math.max(1, Math.ceil(onTab(view.tab).length / view.grid.perPage)), (page) => { view.page = page; });
  },
});
const viewOf = (player) => kit.stateOf(player).view;

function pick(player, boss) {
  Object.assign(viewOf(player), { selected: boss.key, help: false });
}

/** Back to the cards, on the page of the boss that was picked. */
function back(player) {
  const view = viewOf(player);
  if (onEcho(view)) { Object.assign(view, { echo: null, help: false }); return; }
  const index = onTab(view.tab).indexOf(byKey(view.selected));
  if (index >= 0 && view.grid) view.page = Math.floor(index / view.grid.perPage);
  Object.assign(view, { selected: null, help: false });
}

/** The page of a boss by its Boss log name (an Echo's normal boss), or its tab when it has none. */
function showBoss(player, name) {
  const boss = BOSSES.find((entry) => entry.name === name);
  if (boss) Object.assign(viewOf(player), { tab: boss.tab, page: 0, selected: boss.key, echo: null, help: false });
  else ask("teleports:to-boss", { player, boss: name, found: false });
}

function open({ player, boss: wanted = null }) {
  const boss = BOSSES.find((entry) => entry.name === wanted);
  const before = viewOf(player);
  return kit.open(player, { tab: boss?.tab ?? before.tab ?? 0, page: boss ? 0 : before.page ?? 0, grid: before.grid ?? gridFor(486, 270), selected: boss?.key ?? null, echo: null, help: false });
}

/** The next help level: all, tiles only, off. */
function changeHelp(player) {
  const next = HELP_LEVELS[(helpLevel(player) + 1) % HELP_LEVELS.length];
  if (hintsOn(player) !== next.hints && ask("boss-trial:toggle-hints", { player, quiet: true, on: null }).on === null) {
    player.sendMessage("Fight help only applies in the Idle World.");
    return;
  }
  ask("boss-coach:tiles", { player, on: next.tiles });
  player.sendMessage(next.says);
}

function selectedBoss(player) {
  const boss = byKey(viewOf(player).selected);
  if (!boss) player.sendMessage("Pick a boss first.");
  return boss;
}

/** The Quest Broker, on that quest's page. */
function buyQuest(player, quest) {
  player.getPacketSender().closeInterface?.(GROUP_ID);
  ask("quest-broker:open", { player, quest });
}

/** Says which quest still locks the boss; false when none does. */
function questLocked(player, boss) {
  const quest = questOf(player, boss.name);
  if (quest) player.sendMessage(`${colour(COLOR.red, `${shortName(boss.name)} needs ${quest}.`)} Buy it at the Quest Broker in the hub.`);
  return quest !== null;
}

/** Trial readies the boss's trial; with one readied for it, Cancel drops it (the next fight is a normal kill). */
function clickTrial(player) {
  const boss = selectedBoss(player);
  if (!boss) return;
  const lesson = lessonOf(player, boss.name).on;
  if (lesson) ask("boss-coach:stop", { player });
  if (!lesson && trialOf(player, boss.name).readied) ask("boss-trial:cancel", { player, cancelled: null });
  else ask("boss-trial:start", { player, boss: boss.name });
}

/** Learn: teleports to the boss and starts its lesson (a trial for a boss with one); Stop ends it. */
function clickLearn(player) {
  const boss = selectedBoss(player);
  if (!boss || questLocked(player, boss)) return;
  if (lessonOf(player, boss.name).on) { ask("boss-coach:stop", { player }); return; }
  if (ask("boss-coach:start", { player, boss: boss.name, started: false }).started && !teleportTo(player, boss)) ask("boss-coach:stop", { player });
}

/** Teleport and Idle drop a readied trial: going there to kill or idle it is a normal fight. */
const cancelTrial = (player) => {
  ask("boss-coach:stop", { player });
  ask("boss-trial:cancel", { player, cancelled: null });
};

/** The gear guide's page for a boss (plugins/gearguide, Idle World only). */
function inGuide(boss) {
  const request = { boss, has: false };
  api.emitCustomEvent("gear-guide:has", request);
  return request.has === true;
}
function openGear(player, boss) {
  player.getPacketSender().closeInterface?.(GROUP_ID);
  api.emitCustomEvent("gear-guide:open", { player, boss });
}

/**
 * Teleports to the boss (its entrance used on landing, or the boss's own way in: `enter` in
 * boss-mastery.json, TzTok-Jad's Jad-only run); false when it has none.
 */
function teleportTo(player, boss) {
  if (questLocked(player, boss)) return true; // there is one; the message says what it needs
  const enter = Data.DATA.enter?.[boss.name] ?? null;
  const request = ask("teleports:to-boss", { player, boss: Data.teleportName(boss.name), enter, found: false });
  if (!request.found) player.sendMessage(`There's no teleport to ${shortName(boss.name)} yet.`);
  else player.getPacketSender().closeInterface?.(GROUP_ID);
  return request.found;
}

/** What the Learn card says: how long it is, or how far you are in one with several parts. */
function lessonLine({ learned, parts, partsDone, steps }) {
  if (partsDone > 0) return `${partsDone} of ${parts} parts learned, nothing to lose`;
  if (learned) return `${tint("lime", "Learned.")} Do it again any time`;
  return `Learn this boss: ${parts > 1 ? plural(parts, "part") : plural(steps, "short step")}, nothing to lose`;
}

function clickTeleport(player) {
  const boss = selectedBoss(player);
  if (!boss || questLocked(player, boss)) return;
  if (!lessonOf(player, boss.name).on) cancelTrial(player); // back to a lesson that's running: it goes on
  teleportTo(player, boss);
}

/**
 * Idle: the autopilot is sent to the boss (it starts the fight once the teleport and entrance bring
 * you there), idle mode takes it as a boss run from now ("idle:start-boss": safe to log out at once),
 * and the teleport goes. Only for a boss you can idle now.
 */
function clickIdle(player) {
  const boss = selectedBoss(player);
  if (!boss) return;
  const panel = panelOf(player, boss);
  if (!panel.unlocked || !panel.plan?.canIdle) {
    player.sendMessage(panel.unlocked ? panel.plan?.reason ?? `You can't idle ${shortName(boss.name)} yet.` : `Kill ${shortName(boss.name)} yourself once to idle it (a trial doesn't count).`);
    return;
  }
  cancelTrial(player);
  // A boss idled its own way ("boss-log:idle" -> handled: a raid run's, from the safe spot by its entrance).
  if (ask("boss-log:idle", { player, boss: boss.name, handled: false }).handled) {
    player.getPacketSender().closeInterface?.(GROUP_ID);
    return;
  }
  const npcId = idleNpcOf(boss.name);
  const pilot = ask("autopilot:fight-boss", { player, npcId, started: false });
  if (!pilot.started) {
    player.sendMessage("Turn the autopilot on (::autopilot) to idle a boss.");
    return;
  }
  if (!teleportTo(player, boss)) {
    ask("autopilot:stop", { player, why: null });
    return;
  }
  ask("idle:start-boss", { player, npcId, boss: shortName(boss.name) });
}

function attach(pluginApi) {
  api = pluginApi;
  kit.attach(pluginApi);
  pluginApi.registerCommand("bosslog", open, undefined, "Open the Boss log");
  pluginApi.onCustomEvent("boss-log:open", open);
  // The Boss log's teleport, for other windows (the Armoury): drops a readied trial, then goes.
  pluginApi.onCustomEvent("boss-log:teleport", (request) => {
    if (!request?.player || !request.boss) return;
    cancelTrial(request.player);
    request.found = teleportTo(request.player, { name: request.boss });
  });
}

module.exports = {
  attach, rows, panelOf, cardOf, gridFor, BOSSES, GROUP_ID, TAB_NAMES, npcOf, idleNpcOf, modelOf, shortName, teleportTo,
  _test: { open, kit, viewOf, gearOf, npcOf, helpLines, medalsLine },
};
