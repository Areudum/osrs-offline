"use strict";

/**
 * The Weekly bounties window (Idle World, custom; the hub menu's "Weekly bounties", ::bounties).
 * Built like the Boss log: a card per bounty boss with its model, its kills out of five and whether
 * its chest waits; under them a panel for the boss picked (or the week, with none picked): what its
 * Bounty chest pays and every unique it can roll with its chance ("1 in 400"), so you see the odds
 * before you open; then Teleport, Trial and the chest button. Upright on a phone the window is
 * taller (portraitFill) and may cover the chat (portraitCover); the panel takes the extra height.
 *
 * Chests open at the Bounty chest in the hub (BountyChest.IdleWorld.js), not from here: away from it
 * the chest button is "To chest (2)", a teleport next to it; standing at it, "Open chest (2)".
 * A Grand bounty chest waiting (every bounty done) turns the panel into its choice: tap a boss (a
 * card, or its name in the row) and, if you like, one of its uniques you don't own yet; the chance
 * shows before Open chest rolls it at the chest. Chests open in the roll window's reveal
 * (interface/rollWindow.js).
 */
const { FLAG_OP1, TYPE_GRAPHIC, TYPE_MODEL, TYPE_RECTANGLE, TYPE_TEXT, createWidgetGroup } = require("../interface/widgetGroup");
const { fit } = require("../interface/textFit");
const Bounties = require("./Bounties.IdleWorld");
const BountyChest = require("./BountyChest.IdleWorld");

const GROUP_ID = 30171;
const MAIN_MODAL_UID = (161 << 16) | 16;
const WIDTH = 512;
const HEIGHT = 334;
const MARGIN = 12;
const INNER = WIDTH - MARGIN * 2;
const SLOTS = 4;
const ICONS = 8;
const CHIPS = 4;
const C = {
  ROOT: 0, FRAME: 1, HEADER: 2, STREAK: 3, DETAILS: 4, TITLE: 5, INFO: 6, DIVIDER: 7, LINES: 8, STATUS: 9,
  TELEPORT_EDGE: 10, TELEPORT: 11, TELEPORT_LABEL: 12, TRIAL_EDGE: 13, TRIAL: 14, TRIAL_LABEL: 15,
  OPEN_EDGE: 16, OPEN: 17, OPEN_LABEL: 18,
  CARD_START: 40, ICON_BACK_START: 100, ICON_START: 110, ICON_LABEL_START: 120, ICON_HIT_START: 130,
  CHIP_START: 140, CHIP_LABEL_START: 150,
};
const CARD_PARTS = { EDGE: 0, FACE: 1, MODEL_BACK: 2, MODEL: 3, NAME: 4, PROGRESS: 5, STATE: 6, HIT: 7 };
const PARTS_PER_CARD = 10;
const part = (slot, name) => C.CARD_START + slot * PARTS_PER_CARD + CARD_PARTS[name];
const CARD = { y: 48, width: Math.floor((INNER - (SLOTS - 1) * 4) / SLOTS), height: 122, gap: 4 };
const MODEL_BOX = { dx: 3, dy: 3, height: 66 };
const BAR = { y: HEIGHT - 30, height: 24 };
const DETAILS = { x: MARGIN, y: CARD.y + CARD.height + 4 };
DETAILS.width = INNER;
DETAILS.height = BAR.y - 4 - DETAILS.y;
/** In the panel: the chips row (Grand chest), the icons row and the lines, placed per mode. */
const ROW = { chips: 26, chipHeight: 20, iconHeight: 46, line: 13 };
const ICON_CELL = Math.floor((DETAILS.width - 12) / ICONS);
const CHIP_WIDTH = Math.floor((DETAILS.width - 12 - (CHIPS - 1) * 4) / CHIPS);

