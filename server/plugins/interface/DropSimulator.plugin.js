/**
 * Drop simulator (custom, not OSRS): rolls a monster's real drop table 100, 1,000 or 10,000 times
 * with the player's own luck (talents, sacrifice perks) and shows the loot as a grid, most valuable
 * first, with its total and per-kill value and how dry the player is on that monster's uniques.
 * Opened from the teleport window (right-click Drops) or ::simulate <kills> after selecting one.
 *
 * Boss mastery's bonus needs a live fight, so it is left out. Tables whose uniques follow a saved
 * order (reward_chain) are not simulated: rolling them would move the player's real progress.
 */
const { createKitWindow, fmt } = require("./designKit");
const Values = require("../economy/Values");

const GROUP_ID = 30053;
const SHOWN = 60;
const KILLS = [100, 1000, 10000];

function short(n) {
  if (n >= 1e9) return `${(n / 1e9).toFixed(2)}B`;
  if (n >= 1e6) return `${(n / 1e6).toFixed(1)}M`;
  if (n >= 1e4) return `${Math.round(n / 1e3)}k`;
  return fmt(n);
}

const WINDOW = createKitWindow({
  groupId: GROUP_ID,
  title: "Drop simulator",
  desktop: { maxWidth: 600, maxHeight: 600 },
  pools: { view: { card: 2, box: SHOWN * 2, sprite: 0, item: SHOWN, text: 12, hit: SHOWN, go: 0, well: 1, model: 1, shade: 0, over: 0 }, fixed: { item: 0 } },
  draw(pen, { player, view }) {
    pen.card({ height: 102, pad: 6 }, (c) => {
      c.npc(view.npcId, 0, 0, 110, 90);
      const x = 124;
      c.text(npcName(view.npcId), x, 4, c.width - x, 18, { font: "bold", color: "orange" });
      c.text(`${fmt(view.kills)} kills, with your luck`, x, 24, c.width - x, 15, { color: "muted" });
      [["In all", view.total], ["A kill", view.total / view.kills]].forEach(([words, value], index) => {
        c.text(words, x + index * 110, 48, 100, 14, { font: "small", color: "muted" });
        c.text(short(value), x + index * 110, 63, 100, 18, { font: "bold", color: "yellow" });
      });
    });
    const cheaper = view.stacks.length - SHOWN;
    pen.heading("Loot, best first", cheaper > 0 ? `${cheaper} cheaper not shown` : null);
    if (!view.stacks.length) pen.empty("Nothing dropped.");
    pen.grid(view.stacks.slice(0, SHOWN), { minWidth: 48, maxColumns: 12, height: 44, gap: 4 }, (cell, { id, amount, value }) => (
      cell.slot(0, 0, cell.width, cell.height, { item: id, amount, fn: () => player.sendMessage(`${fmt(amount)} x ${api.core.ItemDefinition.forId(id)?.getName?.()}: ${fmt(value)} coins.`) })));
  },
  footHeight: 38,
  foot: (pen, { player, view }) => pen.buttons(KILLS.map((kills) => ({ words: `${fmt(kills)} kills`, tone: kills === view.kills ? "primary" : "normal", fn: () => open(player, view.npcId, kills) }))),
});

let api;
const lastNpc = new WeakMap(); // player -> npc id simulated last

/** Rolls the npc's table `kills` times: { items: Map id -> amount, kills } or { error }. */
function simulate(player, npcId, kills) {
  const described = { player, npcId, npc: null, source: null };
  api.emitCustomEvent("npc-drops:describe", described);
  const table = described.source?.table;
  if (!table) return { error: "That monster has no drop table to simulate." };
  if (table.reward_chain) return { error: "This boss's uniques come in a set order, so it can't be simulated." };
  const items = new Map();
  for (let kill = 0; kill < kills; kill++) {
    const request = { player, npcId, drops: [], source: "simulator" };
    api.emitCustomEvent("npc-drops:roll-table", request);
    for (const drop of request.drops) {
      if (!Number.isInteger(drop?.itemId) || !(drop.amount > 0)) continue;
      items.set(drop.itemId, Math.min(2147483647, (items.get(drop.itemId) ?? 0) + drop.amount));
    }
  }
  return { items, kills };
}

function npcName(npcId) {
  return api.core.NpcDefinition?.forId?.(npcId)?.getName?.() ?? `NPC ${npcId}`;
}

function open(player, npcId, kills) {
  const result = simulate(player, npcId, kills);
  if (result.error) {
    player.sendMessage(result.error);
    return;
  }
  lastNpc.set(player, npcId);
  const stacks = [...result.items].map(([id, amount]) => ({ id, amount, value: Values.valueOf(id, amount) }))
    .sort((a, b) => b.value - a.value || b.amount - a.amount);
  WINDOW.open(player, { npcId, kills, stacks, total: stacks.reduce((sum, stack) => sum + stack.value, 0) });
}

/** ::simulate [kills] [npc id]: the npc defaults to the one last selected or simulated. */
function command({ player, parts = [] }) {
  const kills = Math.min(10000, Math.max(1, Number(parts[1]) || 100));
  const npcId = Number(parts[2]) || lastNpc.get(player) || selectedTeleportNpc(player);
  if (!npcId) {
    player.sendMessage("Select a monster in ::teleports first, or use ::simulate <kills> <npc id>.");
    return true;
  }
  open(player, npcId, kills);
  return true;
}

function selectedTeleportNpc(player) {
  const request = { player, npcId: null };
  api.emitCustomEvent("teleports:selected-npc", request);
  return request.npcId;
}

module.exports = {
  name: "DropSimulator",
  description: "Simulate 100 to 10,000 kills of a monster's drop table with your luck (::simulate).",
  WINDOW,
  _test: { simulate },
  register(pluginApi) {
    api = pluginApi;
    WINDOW.attach(pluginApi);
    pluginApi.registerCommand("simulate", command, undefined, "Simulate kills of the selected monster: ::simulate [kills] [npc id]");
    pluginApi.onCustomEvent("drop-simulator:open", ({ player, npcId, kills }) => open(player, npcId, kills ?? 100));
  },
};
