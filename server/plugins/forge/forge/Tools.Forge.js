/**
 * Forged tools (custom): a forged pickaxe, axe or harpoon works as its base tool (ItemAliases,
 * Items.Forge.js) and gathers an extra resource 10% of the time per tier (tier V: 50%), the
 * extra going the gathered item's way (storage such as the AFK zone's bank, then the inventory).
 */
const Items = require("./Items.Forge");

const PER_TIER = 10; // percent per tier
let api;
let core;
const delivering = new WeakSet();
const isRealPlayer = (player) => player?.isPlayer?.() === true && player.isPlayerBot?.() !== true;

/** The best forged tier of a tool for `skill` the player carries or wields (0 for none). */
function toolTier(player, skill) {
  let best = 0;
  const scan = (container) => container?.getItems?.().forEach((stack) => {
    if (!stack || stack.getId() < 0) return;
    const info = Items.tierOf(stack.getId());
    if (info && info.tier > 0 && info.item.tab === "Tools" && core.Skill[info.item.skill] === skill) best = Math.max(best, info.tier);
  });
  scan(player.getInventory());
  scan(player.getEquipment());
  return best;
}

function deliverExtra(player, itemId, amount) {
  delivering.add(player);
  try {
    const request = { player, itemId, amount, stored: 0 };
    api.emitCustomEvent("storage:gather", request);
    const left = amount - Math.max(0, Math.min(amount, Number(request.stored) || 0));
    if (left <= 0) return;
    const item = new core.Item(itemId, left);
    const fits = Math.min(player.getInventory().getAddableAmount(item), left);
    if (fits > 0) player.getInventory().add(new core.Item(itemId, fits), true);
    if (fits < left) core.ItemOnGroundManager?.registers?.(player, new core.Item(itemId, left - fits));
  } finally {
    delivering.delete(player);
  }
}

function gathered(request) {
  const player = request.player;
  if (!isRealPlayer(player) || delivering.has(player) || !request.skill || !(request.amount > 0)) return;
  const tier = toolTier(player, request.skill);
  if (tier <= 0 || Math.random() * 100 >= tier * PER_TIER) return;
  const { itemId, amount } = request;
  queueMicrotask(() => deliverExtra(player, itemId, amount));
}

/** The forged tool (its base item id and forged id) of `skill` the player holds, best tier first, or null. */
function heldTool(player, skillName) {
  let found = null;
  const scan = (container) => container?.getItems?.().forEach((stack) => {
    if (!stack || stack.getId() < 0) return;
    const info = Items.tierOf(stack.getId());
    if (!info || info.tier <= 0 || info.item.tab !== "Tools" || info.item.skill !== skillName) return;
    if (!found || info.tier > found.tier) found = { base: info.item.id, id: stack.getId(), tier: info.tier };
  });
  scan(player.getInventory());
  scan(player.getEquipment());
  return found;
}

/** The skill's own tool entry for the base item, under the forged id (the skills key tools by id). */
function standIn(list, tool) {
  const base = list?.find((entry) => entry.id === tool.base);
  return base ? { ...base, id: tool.id } : null;
}

function axe(request) {
  const tool = heldTool(request.player, "WOODCUTTING");
  if (tool) request.axe ??= standIn(request.axes, tool);
}

function pickaxe(request) {
  const tool = heldTool(request.player, "MINING");
  if (tool) request.pickaxe ??= standIn(request.pickaxes, tool);
}

function harpoon(request) {
  if (request.variant) return;
  const tool = heldTool(request.player, "FISHING");
  const variant = tool && request.variants?.find((entry) => entry.ids?.includes(tool.base));
  if (variant) request.variant = { ...variant, ids: [tool.id] };
}

function attach(pluginApi) {
  api = pluginApi;
  core = pluginApi.core;
  pluginApi.onCustomEvent("storage:gather", gathered);
  pluginApi.onCustomEvent("woodcutting:tool", axe);
  pluginApi.onCustomEvent("mining:tool", pickaxe);
  pluginApi.onCustomEvent("fishing:tool", harpoon);
}

module.exports = { attach, toolTier, PER_TIER };
