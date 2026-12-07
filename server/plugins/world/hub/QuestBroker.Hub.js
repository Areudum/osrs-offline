/**
 * The Quest Broker's window (custom): the shared card window with a card per key quest you can
 * buy (data/edgeville-hub.json "quests"). A quest is bought only when it could be done: its own
 * skill levels (the OSRS Wiki's requirements, real levels, no boosts; a level reached once counts, so a prestiged skill is 99) and the key quests it
 * needs. Cards are green when completed, brown when you meet every requirement and red while
 * a level or a quest is missing; the details bar lists each requirement against your levels.
 * Tabs: Available (requirements met), Locked, Completed and All.
 */
const { createCardWindow } = require("../../interface/cardWindow");
const { fitLines } = require("../../interface/textFit");
const IdleWorld = require("../../idleworld/IdleWorld");
const Catalog = require("./QuestCatalog.Hub");
const Rewards = require("./QuestRewards.Hub");

const GROUP_ID = 30057;
const TABS = ["Available", "Locked", "Completed", "All"];
const WINDOW = createCardWindow(GROUP_ID, TABS, ["Buy", "Close"]);
const { COMPONENT, COLOR, uid } = WINDOW;
const TAB_ATTRIBUTE = "quest-broker:tab";
const TAB_UIDS = TABS.map((_, index) => uid(COMPONENT.TAB_START + index));
const ROW_UIDS = [COMPONENT.CARD_HIT_START, COMPONENT.CARD_NAME_START, COMPONENT.CARD_BORDER_START]
  .flatMap((start) => Array.from({ length: WINDOW.SLOTS }, (_, slot) => uid(start + slot)));
const OP = { BUY: 2 };
const GREEN = "5fd35f";
const RED = "ff7a5c";
const MUTED = "b8ab94";
/** Short skill names, so the longest list (Dragon Slayer II's eight) fits one line. */
const SHORT = {
  Attack: "Att", Strength: "Str", Defence: "Def", Ranged: "Rng", Prayer: "Pray", Magic: "Mag", Runecraft: "RC",
  Construction: "Con", Hitpoints: "HP", Agility: "Agi", Herblore: "Herb", Thieving: "Thv", Crafting: "Cra",
  Fletching: "Flet", Slayer: "Slay", Hunter: "Hunt", Mining: "Min", Smithing: "Smi", Fishing: "Fish",
  Cooking: "Cook", Firemaking: "FM", Woodcutting: "WC", Farming: "Farm", Sailing: "Sail",
};

let api;
let core;
let quests = [];
let keyQuests = [];
let catalogued = false;
const selected = new WeakMap(); // player -> card id
const isOpen = (player) => player.getInterfaceId?.() === GROUP_ID;
const fmt = (value) => value.toLocaleString("en-US");
const short = (value) => (value >= 1e6 ? `${value / 1e6}M` : value >= 1e3 ? `${value / 1e3}k` : fmt(value));
/** A card's id: the quest's place in the list plus one (the card list sends numeric ids back). */
const keyOf = (quest) => quests.indexOf(quest) + 1;
const byKey = (key) => quests[Number(key) - 1];

/** Registered quests by display name, from the quest plugin: { key, name, complete }. */
function questStates(player) {
  loadCatalog(player);
  const request = { player };
  api.emitCustomEvent("quests:admin", request);
  return new Map((request.quests ?? []).map((quest) => [quest.name, quest]));
}

/**
 * The Idle World sells every registered quest (QuestCatalog.Hub.js), built once the quest plugin
 * and the cache are up; elsewhere the broker sells the hub's key quests.
 */
function loadCatalog(player) {
  if (catalogued || !IdleWorld.active()) return;
  const request = { player };
  api.emitCustomEvent("quests:admin", request);
  if (!request.quests?.length) return;
  catalogued = true;
  quests = Catalog.build(core.CacheDefinitions, request.quests, keyQuests);
}

