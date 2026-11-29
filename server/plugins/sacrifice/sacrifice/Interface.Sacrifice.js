/**
 * The item sacrifice window (custom, in the talent window's August style), three screens in one
 * widget group:
 * - Sacrifice: the item you offer (used on the druid) or your whole inventory, what it's worth
 *   (points per item, today's promotion, total), your points, and today's promotion items (2x).
 * - Categories: a card per perk category.
 * - Perks: a category's perks, four a page: name, rank, next rank's cost, what it does now and a
 *   dot per rank (green owned, gold next, red still to buy). Click a row to rank it up.
 */
const { FLAG_OP1, TYPE_GRAPHIC, TYPE_RECTANGLE, TYPE_TEXT, createWidgetGroup } = require("../../interface/widgetGroup");
const Perks = require("./Perks.Sacrifice");

const GROUP_ID = 30043;
const MAIN_MODAL_UID = (161 << 16) | 16;
const WIDTH = 512;
const HEIGHT = 334;
const CATEGORIES = Perks.DATA.categories;
const INFO = Perks.DATA.categoryInfo ?? {};
const PROMO_SLOTS = 12;
const ROWS = 4;
const DOTS = 20;
const COLOR = {
  panel: 0x2e2b27, bar: 0x352f28, back: 0x24211e, cell: 0x4a3b22, cellEdge: 0x7a6030, orange: 0xff981f, gold: 0xffd27a,
  text: 0xe6d6b0, muted: 0xb8ab94, green: 0x3c9a3c, next: 0xc8a030, locked: 0x5a2626,
  button: 0x5a4a2e, buttonHover: 0x6e5a36, buttonEdge: 0x8a7040, row: 0x3a332b, rowHover: 0x463d33,
};

const C = {
  ROOT: 0, FRAME: 1,
  // Sacrifice screen
  S_LAYER: 2, S_SLOT_EDGE: 3, S_SLOT: 4, S_ICON: 5, S_NAME: 6, S_HELP: 7, S_STATS: 8,
  S_PROMO_TITLE: 9, S_PROMO_BACK: 10, S_PROMO_NOTE: 11,
  S_SAC_EDGE: 12, S_SAC: 13, S_SAC_LABEL: 14, S_VIEW_EDGE: 15, S_VIEW: 16, S_VIEW_LABEL: 17,
  S_PROMO_START: 20,
  // Categories screen
  K_LAYER: 40, K_POINTS: 41, K_BACK_EDGE: 42, K_BACK: 43, K_BACK_LABEL: 44,
  K_EDGE_START: 50, K_FACE_START: 65, K_ICON_START: 80, K_NAME_START: 95, K_HIT_START: 110,
  // Perks screen
  P_LAYER: 130, P_TITLE: 131, P_ABOUT: 132, P_POINTS: 133,
  P_BACK_EDGE: 134, P_BACK: 135, P_BACK_LABEL: 136, P_PREV: 137, P_PREV_LABEL: 138, P_NEXT: 139, P_NEXT_LABEL: 140, P_PAGE: 141,
  P_ROW_START: 150, P_NAME_START: 160, P_RANK_START: 170, P_COST_START: 180, P_DESC_START: 190, P_HIT_START: 200,
  P_DOT_START: 300, // ROWS x DOTS
};
const uid = (component) => (GROUP_ID << 16) | component;
/** IF_SETCOLOUR takes 15-bit colour (5 bits a channel). */
const rgb15 = (rgb) => (((rgb >> 19) & 31) << 10) | (((rgb >> 11) & 31) << 5) | ((rgb >> 3) & 31);

const text = (x, y, width, height, overrides = {}) => ({
  type: TYPE_TEXT, rawX: x, rawY: y, rawWidth: width, rawHeight: height, width, height,
  text: "", fontId: 494, textColor: COLOR.text, textShadowed: true, ...overrides,
});
const box = (x, y, width, height, overrides = {}) => ({
  type: TYPE_RECTANGLE, rawX: x, rawY: y, rawWidth: width, rawHeight: height, width, height,
  filled: true, color: COLOR.panel, opacity: 0, ...overrides,
});
const icon = (x, y) => ({ type: TYPE_GRAPHIC, rawX: x, rawY: y, rawWidth: 36, rawHeight: 32, width: 36, height: 32, itemQuantityMode: 0 });
const screen = () => ({ rawX: 0, rawY: 0, rawWidth: WIDTH, rawHeight: HEIGHT, width: WIDTH, height: HEIGHT });