const COLOR = {
  panel: 0x2e2b27, well: 0x1e1b18, edge: 0x4a4237, bar: 0x352f28, row: 0x2b2722, orange: 0xff981f, gold: 0xffd27a,
  text: 0xe6d6b0, muted: 0xb8ab94, red: 0xef1020, green: 0x46c846, button: 0x5a4a2e, buttonHover: 0x6e5a36, buttonEdge: 0x8a7040,
  done: [0x2f7a35, 0x1f4a22], open: [0x7a6030, 0x4a3b22], chest: [0xc9a43a, 0x5a4718], selected: 0xffd27a, aimed: 0x8a5cc8,
};
const uid = (component) => (GROUP_ID << 16) | component;
const rgb15 = (rgb) => (((rgb >> 19) & 31) << 10) | (((rgb >> 11) & 31) << 5) | ((rgb >> 3) & 31);
const hex = (rgb) => rgb.toString(16).padStart(6, "0");
const col = (rgb, text) => `<col=${hex(rgb)}>${text}</col>`;
const fmt = (value) => Math.round(Number(value) || 0).toLocaleString("en-US");
const hidden = { hidden: true, isHidden: true };

const fromBottom = (top, height) => ({ rawY: HEIGHT - top - height, yPositionMode: 2 });
const grows = (top, height) => ({ rawY: top, rawHeight: HEIGHT - height, heightMode: 1 });
const text = (x, y, width, height, overrides = {}) => ({
  type: TYPE_TEXT, rawX: x, rawY: y, rawWidth: width, rawHeight: height, width, height,
  text: "", fontId: 494, textColor: COLOR.text, textShadowed: true, ...overrides,
});
const box = (x, y, width, height, overrides = {}) => ({
  type: TYPE_RECTANGLE, rawX: x, rawY: y, rawWidth: width, rawHeight: height, width, height,
  filled: true, color: COLOR.panel, opacity: 0, ...overrides,
});

function button(add, root, [edge, face, caption], x, width, words) {
  const { y, height } = BAR;
  add(edge, root, box(x, y, width, height, { color: COLOR.buttonEdge, ...fromBottom(y, height) }));
  add(face, root, box(x + 1, y + 1, width - 2, height - 2, { color: COLOR.button, mouseOverColor: COLOR.buttonHover, actions: [words], flags: FLAG_OP1, ...fromBottom(y + 1, height - 2) }));
  add(caption, root, text(x, y, width, height, { text: words, textColor: COLOR.orange, xTextAlignment: 1, yTextAlignment: 1, ...fromBottom(y, height) }));
}