/** A level reached once counts: a prestiged skill as 99, or its peak before a reset (plugins/prestige). */
function levelOf(player, skillName, reached) {
  const skill = core.Skill[skillName === "Runecraft" ? "RUNECRAFTING" : skillName.toUpperCase()];
  if (!skill) return 0;
  return Math.max(player.getSkillManager().getMaxLevel(skill), Number(reached[skill.getName()]) || 0);
}

/** Each skill the quest needs: { name, need, have, met }. */
function skillChecks(player, quest) {
  const request = { player, levels: {} };
  api.emitCustomEvent("prestige:levels-reached", request);
  return Object.entries(quest.skills ?? {}).map(([name, need]) => {
    const have = levelOf(player, name, request.levels);
    return { name, need, have, met: have >= need };
  });
}

/** Each key quest it needs that the broker knows: { name, met }. */
function questChecks(quest, states) {
  return (quest.requires ?? []).filter((name) => states.has(name))
    .map((name) => ({ name, met: states.get(name).complete === true }));
}

/** Why the quest can't be bought yet (levels or quests), or null. Coins are checked on buying. */
function questPointsOf(player) {
  return Math.max(0, Number(player.getAttribute("quest.points")) || 0);
}

function lockReason(player, quest, states) {
  const quests = questChecks(quest, states).filter((check) => !check.met);
  if (quests.length) return `Complete ${quests.map((check) => check.name).join(", ")} first.`;
  if (quest.questPoints && questPointsOf(player) < quest.questPoints) return `Needs ${quest.questPoints} quest points (you have ${questPointsOf(player)}).`;
  const combat = player.getSkillManager().getCombatLevel?.() ?? 0;
  if (quest.combat && combat < quest.combat) return `Needs combat level ${quest.combat} (you have ${combat}).`;
  const skills = skillChecks(player, quest).filter((check) => !check.met);
  if (skills.length) return `Needs ${skills.map((check) => `${check.name} ${check.need} (you have ${check.have})`).join(", ")}.`;
  return null;
}

function stateOf(player, quest, states) {
  if (states.get(quest.name)?.complete) return "done";
  return lockReason(player, quest, states) ? "locked" : "open";
}

/** Coins the broker can take: the inventory's, then the bank's. */
const coinContainers = (player) => [player.getInventory(), ...(player.getBanks?.() ?? [])].filter(Boolean);
const coinsOf = (player) => coinContainers(player).reduce((sum, container) => sum + (container.getAmount?.(core.ItemIdentifiers.COINS) ?? 0), 0);
function takeCoins(player, amount) {
  let left = amount;
  for (const container of coinContainers(player)) {
    const used = Math.min(left, container.getAmount?.(core.ItemIdentifiers.COINS) ?? 0);
    if (used > 0) { container.delete(core.ItemIdentifiers.COINS, used); left -= used; }
    if (left <= 0) break;
  }
}

function panelOf(player, quest, states) {
  const state = stateOf(player, quest, states);
  const skills = skillChecks(player, quest)
    .map((check) => `<col=${check.met ? GREEN : RED}>${SHORT[check.name] ?? check.name} ${check.need}${check.met ? "" : ` (${check.have})`}</col>`);
  const needs = questChecks(quest, states).map((check) => `<col=${check.met ? GREEN : RED}>${check.name}</col>`);
  const lines = [`<col=${MUTED}>Unlocks</col> ${quest.unlocks}`];
  lines.push(skills.length ? `<col=${MUTED}>Skills</col> ${skills.join("  ")}` : `<col=${MUTED}>Skills</col> none`);
  const extra = [];
  if (quest.questPoints) extra.push(`<col=${questPointsOf(player) >= quest.questPoints ? GREEN : RED}>${quest.questPoints} QP</col>`);
  if (quest.combat) extra.push(`<col=${(player.getSkillManager().getCombatLevel?.() ?? 0) >= quest.combat ? GREEN : RED}>Combat ${quest.combat}</col>`);
  if (needs.length || extra.length) lines.push(`<col=${MUTED}>Quests</col> ${[...extra, ...needs].join(", ")}`);
  // The details bar holds three lines: the extra XP rides on the first.
  const bonus = Rewards.describe(quest.name, true);
  if (bonus && state !== "done") lines[0] += `  <col=${GREEN}>+${bonus}</col>`;
  return {
    title: quest.name,
    info: state === "done" ? "Completed" : `${fmt(quest.price)} coins`,
    description: lines.join("<br>"),
    // The button: green when it would buy, red while the coins aren't in the inventory.
    favourite: state === "done" ? "Completed" : state === "locked" ? "Locked"
      : `<col=${coinsOf(player) >= quest.price ? GREEN : RED}>Buy ${short(quest.price)}</col>`,
    rank: state === "done" ? "Done" : short(quest.price),
    hit: "",
  };
}

