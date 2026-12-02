/**
 * Phone layout (the client's Phone layout settings, game/plugins/touchhotkeys): on a phone held
 * upright our windows can be taller than the normal 334, and the client reports the height it
 * gives them over plugin message "phone-layout" { modalHeight }. Progress windows show more rows
 * a page for it (progressWindow.js setModalHeight); card windows stretch on the client alone.
 * Not saved: the client sends it again after every login and whenever it changes.
 */
const { setModalHeight } = require("./progressWindow");

function receive(event) {
  if (event.channel !== "phone-layout") return;
  event.handled = true;
  const height = Number(event.data?.modalHeight);
  if (!Number.isFinite(height) || event.player?.isPlayer?.() !== true) return;
  setModalHeight(event.player, height);
}

module.exports = {
  name: "PhoneLayout",
  description: "Taller custom windows on a phone held upright: takes the window height the client reports.",
  register(api) {
    api.onCustomEvent("network:plugin-message", receive);
  },
  _test: { receive },
};
