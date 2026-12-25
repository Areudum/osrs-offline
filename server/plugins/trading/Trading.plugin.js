/**
 * Trading with three far kingdoms (Idle World, custom; docs/trading.md): caravans carry goods from your
 * bank and bring back each kingdom's coin, which buys things its stall sells. trading/Kingdoms.Trading.js
 * has the state and rules, Market.Trading.js the prices, Orders.Trading.js the grand orders,
 * Road.Trading.js the road and its finds, Goods.Trading.js the things used once,
 * Window.Trading.js the window (::trade), data/trading.json every number.
 *
 * It's settled from the clock when you log in, when a caravan is due, every minute (machines) and
 * whenever its window is used. The Welcome back recap tells what came in ("idle-world:trade-away"),
 * else a chat line does. The yard (plugins/caravanyard) shows it, and its clicks open the window.
 */
const IdleWorld = require("../idleworld/IdleWorld");
const Kingdoms = require("./trading/Kingdoms.Trading");
const Goods = require("./trading/Goods.Trading");
const Owned = require("./trading/Owned.Trading");
const Window = require("./trading/Window.Trading");
const RollWindow = require("../interface/rollWindow");
const Values = require("../economy/Values");
const { DATA, KEYS } = require("./trading/Market.Trading");

const CHECK_TICKS = 10;
const SETTLE_TICKS = 100;
const RECAP_WAIT = 8_000;
const arrived = new WeakMap(); // player -> when they logged in: the recap tells the news first
let api;

/** The yard module comes with its plugin; without it there's only the window. */
let Yard = null;
try { Yard = require("../caravanyard/Yard.CaravanYard"); } catch (error) { if (error.code !== "MODULE_NOT_FOUND") throw error; }
const showYard = (player) => { Yard?.show(Kingdoms.yard(player)); };

function loggedIn({ player }) {
  if (player.isPlayerBot?.()) return;
  arrived.set(player, Date.now());
  Kingdoms.settle(player);
  showYard(player);
}

const coinsOf = (news) => KEYS.filter((key) => news.coins[key]).map((key) => [DATA.kingdoms[key].coin, news.coins[key]]);
/** "3 trips: 1,200 pearls and 900 cinders." and what the machines made. */
function describe(news) {
  const coins = KEYS.filter((key) => news.coins[key]).map((key) => `${news.coins[key].toLocaleString("en-US")} ${DATA.kingdoms[key].coins}`);
  return coins.join(", ").replace(/, ([^,]*)$/, " and $1");
}
function tellRanks(player, news) {
  for (const [key, rank] of Object.entries(news.ranks)) player.sendMessage(`<col=2f7a35>${DATA.kingdoms[key].name} now calls you ${DATA.rankNames[rank]}. Their stall has new goods.</col>`);
}

/** Finds and finished orders, a line each. */
function tellMore(player, news) {
  for (const [id, amount] of news.finds) {
    const curio = DATA.curios.find((entry) => entry.id === id);
    player.sendMessage(`<col=2f7a35>Found on the road: ${curio ? `${Kingdoms.itemName(id)}! ${curio.does}` : `${amount} x ${Kingdoms.itemName(id)}.`}</col>`);
  }
  for (const { key, name, does } of news.orders) player.sendMessage(`<col=2f7a35>Grand order done for ${Kingdoms.theName(key)}: ${name}.${does ? ` ${does}` : ""}</col>`);
}

/** The Welcome back recap asks what trading brought: { player, trade }. */
function away(request) {
  Kingdoms.settle(request.player);
  const news = Kingdoms.takeNews(request.player);
  if (!news) return;
  const made = Object.entries(news.made).map(([id, amount]) => [Number(id), amount]);
  const trips = `${news.trips} caravan${news.trips === 1 ? "" : "s"} home`;
  request.trade = {
    name: news.trips ? `Trading: ${trips}` : "Trading: your machines",
    about: news.trips ? describe(news) : "They kept working for you.",
    text: [news.trips && `${trips} with ${describe(news)}`, ...news.orders.map(({ name }) => `order done: ${name}`), ...news.finds.map(([id, amount]) => `found ${amount} x ${Kingdoms.itemName(id)}`), ...made.map(([id, amount]) => `${amount.toLocaleString("en-US")} x ${Kingdoms.itemName(id)}`)].filter(Boolean).join(", "),
    icons: [...news.finds, ...coinsOf(news), ...made].slice(0, 5),
  };
  tellRanks(request.player, news);
  tellMore(request.player, news);
}

