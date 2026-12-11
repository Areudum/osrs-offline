/**
 * The Boss log (Idle World, custom; the hub menu's "Boss log", ::bosslog): tall boss cards, five to
 * a page, in tabs by tier (raids and waves on their own). Each card shows the boss's model, its
 * stars, kill count and whether you can idle it: red while locked, brown unlocked, green with every
 * star, gold-edged when picked. A boss's details: its trial wins and Veteran's Mark, what idling it
 * is worth right now from your gear and stats (BossAway.IdleWorld.js: kills an hour, supplies an
 * hour, how long your bank lasts and what runs out first, the time to the next star at that rate)
 * and its star rewards. No loot per hour: you judge that yourself. Trial readies the boss's trial
 * (a locked boss's trial starts by attacking it); Teleport goes there; a card's second option turns
 * the attack hints on or off.
 */
const { FLAG_OP1, FLAG_OP2, TYPE_MODEL, TYPE_RECTANGLE, TYPE_TEXT, createWidgetGroup } = require("../../interface/widgetGroup");
const { fit, fitLines } = require("../../interface/textFit");
const Data = require("./Data.BossMastery");
const Kills = require("./Kills.BossMastery");

const GROUP_ID = 30076;
const MAIN_MODAL_UID = (161 << 16) | 16;
const WIDTH = 512;
const HEIGHT = 334;
const PER_PAGE = 5;
const TAB_NAMES = [...Data.TIERS.map((tier) => `Tier ${tier.numeral}`), "Raids"];
const RAIDS_TAB = TAB_NAMES.length - 1;
const HOUR = 3_600_000;

// Widgets draw in component order: a card's edge, then its face, its model and its text, then the
// invisible box over it all that takes the clicks.
const C = {
  ROOT: 0, FRAME: 1, HEADER: 2, HINTS: 3, STATUS: 4, PREV: 5, PREV_LABEL: 6, PAGE: 7, NEXT: 8, NEXT_LABEL: 9,
  DETAILS: 10, TITLE: 11, INFO: 12, DESCRIPTION: 13, TRIAL_EDGE: 14, TRIAL: 15, TRIAL_LABEL: 16,
  TELEPORT_EDGE: 17, TELEPORT: 18, TELEPORT_LABEL: 19, TAB_START: 20, TAB_LABEL_START: 30, CARD_START: 100,
};
const CARD_PARTS = { EDGE: 0, FACE: 1, MODEL_BACK: 2, MODEL: 3, NAME: 4, STARS: 5, KILLS: 6, STATE: 7, HIT: 8 };
const PARTS_PER_CARD = 10;
const part = (slot, name) => C.CARD_START + slot * PARTS_PER_CARD + CARD_PARTS[name];
const CARD = { x: 16, y: 70, width: 92, height: 160, gap: 5 };
const MODEL_BOX = { dx: 4, dy: 4, width: 84, height: 80 };
const DETAILS = { x: 16, y: 234, width: 480, height: 66 };
const TEXT_WIDTH = DETAILS.width - 124;
const COLOR = {
  panel: 0x2e2b27, well: 0x24211e, edge: 0x4a4237, bar: 0x352f28, orange: 0xff981f, gold: 0xffd27a, text: 0xe6d6b0,
  muted: 0xb8ab94, red: 0xef1020, tab: 0x3a352e, tabHover: 0x4c4438, tabOn: 0x7a6030,
  button: 0x5a4a2e, buttonHover: 0x6e5a36, buttonEdge: 0x8a7040,
  // [edge, face] as the card windows colour their cards (interface/cardWindow.js).
  maxed: [0x2f7a35, 0x1f4a22], open: [0x7a6030, 0x4a3b22], locked: [0x6e3030, 0x4a2323], selected: 0xffd27a,
};
const uid = (component) => (GROUP_ID << 16) | component;
const rgb15 = (rgb) => (((rgb >> 19) & 31) << 10) | (((rgb >> 11) & 31) << 5) | ((rgb >> 3) & 31);

const text = (x, y, width, height, overrides = {}) => ({
  type: TYPE_TEXT, rawX: x, rawY: y, rawWidth: width, rawHeight: height, width, height,
  text: "", fontId: 494, textColor: COLOR.text, textShadowed: true, ...overrides,
});
const box = (x, y, width, height, overrides = {}) => ({
  type: TYPE_RECTANGLE, rawX: x, rawY: y, rawWidth: width, rawHeight: height, width, height,
  filled: true, color: COLOR.panel, opacity: 0, ...overrides,
});

