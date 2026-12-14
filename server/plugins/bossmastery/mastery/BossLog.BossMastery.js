/**
 * The Boss log (Idle World, custom; the hub menu's "Boss log", ::bosslog): boss cards, five to a
 * page, in tabs by tier (raids and waves on their own). Each card shows the boss's model, its stars,
 * kill count and whether you can idle it: red while locked, brown unlocked, green with every star,
 * gold-edged when picked. A boss's details, in a panel that scrolls: its trial and Veteran's Mark,
 * what idling it is worth right now from your gear and stats (BossAway.IdleWorld.js: kills an hour,
 * supplies an hour, how long your bank lasts and what runs out first, the time to the next star at
 * that rate), its star rewards, and its loot (Loot.BossMastery.js): the uniques of its collection
 * log page with their drop rates and how many of each you have, then its other notable drops.
 * No loot per hour: you judge that yourself.
 * Trial readies the boss's trial (a locked boss's trial starts by attacking it); Teleport goes
 * there; Idle (an unlocked boss you can idle now) goes there, starts the autopilot on it and makes
 * it safe to log out at once; a card's second option turns the attack hints on or off.
 * Momentum (Idle World: hours of +25% idle kill speed banked by your own kills,
 * idleworld/Momentum.IdleWorld.js) shows on the card and in the details.
 * Upright on a phone the window is taller (portraitFill) and may cover the chat (portraitCover):
 * the details panel takes all the extra height.
 */
const { FLAG_OP1, FLAG_OP2, TYPE_GRAPHIC, TYPE_MODEL, TYPE_RECTANGLE, TYPE_TEXT, createWidgetGroup } = require("../../interface/widgetGroup");
const { fit, fitLines, wrap } = require("../../interface/textFit");
const Data = require("./Data.BossMastery");
const Kills = require("./Kills.BossMastery");
const Loot = require("./Loot.BossMastery");

const GROUP_ID = 30076;
const MAIN_MODAL_UID = (161 << 16) | 16;
const WIDTH = 512;
const HEIGHT = 334;
const PER_PAGE = 5;
const TAB_NAMES = [...Data.TIERS.map((tier) => `Tier ${tier.numeral}`), "Raids"];
const RAIDS_TAB = TAB_NAMES.length - 1;
const HOUR = 3_600_000;
const UNIQUE_SLOTS = 24;
const OTHER_SLOTS = Loot.OTHER_LIMIT;

// Widgets draw in component order: a card's edge, then its face, its model and its text, then the
// invisible box over it all that takes the clicks. The details panel's back comes before its view.
const C = {
  ROOT: 0, FRAME: 1, HEADER: 2, HINTS: 3, STATUS: 4, PREV: 5, PREV_LABEL: 6, PAGE: 7, NEXT: 8, NEXT_LABEL: 9,
  DETAILS: 10, TITLE: 11, INFO: 12, DESCRIPTION: 13, TRIAL_EDGE: 14, TRIAL: 15, TRIAL_LABEL: 16,
  TELEPORT_EDGE: 17, TELEPORT: 18, TELEPORT_LABEL: 19, TAB_START: 20, TAB_LABEL_START: 30,
  VIEW: 40, BAR: 41, DIVIDER: 42, UNIQUE_HEAD: 43, UNIQUE_COUNT: 44, OTHER_HEAD: 45, NOTE: 46, CONTENT_HEIGHT: 47,
  IDLE_EDGE: 48, IDLE: 49, IDLE_LABEL: 50,
  CARD_START: 100,
  UNIQUE_BACK_START: 200, UNIQUE_ICON_START: 230, UNIQUE_NAME_START: 260, UNIQUE_INFO_START: 290,
  OTHER_ICON_START: 320, OTHER_RATE_START: 340,
};
const CARD_PARTS = { EDGE: 0, FACE: 1, MODEL_BACK: 2, MODEL: 3, NAME: 4, STARS: 5, KILLS: 6, STATE: 7, HIT: 8 };
const PARTS_PER_CARD = 10;
const part = (slot, name) => C.CARD_START + slot * PARTS_PER_CARD + CARD_PARTS[name];

const MARGIN = 12;
const INNER = WIDTH - MARGIN * 2;
const CARD = { y: 70, width: 95, height: 132, gap: 3 };
const MODEL_BOX = { dx: 3, dy: 3, width: CARD.width - 6, height: 66 };
/** A card's lines under the model: a name of up to two lines, its stars, kills and state. */
const CARD_TEXT = { width: CARD.width - 6, nameY: 70, nameHeight: 24, starsY: 94, killsY: 106, stateY: 118, line: 12 };
/** The bottom bar: Trial, Teleport and Idle on the left, the pages on the right. */
const BAR = { y: HEIGHT - 30, height: 24 };
/** The details panel: between the cards and the bottom bar, growing with a taller window. */
const DETAILS = { x: MARGIN, y: CARD.y + CARD.height + 4, width: INNER };
DETAILS.height = BAR.y - 4 - DETAILS.y;
/** The panel's scrolling view under its title row; 16 px at the right for the scrollbar. */
const VIEW = { x: DETAILS.x + 6, y: DETAILS.y + 26, width: DETAILS.width - 6 - 22 };
VIEW.height = DETAILS.y + DETAILS.height - 4 - VIEW.y;
const TEXT_WIDTH = VIEW.width - 2;
const LINE = 14;
/** Unique rows: two columns of an icon, the name and a line for its rate and your count. */
const UNIQUE = { columns: 2, width: Math.floor((VIEW.width - 4) / 2), height: 36, gap: 4 };
const UNIQUE_TEXT_X = 42;
const UNIQUE_TEXT_WIDTH = UNIQUE.width - UNIQUE_TEXT_X - 4;
/** Other drops: a row of icons with their rates under them. */
const OTHER = { columns: OTHER_SLOTS, width: Math.floor(VIEW.width / OTHER_SLOTS), height: 46 };
const HEAD_HEIGHT = 18;
const SECTION_GAP = 8;