function button(add, parent, ids, x, y, width, height, caption) {
  add(ids[0], parent, box(x, y, width, height, { color: COLOR.buttonEdge }));
  add(ids[1], parent, box(x + 1, y + 1, width - 2, height - 2, { color: COLOR.button, mouseOverColor: COLOR.buttonHover, actions: [caption], flags: FLAG_OP1 }));
  add(ids[2], parent, text(x, y, width, height, { text: caption, textColor: COLOR.orange, xTextAlignment: 1, yTextAlignment: 1 }));
}

const CARD = { width: 112, height: 72, gap: 8, x: 20, y: 38, columns: 4 };
const cardX = (index) => CARD.x + (index % CARD.columns) * (CARD.width + CARD.gap);
const cardY = (index) => CARD.y + Math.floor(index / CARD.columns) * (CARD.height + CARD.gap);
const ROW = { x: 16, y: 58, width: 480, height: 54, gap: 4 };
const rowY = (index) => ROW.y + index * (ROW.height + ROW.gap);

function definition() {
  const { widgets, add } = createWidgetGroup(GROUP_ID);
  const root = add(C.ROOT, -1, { rawWidth: 0, rawHeight: 0, widthMode: 1, heightMode: 1, width: WIDTH, height: HEIGHT, xPositionMode: 1, yPositionMode: 1 });
  add(C.FRAME, root, { widthMode: 1, heightMode: 1, width: WIDTH, height: HEIGHT });

  // Sacrifice
  const s = add(C.S_LAYER, root, screen());
  add(C.S_SLOT_EDGE, s, box(130, 40, 60, 52, { color: COLOR.cellEdge }));
  add(C.S_SLOT, s, box(131, 41, 58, 50, { color: COLOR.back }));
  add(C.S_ICON, s, icon(142, 50));
  add(C.S_NAME, s, text(16, 96, 288, 18, { fontId: 495, textColor: COLOR.orange, xTextAlignment: 1, yTextAlignment: 1 }));
  add(C.S_HELP, s, text(16, 114, 288, 30, { textColor: COLOR.muted, xTextAlignment: 1, yTextAlignment: 1 }));
  add(C.S_STATS, s, text(28, 152, 276, 96, { textColor: COLOR.orange }));
  add(C.S_PROMO_TITLE, s, text(326, 38, 170, 18, { fontId: 495, textColor: COLOR.orange, xTextAlignment: 1, yTextAlignment: 1, text: "Promotion" }));
  add(C.S_PROMO_BACK, s, box(326, 58, 170, 116, { color: COLOR.back }));
  for (let slot = 0; slot < PROMO_SLOTS; slot++) add(C.S_PROMO_START + slot, s, icon(330 + (slot % 4) * 41, 62 + Math.floor(slot / 4) * 37));
  add(C.S_PROMO_NOTE, s, text(326, 178, 170, 44, { textColor: COLOR.muted, xTextAlignment: 1 }));
  button(add, s, [C.S_SAC_EDGE, C.S_SAC, C.S_SAC_LABEL], 130, 290, 120, 28, "Sacrifice");
  button(add, s, [C.S_VIEW_EDGE, C.S_VIEW, C.S_VIEW_LABEL], 262, 290, 120, 28, "View Perks");

  // Categories
  const k = add(C.K_LAYER, root, { ...screen(), hidden: true, isHidden: true });
  add(C.K_POINTS, k, text(300, 296, 196, 20, { textColor: COLOR.gold, xTextAlignment: 2, yTextAlignment: 1 }));
  CATEGORIES.forEach((name, index) => {
    const x = cardX(index);
    const y = cardY(index);
    add(C.K_EDGE_START + index, k, box(x, y, CARD.width, CARD.height, { color: COLOR.cellEdge }));
    add(C.K_FACE_START + index, k, box(x + 1, y + 1, CARD.width - 2, CARD.height - 2, { color: COLOR.cell }));
    add(C.K_ICON_START + index, k, icon(x + (CARD.width - 36) / 2, y + 6));
    add(C.K_NAME_START + index, k, text(x, y + 44, CARD.width, 22, { fontId: 495, textColor: COLOR.orange, xTextAlignment: 1, yTextAlignment: 1, text: name }));
    add(C.K_HIT_START + index, k, text(x, y, CARD.width, CARD.height, { actions: [`Select ${name}`], flags: FLAG_OP1 }));
  });
  button(add, k, [C.K_BACK_EDGE, C.K_BACK, C.K_BACK_LABEL], 16, 294, 150, 24, "Back to Sacrifice");

  // Perks
  const p = add(C.P_LAYER, root, { ...screen(), hidden: true, isHidden: true });
  add(C.P_TITLE, p, text(16, 32, 300, 18, { fontId: 496, textColor: COLOR.orange }));
  add(C.P_ABOUT, p, text(16, 40, 360, 16, { textColor: COLOR.muted, hidden: true, isHidden: true }));
  add(C.P_POINTS, p, text(316, 32, 180, 18, { textColor: COLOR.gold, xTextAlignment: 2, yTextAlignment: 1 }));
  for (let row = 0; row < ROWS; row++) {
    const y = rowY(row);
    add(C.P_ROW_START + row, p, box(ROW.x, y, ROW.width, ROW.height, { color: COLOR.row, mouseOverColor: COLOR.rowHover }));
    add(C.P_NAME_START + row, p, text(ROW.x + 8, y + 2, 300, 16, { fontId: 495, textColor: COLOR.orange }));
    add(C.P_RANK_START + row, p, text(ROW.x + ROW.width - 108, y + 2, 100, 16, { fontId: 495, textColor: COLOR.text, xTextAlignment: 2 }));
    add(C.P_COST_START + row, p, text(ROW.x + 8, y + 19, 220, 14, { textColor: COLOR.orange }));
    add(C.P_DESC_START + row, p, text(ROW.x + 8, y + 35, 270, 16, { textColor: COLOR.text }));
    for (let dot = 0; dot < DOTS; dot++) {
      add(C.P_DOT_START + row * DOTS + dot, p, box(ROW.x + ROW.width - 186 + dot * 9, y + 38, 7, 7, { color: COLOR.locked }));
    }
    add(C.P_HIT_START + row, p, text(ROW.x, y, ROW.width, ROW.height, { actions: ["Rank-up"], flags: FLAG_OP1 }));
  }
  button(add, p, [C.P_BACK_EDGE, C.P_BACK, C.P_BACK_LABEL], 16, 294, 150, 24, "Back to Categories");
  add(C.P_PREV, p, box(330, 294, 50, 24, { color: COLOR.button, mouseOverColor: COLOR.buttonHover, actions: ["Previous"], flags: FLAG_OP1 }));
  add(C.P_PREV_LABEL, p, text(330, 294, 50, 24, { text: "Prev", textColor: COLOR.orange, xTextAlignment: 1, yTextAlignment: 1 }));
  add(C.P_NEXT, p, box(446, 294, 50, 24, { color: COLOR.button, mouseOverColor: COLOR.buttonHover, actions: ["Next"], flags: FLAG_OP1 }));
  add(C.P_NEXT_LABEL, p, text(446, 294, 50, 24, { text: "Next", textColor: COLOR.orange, xTextAlignment: 1, yTextAlignment: 1 }));
  add(C.P_PAGE, p, text(380, 294, 66, 24, { textColor: COLOR.muted, xTextAlignment: 1, yTextAlignment: 1 }));
  return { groupId: GROUP_ID, widgets };
}