function button(add, root, [edge, face, label], x, y, width, height, caption) {
  add(edge, root, box(x, y, width, height, { color: COLOR.buttonEdge }));
  add(face, root, box(x + 1, y + 1, width - 2, height - 2, { color: COLOR.button, mouseOverColor: COLOR.buttonHover, actions: [caption], flags: FLAG_OP1 }));
  add(label, root, text(x, y, width, height, { text: caption, textColor: COLOR.orange, xTextAlignment: 1, yTextAlignment: 1 }));
}

function definition() {
  const { widgets, add } = createWidgetGroup(GROUP_ID);
  const root = add(C.ROOT, -1, { rawWidth: 0, rawHeight: 0, widthMode: 1, heightMode: 1, width: WIDTH, height: HEIGHT, xPositionMode: 1, yPositionMode: 1 });
  add(C.FRAME, root, { widthMode: 1, heightMode: 1, width: WIDTH, height: HEIGHT });
  add(C.HEADER, root, text(16, 28, 300, 16, { fontId: 495, textColor: COLOR.orange, yTextAlignment: 1 }));
  add(C.HINTS, root, text(316, 28, 180, 16, { textColor: COLOR.gold, xTextAlignment: 2, yTextAlignment: 1 }));
  const tabWidth = Math.floor((DETAILS.width - (TAB_NAMES.length - 1) * 4) / TAB_NAMES.length);
  TAB_NAMES.forEach((name, index) => {
    const x = 16 + index * (tabWidth + 4);
    add(C.TAB_START + index, root, box(x, 46, tabWidth, 20, { color: COLOR.tab, mouseOverColor: COLOR.tabHover, actions: ["Open"], flags: FLAG_OP1 }));
    add(C.TAB_LABEL_START + index, root, text(x, 46, tabWidth, 20, { text: name, textColor: COLOR.orange, xTextAlignment: 1, yTextAlignment: 1 }));
  });
  for (let slot = 0; slot < PER_PAGE; slot++) {
    const x = CARD.x + slot * (CARD.width + CARD.gap);
    const { y, width, height } = CARD;
    add(part(slot, "EDGE"), root, box(x, y, width, height, { color: COLOR.edge }));
    add(part(slot, "FACE"), root, box(x + 1, y + 1, width - 2, height - 2, { color: COLOR.open[1] }));
    add(part(slot, "MODEL_BACK"), root, box(x + MODEL_BOX.dx, y + MODEL_BOX.dy, MODEL_BOX.width, MODEL_BOX.height, { color: COLOR.well }));
    add(part(slot, "MODEL"), root, {
      type: TYPE_MODEL, rawX: x + MODEL_BOX.dx, rawY: y + MODEL_BOX.dy, rawWidth: MODEL_BOX.width, rawHeight: MODEL_BOX.height,
      width: MODEL_BOX.width, height: MODEL_BOX.height, modelId: -1, npcFullBody: true, rotationX: 160, rotationY: 256,
    });
    add(part(slot, "NAME"), root, text(x + 2, y + 84, width - 4, 26, { textColor: COLOR.orange, xTextAlignment: 1, yTextAlignment: 1 }));
    add(part(slot, "STARS"), root, text(x + 2, y + 111, width - 4, 13, { textColor: COLOR.gold, xTextAlignment: 1 }));
    add(part(slot, "KILLS"), root, text(x + 2, y + 124, width - 4, 13, { xTextAlignment: 1 }));
    add(part(slot, "STATE"), root, text(x + 2, y + 138, width - 4, 16, { textColor: COLOR.muted, xTextAlignment: 1 }));
    add(part(slot, "HIT"), root, text(x, y, width, height, { actions: ["Select", "Attack hints"], flags: FLAG_OP1 | FLAG_OP2 }));
  }
  const { x, y, width, height } = DETAILS;
  add(C.DETAILS, root, box(x, y, width, height, { color: COLOR.bar }));
  add(C.TITLE, root, text(x + 6, y + 2, 200, 16, { fontId: 496, textColor: COLOR.orange, yTextAlignment: 1 }));
  add(C.INFO, root, text(x + 6, y + 2, TEXT_WIDTH, 16, { textColor: COLOR.gold, xTextAlignment: 2, yTextAlignment: 1 }));
  add(C.DESCRIPTION, root, text(x + 6, y + 18, TEXT_WIDTH, height - 18));
  button(add, root, [C.TRIAL_EDGE, C.TRIAL, C.TRIAL_LABEL], x + width - 112, y + 6, 106, 26, "Trial");
  button(add, root, [C.TELEPORT_EDGE, C.TELEPORT, C.TELEPORT_LABEL], x + width - 112, y + 36, 106, 24, "Teleport");
  add(C.STATUS, root, text(16, 304, 300, 22, { textColor: COLOR.muted, yTextAlignment: 1 }));
  add(C.PREV, root, box(330, 304, 50, 22, { color: COLOR.button, mouseOverColor: COLOR.buttonHover, actions: ["Previous"], flags: FLAG_OP1 }));
  add(C.PREV_LABEL, root, text(330, 304, 50, 22, { text: "Prev", textColor: COLOR.orange, xTextAlignment: 1, yTextAlignment: 1 }));
  add(C.PAGE, root, text(380, 304, 66, 22, { textColor: COLOR.muted, xTextAlignment: 1, yTextAlignment: 1 }));
  add(C.NEXT, root, box(446, 304, 50, 22, { color: COLOR.button, mouseOverColor: COLOR.buttonHover, actions: ["Next"], flags: FLAG_OP1 }));
  add(C.NEXT_LABEL, root, text(446, 304, 50, 22, { text: "Next", textColor: COLOR.orange, xTextAlignment: 1, yTextAlignment: 1 }));
  return { groupId: GROUP_ID, widgets };
}

