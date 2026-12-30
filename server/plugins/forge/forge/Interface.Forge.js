/**
 * The forge window (design kit): a tab per kind (weapons, armour, accessories, tools), one for imbues
 * and one for enchantments (Idle World, Enchant.Forge.js), with a card per item, its icon the best tier you hold and its tiers as pips. A tap opens
 * the item's page: this tier beside the next, what the next one changes and costs, and Forge.
 */
const { COLOR, createKitWindow, tint } = require("../../interface/designKit");
const Items = require("./Items.Forge");
const Upgrade = require("./Upgrade.Forge");
const Imbue = require("./Imbue.Forge");
const Enchant = require("./Enchant.Forge");
const IdleWorld = require("../../idleworld/IdleWorld");

const GROUP_ID = 30044;
const TABS = [...Items.DATA.tabs, "Imbue", ...(Enchant.active() ? [Enchant.TAB] : [])];
const IMBUE_TAB = TABS.indexOf("Imbue");
const ENCHANT_TAB = TABS.indexOf(Enchant.TAB); // -1 outside the Idle World
/** Imbue cards' ids: past every forge item's. */
const IMBUE_ID_BASE = 1000;
const imbueFamily = (key) => Imbue.FAMILIES[Number(key) - IMBUE_ID_BASE] ?? null;
const TAB_ATTRIBUTE = "forge:tab";
const STAT_NAMES = ["Stab", "Slash", "Crush", "Magic", "Ranged", "Stab defence", "Slash defence", "Crush defence", "Magic defence",
  "Ranged defence", "Strength", "Ranged strength", "Magic damage", "Prayer"];
const CARD = { minWidth: 220, height: 52, gap: 5 };

let core;
const fmt = (value) => value.toLocaleString("en-US");
/** 10,000,000 -> "10M", 20,000 -> "20k". */
const short = (value) => (value >= 1e6 ? `${Math.floor(value / 1e5) / 10}M` : value >= 1e4 ? `${Math.floor(value / 1e3)}k` : fmt(value));
const signed = (value) => (value >= 0 ? `+${value}` : `${value}`);

/** The cards: { id, name, icon, state: done | ready | locked, tier (its best held, -1 for none), item or family }. */
function rows(player) {
  return [
    ...Items.ITEMS.map((item) => {
      const tier = Upgrade.bestTier(player, item);
      return { id: item.key, item, name: item.name, icon: Items.itemId(item, Math.max(0, tier)), tier, state: tier >= Items.MAX_TIER ? "done" : Upgrade.refusal(player, item) ? "locked" : "ready" };
    }),
    ...Imbue.FAMILIES.map((family, index) => ({
      id: IMBUE_ID_BASE + index, family, name: family.name, icon: Imbue.iconOf(family), tier: Imbue.ownsImbued(player, family) ? 1 : 0,
      state: Imbue.ownsImbued(player, family) ? "done" : Imbue.refusal(player, family) ? "locked" : "ready",
    })),
  ];
}

const onTab = (row, tab) => (tab === IMBUE_TAB ? Boolean(row.family) : row.item?.tab === TABS[tab]);

function selectedTab(player) {
  const tab = Number(player.getAttribute(TAB_ATTRIBUTE));
  return Number.isInteger(tab) && tab >= 0 && tab < TABS.length ? tab : 0;
}

// ---------------------------------------------------------------- the list

/** Five tiers as pips, the reached ones lit. */
function pips(pen, tier, x, y, width, height = 7) {
  const wide = (width - (Items.MAX_TIER - 1) * 3) / Items.MAX_TIER;
  for (let index = 0; index < Items.MAX_TIER; index++) pen.box(x + Math.round(index * (wide + 3)), y, Math.round(wide), height, index < tier ? COLOR.gold : COLOR.line);
}

function drawCard(cell, ctx, row) {
  const owned = row.family ? row.state !== "locked" : row.tier >= 0;
  cell.panel(0, 0, cell.width, cell.height, row.state === "done" ? "done" : row.state === "ready" ? "on" : "card");
  cell.item(row.icon, 7, 10, { faint: !owned });
  const right = row.state === "ready" ? "Ready" : row.state === "done" ? "Done" : "";
  cell.text(row.name, 50, 4, cell.width - 58 - (right ? 44 : 0), row.family ? 44 : 32, { font: "bold", color: owned ? "orange" : "muted", lines: 2 });
  if (right) cell.text(right, cell.width - 52, 6, 44, 16, { align: "right", color: row.state === "done" ? "lime" : "yellow" });
  if (row.item) pips(cell, row.tier, 50, 38, cell.width - 60);
  const show = () => ctx.show({ ...ctx.view, item: row.id, said: null });
  cell.hit(0, 0, cell.width, cell.height, show, { go: true, second: () => { show(); work(ctx.player, row.id); } });
}

