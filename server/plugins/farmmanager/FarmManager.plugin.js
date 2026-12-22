/**
 * The Farm manager (Idle World, custom): farming that runs itself. Give the Gardener in the hub (or the hub
 * menu's "Farm manager", ::farm) seeds from your bank, and his patches grow, get harvested and are
 * planted again for as long as the seeds last, whether you play or not. farm/Farm.FarmManager.js has
 * the rules, farm/Window.FarmManager.js the window, data/farm-manager.json the patches and the
 * Farming levels that open them. The patches in the world are untouched by it.
 *
 * It's settled from the clock when you log in, every few seconds while you play and whenever its
 * window is used. The Welcome back recap tells what it brought ("idle-world:farm-away"), else a
 * chat line does, one for everything in a while (`announceMinutes`).
 */
const IdleWorld = require("../idleworld/IdleWorld");
const Farm = require("./farm/Farm.FarmManager");
const Window = require("./farm/Window.FarmManager");
const { announceMinutes } = require("./data/farm-manager.json");

const CHECK_TICKS = 10;
/** Retry a full bank about once a minute. */
const HELD_TICKS = 100;
const said = new WeakMap(); // player -> when the last chat line about the farm went out (or they arrived)
let api;

/** Logging in: harvest what's ready. The recap, which opens in the next seconds, tells it first. */
function loggedIn({ player }) {
  if (player.isPlayerBot?.()) return;
  Farm.settle(player);
  said.set(player, Date.now() - announceMinutes * 60_000 + 6_000);
}

/** The Welcome back recap (Idle.plugin.js) asks what the farm brought: { player, harvest }. */
function away(request) {
  Farm.settle(request.player);
  const news = Farm.takeNews(request.player);
  if (!news) return;
  // The recap's row is narrow: two harvests in words, three as icons.
  request.harvest = { text: Farm.describe(news), what: Farm.summary(news, 2).text, xp: news.xp, icons: Farm.summary(news).icons };
  tellDry(request.player, news);
}

function tellDry(player, news) {
  const names = [...news.dry].map((key) => ({ key, name: Farm.groupOf(key)?.name.toLowerCase() }))
    .filter(({ key, name }) => name && Farm.view(player, key).dry).map(({ name }) => name);
  if (names.length) player.sendMessage(`Your farm manager is out of seeds for: ${names.join(", ")}.`);
}

function process({ player }) {
  if (player.isPlayerBot?.()) return;
  const cycle = Farm.cycle();
  if ((cycle + player.getIndex()) % CHECK_TICKS) return;
  const now = Date.now();
  const farm = player.getAttribute(Farm.FARM_ATTRIBUTE);
  if (!farm?.groups) return;
  const retry = cycle % HELD_TICKS < CHECK_TICKS && Farm.heldCount(farm) > 0;
  if (Farm.nextDue(player) <= now || retry) Farm.settle(player, now);
  if (farm.news && now - (said.get(player) ?? 0) >= announceMinutes * 60_000) {
    said.set(player, now);
    const news = Farm.takeNews(player);
    player.sendMessage(`<col=2f7a35>Your farm manager harvested ${Farm.describe(news)}.</col>`);
    tellDry(player, news);
  }
  Window.refresh(player);
}

/** "farming:advance-time" (a talent) and "agent:advance-time" (testing) { player, ms, handledBy? }. */
function advanced({ player, ms, handledBy }) {
  if (player && Farm.advance(player, Number(ms))) handledBy?.push?.("Farm manager");
}

/** The farm's own XP levels Farming without the pop-up that pauses what the player does. */
function quietLevel(event) {
  if (Farm.paying.has(event.player)) event.quiet = true;
}

module.exports = {
  name: "FarmManager",
  description: "The Idle World's farm manager: patches that grow, harvest and replant from the seeds you give him (::farm).",
  register(pluginApi) {
    if (!IdleWorld.active()) return;
    api = pluginApi;
    Farm.bind(api);
    api.persistAttribute(Farm.FARM_ATTRIBUTE, null);
    Window.attach(api);
    api.onPlayerLogin(loggedIn);
    api.onPlayerProcess(process);
    api.onCustomEvent("idle-world:farm-away", away);
    api.onCustomEvent("farming:advance-time", advanced);
    api.onCustomEvent("agent:advance-time", advanced);
    api.onCustomEvent("level-up:quiet", quietLevel);
  },
  _test: { loggedIn, away, process, said },
};
