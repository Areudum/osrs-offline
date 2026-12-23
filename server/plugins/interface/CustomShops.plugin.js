const fs = require("fs");
const path = require("path");
const { GameConstants } = require("../../src/main/typescript/elvarg/game/GameConstants");
const { ShopDefinition } = require("../../src/main/typescript/elvarg/game/definition/ShopDefinition");
const { Wilderness } = require("../../src/main/typescript/elvarg/game/content/wilderness/Wilderness");
const { ShopManager } = require("../../src/main/typescript/elvarg/game/model/container/shop/ShopManager");
const { FLAG_OP1, TYPE_GRAPHIC, TYPE_RECTANGLE, TYPE_TEXT, createWidgetGroup } = require("./widgetGroup");
const { COLOR, FONT, SCROLLBAR, SCROLLBAR_WIDTH, fit, tint } = require("./designKit");

const GROUP_ID = 30009;
const OVERLAY_HOST_UID = (161 << 16) | 34;
const LEFT_ROW_COUNT = 32;
const BUY_NOTED_ATTRIBUTE = "custom-shops:buy-noted";
// Widgets draw in component order.
const COMPONENT = {
  ROOT: 0, LEFT_EDGE: 1, LEFT_PANEL: 2, SHOP_CONTAINER: 3, TOGGLE_EDGE: 4, TOGGLE_BACK: 5, NOTED_TOGGLE: 6,
  LEFT_TITLE: 7, LEFT_VIEW: 8, LEFT_SCROLLBAR: 9, GEOMETRY: 10, CONTENT_HEIGHT: 11,
  LEFT_BACKGROUND_START: 20, LEFT_ICON_START: 60, LEFT_LABEL_START: 100,
};
/** The shop itself (the game's own window), and the list of shops beside or above it. */
const SHOP = { width: 488, height: 300, margin: 20 }; // the game's window hangs `margin` px under its container's top
const SIDE = { width: 184, gap: 4 };
const ABOVE = { height: 210 };
const SIDE_BY_SIDE = { width: SIDE.width + SIDE.gap + SHOP.width, height: SHOP.height + SHOP.margin };
const ROW_HEIGHT = 32;
const uid = (component) => (GROUP_ID << 16) | component;
const LEFT_ROW_UIDS = Array.from({ length: LEFT_ROW_COUNT }, (_, row) => uid(COMPONENT.LEFT_LABEL_START + row));
const sizes = new WeakMap(); // player -> { width, height } the client gave the window
const selectedShopIds = new WeakMap();

let CombatFactory;
let ItemDefinition;

function customShops() {
  const file = path.join(GameConstants.DEFINITIONS_DIRECTORY, "custom-shops.json");
  const raw = JSON.parse(fs.readFileSync(file, "utf8"));
  if (!Array.isArray(raw)) return [];
  return raw
    .map((entry) => {
      const definition = ShopDefinition.forId(Number(entry?.id));
      return definition ? { definition, iconItemId: Number.isInteger(entry?.icon) ? entry.icon : -1 } : null;
    })
    .filter(Boolean);
}

function selectedShop(player, shops) {
  const selected = shops.find(({ definition }) => definition.getId() === selectedShopIds.get(player));
  if (selected) return selected;
  const first = shops[0];
  if (first) selectedShopIds.set(player, first.definition.getId());
  return first;
}

function canUseShops(player) {
  if (Wilderness.isIn(player)) {
    player.sendMessage("You cannot open shops in the Wilderness.");
    return false;
  }
  if (CombatFactory.inCombat(player)) {
    player.sendMessage("You cannot open shops while in combat.");
    return false;
  }
  if (player.busy() && player.getInterfaceId() !== ShopManager.MAIN_INTERFACE_ID) {
    player.sendMessage("You cannot open shops while busy.");
    return false;
  }
  return true;
}

