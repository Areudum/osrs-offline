/**
 * The Quest Broker's window (custom, design kit): a card per key quest you can buy
 * (data/edgeville-hub.json "quests"); a tap opens its page with what it unlocks and needs. A quest is
 * bought only when it could be done: its own skill levels (the OSRS Wiki's requirements, real
 * levels, no boosts; a level reached once counts, so a prestiged skill is 99) and the key quests it
 * needs. Cards are green when completed and dim while a level or a quest is missing.
 * Tabs: Available (requirements met), Locked, Completed and All.
 */
const { createKitWindow, skillSprite, tint } = require("../../interface/designKit");
const IdleWorld = require("../../idleworld/IdleWorld");
const Catalog = require("./QuestCatalog.Hub");
const Rewards = require("./QuestRewards.Hub");

const GROUP_ID = 30057;
const TABS = ["Available", "Locked", "Completed", "All"];
const TAB_ATTRIBUTE = "quest-broker:tab";
const STATES = [["open"], ["locked"], ["done"], ["open", "locked", "done"]];

let api;
let core;
let quests = [];
let keyQuests = [];
let catalogued = false;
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

/** The cards: { id, quest, name, icon, state: open | locked | done, rank (its price, or Done) }. */
function rows(player) {
  const states = questStates(player);
  return quests.filter((quest) => states.has(quest.name)).map((quest) => {
    const state = stateOf(player, quest, states);
    return { id: keyOf(quest), quest, name: quest.name, icon: quest.icon, state, rank: state === "done" ? "Done" : short(quest.price) };
  });
}

function selectedTab(player) {
  const tab = Number(player.getAttribute(TAB_ATTRIBUTE));
  return Number.isInteger(tab) && tab >= 0 && tab < TABS.length ? tab : 0;
}

// ---------------------------------------------------------------- the window

const CARD = { minWidth: 220, height: 50, gap: 5 };
const LOOKS = { open: "card", locked: "off", done: "done" };
const cardsOf = (ctx) => (ctx.cards ??= rows(ctx.player));

/** The quest's own item, or the Quest tab's symbol. */
const QUEST_SPRITE = 776;
function drawIcon(pen, quest, x, y, faint = false) {
  if (quest?.icon) pen.item(quest.icon, x, y, { faint });
  else pen.sprite(QUEST_SPRITE, x + 3, y, 33, 36, { faint });
}

function drawCard(cell, ctx, row) {
  cell.panel(0, 0, cell.width, cell.height, LOOKS[row.state]);
  drawIcon(cell, row.quest, 7, 9, row.state === "locked");
  const affordable = coinsOf(ctx.player) >= row.quest.price;
  cell.text(row.name, 50, 2, cell.width - 106, cell.height - 4, { font: "bold", color: row.state === "locked" ? "muted" : "orange", lines: 3 });
  cell.text(row.rank, cell.width - 56, 2, 48, cell.height - 4, { align: "right", color: row.state === "done" ? "lime" : row.state === "locked" ? "muted" : affordable ? "lime" : "red" });
  const show = () => ctx.show({ ...ctx.view, quest: row.id, said: null });
  cell.hit(0, 0, cell.width, cell.height, show, { go: true, second: () => { show(); buyQuest(ctx.player, row.quest); } });
}

/** What the quest needs, each { words, sprite, met, right }. */
function needsOf(player, quest, states) {
  const skills = skillChecks(player, quest).map((check) => ({ words: `${check.name} ${check.need}`, sprite: skillSprite(check.name), met: check.met, right: check.met ? null : `you: ${check.have}` }));
  const combat = player.getSkillManager().getCombatLevel?.() ?? 0;
  if (quest.combat) skills.push({ words: `Combat ${quest.combat}`, item: 1277, met: combat >= quest.combat, right: combat >= quest.combat ? null : `you: ${combat}` });
  const points = questPointsOf(player);
  if (quest.questPoints) skills.push({ words: `${quest.questPoints} quest points`, item: 9813, met: points >= quest.questPoints, right: points >= quest.questPoints ? null : `you: ${points}` });
  return { skills, quests: questChecks(quest, states).map((check) => ({ words: check.name, quest: byName(check.name) ?? {}, met: check.met })) };
}
const byName = (name) => quests.find((quest) => quest.name === name);

function drawNeed(cell, need) {
  cell.panel(0, 0, cell.width, cell.height, need.met ? "done" : "card");
  if (need.sprite) cell.sprite(need.sprite, 8, 6, 25, 25);
  else if (need.quest) drawIcon(cell, need.quest, 3, 3);
  else cell.item(need.item, 3, 3);
  cell.text(need.words, 42, 0, cell.width - 48 - (need.right ? 54 : 0), cell.height, { color: need.met ? "text" : "orange", lines: 2 });
  if (need.right) cell.text(need.right, cell.width - 62, 0, 56, cell.height, { align: "right", color: "red" });
}