const COLOR = {
  panel: 0x2e2b27, well: 0x1e1b18, edge: 0x4a4237, bar: 0x352f28, row: 0x2b2722, orange: 0xff981f, gold: 0xffd27a, text: 0xe6d6b0,
  muted: 0xb8ab94, red: 0xef1020, green: 0x46c846, tab: 0x3a352e, tabHover: 0x4c4438, tabOn: 0x7a6030,
  button: 0x5a4a2e, buttonHover: 0x6e5a36, buttonEdge: 0x8a7040,
  // [edge, face] as the card windows colour their cards (interface/cardWindow.js).
  maxed: [0x2f7a35, 0x1f4a22], open: [0x7a6030, 0x4a3b22], locked: [0x6e3030, 0x4a2323], selected: 0xffd27a,
};
const uid = (component) => (GROUP_ID << 16) | component;
const rgb15 = (rgb) => (((rgb >> 19) & 31) << 10) | (((rgb >> 11) & 31) << 5) | ((rgb >> 3) & 31);
const hex = (rgb) => rgb.toString(16).padStart(6, "0");
const label = (text) => `<col=${hex(COLOR.muted)}>${text}</col>`;

/** Hangs a widget from the window's bottom (y mode 2), so it stays there in a taller window. */
const fromBottom = (top, height) => ({ rawY: HEIGHT - top - height, yPositionMode: 2 });
/** Grows a widget with the window: height mode 1 is the parent's height minus the raw height. */
const grows = (top, height) => ({ rawY: top, rawHeight: HEIGHT - height, heightMode: 1 });

const text = (x, y, width, height, overrides = {}) => ({
  type: TYPE_TEXT, rawX: x, rawY: y, rawWidth: width, rawHeight: height, width, height,
  text: "", fontId: 494, textColor: COLOR.text, textShadowed: true, ...overrides,
});
const box = (x, y, width, height, overrides = {}) => ({
  type: TYPE_RECTANGLE, rawX: x, rawY: y, rawWidth: width, rawHeight: height, width, height,
  filled: true, color: COLOR.panel, opacity: 0, ...overrides,
});
const hidden = { hidden: true, isHidden: true };

function button(add, root, [edge, face, caption], x, width, words, extra = {}) {
  const { y, height } = BAR;
  add(edge, root, box(x, y, width, height, { color: COLOR.buttonEdge, ...fromBottom(y, height), ...extra }));
  add(face, root, box(x + 1, y + 1, width - 2, height - 2, {
    color: COLOR.button, mouseOverColor: COLOR.buttonHover, actions: [words], flags: FLAG_OP1, ...fromBottom(y + 1, height - 2), ...extra,
  }));
  add(caption, root, text(x, y, width, height, { text: words, textColor: COLOR.orange, xTextAlignment: 1, yTextAlignment: 1, ...fromBottom(y, height), ...extra }));
}

function addCards(add, root) {
  for (let slot = 0; slot < PER_PAGE; slot++) {
    const x = MARGIN + slot * (CARD.width + CARD.gap);
    const { y, width, height } = CARD;
    const line = (key, top, h, overrides) => add(part(slot, key), root, text(x + 3, y + top, CARD_TEXT.width, h, { xTextAlignment: 1, yTextAlignment: 1, ...overrides }));
    add(part(slot, "EDGE"), root, box(x, y, width, height, { color: COLOR.edge }));
    add(part(slot, "FACE"), root, box(x + 1, y + 1, width - 2, height - 2, { color: COLOR.open[1] }));
    add(part(slot, "MODEL_BACK"), root, box(x + MODEL_BOX.dx, y + MODEL_BOX.dy, MODEL_BOX.width, MODEL_BOX.height, { color: COLOR.well }));
    add(part(slot, "MODEL"), root, {
      type: TYPE_MODEL, rawX: x + MODEL_BOX.dx, rawY: y + MODEL_BOX.dy, rawWidth: MODEL_BOX.width, rawHeight: MODEL_BOX.height,
      width: MODEL_BOX.width, height: MODEL_BOX.height, modelId: -1, npcFullBody: true, rotationX: 160, rotationY: 256,
    });
    line("NAME", CARD_TEXT.nameY, CARD_TEXT.nameHeight, { textColor: COLOR.orange });
    line("STARS", CARD_TEXT.starsY, CARD_TEXT.line, { textColor: COLOR.gold });
    line("KILLS", CARD_TEXT.killsY, CARD_TEXT.line);
    line("STATE", CARD_TEXT.stateY, CARD_TEXT.line, { textColor: COLOR.muted });
    add(part(slot, "HIT"), root, text(x, y, width, height, { actions: ["Select", "Attack hints"], flags: FLAG_OP1 | FLAG_OP2 }));
  }
}

