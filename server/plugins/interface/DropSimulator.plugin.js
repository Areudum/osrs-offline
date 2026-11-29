/**
 * Drop simulator (custom, not OSRS): rolls a monster's real drop table 100, 1,000 or 10,000 times
 * with the player's own luck (talents, sacrifice perks) and shows the loot as a grid, most valuable
 * first, with its total and per-kill value and how dry the player is on that monster's uniques.
 * Opened from the teleport window (right-click Drops) or ::simulate <kills> after selecting one.
 *
 * Boss mastery's bonus needs a live fight, so it is left out. Tables whose uniques follow a saved
 * order (reward_chain) are not simulated: rolling them would move the player's real progress.
 */
const { FLAG_OP1, TYPE_GRAPHIC, TYPE_RECTANGLE, TYPE_TEXT, createWidgetGroup } = require("./widgetGroup");
const Values = require("../economy/Values");

const GROUP_ID = 30053;
const MAIN_MODAL_UID = (161 << 16) | 16;
const WIDTH = 512;
const HEIGHT = 334;
const COLS = 10;
const ROWS = 5;
const CELL = { w: 46, h: 40, x: 22, y: 64 };
const KILLS = [100, 1000, 10000];
const C = { ROOT: 0, FRAME: 1, SUMMARY: 2, SUMMARY2: 3, GRID: 4, BUTTON_START: 10, BUTTON_LABEL_START: 20, CELL_START: 40, ICON_START: 100 };
const COLOR = { panel: 0x2e2b27, cell: 0x3a332b, text: 0xe6d6b0, gold: 0xffd27a, orange: 0xff981f, button: 0x4a3f33, buttonHover: 0x5c4e3e };
const uid = (component) => (GROUP_ID << 16) | component;
const fmt = (n) => Math.floor(n).toLocaleString("en-US");

function short(n) {
  if (n >= 1e9) return `${(n / 1e9).toFixed(2)}b`;
  if (n >= 1e6) return `${(n / 1e6).toFixed(1)}M`;
  if (n >= 1e4) return `${Math.round(n / 1e3)}k`;
  return fmt(n);
}

const text = (x, y, width, height, extra = {}) => ({
  type: TYPE_TEXT, rawX: x, rawY: y, rawWidth: width, rawHeight: height, width, height, text: "", fontId: 494, textColor: COLOR.text, textShadowed: true, ...extra,
});
const box = (x, y, width, height, extra = {}) => ({
  type: TYPE_RECTANGLE, rawX: x, rawY: y, rawWidth: width, rawHeight: height, width, height, filled: true, color: COLOR.panel, opacity: 0, ...extra,
});

function definition() {
  const { widgets, add } = createWidgetGroup(GROUP_ID);
  const root = add(C.ROOT, -1, { rawWidth: 0, rawHeight: 0, widthMode: 1, heightMode: 1, width: WIDTH, height: HEIGHT, xPositionMode: 1, yPositionMode: 1 });
  add(C.FRAME, root, { widthMode: 1, heightMode: 1, width: WIDTH, height: HEIGHT });
  add(C.SUMMARY, root, text(16, 34, WIDTH - 32, 14, { textColor: COLOR.gold, xTextAlignment: 1 }));
  add(C.SUMMARY2, root, text(16, 48, WIDTH - 32, 14, { xTextAlignment: 1 }));
  add(C.GRID, root, box(16, 62, WIDTH - 32, ROWS * CELL.h + 6));
  for (let slot = 0; slot < COLS * ROWS; slot++) {
    const x = CELL.x + (slot % COLS) * CELL.w;
    const y = CELL.y + Math.floor(slot / COLS) * CELL.h;
    add(C.CELL_START + slot, root, box(x, y + 1, CELL.w - 4, CELL.h - 4, { color: COLOR.cell }));
    add(C.ICON_START + slot, root, { type: TYPE_GRAPHIC, rawX: x + 3, rawY: y + 3, rawWidth: 36, rawHeight: 32, width: 36, height: 32, itemQuantityMode: 1 });
  }
  const by = HEIGHT - 40;
  KILLS.forEach((kills, index) => {
    const x = 16 + index * 112;
    add(C.BUTTON_START + index, root, box(x, by, 104, 24, { color: COLOR.button, mouseOverColor: COLOR.buttonHover, actions: [`Simulate ${fmt(kills)} kills`], flags: FLAG_OP1 }));
    add(C.BUTTON_LABEL_START + index, root, text(x, by, 104, 24, { text: `${fmt(kills)} kills`, textColor: COLOR.orange, xTextAlignment: 1, yTextAlignment: 1 }));
  });
  return { groupId: GROUP_ID, widgets };
}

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
  const total = stacks.reduce((sum, stack) => sum + stack.value, 0);
  player.setInterfaceId(GROUP_ID);
  const sender = player.getPacketSender();
  sender.sendSubInterface(MAIN_MODAL_UID, GROUP_ID, 0, { postScripts: [{ scriptId: 227, args: [uid(C.FRAME), `Drop simulator: ${npcName(npcId)}`] }] });
  sender.sendString(`${fmt(kills)} kills  -  ${short(total)} total  -  ${short(total / kills)} per kill`, uid(C.SUMMARY));
  const hidden = Math.max(0, stacks.length - COLS * ROWS);
  sender.sendString(`With your luck (talents and sacrifice perks).${hidden ? `  ${hidden} cheaper drops not shown.` : ""}`, uid(C.SUMMARY2));
  for (let slot = 0; slot < COLS * ROWS; slot++) {
    const stack = stacks[slot];
    sender.sendInterfaceDisplayState(uid(C.CELL_START + slot), !stack);
    if (stack) sender.sendItemOnInterfaces(uid(C.ICON_START + slot), stack.id, stack.amount);
    else sender.clearItemOnInterface(uid(C.ICON_START + slot));
  }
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
  _test: { simulate },
  register(pluginApi) {
    api = pluginApi;
    pluginApi.registerCustomInterface(definition());
    pluginApi.registerCommand("simulate", command, undefined, "Simulate kills of the selected monster: ::simulate [kills] [npc id]");
    pluginApi.onCustomEvent("drop-simulator:open", ({ player, npcId, kills }) => open(player, npcId, kills ?? 100));
    pluginApi.onInterfaceActionButton(KILLS.map((_, index) => uid(C.BUTTON_START + index)), ({ player, buttonId }) => {
      if (player.getInterfaceId?.() !== GROUP_ID) return false;
      const npcId = lastNpc.get(player);
      if (npcId) open(player, npcId, KILLS[(buttonId & 0xffff) - C.BUTTON_START]);
      return true;
    });
  },
};