function definition() {
  const { widgets, add } = createWidgetGroup(GROUP_ID);
  const root = add(C.ROOT, -1, { rawWidth: 0, rawHeight: 0, widthMode: 1, heightMode: 1, width: WIDTH, height: HEIGHT, xPositionMode: 1, yPositionMode: 1 });
  add(C.FRAME, root, { widthMode: 1, heightMode: 1, width: WIDTH, height: HEIGHT });
  add(C.HEADER, root, text(MARGIN, 28, 250, 16, { textColor: COLOR.orange, yTextAlignment: 1 }));
  add(C.STREAK, root, text(MARGIN + 250, 28, INNER - 250, 16, { textColor: COLOR.gold, xTextAlignment: 2, yTextAlignment: 1 }));
  for (let slot = 0; slot < SLOTS; slot++) {
    const x = MARGIN + slot * (CARD.width + CARD.gap);
    const { y, width, height } = CARD;
    const line = (key, top, h, overrides) => add(part(slot, key), root, text(x + 3, y + top, width - 6, h, { xTextAlignment: 1, yTextAlignment: 1, ...overrides }));
    add(part(slot, "EDGE"), root, box(x, y, width, height, { color: COLOR.edge }));
    add(part(slot, "FACE"), root, box(x + 1, y + 1, width - 2, height - 2, { color: COLOR.open[1] }));
    add(part(slot, "MODEL_BACK"), root, box(x + MODEL_BOX.dx, y + MODEL_BOX.dy, width - 6, MODEL_BOX.height, { color: COLOR.well }));
    add(part(slot, "MODEL"), root, {
      type: TYPE_MODEL, rawX: x + MODEL_BOX.dx, rawY: y + MODEL_BOX.dy, rawWidth: width - 6, rawHeight: MODEL_BOX.height,
      width: width - 6, height: MODEL_BOX.height, modelId: -1, npcFullBody: true, rotationX: 160, rotationY: 256,
    });
    line("NAME", 70, 14, { textColor: COLOR.orange });
    line("PROGRESS", 85, 14, { fontId: 495, textColor: COLOR.gold });
    line("STATE", 102, 14, { textColor: COLOR.muted });
    add(part(slot, "HIT"), root, text(x, y, width, height, { actions: ["Select"], flags: FLAG_OP1 }));
  }
  const { x, y, width, height } = DETAILS;
  add(C.DETAILS, root, box(x, y, width, height, { color: COLOR.bar, ...grows(y, height) }));
  add(C.TITLE, root, text(x + 8, y + 4, 240, 18, { fontId: 496, textColor: COLOR.orange, yTextAlignment: 1 }));
  add(C.INFO, root, text(x + 250, y + 4, width - 258, 18, { textColor: COLOR.gold, xTextAlignment: 2, yTextAlignment: 1 }));
  add(C.DIVIDER, root, box(x + 6, y + 23, width - 12, 1, { color: COLOR.edge }));
  for (let slot = 0; slot < CHIPS; slot++) {
    const cx = x + 6 + slot * (CHIP_WIDTH + 4);
    add(C.CHIP_START + slot, root, box(cx, y + ROW.chips, CHIP_WIDTH, ROW.chipHeight, { color: COLOR.button, mouseOverColor: COLOR.buttonHover, actions: ["Pick"], flags: FLAG_OP1, ...hidden }));
    add(C.CHIP_LABEL_START + slot, root, text(cx, y + ROW.chips, CHIP_WIDTH, ROW.chipHeight, { textColor: COLOR.orange, xTextAlignment: 1, yTextAlignment: 1, ...hidden }));
  }
  for (let slot = 0; slot < ICONS; slot++) {
    const ix = x + 6 + slot * ICON_CELL;
    add(C.ICON_BACK_START + slot, root, box(ix + 2, y, ICON_CELL - 4, 36, { color: COLOR.row, ...hidden }));
    add(C.ICON_START + slot, root, { type: TYPE_GRAPHIC, rawX: ix + (ICON_CELL - 36) / 2, rawY: y, rawWidth: 36, rawHeight: 32, width: 36, height: 32, itemQuantityMode: 0, ...hidden });
    add(C.ICON_LABEL_START + slot, root, text(ix, y, ICON_CELL, 12, { xTextAlignment: 1, yTextAlignment: 1, ...hidden }));
    add(C.ICON_HIT_START + slot, root, text(ix, y, ICON_CELL, ROW.iconHeight, { actions: ["Aim"], flags: FLAG_OP1, ...hidden }));
  }
  add(C.LINES, root, text(x + 8, y + 28, width - 16, ROW.line * 8, { lineHeight: ROW.line }));
  button(add, root, [C.TELEPORT_EDGE, C.TELEPORT, C.TELEPORT_LABEL], MARGIN, 76, "Teleport");
  button(add, root, [C.TRIAL_EDGE, C.TRIAL, C.TRIAL_LABEL], MARGIN + 80, 56, "Trial");
  button(add, root, [C.OPEN_EDGE, C.OPEN, C.OPEN_LABEL], WIDTH - MARGIN - 128, 128, "To chest");
  add(C.STATUS, root, text(MARGIN + 140, BAR.y, WIDTH - MARGIN * 2 - 140 - 132, BAR.height, { textColor: COLOR.muted, xTextAlignment: 1, yTextAlignment: 1, ...fromBottom(BAR.y, BAR.height) }));
  return { groupId: GROUP_ID, widgets, portraitFill: true, portraitCover: true };
}

let api;
const states = new WeakMap(); // player -> { selected: boss | null, grandBoss, grandItem }
const stateOf = (player) => {
  if (!states.has(player)) states.set(player, { selected: null, grandBoss: null, grandItem: null });
  return states.get(player);
};
const isOpen = (player) => player.getInterfaceId?.() === GROUP_ID;
const BossLog = () => require("../bossmastery/mastery/BossLog.BossMastery");
const shortName = (boss) => BossLog().shortName(boss);
const ask = (name, request) => {
  api.emitCustomEvent(name, request);
  return request;
};

/** The chest the panel is about: a waiting Bounty chest for the boss picked, else the Grand chest when only it waits. */
function grandChest(player) {
  const waiting = Bounties.chests(player);
  return waiting.find((chest) => chest.kind === "grand") ?? null;
}