/** The details: title row, then a view that scrolls the stats and the loot (laid out by `layoutDetails`). */
function addDetails(add, root) {
  const { x, y, width, height } = DETAILS;
  add(C.DETAILS, root, box(x, y, width, height, { color: COLOR.bar, ...grows(y, height) }));
  add(C.TITLE, root, text(x + 8, y + 4, 250, 18, { fontId: 496, textColor: COLOR.orange, yTextAlignment: 1 }));
  add(C.INFO, root, text(x + 262, y + 4, width - 270, 18, { textColor: COLOR.gold, xTextAlignment: 2, yTextAlignment: 1 }));
  add(C.DIVIDER, root, box(x + 6, y + 23, width - 12, 1, { color: COLOR.edge }));
  const view = add(C.VIEW, root, {
    rawX: VIEW.x, rawWidth: VIEW.width, width: VIEW.width, height: VIEW.height, scrollWidth: VIEW.width, scrollHeight: VIEW.height,
    ...grows(VIEW.y, VIEW.height),
  });
  add(C.BAR, root, { rawX: VIEW.x + VIEW.width + 2, rawWidth: 16, width: 16, height: VIEW.height, noClickThrough: true, ...grows(VIEW.y, VIEW.height) });
  add(C.DESCRIPTION, view, text(0, 0, TEXT_WIDTH, LINE * 12, { lineHeight: LINE }));
  add(C.UNIQUE_HEAD, view, text(0, 0, 200, HEAD_HEIGHT, { fontId: 496, textColor: COLOR.orange, yTextAlignment: 1, ...hidden }));
  add(C.UNIQUE_COUNT, view, text(200, 0, VIEW.width - 202, HEAD_HEIGHT, { textColor: COLOR.muted, xTextAlignment: 2, yTextAlignment: 1, ...hidden }));
  for (let slot = 0; slot < UNIQUE_SLOTS; slot++) {
    add(C.UNIQUE_BACK_START + slot, view, box(0, 0, UNIQUE.width, UNIQUE.height, { color: COLOR.row, ...hidden }));
    add(C.UNIQUE_ICON_START + slot, view, { type: TYPE_GRAPHIC, rawX: 0, rawY: 0, rawWidth: 36, rawHeight: 32, width: 36, height: 32, itemQuantityMode: 0, ...hidden });
    add(C.UNIQUE_NAME_START + slot, view, text(0, 0, UNIQUE_TEXT_WIDTH, 15, { textColor: COLOR.text, yTextAlignment: 1, ...hidden }));
    add(C.UNIQUE_INFO_START + slot, view, text(0, 0, UNIQUE_TEXT_WIDTH, 15, { textColor: COLOR.muted, yTextAlignment: 1, ...hidden }));
  }
  add(C.OTHER_HEAD, view, text(0, 0, VIEW.width, HEAD_HEIGHT, { fontId: 496, textColor: COLOR.orange, yTextAlignment: 1, ...hidden }));
  for (let slot = 0; slot < OTHER_SLOTS; slot++) {
    add(C.OTHER_ICON_START + slot, view, { type: TYPE_GRAPHIC, rawX: 0, rawY: 0, rawWidth: 36, rawHeight: 32, width: 36, height: 32, itemQuantityMode: 0, ...hidden });
    add(C.OTHER_RATE_START + slot, view, text(0, 0, OTHER.width, 13, { xTextAlignment: 1, yTextAlignment: 1, ...hidden }));
  }
  add(C.NOTE, view, text(0, 0, TEXT_WIDTH, 14, { textColor: COLOR.muted, yTextAlignment: 1, ...hidden }));
  // The view's content height, for its scrollbar (CustomInterfaceRuntime's scroll regions).
  add(C.CONTENT_HEIGHT, root, { type: TYPE_TEXT, ...hidden });
}