function process({ player }) {
  if (player.isPlayerBot?.()) return;
  const cycle = api.core.World.getProcessCycle();
  if ((cycle + player.getIndex()) % CHECK_TICKS) return;
  const now = Date.now();
  const state = player.getAttribute(Kingdoms.ATTRIBUTE);
  if (!state?.tier && !Owned.list(player).length) return;
  if (Kingdoms.nextDue(player) <= now || cycle % SETTLE_TICKS < CHECK_TICKS) {
    const before = JSON.stringify(Kingdoms.yard(player));
    Kingdoms.settle(player, now);
    if (JSON.stringify(Kingdoms.yard(player)) !== before) showYard(player);
  }
  // Machines alone don't make a chat line: they'd make one every minute.
  if (state.news?.trips && now - (arrived.get(player) ?? 0) > RECAP_WAIT) {
    const news = Kingdoms.takeNews(player);
    player.sendMessage(`<col=2f7a35>A caravan is home with ${describe(news)}.</col>`);
    tellRanks(player, news);
    tellMore(player, news);
  }
  Window.refresh(player);
}

/** "agent:advance-time" (testing) { player, ms, handledBy? }. */
function advanced({ player, ms, handledBy }) {
  if (player && Kingdoms.advance(player, Number(ms))) handledBy?.push?.("Trading");
}

function openChest(player) {
  const reward = Goods.rollChest(player);
  const reason = Goods.swap(player, Goods.ID.chest, [reward]);
  if (reason) return player.sendMessage(reason);
  const value = (id) => Math.max(Values.valueOf(id, 1), Goods.MATERIALS.includes(id) ? 2_000_000 : 0);
  const cell = ([itemId, amount]) => ({ itemId, amount, value: value(itemId) });
  const reel = Array.from({ length: 48 }, () => cell(Goods.rollChest(player)));
  reel[42] = cell(reward);
  const name = `${reward[1] > 1 ? `${reward[1]} x ` : ""}${Kingdoms.itemName(reward[0])}`;
  RollWindow.roll(player, {
    title: "Drowned chest", intro: "The lid creaks open...", reel, stop: 42,
    result: { headline: name, items: [cell(reward)], total: "It's in your bank" },
    strip: { title: "What can be inside", lines: ["Often: one or two pieces of forge material", "Often: three to five crates of goods to sell on", "Rarely: a treasure"] },
    againLabel: "To the shops", onAgain: (who) => Window.open(who, "tide"), onReveal: (who) => who.sendMessage(`The Drowned chest held: ${name}.`),
  });
  return true;
}

const USES = {
  [Goods.ID.chest]: ["Open", openChest],
  [Goods.ID.bottle]: ["Read", (player) => player.sendMessage(Goods.openBottle(player) ?? "It names a buyer who pays triple. Load a caravan and use the bottle on your best crate.")],
  [Goods.ID.lamp]: ["Rub", (player) => Window.open(player, "lamp")],
  [Goods.ID.marker]: ["Use-marker", (player) => { player.sendMessage(Goods.useMarker(player) ?? "The smuggler has one more treasure for you this week."); Window.open(player, "smuggler"); }],
  [Goods.ID.feed]: ["Use-feed", (player) => player.sendMessage(Goods.ready(player, "feed") ?? "Your next caravan will be back a quarter sooner.")],
  [Goods.ID.star]: ["Use-star", (player) => player.sendMessage(Goods.ready(player, "star") ?? "Your next caravan will surely find something on the road.")],
  ...Object.fromEntries(Object.keys(DATA.lessons.skills).map((id) => [id, ["Study", (player) => {
    const { reason, xp, skill } = Goods.lesson(api.core, player, Number(id));
    player.sendMessage(reason ?? `You learn something new: ${xp.toLocaleString("en-US")} ${skill} XP.`);
  }]])),
  [Goods.ID.mirror]: ["Copy", (player) => Window.open(player, "mirror")],
};
function itemAction(event) {
  const use = USES[event.itemId];
  if (event.handled || !use || !(event.option ? event.option === use[0] : event.clickType === 1)) return;
  event.handled = true;
  use[1](event.player);
}

module.exports = {
  name: "Trading",
  description: "The Idle World's caravans: trade goods with three far kingdoms for their own coins (::trade).",
  register(pluginApi) {
    if (!IdleWorld.active()) return;
    api = pluginApi;
    Kingdoms.bind(api);
    api.persistAttribute(Kingdoms.ATTRIBUTE, null);
    api.persistAttribute(Owned.OWNED_ATTRIBUTE, null);
    require("../achievements/collectionlog/Data.CollectionLog").addPage({ tab: "Other", number: 1, name: Kingdoms.LOG_PAGE, items: DATA.log });
    Window.attach(api);
    Window.onChange(showYard);
    api.registerCommand("trade", ({ player }) => Window.open(player), undefined, "Trade with the far kingdoms: caravans, shops and the smuggler");
    api.onPlayerLogin(loggedIn);
    api.onPlayerProcess(process);
    api.onItemAction(itemAction);
    api.onCustomEvent("trading:open", ({ player, view, index }) => Window.open(player, view, index));
    api.onCustomEvent("trading:done", ({ player, goal, count, answer }) => { if (Kingdoms.reached(player, goal, count)) answer.done = true; });
    api.onCustomEvent("idle-world:trade-away", away);
    api.onCustomEvent("agent:advance-time", advanced);
  },
  _test: { loggedIn, away, process, arrived, itemAction, describe },
};