/** A card's look for a bounty: { colors, progress, state }. */
function cardOf(entry, waiting) {
  const done = entry.kills >= Bounties.DATA.kills;
  const chest = waiting.some((chest) => chest.kind === "bounty" && chest.boss === entry.boss);
  return {
    colors: chest ? COLOR.chest : done ? COLOR.done : COLOR.open,
    progress: `${Math.min(entry.kills, Bounties.DATA.kills)} / ${Bounties.DATA.kills} kills`,
    state: chest ? col(COLOR.gold, "Chest ready!") : done ? col(COLOR.green, "Done") : "Kill it yourself",
  };
}

/** The unique row: icons with their chance under them; aimed (Grand) gets a purple back. */
function drawIcons(player, list, top, aimedId = null) {
  const sender = player.getPacketSender();
  const y = DETAILS.y + top;
  for (let slot = 0; slot < ICONS; slot++) {
    const drop = list[slot];
    const ids = [C.ICON_BACK_START, C.ICON_START, C.ICON_LABEL_START, C.ICON_HIT_START].map((start) => start + slot);
    for (const id of ids) sender.sendInterfaceDisplayState(uid(id), !drop);
    if (!drop) {
      sender.clearItemOnInterface?.(uid(C.ICON_START + slot));
      continue;
    }
    const x = DETAILS.x + 6 + slot * ICON_CELL;
    sender.sendInterfacePosition?.(uid(C.ICON_BACK_START + slot), x + 2, y);
    sender.sendInterfacePosition?.(uid(C.ICON_START + slot), x + (ICON_CELL - 36) / 2, y + 2);
    sender.sendInterfacePosition?.(uid(C.ICON_LABEL_START + slot), x, y + 34);
    sender.sendInterfacePosition?.(uid(C.ICON_HIT_START + slot), x, y);
    sender.sendInterfaceColour(uid(C.ICON_BACK_START + slot), rgb15(drop.itemId === aimedId ? COLOR.aimed : COLOR.row));
    sender.sendItemOnInterface?.(uid(C.ICON_START + slot), drop.itemId, 0, 1);
    const label = drop.owned ? col(COLOR.green, Bounties.oneIn(drop.chance)) : Bounties.oneIn(drop.chance);
    sender.sendString(label, uid(C.ICON_LABEL_START + slot));
  }
  return list.length ? ROW.iconHeight + 4 : 0;
}

function drawChips(player, bosses, picked) {
  const sender = player.getPacketSender();
  for (let slot = 0; slot < CHIPS; slot++) {
    const boss = bosses?.[slot];
    sender.sendInterfaceDisplayState(uid(C.CHIP_START + slot), !boss);
    sender.sendInterfaceDisplayState(uid(C.CHIP_LABEL_START + slot), !boss);
    if (!boss) continue;
    sender.sendInterfaceColour(uid(C.CHIP_START + slot), rgb15(boss === picked ? COLOR.aimed : COLOR.button));
    sender.sendString(fit(shortName(boss), CHIP_WIDTH - 6), uid(C.CHIP_LABEL_START + slot));
  }
  return bosses?.length ? ROW.chipHeight + 4 : 0;
}

function setLines(player, top, lines) {
  const sender = player.getPacketSender();
  sender.sendInterfacePosition?.(uid(C.LINES), DETAILS.x + 8, DETAILS.y + top);
  sender.sendString(lines.map((line) => fit(line, DETAILS.width - 16)).join("<br>"), uid(C.LINES));
}

const payLine = (pay, bonus) => `${col(COLOR.muted, "Pays:")} ${pay.keys.map(([itemId, amount]) => `${amount > 1 ? `${amount} x ` : ""}${Bounties.itemName(itemId)}`).join(", ")}, `
  + `${fmt(pay.points)} relic points${bonus > 0 ? ` (streak +${Math.round(bonus * 100)}%)` : ""}, ${fmt(pay.favour)} favour`;

