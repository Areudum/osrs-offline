/**
 * Gathering relics (custom, Idle World):
 *   Treasure Hunter  1 in 150 gathers (logs, ore, fish, Hunter catches, thefts) also digs up an
 *                    uncut gem or a coin pouch; away, one find at most every 600 ticks of gathering.
 *   Flow State       the same gathered item, with no gap over 2 minutes, grows a chance of an extra
 *                    resource: +2% every 15 minutes, up to +20%; away runs are long, so +15%.
 *   Deep Vein        finds up to 20% more common as the Flow State streak grows; away, +15%.
 *   Pet Whisperer    skilling pets 3x as likely ("pets:chance").
 * Live gathers are heard on "storage:gather" with its `skill` (extras other plugins hand out carry
 * none, so they never count). Finds and extras go the gathered item's way: storage first (the AFK
 * zone's bank, a container), then the inventory, then the ground.
 */
const Common = require("./Common.Relics");

const E = (name) => Common.effect(name);
const GATHERING = new Set(["Fishing", "Woodcutting", "Mining", "Hunter", "Thieving"]);
const MINUTE_MS = 60_000;

let api;
const delivering = new Set();
/** player -> { itemId, since, last, step }: the current Flow State streak. */
const streaks = new WeakMap();

const skillName = (skill) => skill?.getName?.() ?? String(skill ?? "");

function deliver(player, itemId, amount) {
  const core = api.core;
  delivering.add(player);
  try {
    const request = { player, itemId, amount, stored: 0 };
    api.emitCustomEvent("storage:gather", request);
    const left = amount - Math.max(0, Math.min(amount, Number(request.stored) || 0));
    if (left <= 0) return;
    const fits = Math.min(player.getInventory().getAddableAmount(new core.Item(itemId, left)), left);
    if (fits > 0) player.getInventory().add(new core.Item(itemId, fits), true);
    if (fits < left) core.ItemOnGroundManager?.registers?.(player, new core.Item(itemId, left - fits));
  } finally {
    delivering.delete(player);
  }
}

/** One find from the weighted list. */
function pickFind() {
  const finds = Common.effect("Treasure Hunter").finds;
  const total = finds.reduce((sum, [, weight]) => sum + weight, 0);
  let roll = Math.random() * total;
  for (const [itemId, weight] of finds) {
    roll -= weight;
    if (roll < 0) return itemId;
  }
  return finds[0][0];
}

/** Flow State's chance now (whole percent) for this gather, keeping the streak. */
function flowPercent(player, itemId) {
  const { stepPercent, stepMinutes, maxPercent, gapMinutes } = E("Flow State");
  const now = Date.now();
  let streak = streaks.get(player);
  if (!streak || streak.itemId !== itemId || now - streak.last > gapMinutes * MINUTE_MS) {
    streak = { itemId, since: now, last: now, step: 0 };
    streaks.set(player, streak);
  }
  streak.last = now;
  const step = Math.min(Math.floor(maxPercent / stepPercent), Math.floor((now - streak.since) / (stepMinutes * MINUTE_MS)));
  if (step > streak.step) {
    streak.step = step;
    player.sendMessage(`<col=a35400>Flow State: +${step * stepPercent}% extra resources (${step * stepMinutes} minutes in the flow).</col>`);
  }
  return step * stepPercent;
}

/** Deep Vein: finds as much more common as Flow State's streak is long, up to 20%. */
function deepVein(player) {
  if (!Common.has(player, "Deep Vein")) return 1;
  return 1 + Math.min(E("Deep Vein").most, (streaks.get(player)?.step ?? 0) * E("Flow State").stepPercent) / 100;
}

function gathered(request) {
  const player = request?.player;
  if (!Common.isRealPlayer(player) || delivering.has(player) || !request.skill || !(request.amount > 0)) return;
  if (!GATHERING.has(skillName(request.skill))) return;
  const { itemId, amount } = request;
  if (Common.has(player, "Flow State")) {
    const percent = flowPercent(player, itemId);
    if (percent > 0 && Math.random() * 100 < percent) queueMicrotask(() => deliver(player, itemId, amount));
  }
  if (Common.has(player, "Treasure Hunter") && Math.random() * E("Treasure Hunter").oneIn < deepVein(player)) {
    const find = pickFind();
    queueMicrotask(() => {
      deliver(player, find, 1);
      const name = api.core.ItemDefinition.forId(find)?.getName?.() ?? "something";
      player.sendMessage(`<col=a35400>Treasure Hunter: you dig up ${/^[aeiou]/i.test(name) ? "an" : "a"} ${name.toLowerCase()}!</col>`);
    });
  }
}

/** Away: Flow State as a steady share, Treasure Hunter as a find. */
function gatherModifiers(request) {
  const player = request.player;
  if (!Common.owned(player)?.size || !GATHERING.has(request.skillName)) return;
  if (Common.has(player, "Flow State")) request.extra.push({ name: "Flow State", percent: E("Flow State").awayPercent });
  if (Common.has(player, "Treasure Hunter") && Array.isArray(request.finds)) {
    const { finds, awayEveryTicks } = E("Treasure Hunter");
    const total = finds.reduce((sum, [, weight]) => sum + weight, 0);
    request.finds.push({ name: "Treasure Hunter", everyTicks: awayEveryTicks / (Common.has(player, "Deep Vein") ? 1 + E("Deep Vein").away / 100 : 1), items: finds.map(([id, weight]) => [id, weight / total]), xp: [] });
  }
}

function petChance(request) {
  if (Common.has(request.player, "Pet Whisperer") && request.chance > 1) {
    request.chance = Math.max(1, request.chance / (1 + E("Pet Whisperer").petChance / 100));
  }
}

function attach(pluginApi) {
  api = pluginApi;
  pluginApi.onCustomEvent("storage:gather", gathered);
  pluginApi.onCustomEvent("idle-world:gather-modifiers", gatherModifiers);
  pluginApi.onCustomEvent("pets:chance", petChance);
}

module.exports = { attach, gathered, gatherModifiers, petChance, flowPercent, _test: { streaks, deliver } };