let api;
const state = new WeakMap(); // player -> { screen, offer: { slot, id, amount } | null, category, page }
const isOpen = (player) => player.getInterfaceId?.() === GROUP_ID;
const fmt = (value) => Math.floor(value).toLocaleString("en-US");
const stateOf = (player) => {
  if (!state.has(player)) state.set(player, { screen: "sacrifice", offer: null, category: 0, page: 0 });
  return state.get(player);
};

function showScreen(player, name) {
  const sender = player.getPacketSender();
  stateOf(player).screen = name;
  sender.sendInterfaceDisplayState(uid(C.S_LAYER), name !== "sacrifice");
  sender.sendInterfaceDisplayState(uid(C.K_LAYER), name !== "categories");
  sender.sendInterfaceDisplayState(uid(C.P_LAYER), name !== "perks");
}

/** The selected stack if it's still in its slot, else null. */
function currentOffer(player) {
  const offer = stateOf(player).offer;
  if (!offer) return null;
  const item = player.getInventory().getItems()[offer.slot];
  return item && item.getId() === offer.id ? { ...offer, amount: item.getAmount() } : null;
}

function drawSacrifice(player) {
  const sender = player.getPacketSender();
  const offer = currentOffer(player);
  const promoted = new Set(Perks.promotions());
  Perks.promotions().forEach((itemId, slot) => sender.sendItemOnInterfaces(uid(C.S_PROMO_START + slot), itemId, 1));
  sender.sendString(`Promotion items give ${Perks.promotionMultiplier()}x points. They change every day.`, uid(C.S_PROMO_NOTE));
  const lines = [];
  if (offer) {
    const definition = api.core.ItemDefinition.forId(offer.id);
    const base = Perks.baseValueOf(offer.id);
    const isPromo = promoted.has(definition.unNote());
    sender.sendItemOnInterfaces(uid(C.S_ICON), offer.id, offer.amount);
    sender.sendString(definition.getName(), uid(C.S_NAME));
    sender.sendString(base > 0 ? `x${fmt(offer.amount)}` : "This can't be sacrificed.", uid(C.S_HELP));
    lines.push(`Points per item: <col=ffffff>${base > 0 ? fmt(base) : "-"}</col>`);
    lines.push(`Promotion: <col=ffffff>${isPromo ? `${Perks.promotionMultiplier()}x` : "-"}</col>`);
    lines.push(`Total: <col=ffffff>${base > 0 ? fmt(Perks.valueOf(offer.id) * offer.amount) : "-"}</col>`);
  } else {
    const stacks = Perks.inventoryOffer(player);
    const worth = stacks.reduce((sum, stack) => sum + stack.points, 0);
    sender.clearItemOnInterface(uid(C.S_ICON));
    sender.sendString("Select an item to sacrifice", uid(C.S_NAME));
    sender.sendString("Use an item on the sacrifice druid to pick it, or press Sacrifice to offer your whole inventory.", uid(C.S_HELP));
    lines.push(`Inventory stacks worth points: <col=ffffff>${stacks.length}</col>`);
    lines.push(`Promotion items among them: <col=ffffff>${stacks.filter((stack) => promoted.has(api.core.ItemDefinition.forId(stack.id).unNote())).length}</col>`);
    lines.push(`Total: <col=ffffff>${worth > 0 ? fmt(worth) : "-"}</col>`);
  }
  lines.push("");
  lines.push(`Current points: <col=ffffff>${fmt(Perks.points(player))}</col>`);
  sender.sendString(lines.join("<br>"), uid(C.S_STATS));
}