/** The panel for one bounty boss: its chest's pay and every unique it can roll, with chances. */
function drawBoss(player, entry, view) {
  const sender = player.getPacketSender();
  const waiting = view.chests.find((chest) => chest.kind === "bounty" && chest.boss === entry.boss);
  const chest = waiting ?? { kind: "bounty", boss: entry.boss, tier: require("../bossmastery/mastery/Data.BossMastery").tierOf(entry.boss)?.index ?? 0, bonus: view.bonus };
  const roll = Bounties.rollOf(player, chest);
  sender.sendString(shortName(entry.boss), uid(C.TITLE));
  sender.sendString(`${Math.min(entry.kills, Bounties.DATA.kills)} / ${Bounties.DATA.kills} kills`, uid(C.INFO));
  drawChips(player, null, null);
  const iconsHeight = drawIcons(player, roll.list, ROW.chips);
  const best = [...roll.list].sort((a, b) => a.chance - b.chance)[0];
  const lines = [
    waiting ? col(COLOR.gold, `Its Bounty chest is ready: ${BountyChest.isAt(player) ? "tap Open chest." : "open it at the Bounty chest in the hub."}`) : entry.kills >= Bounties.DATA.kills ? col(COLOR.green, "Done, chest opened.") : "Kill it yourself 5 times this week (not the autopilot, not away).",
    payLine(Bounties.payOf(chest), chest.bonus),
    `${col(COLOR.muted, "Unique roll:")} ${roll.list.length ? `any unique ${Bounties.oneIn(roll.chance)}` : "none known"}${best ? `  -  ${Bounties.itemName(best.itemId)}: ${Bounties.oneIn(best.chance)}` : ""}`,
  ];
  setLines(player, ROW.chips + iconsHeight, lines);
}

/** The Grand chest's choice: the bosses as chips, the picked boss's uniques you don't own to aim at. */
function drawGrand(player, chest) {
  const sender = player.getPacketSender();
  const st = stateOf(player);
  if (!chest.bosses.includes(st.grandBoss)) { st.grandBoss = null; st.grandItem = null; }
  sender.sendString("Grand bounty chest", uid(C.TITLE));
  sender.sendString("Every bounty done!", uid(C.INFO));
  const chipsHeight = drawChips(player, chest.bosses, st.grandBoss);
  const roll = st.grandBoss ? Bounties.rollOf(player, chest, { boss: st.grandBoss, itemId: st.grandItem }) : null;
  const unowned = st.grandBoss ? Bounties.rollOf(player, chest, { boss: st.grandBoss }).list.filter((drop) => !drop.owned) : [];
  if (st.grandItem !== null && !unowned.some((drop) => drop.itemId === st.grandItem)) st.grandItem = null;
  const iconsHeight = drawIcons(player, unowned, ROW.chips + chipsHeight, st.grandItem);
  const pay = Bounties.payOf(chest);
  const lines = [payLine(pay, chest.bonus)];
  if (!BountyChest.isAt(player)) lines.push(col(COLOR.gold, "Open it at the Bounty chest in the hub (To chest)."));
  if (!roll) lines.push(col(COLOR.gold, "Pick the boss it rolls for (a name above, or a card)."));
  else {
    lines.push(roll.aimed
      ? `${col(COLOR.gold, "Aimed:")} ${Bounties.itemName(roll.aimed.itemId)}: ${Bounties.oneIn(roll.aimed.chance)}. Tap it again to roll by drop weight.`
      : `${col(COLOR.gold, shortName(roll.boss))}: any unique ${Bounties.oneIn(roll.chance)}${unowned.length ? ". Tap one you don't own to aim at it." : ". You own all its uniques."}`);
  }
  setLines(player, ROW.chips + chipsHeight + iconsHeight, lines);
}

/** The panel with no boss picked: the week, the rules and what waits. */
function drawWeek(player, view) {
  const sender = player.getPacketSender();
  sender.sendString("This week", uid(C.TITLE));
  const done = view.bosses.filter((entry) => entry.kills >= Bounties.DATA.kills).length;
  sender.sendString(`${done} / ${view.bosses.length} done`, uid(C.INFO));
  drawChips(player, null, null);
  drawIcons(player, [], 0);
  const waiting = view.chests.filter((chest) => chest.kind === "bounty").length;
  setLines(player, 28, [
    `Kill each bounty boss ${Bounties.DATA.kills} times yourself for its Bounty chest: a loot key, relic points,`,
    "favour and one roll for one of its uniques (pricier ones are longer shots).",
    "Tap a card to see its chances.",
    `All ${view.bosses.length} in one week: the Grand bounty chest, with 5x the unique budget on a boss you pick.`,
    `Unbroken full weeks add 10% relic points each, up to +50%.${waiting ? col(COLOR.gold, `  ${waiting} chest${waiting === 1 ? "" : "s"} waiting at the hub!`) : ""}`,
  ]);
}