const BOSSES = Data.TIERS.flatMap((tier) => tier.bosses.map((name) => ({ name, tier, tab: Data.isRaid(name) ? RAIDS_TAB : tier.index })))
  .map((boss, index) => ({ ...boss, key: index + 1 }));
const byKey = (key) => BOSSES.find((boss) => boss.key === key);
const onTab = (tab) => BOSSES.filter((boss) => boss.tab === tab);
const pagesOf = (tab) => Math.max(1, Math.ceil(onTab(tab).length / PER_PAGE));
const state = new WeakMap(); // player -> { tab, page, selected: boss key | null }
let api;

const fmt = (value) => Math.round(value).toLocaleString("en-US");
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

const trialOf = (player, boss) => ask("boss-trial:status", { player, boss, unlocked: true, hasTrial: false, wins: {}, sticky: 0, hints: true });
const npcOf = (boss) => ask("teleports:boss-npc", { boss: Data.teleportName(boss), npcId: null }).npcId
  ?? ask("teleports:boss-npc", { boss, npcId: null }).npcId;
const shortName = (boss) => boss.replace(/^(.*), The$/, "The $1");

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
  if (!trial.hasTrial) return unlocked ? "Unlocked by kill count" : `No trial yet: unlocks at ${trial.unlockKills} kill${trial.unlockKills === 1 ? "" : "s"}`;
  const won = ["master", "hard", "normal"].find((difficulty) => trial.wins?.[difficulty]);
  if (won) return `Trial won${won === "normal" ? "" : ` (${won === "hard" ? "Hard" : "Master"})`}`;
  return unlocked ? "Unlocked (killed before trials)" : `Locked: win its trial${trial.sticky > 0 ? ` (it's ${fmt(trial.sticky)} HP down)` : ""}`;
}

/** The star rewards, short: what stars 2, 3 and 4 give against this boss in the Idle World. */
function rewardsLine(boss) {
  const pet = ask("pet-perks:boss-pet", { name: boss, itemId: null }).itemId;
  const variants = Data.STARS.variantStars ?? {};
  const hard = variants.Hard ?? 2;
  return `Stars: ${hard} Hard + fewer supplies, ${Data.STARS.trophy?.star ?? 3} Elite + trophy, ${Data.STARS.shinyStar ?? 4} ${Number.isInteger(pet) ? "shiny pet" : "Shiny pet dye"}`;
}