// ---------------------------------------------------------------- an item's page

/** What it costs: each { item, words, have, need }. */
function drawCosts(pen, costs) {
  pen.heading("Costs", "Carry these", { rightColor: "muted" });
  pen.grid(costs, { minWidth: 220, height: 46, gap: 4 }, (cell, cost) => {
    const met = cost.have >= cost.need;
    cell.panel(0, 0, cell.width, cell.height, met ? "done" : "card");
    cell.item(cost.item, 7, 7, { amount: cost.need, plain: true });
    cell.text(cost.words, 50, 5, cell.width - 58, 16);
    cell.bar(50, 25, cell.width - 58, 14, cost.have / Math.max(1, cost.need), { tone: met ? "green" : "gold", words: `${short(cost.have)} / ${short(cost.need)}` });
  });
}

function drawForge(pen, ctx, item) {
  const { player } = ctx;
  const best = Upgrade.bestTier(player, item);
  const at = Math.max(0, best);
  const maxed = at >= Items.MAX_TIER;
  const carried = (id) => player.getInventory().getAmount(id);
  pen.card({}, (c) => {
    const slot = 72;
    c.slot(0, 0, slot, slot, { item: Items.itemId(item, at) });
    if (!maxed) c.slot(c.width - slot, 0, slot, slot, { item: Items.itemId(item, at + 1), on: true });
    const words = c.at(slot + 12, 2, c.width - (slot + 12) * (maxed ? 1 : 2));
    words.line(Items.nameOf(item, at), { font: "bold", color: "orange", lines: 2, align: maxed ? "left" : "centre", gap: 4 });
    words.line(best < 0 ? "You have none" : maxed ? "Fully forged" : `Next: tier ${Items.TIERS[at].numeral}`, { color: maxed ? "lime" : best < 0 ? "red" : "muted", align: maxed ? "left" : "centre", gap: 6 });
    pips(words, at, 0, words.y, words.width, 9);
    c.y = slot;
  });
  const now = Items.bonusesAt(item, at);
  const next = maxed ? now : Items.bonusesAt(item, at + 1);
  const stats = STAT_NAMES.map((name, index) => ({ name, now: now[index], next: next[index] })).filter((stat) => (maxed ? stat.now > 0 : stat.now !== stat.next));
  if (stats.length) {
    pen.heading("Stats", maxed ? null : `Tier ${Items.TIERS[at].numeral}`, { rightColor: "yellow" });
    pen.grid(stats, { minWidth: 200, height: 24, gap: 3 }, (cell, stat) => {
      cell.panel(0, 0, cell.width, cell.height);
      cell.text(stat.name, 8, 0, cell.width - 110, cell.height, { color: "muted" });
      cell.text(maxed ? signed(stat.now) : `${signed(stat.now)}  to  ${tint("lime", signed(stat.next))}`, cell.width - 108, 0, 100, cell.height, { align: "right" });
    });
  }
  if (!maxed) {
    const cost = Upgrade.costOf(Items.TIERS[at], player, item);
    drawCosts(pen, [
      { item: core.ItemIdentifiers.COINS, words: "Coins", have: carried(core.ItemIdentifiers.COINS), need: cost.coins },
      ...(cost.bossTokens > 0 ? [{ item: Upgrade.BOSS_TOKEN, words: "Boss tokens", have: Upgrade.tokenBalance(player), need: cost.bossTokens }] : []),
      ...Upgrade.materialsOf(item, at + 1).map(({ id, amount }) => ({ item: id, words: Upgrade.itemName(id), have: carried(id), need: amount })),
    ]);
  }
}

function drawImbue(pen, ctx, family) {
  const { player } = ctx;
  const inventory = player.getInventory();
  const owned = Imbue.ownsImbued(player, family);
  pen.card({ look: owned ? "done" : "card" }, (c) => {
    c.slot(0, 0, 72, 72, { item: Imbue.iconOf(family), on: owned });
    const words = c.at(84, 2);
    words.line(`${family.name} (i)`, { font: "bold", color: "orange", lines: 2, gap: 4 });
    words.line(family.effect, { lines: 3, gap: 4 });
    if (owned) words.line("You have one imbued.", { color: "lime" });
    c.y = Math.max(72, words.y);
  });
  const price = Imbue.priceOf(family);
  const scroll = inventory.getAmount(Imbue.IMBUE_SCROLL);
  drawCosts(pen, [
    price.coins ? { item: core.ItemIdentifiers.COINS, words: "Coins", have: inventory.getAmount(core.ItemIdentifiers.COINS), need: price.amount }
      : { item: 50015, words: "PvM tokens", have: Imbue.pvmTokens(player), need: price.amount },
    { item: Imbue.IMBUE_SCROLL, words: "Or an Imbue scroll", have: scroll, need: 1 },
  ]);
}

