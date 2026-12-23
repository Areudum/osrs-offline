const { COLOR, FONT, FRAME_PARTS, SCROLLBAR_WIDTH, componentNames, createPanel, tint } = require("./designKit");

const GROUP_ID = 30004;
// Rows are a recycled pool, so it has to cover the tallest list the window can give.
const ROW_COUNT = 30;
const ROW_HEIGHT = 38;
const COMPONENT = componentNames(FRAME_PARTS, `SEARCH_EDGE SEARCH_BOX SEARCH_INPUT STATUS DATA LIST_VIEW LIST_SCROLLBAR ROW_BACKGROUND_START*${ROW_COUNT} ROW_START*${ROW_COUNT}`);
const uid = (component) => (GROUP_ID << 16) | component;
let pluginApi;

function build(parts) {
  parts.framed([COMPONENT.SEARCH_EDGE, COMPONENT.SEARCH_BOX], undefined, "card", { actions: ["Search"], flags: 2 });
  parts.text(COMPONENT.SEARCH_INPUT, undefined, { actions: ["Search"], flags: 2 });
  parts.text(COMPONENT.STATUS, undefined, { fontId: FONT.small.id, textColor: COLOR.muted, xTextAlignment: 2 });
  parts.hidden(COMPONENT.DATA);
  const list = parts.layer(COMPONENT.LIST_VIEW);
  parts.layer(COMPONENT.LIST_SCROLLBAR, undefined, { noClickThrough: true });
  const tall = { rawHeight: ROW_HEIGHT - 3, height: ROW_HEIGHT - 3 };
  for (let row = 0; row < ROW_COUNT; row++) {
    parts.box(COMPONENT.ROW_BACKGROUND_START + row, list, { widthMode: 1, ...tall });
    // A long line wraps onto a second one.
    parts.text(COMPONENT.ROW_START + row, list, { rawX: 10, rawWidth: 20, widthMode: 1, ...tall, lineHeight: 15 });
  }
  return {
    search: {
      inputComponent: COMPONENT.SEARCH_INPUT, backgroundComponent: COMPONENT.SEARCH_BOX,
      dataComponent: COMPONENT.DATA, maxLength: 60, placeholder: tint("muted", "Search..."),
      caret: "|", textTemplate: "%s", focusColor: COLOR.on, blurColor: COLOR.card,
    },
    list: {
      viewComponent: COMPONENT.LIST_VIEW, scrollbarComponent: COMPONENT.LIST_SCROLLBAR,
      slotCount: ROW_COUNT, columns: 1, rowHeight: ROW_HEIGHT, iconStart: COMPONENT.ROW_START,
      backgroundStart: COMPONENT.ROW_BACKGROUND_START, itemLabel: "%name", headerLabel: tint("orange", "%name"), textOnly: true,
    },
    status: { component: COMPONENT.STATUS, matches: "%total commands", empty: "Nothing found" },
  };
}

const PANEL = createPanel({
  groupId: GROUP_ID, title: "Commands", components: COMPONENT, desktop: { maxWidth: 600, maxHeight: 600 }, build,
  place(put, { x, y, inner, bottom }) {
    put.framed([COMPONENT.SEARCH_EDGE, COMPONENT.SEARCH_BOX], x, y, inner, 32);
    put(COMPONENT.SEARCH_INPUT, x + 10, y, inner - 140, 32);
    put(COMPONENT.STATUS, x + inner - 126, y, 116, 32);
    put(COMPONENT.LIST_VIEW, x, y + 38, inner - SCROLLBAR_WIDTH - 2, bottom - y - 38);
    put(COMPONENT.LIST_SCROLLBAR, x + inner - SCROLLBAR_WIDTH + 2, y + 38, SCROLLBAR_WIDTH, bottom - y - 38);
  },
});

/** Stands in for a player with no rank: only commands open to everyone pass its rights check. */
const ANY_PLAYER = { getRights: () => ({ getId: () => 0 }) };

function openCommands({ player, parts = [] }) {
  const sender = player.getPacketSender();
  // Everyday commands first (the ones any player may run), then the admin and testing tools a
  // world owner also has, under their own heading, so the list doesn't open on debug commands.
  const everyone = new Set(pluginApi.getRegisteredCommands(ANY_PLAYER).map(({ command }) => command));
  const all = pluginApi.getRegisteredCommands(player);
  const line = ({ command, description }) => `::${command}${description ? ` - ${description}` : ""}`;
  const everyday = all.filter(({ command }) => everyone.has(command)).map(line);
  const tools = all.filter(({ command }) => !everyone.has(command)).map(line);
  const names = tools.length
    ? [{ name: "Commands", header: true }, ...everyday.map((name) => ({ name })), { name: "Admin and testing tools", header: true }, ...tools.map((name) => ({ name }))]
    : everyday.map((name) => ({ name }));
  const rows = names.map((row, index) => ({ id: index + 1, ...row }));
  PANEL.open(player);
  sender.sendString(JSON.stringify(rows), uid(COMPONENT.DATA));
  sender.sendString(parts.slice(1).join(" ").slice(0, 60), uid(COMPONENT.SEARCH_INPUT));
  return true;
}

module.exports = {
  name: "Commands",
  description: "A searchable in-game list of the commands available to the player, opened with ::commands.",
  register(api) {
    pluginApi = api;
    PANEL.attach(api);
    api.registerCommand("commands", openCommands, undefined, "Search available commands (Ctrl+/, optional search text)");
    api.onCustomEvent("commands:open", openCommands);
  },
  _test: { GROUP_ID, COMPONENT, PANEL, uid },
};
