/**
 * The Boss log (Idle World, custom; the hub menu's "Boss log", ::bosslog): a card per boss in tabs
 * by tier (raids and waves on their own), red while locked for idling, brown unlocked, green with
 * every star. A boss's details: its kills, stars and Veteran's Mark, its trial wins, and what idling
 * it is worth right now from your gear and stats (BossAway.IdleWorld.js): kills an hour, supplies an
 * hour, how long your bank lasts and what runs out first, and the time to the next star at that
 * rate. No loot per hour: you judge that yourself. Trial readies the boss's trial (a locked boss's
 * trial starts by attacking it); Teleport goes there; a card's second option turns the attack hints
 * on or off.
 */
const { createCardWindow } = require("../../interface/cardWindow");
const { fitLines } = require("../../interface/textFit");
const Data = require("./Data.BossMastery");
const Kills = require("./Kills.BossMastery");

const GROUP_ID = 30076;
const TAB_NAMES = [...Data.TIERS.map((tier) => `Tier ${tier.numeral}`), "Raids"];
const WINDOW = createCardWindow(GROUP_ID, TAB_NAMES, ["Trial", "Teleport"], "Attack hints", { model: true });
const { COMPONENT, COLOR, uid } = WINDOW;
const TAB_UIDS = TAB_NAMES.map((_, index) => uid(COMPONENT.TAB_START + index));
const HIT_UIDS = Array.from({ length: WINDOW.SLOTS }, (_, slot) => uid(COMPONENT.CARD_HIT_START + slot));
const ROW_UIDS = [COMPONENT.CARD_NAME_START, COMPONENT.CARD_BORDER_START]
  .flatMap((start) => Array.from({ length: WINDOW.SLOTS }, (_, slot) => uid(start + slot)));
const RAIDS_TAB = TAB_NAMES.length - 1;

const BOSSES = Data.TIERS.flatMap((tier) => tier.bosses.map((name) => ({ name, tier, tab: Data.isRaid(name) ? RAIDS_TAB : tier.index })))
  .map((boss, index) => ({ ...boss, key: index + 1 }));
const byKey = (key) => BOSSES.find((boss) => boss.key === key);
const selected = new WeakMap(); // player -> boss key
const HOUR = 3_600_000;
let api;

const fmt = (value) => Math.round(value).toLocaleString("en-US");
const isOpen = (player) => player.getInterfaceId?.() === GROUP_ID;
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

/** The supplies an hour, short: "39 Prayer potion pts... " in the unit each pool counts. */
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
    lines.push(`Per hour: ${suppliesLine(plan)}`);
    const next = Data.nextMilestone(kills, boss.name);
    if (next !== null && rate > 0) lines[0] += `  -  next star in ${hoursText(((next - kills) / rate) * HOUR)}`;
  } else if (!unlocked) lines.push("Attack it yourself to try its trial: you can't lose, and damage stays on it for 30 minutes.");
  return {
    title: boss.name,
    info: `${fmt(kills)} kill${kills === 1 ? "" : "s"}  -  ${stars}/${line.length} stars`,
    description: lines.join("<br>"),
    favourite: "Trial",
    rank: `${stars}/${line.length} stars`,
    hit: "",
  };
}

function colorsOf(player, boss) {
  const kills = Kills.killsOf(player, boss.name);
  if (trialOf(player, boss.name).unlocked === false) return COLOR.locked;
  return Data.reached(kills, boss.name) >= Data.milestonesOf(boss.name).length ? COLOR.maxed : COLOR.open;
}

const icons = new Map();
function iconOf(boss) {
  if (!icons.has(boss.key)) {
    const request = ask("pet-perks:boss-pet", { name: boss.name, itemId: null });
    icons.set(boss.key, Number.isInteger(request.itemId) ? request.itemId : boss.tier.core.id);
  }
  return icons.get(boss.key);
}

/** The cards; the idle maths runs only for the boss being looked at (it's worked out on Select). */
function rows(player) {
  return BOSSES.map((boss) => ({
    id: boss.key, name: boss.name, icon: iconOf(boss), terms: `tier ${boss.tier.numeral}`,
    panel: panelOf(player, boss, false), colors: colorsOf(player, boss),
  }));
}

function titleLine(player) {
  const unlocked = BOSSES.filter((boss) => trialOf(player, boss.name).unlocked !== false).length;
  return `Boss log  -  ${unlocked} of ${BOSSES.length} unlocked for idling`;
}

