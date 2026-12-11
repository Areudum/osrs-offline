/**
 * Tier Up and Lucky Nests while you gather yourself (custom, not OSRS); the away maths uses the
 * same boons through Away.Sacrifice.js ("idle:away-gather-rate").
 *
 * - Tier Up: a gathered log, fish or ore sometimes comes as the next tier (data `tierUp`), with the
 *   XP of what you gathered.
 * - Lucky Nests: bird nests, clue nests, bottles and geodes 3x as likely, and each gem found while
 *   mining comes with two more.
 */
const Favour = require("./Favour.Sacrifice");

let core;

const nextTier = (itemId) => {
  const next = Number(Favour.DATA.tierUp[String(itemId)]);
  return Number.isInteger(next) ? next : null;
};
const rollsTierUp = (player) => Math.random() < Favour.valueOf(player, "tier-up");
const tierUpLine = (player, from, to) => player.sendMessage(`<col=a35400>Tier Up! Your ${Favour.nameOf(from).toLowerCase()} came as ${Favour.nameOf(to).toLowerCase()}.</col>`);

/** "mining:ore-yield": the ore itself changes before it's kept. */
function oreYield(event) {
  if (!Favour.isReal(event.player)) return;
  const next = nextTier(event.oreId);
  if (next === null || !rollsTierUp(event.player)) return;
  tierUpLine(event.player, event.oreId, next);
  event.oreId = next;
}

/** "fishing:catch": a caught fish swaps for the next tier's, keeping its own XP. */
function fishCaught(event) {
  if (!Favour.isReal(event.player) || !Array.isArray(event.caught)) return;
  event.caught = event.caught.map((fish) => {
    const next = nextTier(fish?.id);
    if (next === null || !rollsTierUp(event.player)) return fish;
    tierUpLine(event.player, fish.id, next);
    return { ...fish, id: next };
  });
}

/** "woodcutting:success": the log just cut (inventory, or the bank in the AFK zone) swaps for the next tier's. */
function logCut(event) {
  const { player, logId } = event;
  if (!Favour.isReal(player) || !(event.logAmount > 0)) return;
  const next = nextTier(logId);
  if (next === null || !rollsTierUp(player)) return;
  const inventory = player.getInventory();
  const container = inventory.contains(logId) ? inventory : player.getBank(core.Bank.getTabForItem(player, logId));
  if (!container?.contains?.(logId)) return;
  container.delete(logId, 1);
  container.add(new core.Item(next, 1), true);
  tierUpLine(player, logId, next);
}

const luckyMultiplier = (player) => Favour.valueOf(player, "lucky-nests");

/** "woodcutting:nest-chance" and "treasure-trails:vessel-chance": nests, clue nests, bottles and geodes. */
function luckyChance(boost) {
  const multiplier = luckyMultiplier(boost?.player);
  if (multiplier > 1 && Favour.isReal(boost.player)) boost.multiplier = (Number(boost.multiplier) || 1) * multiplier;
}

/** "mining:gem": a gem found while mining comes with two more of it. */
function gemFound({ player, itemId }) {
  const multiplier = luckyMultiplier(player);
  if (!(multiplier > 1) || !Favour.isReal(player) || !Number.isInteger(itemId)) return;
  const extra = new core.Item(itemId, multiplier - 1);
  queueMicrotask(() => {
    const inventory = player.getInventory();
    if (inventory.getAddableAmount(extra) >= extra.getAmount()) inventory.add(extra, true);
    else player.getBank(core.Bank.getTabForItem(player, itemId)).add(extra, true);
    player.sendMessage(`<col=a35400>Lucky Nests: you find ${multiplier - 1} more!</col>`);
  });
}

function attach(api) {
  core = api.core;
  api.onCustomEvent("mining:ore-yield", oreYield);
  api.onCustomEvent("fishing:catch", fishCaught);
  api.onCustomEvent("woodcutting:success", logCut);
  api.onCustomEvent("woodcutting:nest-chance", luckyChance);
  api.onCustomEvent("treasure-trails:vessel-chance", luckyChance);
  api.onCustomEvent("mining:gem", gemFound);
}

module.exports = { attach, nextTier, _test: { oreYield, fishCaught, logCut, luckyChance, gemFound } };