function buildInterface() {
  const { widgets, add } = createWidgetGroup(GROUP_ID);
  // As large as its place on the screen; `layOut` sends where the parts go in it.
  const root = add(COMPONENT.ROOT, -1, { rawWidth: 0, rawHeight: 0, widthMode: 1, heightMode: 1, width: SIDE_BY_SIDE.width, height: SIDE_BY_SIDE.height, xPositionMode: 1, yPositionMode: 1, fitToViewport: true });
  const nowhere = { rawX: 0, rawY: 0, rawWidth: 0, rawHeight: 0, width: 0, height: 0 };
  const box = (component, color, more = {}) => add(component, root, { type: TYPE_RECTANGLE, ...nowhere, filled: true, color, opacity: 0, ...more });
  const text = { type: TYPE_TEXT, ...nowhere, text: "", fontId: FONT.body.id, textColor: COLOR.text, textShadowed: true, yTextAlignment: 1 };
  box(COMPONENT.LEFT_EDGE, COLOR.border);
  box(COMPONENT.LEFT_PANEL, COLOR.face, { noClickThrough: true });
  add(COMPONENT.SHOP_CONTAINER, root, { ...nowhere });
  box(COMPONENT.TOGGLE_EDGE, COLOR.buttonLine);
  box(COMPONENT.TOGGLE_BACK, COLOR.button);
  add(COMPONENT.NOTED_TOGGLE, root, { ...text, xTextAlignment: 1, actions: ["Toggle"], flags: FLAG_OP1 });
  add(COMPONENT.LEFT_TITLE, root, { ...text, text: "Shops", fontId: FONT.bold.id, textColor: COLOR.orange, xTextAlignment: 1 });
  const list = add(COMPONENT.LEFT_VIEW, root, { ...nowhere });
  add(COMPONENT.LEFT_SCROLLBAR, root, { ...nowhere, noClickThrough: true });
  for (const component of [COMPONENT.GEOMETRY, COMPONENT.CONTENT_HEIGHT]) add(component, root, { type: TYPE_TEXT, hidden: true, isHidden: true });
  for (let row = 0; row < LEFT_ROW_COUNT; row++) {
    add(COMPONENT.LEFT_BACKGROUND_START + row, list, { type: TYPE_RECTANGLE, ...nowhere, filled: true, color: COLOR.card, mouseOverColor: COLOR.on, opacity: 0 });
    add(COMPONENT.LEFT_ICON_START + row, list, { type: TYPE_GRAPHIC, ...nowhere, itemQuantityMode: 0 });
    add(COMPONENT.LEFT_LABEL_START + row, list, { ...text, actions: ["Select"], flags: FLAG_OP1 });
  }
  return {
    groupId: GROUP_ID, widgets, reportSize: true, geometryComponent: COMPONENT.GEOMETRY, scrollbarStyle: SCROLLBAR,
    scroll: [{ viewComponent: COMPONENT.LEFT_VIEW, scrollbarComponent: COMPONENT.LEFT_SCROLLBAR, contentHeightComponent: COMPONENT.CONTENT_HEIGHT, contentHeight: 0 }],
  };
}