function open({ player }) {
  player.setInterfaceId(GROUP_ID);
  player.getPacketSender().sendSubInterface(WINDOW.MAIN_MODAL_UID, GROUP_ID, 0, {
    postScripts: [{ scriptId: 227, args: [uid(COMPONENT.FRAME), "Boss log"] }],
  });
  selected.delete(player);
  player.getPacketSender().sendInterfaceDisplayState?.(uid(COMPONENT.MODEL), true);
  WINDOW.sendRows(player, rows(player));
  const layout = { tabs: TAB_NAMES.map((_, tab) => BOSSES.filter((boss) => boss.tab === tab).map((boss) => boss.key)), active: 0 };
  const hints = trialOf(player, BOSSES[0].name).hints !== false;
  player.getPacketSender()
    .sendString(JSON.stringify(layout), uid(COMPONENT.LAYOUT))
    .sendString(titleLine(player), uid(COMPONENT.POINTS))
    .sendString("Boss log", uid(COMPONENT.PANEL_TITLE))
    .sendString("", uid(COMPONENT.PANEL_RANK))
    .sendString(fitLines(`Win a boss's trial to idle it. Pick a boss for its kills an hour, supplies and how long your bank lasts, worked out from your gear now. Attack hints are ${hints ? "on" : "off"} (a card's second option).`, WINDOW.DESCRIPTION_WIDTH, 3), uid(COMPONENT.PANEL_DESCRIPTION))
    .sendString("Trial", uid(COMPONENT.ADD_LABEL))
    .sendString("Teleport", uid(COMPONENT.RESET_LABEL));
  return true;
}

function showPanel(player, boss) {
  const panel = panelOf(player, boss);
  player.getPacketSender()
    .sendString(panel.title, uid(COMPONENT.PANEL_TITLE))
    .sendString(panel.info, uid(COMPONENT.PANEL_RANK))
    .sendString(fitLines(panel.description, WINDOW.DESCRIPTION_WIDTH, 3), uid(COMPONENT.PANEL_DESCRIPTION));
  showModel(player, npcOf(boss.name));
}

/** The boss's model in the details bar, as the teleport window shows a monster's. */
function showModel(player, npcId) {
  const sender = player.getPacketSender();
  const model = uid(COMPONENT.MODEL);
  sender.sendInterfaceDisplayState?.(model, !Number.isInteger(npcId));
  if (!Number.isInteger(npcId)) return;
  sender.sendNpcHeadOnInterface?.(npcId, model);
  sender.sendInterfaceAnimation?.(model, api.core?.CacheDefinitions?.getNpc(npcId)?.idleSeqId ?? -1);
}

function clickRow({ player, slot, opId }) {
  if (!isOpen(player)) return false;
  const boss = byKey(slot);
  if (!boss) return true;
  selected.set(player, boss.key);
  if (opId === 2) {
    const toggled = ask("boss-trial:toggle-hints", { player, on: null });
    if (toggled.on === null) player.sendMessage("Attack hints only apply in the Idle World.");
  }
  showPanel(player, boss);
  return true;
}

function selectedBoss(player) {
  const boss = byKey(selected.get(player));
  if (!boss) player.sendMessage("Pick a boss first.");
  return boss;
}

function clickTrial({ player }) {
  if (!isOpen(player)) return false;
  const boss = selectedBoss(player);
  if (!boss) return true;
  ask("boss-trial:start", { player, boss: boss.name });
  return true;
}

function clickTeleport({ player }) {
  if (!isOpen(player)) return false;
  const boss = selectedBoss(player);
  if (!boss) return true;
  const request = ask("teleports:to-boss", { player, boss: Data.teleportName(boss.name), found: false });
  if (!request.found) player.sendMessage(`There's no teleport to ${boss.name} yet.`);
  else player.getPacketSender().closeInterface?.(GROUP_ID);
  return true;
}

function attach(pluginApi) {
  api = pluginApi;
  pluginApi.registerCustomInterface(WINDOW.definition);
  pluginApi.registerCommand("bosslog", open, undefined, "Open the Boss log");
  pluginApi.onCustomEvent("boss-log:open", open);
  pluginApi.onInterfaceActionButton(TAB_UIDS, () => true);
  pluginApi.onInterfaceActionButton(HIT_UIDS, clickRow);
  pluginApi.onInterfaceActionButton(ROW_UIDS, clickRow);
  pluginApi.onInterfaceActionButton([uid(COMPONENT.ADD_BUTTON)], clickTrial);
  pluginApi.onInterfaceActionButton([uid(COMPONENT.RESET_BUTTON)], clickTeleport);
}

module.exports = { attach, rows, panelOf, BOSSES, GROUP_ID, TAB_NAMES };
