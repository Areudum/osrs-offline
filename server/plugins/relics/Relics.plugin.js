/**
 * The perk web (custom, Idle World only): the task points earned in Tasks (plugins/tasks) give
 * levels, a level is one perk point, and perk points unlock the web: 105 perks on eight sides
 * around the Heart, one at a time, each next to one you own. All of them can be owned; a perk
 * nothing hangs on can be given back. Owning every large perk makes you "the Legend".
 * (The plugin keeps its old name, Relics: the web took the relic tiers' place, and a character of
 * those days starts with an empty web and every level its tasks are worth.)
 * Data: data/relics.json. ::perks (::relics) and the hub menu open it: a page over the game
 * (web/idle/host/perk-web.js), or a list window where there is no page (relics/Interface.Relics.js).
 *
 *   Relics.has(player, name)                       (module export) whether a player owns a perk
 *   ask "relics:owned" { player } -> owned: Set     the perk names owned
 *   ask "relics:unspent" { player } -> points       the perk points left to spend
 *   hear "relics:unlocked" { player, relic, size }  a perk unlocked
 *   hear "relics:given-back" { player, relic }      a perk given back
 *   ask "relics:title" { player } -> title          "the Legend" (relics/Legend.Relics.js)
 *   "relics:open" { player }                        opens the web
 */
const IdleWorld = require("../idleworld/IdleWorld");
const Common = require("./relics/Common.Relics");

/** Ticks after login before an old character's web begins: its last trip is paid with the old relics first. */
const BEGIN_TICKS = 25;
const loginTick = new WeakMap();

function begin({ player }) {
  if (!Common.isRealPlayer(player) || Common.settled(player)) return;
  const now = Common.api.core.World.getProcessCycle();
  if (!loginTick.has(player)) loginTick.set(player, now);
  if (Common.owned(player).size === 0 || now - loginTick.get(player) >= BEGIN_TICKS) Common.begin(player);
}

function legendUnlocked({ player, size }) {
  if (size !== 4 || !Common.legend(player)) return;
  const title = Common.DATA.legendTitle;
  player.sendMessage(`<col=8a6400>You own every large perk: you are ${title}.</col>`);
  Common.api.core.World?.sendMessage?.(`<shad=15536940>News: ${player.getDisplayName?.() ?? player.getUsername()} is now ${title}!`);
}

/** Task points came in: says so when they made a level. */
function pointsChanged({ player }) {
  if (!Common.isRealPlayer(player) || !Common.begun(player)) return;
  const level = Common.level(player);
  const before = Number(player.getAttribute(Common.LEVEL_ATTRIBUTE)) || 0;
  if (level === before) return;
  player.setAttribute(Common.LEVEL_ATTRIBUTE, level);
  if (level < before) return;
  const left = Common.unspent(player);
  player.sendMessage(`<col=8a6400>Perk web level ${level}. You have ${left} perk point${left === 1 ? "" : "s"} to spend (::perks).</col>`);
  const opened = Common.PERKS.filter((perk) => perk.level > before && perk.level <= level);
  if (opened.length) player.sendMessage(`<col=2f8f2f>Now open on your perk web: ${opened.length > 6 ? `the next row of every side, ${opened.length} perks` : opened.map(({ name }) => name).join(", ")}.</col>`);
}

module.exports = {
  name: "Relics",
  description: "Idle World perk web: task points give levels, levels unlock perks one at a time (::perks).",
  has: Common.has,
  register(api) {
    if (!IdleWorld.active()) return;
    Common.init(api);
    api.persistAttribute(Common.OWNED_ATTRIBUTE, []);
    api.persistAttribute(Common.WEB_ATTRIBUTE, false);
    api.persistAttribute(Common.LAYOUT_ATTRIBUTE, 0);
    api.persistAttribute(Common.LEVEL_ATTRIBUTE, 0);
    api.persistAttribute(Common.TALENT_CREDIT_ATTRIBUTE, 0);
    api.persistAttribute(Common.TALENT_REFUNDED_ATTRIBUTE, false);
    api.onCustomEvent("relics:owned", (request) => {
      if (request?.player) request.owned = new Set(Common.owned(request.player));
    });
    api.onCustomEvent("relics:unspent", (request) => {
      if (Common.isRealPlayer(request?.player)) request.points = Common.unspent(request.player);
    });
    api.onCustomEvent("relics:hub-status", (request) => {
      const left = Common.unspent(request.player);
      if (left <= 0) return;
      request.text = `${left} perk point${left === 1 ? "" : "s"} to spend. Task points give you levels.`;
      request.note = `${left} to spend`;
      request.alert = true;
    });
    api.onCustomEvent("relics:unlocked", legendUnlocked);
    api.onPlayerLogin(({ player }) => loginTick.delete(player));
    api.onPlayerProcess(begin);
    api.onCustomEvent("tasks:points-changed", pointsChanged);
    require("./relics/Talents.Relics").attach(api);
    require("./relics/Interface.Relics").attach(api);
    require("./relics/Combat.Relics").attach(api);
    require("./relics/League.Relics").attach(api);
    require("./relics/Away.Relics").attach(api);
    require("./relics/Drops.Relics").attach(api);
    require("./relics/Gathering.Relics").attach(api);
    require("./relics/Pace.Relics").attach(api);
    require("./relics/World.Relics").attach(api);
    require("./relics/SecondSelf.Relics").attach(api);
    require("./relics/Shrine.Relics").attach(api);
    require("./relics/Legend.Relics").attach(api);
  },
};
