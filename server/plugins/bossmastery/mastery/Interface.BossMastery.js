/**
 * The boss mastery window (::bosses): the shared card window with a tab per boss tier and a card
 * per boss, coloured by progress (green every milestone, brown started, red no kills yet). The
 * details bar shows the kill count, the next milestone, the bonuses so far and the boss's variant;
 * Teleport goes to the selected boss and Variant cycles its unlocked variants (Normal, Hard, Elite).
 */
const { createCardWindow } = require("../../interface/cardWindow");
const Times = require("./Times.BossMastery");
const { fitLines } = require("../../interface/textFit");
const Data = require("./Data.BossMastery");
const Kills = require("./Kills.BossMastery");

const GROUP_ID = 30045;
const TABS = Data.TIERS.map((tier) => `Tier ${tier.numeral}`);
const WINDOW = createCardWindow(GROUP_ID, TABS, ["Teleport", "Variant"], null);
const { COMPONENT, COLOR, uid } = WINDOW;
const TAB_ATTRIBUTE = "boss-mastery:tab";
const TAB_UIDS = TABS.map((_, index) => uid(COMPONENT.TAB_START + index));
const ROW_UIDS = [COMPONENT.CARD_HIT_START, COMPONENT.CARD_NAME_START, COMPONENT.CARD_BORDER_START]
  .flatMap((start) => Array.from({ length: WINDOW.SLOTS }, (_, slot) => uid(start + slot)));

const BOSSES = Data.TIERS.flatMap((tier) => tier.bosses.map((name) => ({ name, tier })))
  .map((boss, index) => ({ ...boss, key: index + 1 }));
const byKey = (key) => BOSSES.find((boss) => boss.key === key);
const selected = new WeakMap(); // player -> boss key
let api;

/** "Hard: 1.5x HP, 1.25x hits, 1.5x tokens, 2x cores, +15% drops" (the boss's HP as your damage makes it). */
function variantLine(player, boss, kills) {
  const variant = Kills.variantOf(player, boss.name);
  const unlocked = Kills.unlockedFor(player, boss.name);
  const next = Data.VARIANTS.find((entry) => !unlocked.includes(entry));
  const unlock = !next ? " (every variant unlocked)"
    : next.prestigeSet ? ` (${next.name}: ${fmt(Data.unlockKillsOf(next, boss.name))} kills and Combat prestige set ${next.prestigeSet})`
    : ` (${next.name} at ${fmt(Data.unlockKillsOf(next, boss.name))} kills)`;
  if (variant.unlockKills === 0) return `<col=b8ab94>Variant:</col> Normal${unlock}`;
  const lasts = Math.round((1 / variant.damageDealt) * 10) / 10;
  return `<col=b8ab94>Variant:</col> <col=ff7a5c>${variant.name}</col>: ${lasts}x HP, ${variant.damageTaken}x hits, ${variant.tokens}x tokens, ${variant.coreChance}x cores, +${variant.dropRate}% drops`;
}
const isOpen = (player) => player.getInterfaceId?.() === GROUP_ID;
const fmt = (value) => value.toLocaleString("en-US");