function draw(player) {
  const sender = player.getPacketSender();
  const view = Bounties.refresh(player);
  view.chests = Bounties.chests(player);
  const st = stateOf(player);
  sender.sendString(`Week ends in ${Bounties.timeLeft(view.weekEnd - Date.now())}`, uid(C.HEADER));
  sender.sendString(view.streak > 0 ? `Streak: ${view.streak} week${view.streak === 1 ? "" : "s"} (+${Math.round(view.bonus * 100)}% relic points)` : "Streak: none yet", uid(C.STREAK));
  for (let slot = 0; slot < SLOTS; slot++) {
    const entry = view.bosses[slot];
    for (const name of Object.keys(CARD_PARTS)) sender.sendInterfaceDisplayState(uid(part(slot, name)), !entry);
    if (!entry) continue;
    const card = cardOf(entry, view.chests);
    const grand = grandChest(player);
    const picked = entry.boss === st.selected || (grand && !st.selected && entry.boss === st.grandBoss);
    sender.sendInterfaceColour(uid(part(slot, "EDGE")), rgb15(picked ? COLOR.selected : card.colors[0]));
    sender.sendInterfaceColour(uid(part(slot, "FACE")), rgb15(card.colors[1]));
    sender.sendString(fit(shortName(entry.boss), CARD.width - 6), uid(part(slot, "NAME")));
    sender.sendString(card.progress, uid(part(slot, "PROGRESS")));
    sender.sendString(card.state, uid(part(slot, "STATE")));
    const model = uid(part(slot, "MODEL"));
    const npcId = BossLog().modelOf(entry.boss);
    if (Number.isInteger(npcId)) {
      sender.sendNpcHeadOnInterface(npcId, model);
      sender.sendInterfaceAnimation(model, api.core?.CacheDefinitions?.getNpc(npcId)?.idleSeqId ?? -1);
    } else sender.sendInterfaceDisplayState(model, true);
  }
  const selected = view.bosses.find((entry) => entry.boss === st.selected);
  const grand = grandChest(player);
  const bountyWaiting = view.chests.some((chest) => chest.kind === "bounty");
  if (grand && !bountyWaiting && !selected) drawGrand(player, grand);
  else if (selected) drawBoss(player, selected, view);
  else drawWeek(player, view);
  const count = view.chests.length;
  const label = BountyChest.isAt(player) ? "Open chest" : "To chest";
  sender.sendString(count ? `${label} (${count})` : label, uid(C.OPEN_LABEL));
  sender.sendString(selected ? fit(`${shortName(selected.boss)} picked`, 180) : "Tap a boss", uid(C.STATUS));
}

function open({ player }) {
  if (!player || player.isPlayerBot?.() === true) return true;
  player.setInterfaceId(GROUP_ID);
  player.getPacketSender().sendSubInterface(MAIN_MODAL_UID, GROUP_ID, 0, {
    postScripts: [{ scriptId: 227, args: [uid(C.FRAME), "Weekly bounties"] }],
  });
  draw(player);
  return true;
}

function clickCard(player, slot) {
  const view = Bounties.refresh(player);
  const entry = view.bosses[slot];
  if (!entry) return;
  const st = stateOf(player);
  const grand = grandChest(player);
  const bountyWaiting = Bounties.chests(player).some((chest) => chest.kind === "bounty");
  if (grand && !bountyWaiting && grand.bosses.includes(entry.boss)) {
    // The Grand chest's choice: a card picks its boss.
    st.selected = null;
    if (st.grandBoss !== entry.boss) st.grandItem = null;
    st.grandBoss = entry.boss;
  } else st.selected = st.selected === entry.boss ? null : entry.boss;
  draw(player);
}

function clickChip(player, slot) {
  const grand = grandChest(player);
  const boss = grand?.bosses?.[slot];
  if (!boss) return;
  const st = stateOf(player);
  st.selected = null;
  if (st.grandBoss !== boss) st.grandItem = null;
  st.grandBoss = boss;
  draw(player);
}

