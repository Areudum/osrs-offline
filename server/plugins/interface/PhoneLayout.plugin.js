/**
 * Window sizes from the client.
 * - Phone layout (the client's Phone layout settings, game/plugins/touchhotkeys): on a phone held
 *   upright our windows can be taller than the normal 334, and the client reports the height it
 *   gives them over plugin message "phone-layout" { modalHeight }. Progress windows show more rows
 *   a page for it (progressWindow.js setModalHeight); card windows stretch on the client alone.
 * - A custom window that asks for it (its definition's `reportSize`, CustomInterfaceRuntime) says
 *   the size it was laid out at, plugin message "custom-interface:size" { groupId, width, height },
 *   passed on as the custom event of that name with the player (the Boss log lays itself out for it).
 * Not saved: the client sends them again after every login and open, and whenever they change.
 */
const { setModalHeight } = require("./progressWindow");

function receive(event) {
  if (event.channel === "custom-interface:size") return windowSize(event);
  if (event.channel !== "phone-layout") return;
  event.handled = true;
  const height = Number(event.data?.modalHeight);
  if (!Number.isFinite(height) || event.player?.isPlayer?.() !== true) return;
  setModalHeight(event.player, height);
}

let api;

function windowSize(event) {
  event.handled = true;
  const { groupId, width, height } = event.data ?? {};
  if (event.player?.isPlayer?.() !== true || ![groupId, width, height].every(Number.isFinite)) return;
  api.emitCustomEvent("custom-interface:size", { player: event.player, groupId: Number(groupId), width: Number(width), height: Number(height) });
}

module.exports = {
  name: "PhoneLayout",
  description: "Window sizes from the client: taller custom windows on a phone held upright, and the size a custom window was laid out at.",
  register(pluginApi) {
    api = pluginApi;
    pluginApi.onCustomEvent("network:plugin-message", receive);
  },
  _test: { receive },
};