/** Where the parts go: the list beside the shop, or above it in two columns on an upright phone. */
function placesOf(size, count, selectedRow) {
  const { width, height } = size;
  const places = [];
  const put = (component, x, y, w, h, ...look) => places.push([component, ...[x, y, w, h].map(Math.round), ...look]);
  const stacked = width < SIDE_BY_SIDE.width && height >= SHOP.height + ABOVE.height;
  let area = size;
  if (!stacked && width < SIDE_BY_SIDE.width) {
    // The classic fixed frame: the client scales the whole window down to it (fitToViewport).
    area = SIDE_BY_SIDE;
    put(COMPONENT.ROOT, (width - area.width) / 2, (height - area.height) / 2, area.width, area.height);
  }
  const total = stacked ? { width: SHOP.width, height: ABOVE.height + SIDE.gap + SHOP.height } : SIDE_BY_SIDE;
  const left = Math.max(0, Math.floor((area.width - total.width) / 2));
  // On a phone at the top, clear of the buttons over the game's lower half.
  const top = stacked ? 6 : Math.max(0, Math.floor((area.height - total.height) / 2));
  const panel = stacked ? { x: left, y: top, width: SHOP.width, height: ABOVE.height } : { x: left, y: top + SHOP.margin, width: SIDE.width, height: SHOP.height };
  put(COMPONENT.SHOP_CONTAINER, stacked ? left : left + SIDE.width + SIDE.gap, (stacked ? top + ABOVE.height + SIDE.gap - SHOP.margin : top), SHOP.width, SHOP.height + SHOP.margin);
  put(COMPONENT.LEFT_EDGE, panel.x, panel.y, panel.width, panel.height);
  put(COMPONENT.LEFT_PANEL, panel.x + 3, panel.y + 3, panel.width - 6, panel.height - 6);
  const inner = { x: panel.x + 10, width: panel.width - 20 };
  const toggle = stacked ? { x: inner.x + inner.width - 130, y: panel.y + 7, width: 130 } : { x: inner.x, y: panel.y + panel.height - 38, width: inner.width };
  put(COMPONENT.LEFT_TITLE, stacked ? inner.x + 130 : inner.x, panel.y + 7, stacked ? inner.width - 260 : inner.width, 28);
  put(COMPONENT.TOGGLE_EDGE, toggle.x, toggle.y, toggle.width, 28);
  put(COMPONENT.TOGGLE_BACK, toggle.x + 1, toggle.y + 1, toggle.width - 2, 26);
  put(COMPONENT.NOTED_TOGGLE, toggle.x, toggle.y, toggle.width, 28);
  const view = { y: panel.y + 41, width: inner.width - SCROLLBAR_WIDTH - 2, height: panel.height - (stacked ? 51 : 85) };
  put(COMPONENT.LEFT_VIEW, inner.x, view.y, view.width, view.height);
  put(COMPONENT.LEFT_SCROLLBAR, inner.x + inner.width - SCROLLBAR_WIDTH + 2, view.y, SCROLLBAR_WIDTH, view.height);
  const columns = stacked ? 2 : 1;
  const wide = (view.width - (columns - 1) * 4) / columns;
  for (let row = 0; row < count; row++) {
    const x = (row % columns) * (wide + 4);
    const y = Math.floor(row / columns) * ROW_HEIGHT;
    put(COMPONENT.LEFT_BACKGROUND_START + row, x, y, wide, ROW_HEIGHT - 3, row === selectedRow ? COLOR.tabOn : COLOR.card);
    put(COMPONENT.LEFT_ICON_START + row, x + 5, y + 2, 28, 25);
    put(COMPONENT.LEFT_LABEL_START + row, x + 38, y, wide - 40, ROW_HEIGHT - 3, row === selectedRow ? COLOR.tabOnText : COLOR.text);
  }
  return { places, contentHeight: Math.ceil(count / columns) * ROW_HEIGHT };
}

const INTERFACE_DEFINITION = buildInterface();

function render(player, shops = customShops()) {
  const shop = selectedShop(player, shops);
  const sender = player.getPacketSender();
  renderNotedToggle(player);

  for (let row = 0; row < LEFT_ROW_COUNT; row++) {
    const entry = shops[row];
    const hidden = !entry;
    sender
      .sendString(entry ? fit(entry.definition.getName(), 126) : "", uid(COMPONENT.LEFT_LABEL_START + row))
      .sendInterfaceDisplayState(uid(COMPONENT.LEFT_BACKGROUND_START + row), hidden)
      .sendInterfaceDisplayState(uid(COMPONENT.LEFT_ICON_START + row), hidden)
      .sendInterfaceDisplayState(uid(COMPONENT.LEFT_LABEL_START + row), hidden);
    if (entry) sender.sendItemOnInterface(uid(COMPONENT.LEFT_ICON_START + row), entry.iconItemId, 0, 1);
  }
  layOut(player, shops, shop);
}