function clickIcon(player, slot) {
  const st = stateOf(player);
  const grand = grandChest(player);
  if (grand && !st.selected && st.grandBoss) {
    const unowned = Bounties.rollOf(player, grand, { boss: st.grandBoss }).list.filter((drop) => !drop.owned);
    const drop = unowned[slot];
    if (drop) st.grandItem = st.grandItem === drop.itemId ? null : drop.itemId;
    draw(player);
    return;
  }
  // A bounty boss's unique: its name and chance.
  const view = Bounties.refresh(player);
  const entry = view.bosses.find((each) => each.boss === st.selected);
  if (!entry) return;
  const list = Bounties.uniquesOf(player, entry.boss);
  const drop = list[slot];
  if (drop) player.sendMessage(`${Bounties.itemName(drop.itemId)}: ${Bounties.oneIn(drop.chance)} from a Bounty chest (worth about ${fmt(drop.value)}).`);
}

function teleport(player) {
  const boss = stateOf(player).selected;
  if (!boss) { player.sendMessage("Tap a bounty boss first."); return; }
  const Data = require("../bossmastery/mastery/Data.BossMastery");
  const request = ask("teleports:to-boss", { player, boss: Data.teleportName(boss), found: false });
  if (!request.found) player.sendMessage(`There's no teleport to ${shortName(boss)} yet.`);
  else player.getPacketSender().closeInterface?.(GROUP_ID);
}

function trial(player) {
  const boss = stateOf(player).selected;
  if (!boss) { player.sendMessage("Tap a bounty boss first."); return; }
  ask("boss-trial:start", { player, boss });
}

/**
 * Open chest, at the Bounty chest (its Open, or this window's button there): the picked boss's chest,
 * else the first Bounty chest, else the Grand chest (its boss picked).
 */
function openChest(player) {
  const RollWindow = require("../interface/rollWindow");
  if (RollWindow.isRolling(player)) return;
  const waiting = Bounties.chests(player);
  if (!waiting.length) { player.sendMessage("No chest waits yet: finish a weekly bounty first."); return; }
  const st = stateOf(player);
  const chest = waiting.find((each) => each.kind === "bounty" && each.boss === st.selected)
    ?? waiting.find((each) => each.kind === "bounty")
    ?? waiting.find((each) => each.kind === "grand");
  const choice = chest.kind === "grand" ? { boss: st.grandBoss, itemId: st.grandItem } : null;
  const result = Bounties.open(player, chest.index, choice);
  if (typeof result === "string") {
    player.sendMessage(result);
    if (chest.kind === "grand") { st.selected = null; draw(player); }
    return;
  }
  if (chest.kind === "grand") { st.grandBoss = null; st.grandItem = null; }
  BountyChest.playOpen(player);
  const name = chest.kind === "grand" ? "Grand bounty chest" : `${shortName(chest.boss)} Bounty chest`;
  player.sendMessage(`You open your ${name}: unique roll ${Bounties.oneIn(result.roll.chance)}${result.roll.aimed ? ` (aimed: ${Bounties.itemName(result.roll.aimed.itemId)})` : ""}.`);
  api.emitCustomEvent("idleworld:bounty-chest-opened", { player, kind: chest.kind });
  reveal(player, result);
}

/** The chest button: Open chest at the Bounty chest, else a teleport to it while one waits. */
function chestButton(player) {
  if (BountyChest.isAt(player)) { openChest(player); return; }
  if (!Bounties.chests(player).length) { player.sendMessage(`No bounty chest is waiting. ${BountyChest.weekLine(player)}`); return; }
  if (!BountyChest.teleport(player)) player.sendMessage("Open your chest at the Bounty chest in the hub.");
}