function panelOf(player, boss) {
  const kills = Kills.killsOf(player, boss.name);
  const count = Data.reached(kills, boss.name);
  const next = Data.nextMilestone(kills, boss.name);
  const now = Data.bonuses(count);
  const after = Data.bonuses(count + 1);
  const veteran = Data.veteranMark(kills, boss.name);
  const description = [
    count > 0 ? `<col=b8ab94>Bonuses:</col> +${now.damage}% damage, +${now.dropRate + veteran}% drop rate against it${veteran ? ` (Veteran's Mark +${veteran}%)` : ""}` : "<col=b8ab94>Bonuses:</col> none yet",
    next === null ? "Every milestone reached."
      : `<col=b8ab94>Next:</col> ${fmt(next)} kills (${fmt(next - kills)} to go) for +${after.damage}% damage, +${after.dropRate}% drop rate`,
    variantLine(player, boss, kills),
  ].join("<br>");
  const best = Times.bestOf(player, boss.name);
  return {
    title: boss.name,
    info: `${fmt(kills)} kill${kills === 1 ? "" : "s"}${best ? `  -  best ${Times.format(best)}` : ""}`,
    description,
    favourite: "Teleport",
    rank: `${count}/${Data.milestonesOf(boss.name).length}`,
    hit: "",
  };
}

function colorsOf(player, boss) {
  const kills = Kills.killsOf(player, boss.name);
  if (Data.reached(kills, boss.name) >= Data.milestonesOf(boss.name).length) return COLOR.maxed;
  return kills > 0 ? COLOR.open : COLOR.locked;
}

/** A boss's card icon: its pet (plugins/petperks), or its tier's boss core when it has none. */
const icons = new Map();
function iconOf(boss) {
  if (!icons.has(boss.key)) {
    const request = { name: boss.name, itemId: null };
    api?.emitCustomEvent("pet-perks:boss-pet", request);
    icons.set(boss.key, Number.isInteger(request.itemId) ? request.itemId : boss.tier.core.id);
  }
  return icons.get(boss.key);
}

function rows(player) {
  return BOSSES.map((boss) => ({
    id: boss.key, name: boss.name, icon: iconOf(boss),
    terms: `tier ${boss.tier.numeral}`, panel: panelOf(player, boss), colors: colorsOf(player, boss),
  }));
}

const tabLayout = (tier) => BOSSES.filter((boss) => boss.tier === tier).map((boss) => boss.key);

function selectedTab(player) {
  const tab = Number(player.getAttribute(TAB_ATTRIBUTE));
  return Number.isInteger(tab) && tab >= 0 && tab < TABS.length ? tab : 0;
}

/** Milestones reached across every tiered boss, and the bosses mastered (all milestones). */
function totals(player) {
  let milestones = 0;
  let mastered = 0;
  for (const boss of BOSSES) {
    const count = Data.reached(Kills.killsOf(player, boss.name), boss.name);
    milestones += count;
    if (count >= Data.milestonesOf(boss.name).length) mastered++;
  }
  return { milestones, mastered };
}

function titleLine(player) {
  const { milestones, mastered } = totals(player);
  const total = BOSSES.reduce((sum, boss) => sum + Data.milestonesOf(boss.name).length, 0);
  return `Boss mastery  -  Milestones: ${milestones} / ${total}  -  Mastered: ${mastered} / ${BOSSES.length}`;
}

function send(player, activeTab = undefined) {
  WINDOW.sendRows(player, rows(player));
  const layout = { tabs: Data.TIERS.map(tabLayout) };
  if (activeTab !== undefined) layout.active = activeTab;
  player.getPacketSender().sendString(JSON.stringify(layout), uid(COMPONENT.LAYOUT));
  player.getPacketSender().sendString(titleLine(player), uid(COMPONENT.POINTS));
}

function introText() {
  const milestones = Data.milestonesOf();
  const { damage, dropRate } = Data.bonuses(1);
  const [hard, elite] = Data.VARIANTS.slice(1, 3).map((variant) => fmt(Data.unlockKillsOf(variant)));
  return `Milestones at ${milestones.map(fmt).join("/")} kills${Data.milestonesOf("Chambers of Xeric") !== milestones ? ` (${Data.milestonesOf("Chambers of Xeric").map(fmt).join("/")} for raids and slow bosses)` : ""}: +${damage}% damage, +${dropRate}% drops each, against that boss. Pick a boss to teleport there or change its variant (Hard at ${hard} kills, Elite at ${elite}).`;
}

function showIntro(player) {
  player.getPacketSender()
    .sendString("Boss mastery", uid(COMPONENT.PANEL_TITLE))
    .sendString("", uid(COMPONENT.PANEL_RANK))
    .sendString(fitLines(introText(), 358, 3), uid(COMPONENT.PANEL_DESCRIPTION))
    .sendString("Teleport", uid(COMPONENT.ADD_LABEL))
    .sendString("Variant", uid(COMPONENT.RESET_LABEL));
}

function open(player) {
  player.setInterfaceId(GROUP_ID);
  player.getPacketSender().sendSubInterface(WINDOW.MAIN_MODAL_UID, GROUP_ID, 0, {
    postScripts: [{ scriptId: 227, args: [uid(COMPONENT.FRAME), "Boss mastery"] }],
  });
  selected.delete(player);
  send(player, selectedTab(player));
  showIntro(player);
}

function showPanel(player, boss) {
  const panel = panelOf(player, boss);
  player.getPacketSender()
    .sendString(panel.title, uid(COMPONENT.PANEL_TITLE))
    .sendString(panel.info, uid(COMPONENT.PANEL_RANK))
    .sendString(fitLines(panel.description, 358, 3), uid(COMPONENT.PANEL_DESCRIPTION));
}

function clickRow({ player, slot }) {
  if (!isOpen(player)) return false;
  const boss = byKey(slot);
  if (!boss) return true;
  selected.set(player, boss.key);
  showPanel(player, boss);
  return true;
}

function clickTab({ player, buttonId }) {
  if (!isOpen(player)) return false;
  const tab = TAB_UIDS.indexOf(buttonId);
  if (tab >= 0) player.setAttribute(TAB_ATTRIBUTE, tab);
  return true;
}

function clickTeleport({ player }) {
  if (!isOpen(player)) return false;
  const boss = byKey(selected.get(player));
  if (!boss) {
    player.sendMessage("Pick a boss first.");
    return true;
  }
  const request = { player, boss: Data.teleportName(boss.name), found: false };
  api.emitCustomEvent("teleports:to-boss", request);
  if (!request.found) player.sendMessage(`There's no teleport to ${boss.name} yet.`);
  return true;
}

function clickVariant({ player }) {
  if (!isOpen(player)) return false;
  const boss = byKey(selected.get(player));
  if (!boss) {
    player.sendMessage("Pick a boss first.");
    return true;
  }
  const variant = Kills.cycleVariant(player, boss.name);
  if (Kills.unlockedFor(player, boss.name).length === 1) player.sendMessage(`${boss.name}: Hard unlocks at ${fmt(Data.unlockKillsOf(Data.VARIANTS[1], boss.name))} kills.`);
  else player.sendMessage(`${boss.name}: you'll now fight the ${variant.name} variant.`);
  showPanel(player, boss);
  return true;
}

function openCommand({ player }) {
  open(player);
  return true;
}

function attach(pluginApi) {
  api = pluginApi;
  pluginApi.registerCustomInterface(WINDOW.definition);
  pluginApi.persistAttribute(TAB_ATTRIBUTE, 0);
  pluginApi.registerCommand("bosses", openCommand, undefined, "Open boss mastery");
  pluginApi.onCustomEvent("boss-mastery:open", openCommand);
  pluginApi.onCustomEvent("boss-mastery:progress", (request) => {
    request.milestones = totals(request.player).milestones;
    request.total = BOSSES.reduce((sum, boss) => sum + Data.milestonesOf(boss.name).length, 0);
  });
  pluginApi.onInterfaceActionButton(TAB_UIDS, clickTab);
  pluginApi.onInterfaceActionButton(ROW_UIDS, clickRow);
  pluginApi.onInterfaceActionButton([uid(COMPONENT.ADD_BUTTON)], clickTeleport);
  pluginApi.onInterfaceActionButton([uid(COMPONENT.RESET_BUTTON)], clickVariant);
}

module.exports = { attach, rows, GROUP_ID, BOSSES };
