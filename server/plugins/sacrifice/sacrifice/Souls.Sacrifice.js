/**
 * Soul Harvest (custom, not OSRS): with the boon, every boss kill (live or away) gives a soul of
 * that boss, kept as a count per boss. The soul shop sells any unique of that boss for 3x its drop
 * rate in souls: a 1/1,000 item costs 3,000 souls.
 */
const Favour = require("./Favour.Sacrifice");
const Hunt = require("./Hunt.Sacrifice");

const SOULS_ATTRIBUTE = "sacrifice:souls"; // { boss name: { npcId, count } }
/** NPC param the cache sets on bosses (as the drop tables read it). */
const NPC_BOSS_PARAM = 1361;

let api;
let core;
const bossCache = new Map();

function souls(player) {
  const saved = player.getAttribute(SOULS_ATTRIBUTE);
  return saved && typeof saved === "object" && !Array.isArray(saved) ? { ...saved } : {};
}

/** Whether this NPC is a boss: the cache's boss param, or a boss drop table. */
function isBoss(npcId) {
  if (!Number.isInteger(npcId)) return false;
  if (bossCache.has(npcId)) return bossCache.get(npcId);
  let boss = Number.isInteger(core.CacheDefinitions?.getNpc?.(npcId)?.params?.get?.(NPC_BOSS_PARAM));
  if (!boss) {
    const request = { npcId, player: null, npc: null, source: null };
    api.emitCustomEvent("npc-drops:describe", request);
    boss = request.source?.table?.boss === true;
  }
  bossCache.set(npcId, boss);
  return boss;
}

/** Adds `kills` souls of a boss (no boon, or not a boss: nothing). Returns the souls added. */
function harvest(player, npcId, name, kills) {
  if (!Favour.has(player, "soul-harvest") || !(kills > 0) || !name || !isBoss(npcId)) return 0;
  const list = souls(player);
  const entry = list[name] ?? { npcId, count: 0 };
  entry.count = (Number(entry.count) || 0) + kills;
  entry.npcId = npcId;
  list[name] = entry;
  player.setAttribute(SOULS_ATTRIBUTE, list);
  return kills;
}

/** "sacrifice:boss-kills" { player, npcId, name, kills }: a live kill (and its twin). */
function bossKilled({ player, npcId, name, kills }) {
  if (harvest(player, npcId, name, kills) > 0) {
    const count = souls(player)[name]?.count ?? 0;
    player.sendMessage(`<col=b8c8ff>You harvest ${kills > 1 ? `${kills} souls` : "a soul"} of ${name} (${Favour.fmt(count)}).</col>`);
  }
}

/** What a boss's soul shop sells: its uniques at 3x their drop rate. */
function shopOf(npcId) {
  const times = Favour.boon("soul-harvest").priceTimes;
  return Hunt.uniquesOf(npcId).map((unique) => ({ ...unique, price: unique.outOf * times }));
}

/** Buys a unique for souls, into the bank; the reason it can't, or null. */
function buy(player, bossName, itemId) {
  if (!Favour.has(player, "soul-harvest")) return "You need the Soul Harvest boon.";
  const list = souls(player);
  const entry = list[bossName];
  const item = entry ? shopOf(entry.npcId).find((row) => row.itemId === itemId) : null;
  if (!item) return "The soul shop doesn't sell that.";
  if (entry.count < item.price) return `${item.name} costs ${Favour.fmt(item.price)} ${bossName} souls; you have ${Favour.fmt(entry.count)}.`;
  const bank = player.getBank(core.Bank.getTabForItem(player, itemId));
  if (!bank.contains(itemId) && bank.getFreeSlots() <= 0) return "Your bank has no room for it.";
  entry.count -= item.price;
  list[bossName] = entry;
  player.setAttribute(SOULS_ATTRIBUTE, list);
  bank.add(new core.Item(itemId, 1), true);
  player.sendMessage(`<col=ff981f>The souls of ${bossName} give you ${item.name}. It's in your bank.</col>`);
  return null;
}

function attach(pluginApi) {
  api = pluginApi;
  core = pluginApi.core;
  pluginApi.persistAttribute(SOULS_ATTRIBUTE, {});
  pluginApi.onCustomEvent("sacrifice:boss-kills", bossKilled);
}

module.exports = { attach, souls, isBoss, harvest, shopOf, buy };