function drawCategories(player) {
  const sender = player.getPacketSender();
  CATEGORIES.forEach((name, index) => {
    const iconId = INFO[name]?.icon;
    if (iconId) sender.sendItemOnInterfaces(uid(C.K_ICON_START + index), iconId, 1);
  });
  sender.sendString(`Points: ${fmt(Perks.points(player))}`, uid(C.K_POINTS));
}

const perksOf = (category) => Perks.PERKS.filter((perk) => perk.category === category);

function drawPerks(player) {
  const sender = player.getPacketSender();
  const st = stateOf(player);
  const category = CATEGORIES[st.category];
  const list = perksOf(category);
  const pages = Math.max(1, Math.ceil(list.length / ROWS));
  st.page = Math.min(st.page, pages - 1);
  sender.sendString(`${category}  <col=b8ab94>- ${INFO[category]?.about ?? ""}</col>`, uid(C.P_TITLE));
  sender.sendString(`Points: ${fmt(Perks.points(player))}`, uid(C.P_POINTS));
  sender.sendString(`${st.page + 1} / ${pages}`, uid(C.P_PAGE));
  for (let row = 0; row < ROWS; row++) {
    const perk = list[st.page * ROWS + row];
    const hidden = !perk;
    for (const start of [C.P_ROW_START, C.P_NAME_START, C.P_RANK_START, C.P_COST_START, C.P_DESC_START, C.P_HIT_START]) {
      sender.sendInterfaceDisplayState(uid(start + row), hidden);
    }
    for (let dot = 0; dot < DOTS; dot++) {
      const component = uid(C.P_DOT_START + row * DOTS + dot);
      if (!perk || dot >= perk.max) {
        sender.sendInterfaceDisplayState(component, true);
        continue;
      }
      const at = Perks.level(player, perk);
      sender.sendInterfaceDisplayState(component, false);
      sender.sendInterfaceColour(component, rgb15(dot < at ? COLOR.green : dot === at ? COLOR.next : COLOR.locked));
    }
    if (!perk) continue;
    const at = Perks.level(player, perk);
    const maxed = at >= perk.max;
    sender.sendString(perk.name, uid(C.P_NAME_START + row));
    sender.sendString(`${at} / ${perk.max}`, uid(C.P_RANK_START + row));
    sender.sendString(maxed ? "<col=3c9a3c>Maxed</col>" : `Next rank: <col=ffd27a>${fmt(Perks.costOf(perk, at))} pts</col>`, uid(C.P_COST_START + row));
    sender.sendString(at > 0 ? `Now: ${Perks.describe(perk, at)}` : Perks.describe(perk, 1), uid(C.P_DESC_START + row));
  }
}

function draw(player) {
  const name = stateOf(player).screen;
  showScreen(player, name);
  if (name === "sacrifice") drawSacrifice(player);
  if (name === "categories") drawCategories(player);
  if (name === "perks") drawPerks(player);
}