function addBottomBar(add, root) {
  button(add, root, [C.TRIAL_EDGE, C.TRIAL, C.TRIAL_LABEL], MARGIN, 64, "Trial");
  button(add, root, [C.TELEPORT_EDGE, C.TELEPORT, C.TELEPORT_LABEL], MARGIN + 68, 76, "Teleport");
  button(add, root, [C.IDLE_EDGE, C.IDLE, C.IDLE_LABEL], MARGIN + 148, 56, "Idle", hidden);
  const { y, height } = BAR;
  add(C.STATUS, root, text(STATUS.x, y, STATUS.width, height, { textColor: COLOR.muted, xTextAlignment: 1, yTextAlignment: 1, ...fromBottom(y, height) }));
  const pager = (component, overrides) => add(component, root, { ...overrides, ...fromBottom(y, height) });
  pager(C.PREV, box(362, y, 44, height, { color: COLOR.button, mouseOverColor: COLOR.buttonHover, actions: ["Previous"], flags: FLAG_OP1 }));
  pager(C.PREV_LABEL, text(362, y, 44, height, { text: "Prev", textColor: COLOR.orange, xTextAlignment: 1, yTextAlignment: 1 }));
  pager(C.PAGE, text(406, y, 50, height, { textColor: COLOR.muted, xTextAlignment: 1, yTextAlignment: 1 }));
  pager(C.NEXT, box(456, y, 44, height, { color: COLOR.button, mouseOverColor: COLOR.buttonHover, actions: ["Next"], flags: FLAG_OP1 }));
  pager(C.NEXT_LABEL, text(456, y, 44, height, { text: "Next", textColor: COLOR.orange, xTextAlignment: 1, yTextAlignment: 1 }));
}
/** The status line between the buttons and the pages. */
const STATUS = { x: MARGIN + 208, width: 362 - 4 - (MARGIN + 208) };

const HIT_COMPONENTS = Array.from({ length: PER_PAGE }, (_, slot) => part(slot, "HIT"));

function definition() {
  const { widgets, add } = createWidgetGroup(GROUP_ID);
  const root = add(C.ROOT, -1, { rawWidth: 0, rawHeight: 0, widthMode: 1, heightMode: 1, width: WIDTH, height: HEIGHT, xPositionMode: 1, yPositionMode: 1 });
  add(C.FRAME, root, { widthMode: 1, heightMode: 1, width: WIDTH, height: HEIGHT });
  add(C.HEADER, root, text(MARGIN, 28, 300, 16, { fontId: 495, textColor: COLOR.orange, yTextAlignment: 1 }));
  add(C.HINTS, root, text(MARGIN + 300, 28, INNER - 300, 16, { textColor: COLOR.gold, xTextAlignment: 2, yTextAlignment: 1 }));
  const tabWidth = Math.floor((INNER - (TAB_NAMES.length - 1) * 4) / TAB_NAMES.length);
  TAB_NAMES.forEach((name, index) => {
    const x = MARGIN + index * (tabWidth + 4);
    add(C.TAB_START + index, root, box(x, 46, tabWidth, 20, { color: COLOR.tab, mouseOverColor: COLOR.tabHover, actions: ["Open"], flags: FLAG_OP1 }));
    add(C.TAB_LABEL_START + index, root, text(x, 46, tabWidth, 20, { text: name, textColor: COLOR.orange, xTextAlignment: 1, yTextAlignment: 1 }));
  });
  addCards(add, root);
  addDetails(add, root);
  addBottomBar(add, root);
  return {
    groupId: GROUP_ID, widgets,
    // Upright on a phone: taller, over the chat too, and the details panel takes the extra height.
    portraitFill: true,
    portraitCover: true,
    scroll: [{
      viewComponent: C.VIEW, scrollbarComponent: C.BAR, contentHeightComponent: C.CONTENT_HEIGHT, contentHeight: VIEW.height,
      // A new boss or tab starts its details at the top.
      resetOnComponents: [...HIT_COMPONENTS, ...TAB_NAMES.map((_, index) => C.TAB_START + index)],
    }],
  };
}

const BOSSES = Data.TIERS.flatMap((tier) => tier.bosses.map((name) => ({ name, tier, tab: Data.isRaid(name) ? RAIDS_TAB : tier.index })))
  .map((boss, index) => ({ ...boss, key: index + 1 }));
const byKey = (key) => BOSSES.find((boss) => boss.key === key);
const onTab = (tab) => BOSSES.filter((boss) => boss.tab === tab);
const pagesOf = (tab) => Math.max(1, Math.ceil(onTab(tab).length / PER_PAGE));
const state = new WeakMap(); // player -> { tab, page, selected: boss key | null }
let api;

const fmt = (value) => Math.round(value).toLocaleString("en-US");
const plural = (count, word) => `${fmt(count)} ${word}${count === 1 ? "" : "s"}`;
const isOpen = (player) => player.getInterfaceId?.() === GROUP_ID;
const stateOf = (player) => {
  if (!state.has(player)) state.set(player, { tab: 0, page: 0, selected: null });
  return state.get(player);
};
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
const trialOf = (player, boss) => ask("boss-trial:status", { player, boss, unlocked: true, hasTrial: false, wins: {}, sticky: 0, hints: true });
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

/** What idling the boss is worth now (BossAway.IdleWorld.js), or null when there's no NPC to work it out on. */
function planOf(player, boss) {
  const npcId = npcOf(boss);
  if (!Number.isInteger(npcId)) return null;
  try {
    return require("../../idleworld/BossAway.IdleWorld").plan(player, npcId);
  } catch {
    return null;
  }
}

/** The supplies an hour, short, in the unit each pool counts. */
function suppliesLine(plan) {
  if (!plan?.perHour?.length) return "no supplies";
  return plan.perHour.map((entry) => {
    if (entry.label === "food") return `${fmt(entry.perHour)} HP of food`;
    if (/restore|Prayer potion/.test(entry.label)) return `${fmt(entry.perHour)} prayer points`;
    return `${fmt(entry.perHour)} ${entry.label}`;
  }).join(", ");
}

