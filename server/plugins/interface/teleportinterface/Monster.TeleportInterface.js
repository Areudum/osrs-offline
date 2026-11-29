/**
 * The teleport list's monster view: for a monster or boss destination, its model, combat level
 * and hitpoints, a Drops button (the monster examine window) and its rarest drops with their
 * rates, from the same effective drop source the examine window reads ("npc-drops:describe").
 */
const Layout = require("./Layout.TeleportInterface");
const { buildDrops } = require("../monsterexamine/Drops.MonsterExamine");

const { COMPONENT, MONSTER_COMPONENTS, REWARD_SLOTS, uid } = Layout;
const rarestCache = new Map(); // npcId -> [{ itemId, rate }]

let api;

/** A rate short enough for its cell: 1/128, 1/5,000, 1/233k, 1/2.1m. */
function shortRate(rate) {
  const inverse = 1 / rate;
  if (inverse < 1.05) return "Always";
  if (inverse < 10000) return `1/${Math.round(inverse).toLocaleString("en-US")}`;
  if (inverse < 1e6) return `1/${Math.round(inverse / 1000)}k`;
  return `1/${(inverse / 1e6).toFixed(1)}m`;
}

/** The monster's rarest drops, one per item, rarest first (pets and uniques before common loot). */
function rarestDrops(npcId) {
  if (rarestCache.has(npcId)) return rarestCache.get(npcId);
  const definition = api.core.NpcDefinition.forId(npcId);
  const query = { player: null, npc: { getCurrentDefinition: () => definition, getLocation: () => null }, npcId, source: null };
  api.emitCustomEvent("npc-drops:describe", query);
  const best = new Map();
  for (const row of buildDrops(query.source, (id) => api.core.ItemDefinition.forId(id).getName()).rows) {
    if (row.always || !(row.rate > 0) || !(row.icon > 0)) continue;
    const known = best.get(row.icon);
    if (!known || row.rate < known.rate) best.set(row.icon, { itemId: row.icon, rate: row.rate });
  }
  const rarest = [...best.values()].sort((a, b) => a.rate - b.rate).slice(0, REWARD_SLOTS);
  rarestCache.set(npcId, rarest);
  return rarest;
}

function setShown(player, components, shown) {
  const sender = player.getPacketSender();
  for (const component of components) sender.sendInterfaceDisplayState?.(uid(component), !shown);
}

/** Hides the monster view (nothing or a non-monster selected): the description has the space. */
function hide(player) {
  setShown(player, MONSTER_COMPONENTS, false);
}

/** Shows `entry`'s monster: model, the Drops button and the rarest drops; the description steps aside. */
function show(player, entry, monster) {
  const sender = player.getPacketSender();
  setShown(player, MONSTER_COMPONENTS, true);
  sender.sendString("", uid(COMPONENT.PANEL_DESCRIPTION));
  sender.sendNpcHeadOnInterface?.(monster.id, uid(COMPONENT.MODEL));
  sender.sendInterfaceAnimation?.(uid(COMPONENT.MODEL), api.core.CacheDefinitions.getNpc(monster.id)?.idleSeqId ?? -1);
  const drops = rarestDrops(monster.id);
  sender.sendString(drops.length ? "Rarest drops" : "No known drops", uid(COMPONENT.REWARDS_TITLE));
  for (let slot = 0; slot < REWARD_SLOTS; slot++) {
    const drop = drops[slot];
    if (drop) sender.sendItemOnInterface?.(uid(COMPONENT.REWARD_ICON_START + slot), drop.itemId, 0, 1);
    else sender.clearItemOnInterface?.(uid(COMPONENT.REWARD_ICON_START + slot));
    sender.sendString(drop ? shortRate(drop.rate) : "", uid(COMPONENT.REWARD_RATE_START + slot));
  }
}

function init(pluginApi) {
  api = pluginApi;
}

module.exports = { init, show, hide, rarestDrops, shortRate };