function open(player, screenName = "sacrifice") {
  player.setInterfaceId(GROUP_ID);
  player.getPacketSender().sendSubInterface(MAIN_MODAL_UID, GROUP_ID, 0, {
    postScripts: [{ scriptId: 227, args: [uid(C.FRAME), "Item Sacrifice"] }],
  });
  stateOf(player).screen = screenName;
  draw(player);
}

/** Asks before taking the stacks, naming what goes and the points it gives. */
function confirm(player, stacks) {
  const total = stacks.reduce((sum, stack) => sum + stack.points, 0);
  if (total <= 0) {
    player.sendMessage("None of that is worth anything to sacrifice (only tradeable items worth 1,000 coins or more count).");
    return;
  }
  const what = stacks.length === 1 ? "this item" : `${stacks.length} item stacks`;
  api.sendMultiChatboxPrompt(player, `Sacrifice ${what} for ${fmt(total)} points?`,
    "Yes, sacrifice them.", () => {
      Perks.sacrifice(player, stacks);
      stateOf(player).offer = null;
      open(player);
    },
    "No.", () => open(player));
}

function clickSacrifice({ player }) {
  if (!isOpen(player)) return false;
  const offer = currentOffer(player);
  const stacks = offer
    ? Perks.inventoryOffer(player).filter((stack) => stack.slot === offer.slot && stack.id === offer.id)
    : Perks.inventoryOffer(player);
  if (offer && stacks.length === 0) {
    player.sendMessage("That can't be sacrificed (only tradeable items worth 1,000 coins or more count).");
    return true;
  }
  confirm(player, stacks);
  return true;
}

function rankUp(player, row) {
  const st = stateOf(player);
  const perk = perksOf(CATEGORIES[st.category])[st.page * ROWS + row];
  if (!perk) return;
  const reason = Perks.buy(player, perk);
  player.sendMessage(reason ?? `<col=ff981f>${perk.name} is now rank ${Perks.level(player, perk)}.</col>`);
  drawPerks(player);
}

/** "sacrifice:item-on" { player, slot, itemId }: an item used on the sacrifice NPC picks it. */
function itemOn({ player, slot, itemId }) {
  const item = player.getInventory().getItems()[slot];
  stateOf(player).offer = item && item.getId() === itemId ? { slot, id: itemId, amount: item.getAmount() } : null;
  open(player, "sacrifice");
}

function openCommand({ player }) {
  stateOf(player).offer = null;
  open(player);
  return true;
}

function attach(pluginApi) {
  api = pluginApi;
  pluginApi.registerCustomInterface(definition());
  pluginApi.registerCommand("sacrifice", openCommand, undefined, "Open item sacrifice");
  pluginApi.onCustomEvent("sacrifice:open", openCommand);
  pluginApi.onCustomEvent("sacrifice:item-on", itemOn);
  const guard = (fn) => (event) => {
    if (!isOpen(event.player)) return false;
    fn(event);
    return true;
  };
  pluginApi.onInterfaceActionButton([uid(C.S_SAC)], clickSacrifice);
  pluginApi.onInterfaceActionButton([uid(C.S_VIEW)], guard(({ player }) => { stateOf(player).screen = "categories"; draw(player); }));
  pluginApi.onInterfaceActionButton([uid(C.K_BACK)], guard(({ player }) => { stateOf(player).screen = "sacrifice"; draw(player); }));
  pluginApi.onInterfaceActionButton([uid(C.P_BACK)], guard(({ player }) => { stateOf(player).screen = "categories"; draw(player); }));
  const cardUids = CATEGORIES.map((_, index) => uid(C.K_HIT_START + index));
  pluginApi.onInterfaceActionButton(cardUids, guard(({ player, buttonId }) => {
    const st = stateOf(player);
    st.category = cardUids.indexOf(buttonId);
    st.page = 0;
    st.screen = "perks";
    draw(player);
  }));
  const rowUids = Array.from({ length: ROWS }, (_, row) => uid(C.P_HIT_START + row));
  pluginApi.onInterfaceActionButton(rowUids, guard(({ player, buttonId }) => rankUp(player, rowUids.indexOf(buttonId))));
  pluginApi.onInterfaceActionButton([uid(C.P_PREV)], guard(({ player }) => { const st = stateOf(player); st.page = Math.max(0, st.page - 1); drawPerks(player); }));
  pluginApi.onInterfaceActionButton([uid(C.P_NEXT)], guard(({ player }) => { stateOf(player).page += 1; drawPerks(player); }));
}

module.exports = { attach, GROUP_ID, _test: { stateOf, open, perksOf } };