/** The roll window: a reel through the chest's uniques and keys, stopping on the unique won or the key. */
function reveal(player, result) {
  const RollWindow = require("../interface/rollWindow");
  const Values = require("../economy/Values");
  const { chest, pay, roll, won } = result;
  const key = pay.keys[0];
  const keyItem = { itemId: key[0], amount: key[1], value: Values.valueOf(key[0], key[1]) };
  const uniques = roll.list.map((drop) => ({ itemId: drop.itemId, amount: 1, value: drop.value }));
  const REEL_LENGTH = 48;
  const STOP = 41;
  const reel = Array.from({ length: REEL_LENGTH }, (_, index) => (uniques.length && index % 3 !== 0 ? uniques[index % uniques.length] : keyItem));
  const main = won ? { itemId: won.itemId, amount: 1, value: won.value } : keyItem;
  reel[STOP] = main;
  const title = chest.kind === "grand" ? "Grand bounty chest" : "Bounty chest";
  const boss = shortName(roll.boss);
  const items = won ? [main, ...pay.keys.map(([itemId, amount]) => ({ itemId, amount, value: Values.valueOf(itemId, amount) }))]
    : pay.keys.map(([itemId, amount]) => ({ itemId, amount, value: Values.valueOf(itemId, amount) }));
  RollWindow.roll(player, {
    title,
    intro: `${title}: ${boss}  -  unique roll ${Bounties.oneIn(roll.chance)}${roll.aimed ? ` (aimed: ${Bounties.itemName(roll.aimed.itemId)})` : ""}`,
    reel, stop: STOP,
    result: {
      headline: won ? `<col=ffd27a>Unique! ${Bounties.itemName(won.itemId)}</col>  (${Bounties.oneIn(won.chance)})` : `<col=b8ab94>No unique this time (${Bounties.oneIn(roll.chance)})</col>`,
      items,
      total: `+${fmt(pay.points)} relic points  -  +${fmt(pay.favour)} favour`,
    },
    strip: {
      title: "In the chest",
      lines: [
        payLine(pay, chest.bonus),
        `The unique roll: one of ${boss}'s uniques by its drop weight, then min(${chest.kind === "grand" ? "50%, 15M" : "20%, 3M"} / its value).`,
      ],
    },
    againLabel: "Back to bounties",
    onAgain: (who) => open({ player: who }),
    deliver: result.deliver,
    onReveal: (who) => {
      if (!won) return;
      require("../interface/celebrate").celebrate(api, who, { title: `${title}: unique!`, text: Bounties.itemName(won.itemId), big: true });
    },
  });
}

const CARD_HITS = Array.from({ length: SLOTS }, (_, slot) => uid(part(slot, "HIT")));
const ICON_HITS = Array.from({ length: ICONS }, (_, slot) => uid(C.ICON_HIT_START + slot));
const CHIP_HITS = Array.from({ length: CHIPS }, (_, slot) => uid(C.CHIP_START + slot));

function click({ player, buttonId }) {
  if (!isOpen(player)) return false;
  const id = uid(Number(buttonId) & 0xffff);
  if (CARD_HITS.includes(id)) clickCard(player, CARD_HITS.indexOf(id));
  else if (ICON_HITS.includes(id)) clickIcon(player, ICON_HITS.indexOf(id));
  else if (CHIP_HITS.includes(id)) clickChip(player, CHIP_HITS.indexOf(id));
  else if (id === uid(C.TELEPORT)) teleport(player);
  else if (id === uid(C.TRIAL)) trial(player);
  else if (id === uid(C.OPEN)) chestButton(player);
  return true;
}

/** The hub menu panel: "Weekly bounties  -  2 chests waiting". */
function hubStatus(request) {
  if (!request?.player) return;
  const waiting = Bounties.chests(request.player).length;
  const view = Bounties.refresh(request.player);
  const done = view.bosses.filter((entry) => entry.kills >= Bounties.DATA.kills).length;
  request.text = `${done}/${view.bosses.length} done this week, ends in ${Bounties.timeLeft(view.weekEnd - Date.now())}.${waiting ? ` ${waiting} chest${waiting === 1 ? "" : "s"} waiting at the hub!` : ""}`;
  request.note = waiting ? `${waiting} chest${waiting === 1 ? "" : "s"} to open` : `${done} of ${view.bosses.length} done`;
  request.alert = waiting > 0;
}

/** Redraws an open window when a bounty moves. */
function progressed({ player }) {
  if (player && isOpen(player)) draw(player);
}

function attach(pluginApi) {
  api = pluginApi;
  require("../interface/rollWindow").attach(pluginApi);
  pluginApi.registerCustomInterface(definition());
  pluginApi.registerCommand("bounties", open, undefined, "Open your Weekly bounties (Idle World)");
  pluginApi.onCustomEvent("idleworld:bounties-open", open);
  pluginApi.onCustomEvent("idleworld:bounties-status", hubStatus);
  pluginApi.onCustomEvent("idleworld:bounty-progress", progressed);
  pluginApi.onInterfaceActionButton([...CARD_HITS, ...ICON_HITS, ...CHIP_HITS, uid(C.TELEPORT), uid(C.TRIAL), uid(C.OPEN)], click);
}

module.exports = { attach, definition, open, GROUP_ID, openChest, _test: { stateOf, click, uid, C, part, draw, openChest, chestButton, clickCard, clickChip, clickIcon } };