// ---------------------------------------------------------------- the window

const refusalOf = (player, key) => (imbueFamily(key) ? Imbue.refusal(player, imbueFamily(key)) : Upgrade.refusal(player, Items.byKey(key)));
const isFinished = (player, key) => !imbueFamily(key) && Upgrade.bestTier(player, Items.byKey(key)) >= Items.MAX_TIER;

const WINDOW = createKitWindow({
  groupId: GROUP_ID,
  title: "The forge",
  desktop: { maxWidth: 700, maxHeight: 640 },
  secondAction: "Forge",
  pools: { view: { card: 80, box: 220, item: 42, text: 100, go: 40, hit: 10, sprite: 0, well: 0, model: 0, shade: 0, over: 0 }, fixed: { box: 28, text: 20, item: 1 } },
  tabs: (player, { view }) => (view.item || view.weapon ? null : TABS.map((label, key) => ({ key, label }))),
  onTab(player, key, ctx) {
    player.setAttribute(TAB_ATTRIBUTE, key);
    ctx.show({ tab: key });
  },
  back: (player, { view, show }) => (view.item || view.weapon ? () => show({ tab: selectedTab(player), page: view.page }) : null),
  draw(pen, ctx) {
    const { player, view } = ctx;
    if (view.weapon) return void Enchant.drawWeapon(pen, ctx);
    if (!view.item && view.tab === ENCHANT_TAB) return void Enchant.drawList(pen, ctx, { ...CARD, height: 68 });
    if (!view.item) {
      const list = (ctx.cards ??= rows(player)).filter((row) => onTab(row, view.tab));
      pen.pages(list, view, { ...CARD, most: 39 }, (cell, row) => drawCard(cell, ctx, row));
      return;
    }
    if (imbueFamily(view.item)) drawImbue(pen, ctx, imbueFamily(view.item));
    else drawForge(pen, ctx, Items.byKey(view.item));
    if (view.said) pen.card({ look: view.said.good ? "done" : "card" }, (c) => c.line(view.said.words, { color: view.said.good ? "lime" : "red", lines: 4 }));
  },
  footHeight: 38,
  foot(pen, ctx) {
    const { player, view } = ctx;
    if (view.weapon) return void pen.text("The enchantment stays on the weapon when you move, bank or forge it.", 0, 0, pen.width, 38, { lines: 2, color: "muted", align: "centre" });
    if (view.item) {
      const family = imbueFamily(view.item);
      const finished = isFinished(player, view.item);
      const words = finished ? "Fully forged" : family ? (player.getInventory().getAmount(Imbue.IMBUE_SCROLL) > 0 ? "Imbue with a scroll" : "Imbue")
        : `Forge to tier ${Items.TIERS[Math.max(0, Upgrade.bestTier(player, Items.byKey(view.item)))].numeral}`;
      pen.button(words, 0, 0, pen.width, 38, finished ? null : () => work(player, view.item), { tone: "primary", dim: Boolean(refusalOf(player, view.item)) });
      return;
    }
    const used = pen.pager(view.page ?? 0, view.pages ?? 1, (page) => { view.page = page; });
    const coins = player.getInventory().getAmount(core.ItemIdentifiers.COINS);
    pen.item(core.ItemIdentifiers.COINS, 0, 3, { amount: 10_000, plain: true });
    // The Idle World has no tokens: everything there costs coins.
    const tokens = IdleWorld.active() ? "" : `<br>${tint("muted", `${short(Upgrade.tokenBalance(player))} boss tokens, ${short(Imbue.pvmTokens(player))} PvM tokens`)}`;
    pen.text(`${fmt(coins)} coins carried${tokens}`, 44, 0, pen.width - 54 - used, 38, { lines: 2 });
  },
});

/** Forges (or imbues) the picked card's item; the answer shows on its page and in the chat. */
function work(player, key) {
  const family = imbueFamily(key);
  const good = !refusalOf(player, key);
  const words = family ? Imbue.imbue(player, family) : Upgrade.forge(player, Items.byKey(key));
  player.sendMessage(words);
  if (WINDOW.isOpen(player)) WINDOW.stateOf(player).view.said = { good, words };
}

function open(player) {
  WINDOW.open(player, { tab: selectedTab(player) });
}

function openCommand({ player }) {
  open(player);
  return true;
}

function attach(pluginApi) {
  core = pluginApi.core;
  Imbue.attach(pluginApi);
  WINDOW.attach(pluginApi);
  pluginApi.persistAttribute(TAB_ATTRIBUTE, 0);
  pluginApi.registerCommand("forge", openCommand, undefined, "Open the forge");
  pluginApi.onCustomEvent("forge:open", openCommand);
}

module.exports = { attach, rows, WINDOW, GROUP_ID, IMBUE_ID_BASE };