function rows(player) {
  const states = questStates(player);
  return quests.filter((quest) => states.has(quest.name)).map((quest) => {
    const state = stateOf(player, quest, states);
    return {
      id: keyOf(quest), name: quest.name, icon: quest.icon ?? 2949, terms: `${quest.name} ${quest.unlocks}`,
      panel: panelOf(player, quest, states),
      colors: state === "done" ? COLOR.maxed : state === "locked" ? COLOR.locked : COLOR.open,
    };
  });
}

function tabLayouts(player) {
  const states = questStates(player);
  const known = quests.filter((quest) => states.has(quest.name));
  const keys = (state) => known.filter((quest) => stateOf(player, quest, states) === state).map(keyOf);
  return [keys("open"), keys("locked"), keys("done"), known.map(keyOf)];
}

function selectedTab(player) {
  const tab = Number(player.getAttribute(TAB_ATTRIBUTE));
  return Number.isInteger(tab) && tab >= 0 && tab < TABS.length ? tab : 0;
}

function titleLine(player) {
  const states = questStates(player);
  const known = quests.filter((quest) => states.has(quest.name));
  const done = known.filter((quest) => states.get(quest.name).complete).length;
  return `Quest Broker  -  ${done}/${known.length} bought  -  Coins: ${fmt(coinsOf(player))}`;
}

function send(player, activeTab = undefined) {
  WINDOW.sendRows(player, rows(player));
  const layout = { tabs: tabLayouts(player) };
  if (activeTab !== undefined) layout.active = activeTab;
  player.getPacketSender().sendString(JSON.stringify(layout), uid(COMPONENT.LAYOUT));
  player.getPacketSender().sendString(titleLine(player), uid(COMPONENT.POINTS));
}

function showPanel(player, quest) {
  const panel = panelOf(player, quest, questStates(player));
  player.getPacketSender()
    .sendString(panel.title, uid(COMPONENT.PANEL_TITLE))
    .sendString(panel.info, uid(COMPONENT.PANEL_RANK))
    .sendString(fitLines(panel.description, 358, 3), uid(COMPONENT.PANEL_DESCRIPTION))
    .sendString(panel.favourite, uid(COMPONENT.ADD_LABEL));
}

function showIntro(player) {
  player.getPacketSender()
    .sendString("Quest Broker", uid(COMPONENT.PANEL_TITLE))
    .sendString("", uid(COMPONENT.PANEL_RANK))
    .sendString(fitLines(IdleWorld.active()
      ? "Tap a quest, then Buy (or hold a quest and choose Buy). You get its rewards and unlocks. You need its own skill "
        + "levels, quest points and the quests before it, as if you were doing it yourself. Coins come from your inventory, then your bank."
      : "Buy the key quests that unlock areas, skills and gear. You need the quest's own skill levels "
        + "(a prestiged skill counts as 99) and the quests before it, as if you were doing it yourself; carry the coins.", 358, 3), uid(COMPONENT.PANEL_DESCRIPTION))
    .sendString("Buy", uid(COMPONENT.ADD_LABEL))
    .sendString("Close", uid(COMPONENT.RESET_LABEL));
}

function open(player) {
  // Quest XP still to choose comes first: the broker opens again once it's chosen.
  if (Rewards.openPick(player)) return;
  player.setInterfaceId(GROUP_ID);
  player.getPacketSender().sendSubInterface(WINDOW.MAIN_MODAL_UID, GROUP_ID, 0, {
    postScripts: [{ scriptId: 227, args: [uid(COMPONENT.FRAME), "Quest Broker"] }],
  });
  selected.delete(player);
  send(player, selectedTab(player));
  showIntro(player);
}

