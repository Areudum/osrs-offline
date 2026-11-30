/**
 * Milestone popups for the custom systems: the same banner at the top of the screen that the
 * collection log and Combat Achievements use (Notifications.plugin.js, "notification:show"),
 * queued one at a time, beside the chat line each system already sends. `big` adds the Combat
 * Achievement jingle, for the rarer moments (a tier or feat finished, a prestige, a mastery
 * milestone); small ones (an achievement, a task) are silent.
 *
 *   celebrate(api, player, { title: "Achievement complete", text: "Kill 100 monsters", big })
 */
const JINGLE = { id: 76, length: 4974 };
const TITLE_COLOUR = 0xffb83f;

function celebrate(api, player, { title, text, big = false, colour = TITLE_COLOUR }) {
  if (!api || player?.isPlayer?.() !== true || player.isPlayerBot?.() === true) return;
  api.emitCustomEvent("notification:show", {
    player, title, text: `<col=ffffff>${text}</col>`, colour, ...(big ? { jingle: JINGLE } : {}),
  });
}

module.exports = { celebrate, JINGLE };
