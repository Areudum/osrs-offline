/**
 * Sacrifice (custom, not OSRS): give up gear and unique drops at the altar for favour, and spend
 * favour on permanent boons that change how you idle (data/sacrifice.json). ::sacrifice, the hub
 * menu and the altar druid at the hub open the window.
 *
 * For other plugins:
 * - "sacrifice:query" { player, npc?: name } -> rank, balance, lifetime, boons { key: level },
 *   dropBonus (fraction, live), awayDropBonus, killMultiplier (expected kills per idle kill, Twin
 *   Kill) and killSpeed (patron bosses die 1.25x as fast).
 * - "sacrifice:grant-favour" { player, favour } -> added: favour from a reward elsewhere (the Idle
 *   World's weekly bounty chests), to the balance and lifetime alike.
 * - Emitted: "sacrifice:rank" { player, rank } at ranks 5, 10, 15 and 20; "sacrifice:offered"
 *   { player, source, favour, lines }; "sacrifice:boon" { player, key, level }.
 */
const Favour = require("./sacrifice/Favour.Sacrifice");
const Hunt = require("./sacrifice/Hunt.Sacrifice");
const Souls = require("./sacrifice/Souls.Sacrifice");
const Away = require("./sacrifice/Away.Sacrifice");
const Gather = require("./sacrifice/Gather.Sacrifice");
const GhostRaid = require("./sacrifice/GhostRaid.Sacrifice");
const Interface = require("./sacrifice/Interface.Sacrifice");
const Gilded = require("../gilded/Gilded.plugin");

/** The query API, for code that can require this plugin directly. */
const Sacrifice = {
  rank: (player) => Favour.rank(player),
  balance: (player) => Favour.balance(player),
  lifetime: (player) => Favour.lifetime(player),
  level: (player, key) => Favour.level(player, key),
  dropBonus: (player, npcName, options) => Hunt.dropBonus(player, npcName, options).total,
  killMultiplier: (player) => 1 + Hunt.twinChance(player),
  killSpeed: (player, npcName) => (Hunt.isPatron(player, npcName) ? 1 + Favour.boon("patron-boss").values[0] : 1),
};

function query(request) {
  const player = request?.player;
  if (!Favour.isReal(player)) return;
  request.rank = Sacrifice.rank(player);
  request.balance = Sacrifice.balance(player);
  request.lifetime = Sacrifice.lifetime(player);
  request.boons = Object.fromEntries(Favour.BOONS.map((boon) => [boon.key, Favour.level(player, boon.key)]).filter(([, level]) => level > 0));
  request.dropBonus = Sacrifice.dropBonus(player, request.npc ?? null);
  request.awayDropBonus = Sacrifice.dropBonus(player, request.npc ?? null, { live: false });
  request.killMultiplier = Sacrifice.killMultiplier(player);
  request.killSpeed = Sacrifice.killSpeed(player, request.npc ?? null);
}

function grantFavour(request) {
  if (!Favour.isReal(request?.player)) return;
  request.added = Favour.earn(request.player, request.favour);
}

module.exports = {
  name: "Sacrifice",
  description: "Offer gear and unique drops for favour, and spend it on boons (::sacrifice).",
  Sacrifice,
  register(api) {
    Favour.attach(api, Gilded.baseOf);
    Hunt.attach(api, Gilded.gildedOf);
    Souls.attach(api);
    Away.attach(api, Gilded.gildedOf);
    Gather.attach(api);
    GhostRaid.attach(api);
    Interface.attach(api, GhostRaid);
    api.onCustomEvent("sacrifice:query", query);
    api.onCustomEvent("sacrifice:grant-favour", grantFavour);
  },
};