function layOut(player, shops = customShops(), shop = selectedShop(player, shops)) {
  const { places, contentHeight } = placesOf(sizes.get(player) ?? SIDE_BY_SIDE, Math.min(shops.length, LEFT_ROW_COUNT), shops.indexOf(shop));
  player.getPacketSender()
    .sendString(places.map((place) => place.join(",")).join(";"), uid(COMPONENT.GEOMETRY))
    .sendString(String(contentHeight), uid(COMPONENT.CONTENT_HEIGHT));
}

/** "custom-interface:size": the client says how much room the window has. */
function resized({ player, groupId, width, height }) {
  if (groupId !== GROUP_ID || !player) return;
  const size = { width: Math.round(Number(width) || 0), height: Math.round(Number(height) || 0) };
  // Its own size, set for the fixed frame.
  if (!size.width || !size.height || (size.width === SIDE_BY_SIDE.width && size.height === SIDE_BY_SIDE.height)) return;
  sizes.set(player, size);
  layOut(player);
}

function open(player, shop = selectedShop(player, customShops())) {
  if (!shop) {
    player.sendMessage("No custom shops are available.");
    return;
  }
  selectedShopIds.set(player, shop.definition.getId());
  player.getPacketSender().sendSubInterface(OVERLAY_HOST_UID, GROUP_ID, 0);
  if (ShopManager.open(player, shop.definition.getId(), true, uid(COMPONENT.SHOP_CONTAINER))) {
    render(player, customShops());
  }
}

function selectShop(player, row) {
  if (player.getInterfaceId() !== ShopManager.MAIN_INTERFACE_ID || !canUseShops(player)) return true;
  const shop = customShops()[row];
  if (shop) open(player, shop);
  return true;
}

function renderNotedToggle(player) {
  const noted = player.getAttribute(BUY_NOTED_ATTRIBUTE) === true;
  player.getPacketSender().sendString(`Buy noted: ${tint(noted ? "lime" : "muted", noted ? "On" : "Off")}`, uid(COMPONENT.NOTED_TOGGLE));
}

function toggleNoted({ player }) {
  if (player.getInterfaceId() !== ShopManager.MAIN_INTERFACE_ID || !selectedShopIds.has(player) || !canUseShops(player)) return;
  player.setAttribute(BUY_NOTED_ATTRIBUTE, player.getAttribute(BUY_NOTED_ATTRIBUTE) !== true);
  renderNotedToggle(player);
}

function deliverNoted(request) {
  if (request.player.getAttribute(BUY_NOTED_ATTRIBUTE) !== true ||
      selectedShopIds.get(request.player) !== request.shopId || request.deliverId !== request.itemId) return;
  const definition = ItemDefinition.forId(request.deliverId);
  if (definition.isStackable()) return;
  const noteId = definition.getNoteId();
  if (!Number.isInteger(noteId) || noteId <= 0) return;
  const note = ItemDefinition.forId(noteId);
  if (note.isNoted() && note.unNote() === request.deliverId) request.deliverId = noteId;
}

function openShops({ player }) {
  if (canUseShops(player)) open(player);
  return true;
}

function selectShopButton({ player, buttonId }) {
  return selectShop(player, LEFT_ROW_UIDS.indexOf(buttonId));
}

function initialize(api) {
  CombatFactory = api.getCombatFactory();
  ItemDefinition = api.core.ItemDefinition;
}

module.exports = {
  name: "CustomShops",
  description: "A ::shops interface for browsing this server's custom shops, loaded from custom-shops.json.",
  register(api) {
    api.onServerStartup(initialize.bind(null, api));
    api.persistAttribute(BUY_NOTED_ATTRIBUTE, false);
    api.registerCustomInterface(INTERFACE_DEFINITION);
    api.registerCommand("shops", openShops, undefined, "Browse custom shops");
    api.onInterfaceActionButton(LEFT_ROW_UIDS, selectShopButton);
    api.onInterfaceActionButton(uid(COMPONENT.NOTED_TOGGLE), toggleNoted);
    api.onCustomEvent("custom-interface:size", resized);
    api.onCustomEvent("shop:delivery", deliverNoted);
  },
  _test: { placesOf },
};
