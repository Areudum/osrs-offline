/**
 * Golden tools (custom, not OSRS): a golden axe, pickaxe and harpoon. Each is its dragon tool in
 * gold: it stands in as the dragon tool when no better OSRS tool is carried ("woodcutting:tool",
 * "mining:tool", "fishing:tool"), wields like it (ItemAliases), and while it's carried or wielded
 * every resource of its skill comes twice ("storage:gather"; +50% in the Idle World, where
 * bonuses add together). Data: data/golden-tools.json.
 * Loads before the item loader (plugins/items), which reads the custom item rows it registers.
 * The Idle World has none: its Skilling Token Store is gone, and a golden tool a character owns
 * there becomes its dragon tool at the first login (once, wherever it is: bank, inventory, worn).
 */
const DATA = require("./data/golden-tools.json");
const IdleWorld = require("../idleworld/IdleWorld");
/** The share more a golden tool gathers: double, or +50% in the Idle World (its bonuses add together there). */
const extraShare = () => (IdleWorld.active() ? DATA.idleWorldExtra ?? 0.5 : 1);

let api;
let core;
const delivering = new WeakSet(); // players getting their extra resource, so it isn't doubled again

const isRealPlayer = (player) => player?.isPlayer?.() === true && player.isPlayerBot?.() !== true;

function customRows() {
  return DATA.tools.map((tool) => ({
    id: tool.id,
    baseItemId: tool.base,
    objType: { name: tool.name, examine: tool.examine, recolorFrom: DATA.recolor.from, recolorTo: DATA.recolor.to },
    itemDef: { tradeable: false },
  }));
}

/** Whether the player carries or wields `id`. */
function holds(player, id) {
  return player.getInventory?.()?.contains?.(id) === true || player.getEquipment?.()?.contains?.(id) === true;
}

/** The golden tool for `skill` the player holds, or null. */
function heldTool(player, skill) {
  return DATA.tools.find((tool) => core.Skill[tool.skill] === skill && holds(player, tool.id)) ?? null;
}

const SWAPPED_ATTRIBUTE = "golden-tools:idle-swapped";

/** Idle World, once: every golden tool becomes its dragon tool, in the same container. */
function swapForDragon({ player }) {
  if (!IdleWorld.active() || !isRealPlayer(player) || player.getAttribute(SWAPPED_ATTRIBUTE) === true) return;
  player.setAttribute(SWAPPED_ATTRIBUTE, true);
  const swapped = [];
  for (const container of [player.getInventory(), player.getEquipment?.(), ...(player.getBanks?.() ?? [])]) {
    const items = container?.getItems?.() ?? [];
    let changed = false;
    items.forEach((item, slot) => {
      const tool = item ? DATA.tools.find((entry) => entry.id === item.getId()) : null;
      if (!tool) return;
      container.setItem(slot, new core.Item(tool.base, item.getAmount()));
      swapped.push(tool.name);
      changed = true;
    });
    if (changed) container.refreshItems?.();
  }
  if (swapped.length) player.sendMessage(`<col=ff981f>Golden tools aren't in the Idle World any more: your ${swapped.join(", ").toLowerCase()} ${swapped.length > 1 ? "are now dragon tools" : "is now a dragon tool"}.</col>`);
}

/** As its dragon tool, with its own id, when the skill found no OSRS tool. */
function standIn(list, tool) {
  const dragon = list?.find((entry) => entry.id === tool.base);
  return dragon ? { ...dragon, id: tool.id } : null;
}

function axe(request) {
  const tool = DATA.tools.find((entry) => entry.skill === "WOODCUTTING" && holds(request.player, entry.id));
  if (tool) request.axe ??= standIn(request.axes, tool);
}

function pickaxe(request) {
  const tool = DATA.tools.find((entry) => entry.skill === "MINING" && holds(request.player, entry.id));
  if (tool) request.pickaxe ??= standIn(request.pickaxes, tool);
}

/** A harpoon spot's tool: the dragon harpoon variant, when the golden harpoon is held. */
function harpoon(request) {
  if (request.variant) return;
  const tool = DATA.tools.find((entry) => entry.skill === "FISHING" && holds(request.player, entry.id));
  const variant = tool && request.variants?.find((entry) => entry.ids?.includes(tool.base));
  if (variant) request.variant = { ...variant, ids: [tool.id] };
}

/** The extra resource: through storage (containers, the AFK zone's bank), then the inventory, then the ground. */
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

/** "storage:gather": a golden tool's skill doubles what it gathers. */
function gathered(request) {
  const player = request.player;
  if (IdleWorld.active() || !isRealPlayer(player) || delivering.has(player) || !request.skill || !(request.amount > 0)) return;
  if (!heldTool(player, request.skill)) return;
  const { itemId } = request;
  const share = request.amount * extraShare();
  const amount = Math.floor(share) + (Math.random() < share % 1 ? 1 : 0);
  if (amount > 0) queueMicrotask(() => deliverExtra(player, itemId, amount));
}

/**
 * "idle-world:gather-modifiers" { player, skill, extra: [{ name, percent }] }: the golden tool's
 * extra resources while away (GatherAway.IdleWorld.js), added to the rest.
 */
function awayExtra(request) {
  if (IdleWorld.active() || !isRealPlayer(request?.player) || !request.skill || !Array.isArray(request.extra)) return;
  if (heldTool(request.player, request.skill)) request.extra.push({ name: "Golden tool", percent: Math.round(extraShare() * 100) });
}

module.exports = {
  _test: { swapForDragon, SWAPPED_ATTRIBUTE },
  name: "GoldenTools",
  description: "Golden axe, pickaxe and harpoon: dragon tools in gold that gather double resources.",
  DATA,
  register(pluginApi) {
    api = pluginApi;
    core = pluginApi.core;
    pluginApi.registerDefinitionSource("custom-items", { name: "golden-tools", load: customRows });
    for (const tool of DATA.tools) core.ItemAliases?.register?.(tool.id, tool.base);
    pluginApi.onCustomEvent("woodcutting:tool", axe);
    pluginApi.onCustomEvent("mining:tool", pickaxe);
    pluginApi.onCustomEvent("fishing:tool", harpoon);
    pluginApi.onCustomEvent("storage:gather", gathered);
    pluginApi.onCustomEvent("idle-world:gather-modifiers", awayExtra);
    pluginApi.persistAttribute(SWAPPED_ATTRIBUTE, false);
    pluginApi.onPlayerLogin(swapForDragon);
  },
};