/** Buys the quest: requirements, then coins from the inventory; refunds if completing fails. Returns the message. */
function buy(player, quest) {
  const states = questStates(player);
  const state = states.get(quest.name);
  if (!state) return `${quest.name} isn't available.`;
  if (state.complete) return `You've already completed ${quest.name}.`;
  const reason = lockReason(player, quest, states);
  if (reason) return `${quest.name}: ${reason}`;
  const inventory = player.getInventory();
  const COINS = core.ItemIdentifiers.COINS;
  if (coinsOf(player) < quest.price) return `You need ${fmt(quest.price)} coins (inventory or bank) for ${quest.name}.`;
  takeCoins(player, quest.price);
  const request = { player, key: state.key, action: "complete" };
  api.emitCustomEvent("quests:admin", request);
  if (request.error || !questStates(player).get(quest.name)?.complete) {
    inventory.add(new core.Item(COINS, quest.price));
    return `Something went wrong completing ${quest.name}; your coins were returned.`;
  }
  const bonus = Rewards.grant(player, quest.name);
  if (/Monkey Madness I$/.test(quest.name)) player.sendMessage("<col=ff981f>Talk to Daero for your Monkey Madness training experience.</col>");
  return `<col=ff981f>You bought ${quest.name}: ${quest.unlocks}.${bonus ? ` Also: ${bonus}.` : ""}</col>`;
}

function buySelected(player, quest) {
  const result = buy(player, quest);
  player.sendMessage(result);
  if (!isOpen(player)) return;
  send(player);
  showPanel(player, quest);
  // Why it didn't buy, where you're looking (the chat can be out of view on a phone).
  if (!/You bought/.test(result)) {
    player.getPacketSender().sendString(`<col=${RED}>${fitLines(result.replace(/<[^>]+>/g, ""), 358, 3)}</col>`, uid(COMPONENT.PANEL_DESCRIPTION));
  }
}

function clickRow({ player, slot, opId }) {
  if (!isOpen(player)) return false;
  const quest = byKey(slot);
  if (!quest) return true;
  selected.set(player, keyOf(quest));
  if (opId === OP.BUY) buySelected(player, quest);
  return true;
}

function clickTab({ player, buttonId }) {
  if (!isOpen(player)) return false;
  const tab = TAB_UIDS.indexOf(buttonId);
  if (tab >= 0) player.setAttribute(TAB_ATTRIBUTE, tab);
  return true;
}

function clickBuy({ player }) {
  if (!isOpen(player)) return false;
  const quest = byKey(selected.get(player));
  if (quest) buySelected(player, quest);
  else player.sendMessage("Pick a quest first.");
  return true;
}

function clickClose({ player }) {
  if (isOpen(player)) player.getPacketSender().closeInterface(GROUP_ID);
  return true;
}

function attach(pluginApi, questList) {
  api = pluginApi;
  core = pluginApi.core;
  quests = questList;
  keyQuests = questList;
  pluginApi.registerCustomInterface(WINDOW.definition);
  Rewards.attach(pluginApi);
  pluginApi.persistAttribute(TAB_ATTRIBUTE, 0);
  pluginApi.registerCommand("questbroker", ({ player }) => { open(player); return true; }, undefined, "Open the Quest Broker");
  pluginApi.onCustomEvent("quest-broker:open", ({ player }) => open(player));
  pluginApi.onInterfaceActionButton(TAB_UIDS, clickTab);
  pluginApi.onInterfaceActionButton(ROW_UIDS, clickRow);
  pluginApi.onInterfaceActionButton([uid(COMPONENT.ADD_BUTTON)], clickBuy);
  pluginApi.onInterfaceActionButton([uid(COMPONENT.RESET_BUTTON)], clickClose);
}

module.exports = { attach, open, buy, lockReason, skillChecks, rows, GROUP_ID, catalogue: () => quests };