/** A boss's details: title, info (kills and stars) and description lines. */
function panelOf(player, boss, withPlan = true) {
  const kills = Kills.killsOf(player, boss.name);
  const line = Data.milestonesOf(boss.name);
  const stars = Data.reached(kills, boss.name);
  const veteran = Data.veteranMark(kills, boss.name);
  const trial = trialOf(player, boss.name);
  const unlocked = trial.unlocked !== false;
  const lines = [`<col=b8ab94>${trialLine(trial, unlocked)}</col>${veteran ? `  -  Veteran's Mark +${veteran}% drops` : ""}`];
  const plan = withPlan && unlocked ? planOf(player, boss.name) : null;
  if (plan && !plan.canIdle) lines.push(`<col=ef1020>${plan.reason}</col>`);
  else if (plan) {
    const rate = plan.fight.killsPerHour;
    const lasts = plan.lastsMs === null ? "your supplies last" : `bank lasts ${hoursText(plan.lastsMs)}${plan.runsOut ? ` (${plan.runsOut} first)` : ""}`;
    lines.push(`Idle: ${rate.toFixed(1)} kills/h, ${lasts}`);
    lines.push(fit(`Per hour: ${suppliesLine(plan)}`, TEXT_WIDTH));
    const next = Data.nextMilestone(kills, boss.name);
    if (next !== null && rate > 0) lines[0] += `  -  next star in ${hoursText(((next - kills) / rate) * HOUR)}`;
  } else if (!unlocked) lines.push("Attack it yourself to try its trial: you can't lose, and damage stays on it for 30 minutes.");
  lines.push(`<col=b8ab94>${rewardsLine(boss.name)}</col>`);
  return {
    title: shortName(boss.name),
    info: `${fmt(kills)} kill${kills === 1 ? "" : "s"}  -  ${stars}/${line.length} stars`,
    description: lines.join("<br>"),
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
  return {
    colors, name: shortName(boss.name),
    stars: `${stars}/${line.length} stars${veteran ? ` +${veteran}%` : ""}`,
    kills: `${fmt(kills)} kill${kills === 1 ? "" : "s"}`,
    state: locked ? "<col=ef1020>Locked</col>" : trial.wins?.master ? "Master trial" : trial.wins?.hard ? "Hard trial" : "Unlocked",
    npcId: npcOf(boss.name),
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
  return `Boss log  -  ${unlocked} of ${BOSSES.length} unlocked for idling`;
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
    sender.sendString(card.name, uid(part(slot, "NAME")));
    sender.sendString(card.stars, uid(part(slot, "STARS")));
    sender.sendString(card.kills, uid(part(slot, "KILLS")));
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
    .sendString(`A card's second option turns attack hints ${hints ? "off" : "on"}.`, uid(C.STATUS));
}

function drawIntro(player) {
  player.getPacketSender()
    .sendString("Boss log", uid(C.TITLE))
    .sendString("", uid(C.INFO))
    .sendString(fitLines("Win a boss's trial to idle it. Pick a boss for its kills an hour, supplies and how long your bank lasts, worked out from your gear now. Three stars give a boss's trophy, four make its pet shiny.", TEXT_WIDTH, 4), uid(C.DESCRIPTION));
}

function drawDetails(player, boss) {
  const panel = panelOf(player, boss);
  player.getPacketSender()
    .sendString(panel.title, uid(C.TITLE))
    .sendString(panel.info, uid(C.INFO))
    .sendString(panel.description, uid(C.DESCRIPTION));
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

function clickTeleport(player) {
  const boss = selectedBoss(player);
  if (!boss) return;
  const request = ask("teleports:to-boss", { player, boss: Data.teleportName(boss.name), found: false });
  if (!request.found) player.sendMessage(`There's no teleport to ${shortName(boss.name)} yet.`);
  else player.getPacketSender().closeInterface?.(GROUP_ID);
}

const HIT_UIDS = Array.from({ length: PER_PAGE }, (_, slot) => uid(part(slot, "HIT")));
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
  return true;
}

function attach(pluginApi) {
  api = pluginApi;
  pluginApi.registerCustomInterface(definition());
  pluginApi.registerCommand("bosslog", open, undefined, "Open the Boss log");
  pluginApi.onCustomEvent("boss-log:open", open);
  pluginApi.onInterfaceActionButton([...HIT_UIDS, ...TAB_UIDS, uid(C.PREV), uid(C.NEXT), uid(C.TRIAL), uid(C.TELEPORT)], click);
}

module.exports = {
  attach, rows, panelOf, cardOf, definition, BOSSES, GROUP_ID, TAB_NAMES, PER_PAGE, COLOR,
  _test: { open, click, stateOf, part, C, uid },
};