function drawQuest(pen, ctx, quest) {
  const { player, view } = ctx;
  const states = questStates(player);
  const state = stateOf(player, quest, states);
  const bonus = Rewards.describe(quest.name);
  pen.card({ look: state === "done" ? "done" : "card" }, (c) => {
    c.slot(0, 0, 64, 64);
    drawIcon(c, quest, 14, 15);
    const words = c.at(76, 0);
    words.line(quest.name, { font: "bold", color: "orange", lines: 2, gap: 4 });
    words.line(state === "done" ? "Completed" : `${fmt(quest.price)} coins`, { color: state === "done" ? "lime" : coinsOf(player) >= quest.price ? "lime" : "red", gap: 4 });
    words.line(keyQuests.some(({ name }) => name === quest.name) ? `Unlocks ${quest.unlocks}` : quest.unlocks, { lines: 4 });
    if (bonus && state !== "done") words.line(`Also: ${bonus}`, { color: "lime", lines: 2 });
    c.y = Math.max(64, words.y);
  });
  const needs = needsOf(player, quest, states);
  if (needs.skills.length) {
    pen.heading("Levels");
    pen.grid(needs.skills, { minWidth: 210, height: 38, gap: 4 }, drawNeed);
  }
  if (needs.quests.length) {
    pen.heading("Quests first");
    pen.grid(needs.quests, { minWidth: 210, height: 38, gap: 4 }, drawNeed);
  }
  if (!needs.skills.length && !needs.quests.length) pen.card({}, (c) => c.line("Needs no levels or quests.", { color: "muted" }));
  if (view.said) pen.card({ look: "off" }, (c) => c.line(view.said, { color: "red", lines: 5 }));
}

const WINDOW = createKitWindow({
  groupId: GROUP_ID,
  title: (player, ctx) => (byKey(ctx.view.quest) ? "Buy quest" : "Quest Broker"),
  desktop: { maxWidth: 700, maxHeight: 640 },
  secondAction: "Buy",
  pools: { view: { card: 80, item: 40, text: 120, go: 40, hit: 0, box: 4, sprite: 40, well: 0, model: 0, shade: 0, over: 0 }, fixed: { box: 28, text: 20, item: 1 } },
  tabs: (player, { view }) => (byKey(view.quest) ? null : TABS.map((label, key) => ({ key, label }))),
  onTab(player, key, ctx) {
    player.setAttribute(TAB_ATTRIBUTE, key);
    ctx.show({ tab: key });
  },
  back: (player, { view, show }) => (byKey(view.quest) ? () => show({ tab: selectedTab(player), page: view.page }) : null),
  draw(pen, ctx) {
    const quest = byKey(ctx.view.quest);
    if (quest) return drawQuest(pen, ctx, quest);
    const list = cardsOf(ctx).filter((row) => STATES[ctx.view.tab].includes(row.state));
    if (!list.length) pen.empty(["No quest you can buy now: see Locked for what they need.", "Nothing is locked.", "No quest completed yet.", "No quests."][ctx.view.tab]);
    pen.pages(list, ctx.view, { ...CARD, most: 39 }, (cell, row) => drawCard(cell, ctx, row));
  },
  footHeight: 38,
  foot(pen, ctx) {
    const { player, view } = ctx;
    const quest = byKey(view.quest);
    if (!quest) {
      const cards = cardsOf(ctx);
      const used = pen.pager(view.page ?? 0, view.pages ?? 1, (page) => { view.page = page; });
      pen.item(995, 0, 3, { amount: Math.min(coinsOf(player), 10_000), plain: true });
      pen.text(`${fmt(coinsOf(player))} coins<br>${tint("muted", `${cards.filter((row) => row.state === "done").length} of ${cards.length} quests done`)}`, 44, 0, pen.width - 54 - used, 38, { lines: 2 });
      return;
    }
    const state = stateOf(player, quest, questStates(player));
    if (state === "done") pen.button("Completed", 0, 0, pen.width, 38, null);
    else pen.button(state === "locked" ? "Locked" : `Buy for ${short(quest.price)}`, 0, 0, pen.width, 38, () => buyQuest(player, quest), { tone: "primary", dim: state === "locked" || coinsOf(player) < quest.price });
  },
});

/** Opens the broker, on `wanted`'s own page when it's named. */
function open(player, wanted = null) {
  // Quest XP still to choose comes first: the broker opens again once it's chosen.
  if (Rewards.openPick(player)) return;
  if (wanted) rows(player); // the catalogue is built on first use
  const quest = wanted ? byName(wanted) : null;
  WINDOW.open(player, { tab: selectedTab(player), ...(quest ? { quest: keyOf(quest) } : {}) });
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

function buyQuest(player, quest) {
  const result = buy(player, quest);
  player.sendMessage(result);
  // Why it didn't buy, where you're looking (the chat can be out of view on a phone).
  if (WINDOW.isOpen(player)) WINDOW.stateOf(player).view.said = /You bought/.test(result) ? null : result.replace(/<[^>]+>/g, "");
}

function attach(pluginApi, questList) {
  api = pluginApi;
  core = pluginApi.core;
  quests = questList;
  keyQuests = questList;
  WINDOW.attach(pluginApi);
  Rewards.attach(pluginApi);
  pluginApi.persistAttribute(TAB_ATTRIBUTE, 0);
  pluginApi.registerCommand("questbroker", ({ player }) => { open(player); return true; }, undefined, "Open the Quest Broker");
  pluginApi.onCustomEvent("quest-broker:open", ({ player, quest = null }) => open(player, quest));
}

module.exports = { attach, open, buy, lockReason, skillChecks, rows, WINDOW, GROUP_ID, catalogue: () => quests };