function trialLine(trial, unlocked) {
  if (!trial.hasTrial) return unlocked ? "unlocked by kill count" : `no trial yet: unlocks at ${plural(trial.unlockKills, "kill")}`;
  const won = ["master", "hard", "normal"].find((difficulty) => trial.wins?.[difficulty]);
  if (won) return `won${won === "normal" ? "" : ` (${won === "hard" ? "Hard" : "Master"})`}`;
  if (unlocked) return "unlocked (killed before trials)";
  return `<col=${hex(COLOR.red)}>locked</col>: win its trial to idle it${trial.sticky > 0 ? ` (it's ${fmt(trial.sticky)} HP down)` : ""}`;
}

/** The star rewards, short: what stars 2, 3 and 4 give against this boss in the Idle World. */
function rewardsLine(boss) {
  const pet = ask("pet-perks:boss-pet", { name: boss, itemId: null }).itemId;
  const variants = Data.STARS.variantStars ?? {};
  const hard = variants.Hard ?? 2;
  return `${hard} Hard + fewer supplies, ${Data.STARS.trophy?.star ?? 3} Elite + trophy, ${Data.STARS.shinyStar ?? 4} ${Number.isInteger(pet) ? "shiny pet" : "Shiny pet dye"}`;
}

/** Lines as the stats text draws them: each wrapped to the view, at most `most` lines a paragraph. */
function wrapped(lines, most = 2) {
  return lines.flatMap((line) => {
    const parts = wrap(line, TEXT_WIDTH);
    if (parts.length <= most) return parts;
    return [...parts.slice(0, most - 1), fit(parts.slice(most - 1).join(" "), TEXT_WIDTH)];
  });
}

/**
 * A boss's details: title, info (kills and stars), the stats lines (wrapped to the view) joined as
 * `description`, and the idle plan the Idle button goes by.
 */
function panelOf(player, boss, withPlan = true) {
  const kills = Kills.killsOf(player, boss.name);
  const line = Data.milestonesOf(boss.name);
  const stars = Data.reached(kills, boss.name);
  const veteran = Data.veteranMark(kills, boss.name);
  const trial = trialOf(player, boss.name);
  const unlocked = trial.unlocked !== false;
  const paragraphs = [`${label("Trial:")} ${trialLine(trial, unlocked)}${veteran ? `  -  Veteran's Mark +${veteran}% drops` : ""}`];
  const plan = withPlan && unlocked ? planOf(player, boss.name) : null;
  const next = Data.nextMilestone(kills, boss.name);
  if (plan && !plan.canIdle) paragraphs.push(`${label("Idle:")} <col=${hex(COLOR.red)}>${plan.reason}</col>`);
  else if (plan) {
    const rate = plan.fight.killsPerHour;
    const lasts = plan.lastsMs === null ? "your supplies last" : `bank lasts ${hoursText(plan.lastsMs)}${plan.runsOut ? ` (${plan.runsOut} first)` : ""}`;
    paragraphs.push(`${label("Idle:")} ${rate.toFixed(1)} kills/h, ${lasts}`);
    paragraphs.push(`${label("Per hour:")} ${suppliesLine(plan)}`);
    if (next !== null && rate > 0) paragraphs.push(`${label("Next star:")} ${plural(next, "kill")}, in ${hoursText(((next - kills) / rate) * HOUR)}`);
  } else if (!unlocked) paragraphs.push(`${label("To unlock:")} attack it yourself. You can't lose, and its damage stays for 30 minutes.`);
  const momentum = momentumOf(player, boss.name);
  paragraphs.push(`${label("Momentum:")} ${momentum > 0 ? `<col=${hex(COLOR.green)}>${hoursText(momentum)}</col> of +25% idle kill speed` : "none: each kill you make yourself stores 1h of +25% idle kill speed (up to 24h)"}`);
  if (next === null) paragraphs.push(`${label("Next star:")} none, all ${line.length} reached`);
  paragraphs.push(`${label("Stars:")} ${rewardsLine(boss.name)}`);
  const lines = wrapped(paragraphs);
  return {
    title: fit(shortName(boss.name), 250, 495),
    info: `${plural(kills, "kill")}  -  ${stars}/${line.length} stars`,
    description: lines.join("<br>"),
    lines,
    plan,
    unlocked,
  };
}

/** A card's look: [edge, face] colours and its lines. */
function cardOf(player, boss) {
  const kills = Kills.killsOf(player, boss.name);
  const line = Data.milestonesOf(boss.name);
  const stars = Data.reached(kills, boss.name);
  const trial = trialOf(player, boss.name);
  const locked = trial.unlocked === false;
  const colors = locked ? COLOR.locked : stars >= line.length ? COLOR.maxed : COLOR.open;
  const veteran = Data.veteranMark(kills, boss.name);
  const momentum = locked ? 0 : momentumOf(player, boss.name);
  return {
    colors, name: shortName(boss.name),
    stars: `${stars}/${line.length} stars${veteran ? ` +${veteran}%` : ""}`,
    kills: plural(kills, "kill"),
    state: locked ? `<col=${hex(COLOR.red)}>Locked</col>` : momentum > 0 ? `<col=${hex(COLOR.green)}>Momentum ${Math.ceil(momentum / HOUR)}h</col>`
      : trial.wins?.master ? "Master trial" : trial.wins?.hard ? "Hard trial" : "Unlocked",
    momentum,
    npcId: modelOf(boss.name),
  };
}

/** The bosses on the player's current page. */
function pageOf(player) {
  const st = stateOf(player);
  return onTab(st.tab).slice(st.page * PER_PAGE, (st.page + 1) * PER_PAGE);
}

/** All the cards in the log (for the tests and anything that wants the whole list). */
function rows(player) {
  return BOSSES.map((boss) => ({ id: boss.key, tab: boss.tab, ...cardOf(player, boss) }));
}

function titleLine(player) {
  const unlocked = BOSSES.filter((boss) => trialOf(player, boss.name).unlocked !== false).length;
  return `${unlocked} of ${BOSSES.length} bosses unlocked for idling`;
}

function drawCards(player) {
  const sender = player.getPacketSender();
  const st = stateOf(player);
  const bosses = pageOf(player);
  for (let slot = 0; slot < PER_PAGE; slot++) {
    const boss = bosses[slot];
    const shown = !!boss;
    for (const name of Object.keys(CARD_PARTS)) sender.sendInterfaceDisplayState(uid(part(slot, name)), !shown);
    if (!boss) continue;
    const card = cardOf(player, boss);
    sender.sendInterfaceColour(uid(part(slot, "EDGE")), rgb15(boss.key === st.selected ? COLOR.selected : card.colors[0]));
    sender.sendInterfaceColour(uid(part(slot, "FACE")), rgb15(card.colors[1]));
    sender.sendString(fitLines(card.name, CARD_TEXT.width, 2), uid(part(slot, "NAME")));
    sender.sendString(fit(card.stars, CARD_TEXT.width), uid(part(slot, "STARS")));
    sender.sendString(fit(card.kills, CARD_TEXT.width), uid(part(slot, "KILLS")));
    sender.sendString(card.state, uid(part(slot, "STATE")));
    const model = uid(part(slot, "MODEL"));
    if (Number.isInteger(card.npcId)) {
      sender.sendNpcHeadOnInterface(card.npcId, model);
      sender.sendInterfaceAnimation(model, api.core?.CacheDefinitions?.getNpc(card.npcId)?.idleSeqId ?? -1);
    } else sender.sendInterfaceDisplayState(model, true);
  }
  TAB_NAMES.forEach((_, index) => sender.sendInterfaceColour(uid(C.TAB_START + index), rgb15(index === st.tab ? COLOR.tabOn : COLOR.tab)));
  const pages = pagesOf(st.tab);
  for (const component of [C.PREV, C.PREV_LABEL, C.NEXT, C.NEXT_LABEL, C.PAGE]) sender.sendInterfaceDisplayState(uid(component), pages <= 1);
  sender.sendString(`${st.page + 1} / ${pages}`, uid(C.PAGE));
}

function drawHints(player) {
  const hints = trialOf(player, BOSSES[0].name).hints !== false;
  player.getPacketSender()
    .sendString(`Attack hints: ${hints ? "on" : "off"}`, uid(C.HINTS))
    .sendString(fit(`Hold a card: hints ${hints ? "off" : "on"}`, STATUS.width), uid(C.STATUS));
}

/**
 * The view's content: the stats text, then (with `loot`) the uniques' header and rows and the other
 * drops, each placed under the last. Sends the content height for the scrollbar. Returns it.
 */
function layoutDetails(player, lines, loot = null) {
  const sender = player.getPacketSender();
  const show = (component, shown) => sender.sendInterfaceDisplayState(uid(component), !shown);
  const place = (component, x, y) => sender.sendInterfacePosition?.(uid(component), x, y);
  sender.sendString(lines.join("<br>"), uid(C.DESCRIPTION));
  let y = lines.length * LINE + SECTION_GAP;
  const uniques = loot?.uniques.slice(0, UNIQUE_SLOTS) ?? [];
  const others = loot?.others.slice(0, OTHER_SLOTS) ?? [];
  // Uniques: rows of two, the chase items first.
  show(C.UNIQUE_HEAD, !!loot);
  show(C.UNIQUE_COUNT, !!loot && loot.items.length > 0);
  if (loot) {
    place(C.UNIQUE_HEAD, 0, y);
    place(C.UNIQUE_COUNT, 200, y);
    sender.sendString(uniques.length ? "Uniques" : "Uniques: none known", uid(C.UNIQUE_HEAD));
    const have = loot.items.filter((itemId) => obtained(player, itemId) > 0).length;
    sender.sendString(fit(`${have} / ${loot.items.length} in your collection log`, VIEW.width - 202), uid(C.UNIQUE_COUNT));
    y += HEAD_HEIGHT + 2;
  }
  for (let slot = 0; slot < UNIQUE_SLOTS; slot++) {
    const drop = uniques[slot];
    const components = [C.UNIQUE_BACK_START, C.UNIQUE_ICON_START, C.UNIQUE_NAME_START, C.UNIQUE_INFO_START].map((start) => start + slot);
    for (const component of components) show(component, !!drop);
    if (!drop) {
      sender.clearItemOnInterface?.(uid(C.UNIQUE_ICON_START + slot));
      continue;
    }
    const x = (slot % UNIQUE.columns) * (UNIQUE.width + UNIQUE.gap);
    const top = y + Math.floor(slot / UNIQUE.columns) * (UNIQUE.height + 2);
    place(C.UNIQUE_BACK_START + slot, x, top);
    place(C.UNIQUE_ICON_START + slot, x + 3, top + 2);
    place(C.UNIQUE_NAME_START + slot, x + UNIQUE_TEXT_X, top + 3);
    place(C.UNIQUE_INFO_START + slot, x + UNIQUE_TEXT_X, top + 18);
    const count = obtained(player, drop.itemId);
    sender.sendItemOnInterface?.(uid(C.UNIQUE_ICON_START + slot), drop.itemId, 0, 1);
    sender.sendString(fit(itemName(drop.itemId), UNIQUE_TEXT_WIDTH), uid(C.UNIQUE_NAME_START + slot));
    sender.sendString(fit(`${Loot.rateText(drop.rate)}  ${count > 0 ? `<col=${hex(COLOR.green)}>${fmt(count)} obtained</col>` : "not yet"}`, UNIQUE_TEXT_WIDTH), uid(C.UNIQUE_INFO_START + slot));
  }
  if (uniques.length) y += Math.ceil(uniques.length / UNIQUE.columns) * (UNIQUE.height + 2) + SECTION_GAP - 2;
  // Other drops: their most valuable, a row of icons with rates.
  show(C.OTHER_HEAD, others.length > 0);
  if (others.length) {
    place(C.OTHER_HEAD, 0, y);
    sender.sendString("Other notable drops", uid(C.OTHER_HEAD));
    y += HEAD_HEIGHT;
  }
  for (let slot = 0; slot < OTHER_SLOTS; slot++) {
    const drop = others[slot];
    show(C.OTHER_ICON_START + slot, !!drop);
    show(C.OTHER_RATE_START + slot, !!drop);
    if (!drop) {
      sender.clearItemOnInterface?.(uid(C.OTHER_ICON_START + slot));
      continue;
    }
    const x = slot * OTHER.width;
    place(C.OTHER_ICON_START + slot, x + Math.floor((OTHER.width - 36) / 2), y);
    place(C.OTHER_RATE_START + slot, x, y + 32);
    sender.sendItemOnInterface?.(uid(C.OTHER_ICON_START + slot), drop.itemId, 0, 1);
    sender.sendString(Loot.rateText(drop.rate), uid(C.OTHER_RATE_START + slot));
  }
  if (others.length) y += OTHER.height + SECTION_GAP - 4;
  show(C.NOTE, !!loot);
  if (loot) {
    place(C.NOTE, 0, y);
    sender.sendString(loot.uniques.length && !loot.uniques.some((drop) => drop.rate > 0)
      ? "Its rewards come from a chest or reward roll: rates vary."
      : "Base rates per kill, before drop-rate bonuses.", uid(C.NOTE));
    y += LINE + 2;
  }
  sender.sendString(String(y), uid(C.CONTENT_HEIGHT));
  return y;
}

function obtained(player, itemId) {
  return ask("collection-log:obtained", { player, itemId, count: 0 }).count || 0;
}

const INTRO = "Pick a boss for its trial, what idling it is worth from your gear now (kills an hour, supplies, how long your bank lasts) "
  + "and its loot: the uniques with their drop rates and how many you have. Win a boss's trial to idle it; three stars give its "
  + "trophy, four make its pet shiny. Idle sends you there and keeps fighting it while you're away.";

/** Each tab at a glance: unlocked bosses, stars and kills. */
function summaryLines(player) {
  return TAB_NAMES.map((name, tab) => {
    const bosses = onTab(tab);
    let unlocked = 0;
    let stars = 0;
    let most = 0;
    let kills = 0;
    for (const boss of bosses) {
      if (trialOf(player, boss.name).unlocked !== false) unlocked += 1;
      const count = Kills.killsOf(player, boss.name);
      stars += Data.reached(count, boss.name);
      most += Data.milestonesOf(boss.name).length;
      kills += count;
    }
    return `${label(`${name}:`)} ${unlocked} of ${bosses.length} unlocked, ${stars} of ${most} stars, ${plural(kills, "kill")}`;
  });
}

function drawIntro(player) {
  const sender = player.getPacketSender();
  sender.sendString("Boss log", uid(C.TITLE));
  const total = BOSSES.reduce((sum, boss) => sum + Kills.killsOf(player, boss.name), 0);
  sender.sendString(plural(total, "boss kill"), uid(C.INFO));
  setIdleShown(player, false);
  layoutDetails(player, [...wrapped([INTRO], 6), "", ...wrapped(summaryLines(player), 1)]);
}

function setIdleShown(player, shown) {
  const sender = player.getPacketSender();
  for (const component of [C.IDLE_EDGE, C.IDLE, C.IDLE_LABEL]) sender.sendInterfaceDisplayState(uid(component), !shown);
}

function drawDetails(player, boss) {
  const panel = panelOf(player, boss);
  player.getPacketSender()
    .sendString(panel.title, uid(C.TITLE))
    .sendString(panel.info, uid(C.INFO));
  setIdleShown(player, panel.unlocked && panel.plan?.canIdle === true);
  layoutDetails(player, panel.lines, Loot.lootOf(api, boss.name, npcOf(boss.name)));
}

function draw(player) {
  player.getPacketSender().sendString(titleLine(player), uid(C.HEADER));
  drawHints(player);
  drawCards(player);
  const boss = byKey(stateOf(player).selected);
  if (boss) drawDetails(player, boss);
  else drawIntro(player);
}

function open({ player, boss: wanted = null }) {
  player.setInterfaceId(GROUP_ID);
  player.getPacketSender().sendSubInterface(MAIN_MODAL_UID, GROUP_ID, 0, {
    postScripts: [{ scriptId: 227, args: [uid(C.FRAME), "Boss log"] }],
  });
  const st = stateOf(player);
  const boss = BOSSES.find((entry) => entry.name === wanted);
  if (boss) {
    st.tab = boss.tab;
    st.page = Math.floor(onTab(boss.tab).indexOf(boss) / PER_PAGE);
    st.selected = boss.key;
  } else {
    st.page = Math.min(st.page, pagesOf(st.tab) - 1);
    st.selected = null;
  }
  draw(player);
  return true;
}

function clickTab(player, tab) {
  const st = stateOf(player);
  st.tab = tab;
  st.page = 0;
  drawCards(player);
}

function clickPage(player, step) {
  const st = stateOf(player);
  const pages = pagesOf(st.tab);
  st.page = (st.page + step + pages) % pages;
  drawCards(player);
}

function clickCard(player, slot, opId) {
  const boss = pageOf(player)[slot];
  if (!boss) return;
  stateOf(player).selected = boss.key;
  if (opId === 2) {
    const toggled = ask("boss-trial:toggle-hints", { player, on: null });
    if (toggled.on === null) player.sendMessage("Attack hints only apply in the Idle World.");
    drawHints(player);
  }
  drawCards(player);
  drawDetails(player, boss);
}

function selectedBoss(player) {
  const boss = byKey(stateOf(player).selected);
  if (!boss) player.sendMessage("Pick a boss first.");
  return boss;
}

function clickTrial(player) {
  const boss = selectedBoss(player);
  if (boss) ask("boss-trial:start", { player, boss: boss.name });
}

/** Teleports to the boss (its entrance used on landing); false when it has none. */
function teleportTo(player, boss) {
  const request = ask("teleports:to-boss", { player, boss: Data.teleportName(boss.name), found: false });
  if (!request.found) player.sendMessage(`There's no teleport to ${shortName(boss.name)} yet.`);
  else player.getPacketSender().closeInterface?.(GROUP_ID);
  return request.found;
}

function clickTeleport(player) {
  const boss = selectedBoss(player);
  if (boss) teleportTo(player, boss);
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
    player.sendMessage(panel.plan?.reason ?? `You can't idle ${shortName(boss.name)} yet.`);
    return;
  }
  const npcId = npcOf(boss.name);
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

const HIT_UIDS = HIT_COMPONENTS.map(uid);
const TAB_UIDS = TAB_NAMES.map((_, index) => uid(C.TAB_START + index));

/** Every button of the window, by component. */
function click({ player, buttonId, opId }) {
  if (!isOpen(player)) return false;
  const id = Number(buttonId) & 0xffff;
  const slot = HIT_UIDS.indexOf(uid(id));
  if (slot >= 0) clickCard(player, slot, opId);
  else if (TAB_UIDS.includes(uid(id))) clickTab(player, id - C.TAB_START);
  else if (id === C.PREV) clickPage(player, -1);
  else if (id === C.NEXT) clickPage(player, 1);
  else if (id === C.TRIAL) clickTrial(player);
  else if (id === C.TELEPORT) clickTeleport(player);
  else if (id === C.IDLE) clickIdle(player);
  return true;
}

function attach(pluginApi) {
  api = pluginApi;
  pluginApi.registerCustomInterface(definition());
  pluginApi.registerCommand("bosslog", open, undefined, "Open the Boss log");
  pluginApi.onCustomEvent("boss-log:open", open);
  pluginApi.onInterfaceActionButton([...HIT_UIDS, ...TAB_UIDS, uid(C.PREV), uid(C.NEXT), uid(C.TRIAL), uid(C.TELEPORT), uid(C.IDLE)], click);
}

module.exports = {
  attach, rows, panelOf, cardOf, definition, BOSSES, GROUP_ID, TAB_NAMES, PER_PAGE, COLOR, npcOf, modelOf, shortName, teleportTo,
  _test: { open, click, stateOf, part, C, uid, layoutDetails, npcOf, TEXT_WIDTH, VIEW, UNIQUE_TEXT_WIDTH, STATUS, CARD_TEXT },
};
