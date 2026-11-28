/**
 * Auto-repeat (custom, not OSRS): one click keeps a one-shot skilling action going, as gathering
 * skills already do. Pickpocketing carries on (waiting out a stun after a failure) and stall
 * thieving carries on while you stand by the stall, until you click elsewhere, your inventory
 * fills or the target can't be reached. Coin pouches no longer stop a run at 28. ::autorepeat turns it off and on.
 */
const ATTRIBUTE = "autorepeat:off";
const POUCH_LIMIT = 100000; // OSRS stops pickpocketing at 28 unopened coin pouches

const isRealPlayer = (player) => player?.isPlayer?.() === true && player.isPlayerBot?.() !== true;
const enabled = (player) => player.getAttribute(ATTRIBUTE) !== true;

/** "thieving:done": another go of the same pickpocket or stall theft. */
function again(done) {
  if (isRealPlayer(done.player) && enabled(done.player)) done.again = true;
}

/** "thieving:pickpocket-target": coin pouches don't stop a long run; open them all when you're done. */
function pouches(request) {
  if (isRealPlayer(request.player) && enabled(request.player)) request.pouchLimit = Math.max(request.pouchLimit ?? 0, POUCH_LIMIT);
}

function toggle({ player }) {
  const off = enabled(player);
  player.setAttribute(ATTRIBUTE, off);
  player.sendMessage(off ? "Auto-repeat is off: thieving is one click per attempt." : "Auto-repeat is on: one click keeps thieving going.");
  return true;
}

module.exports = {
  name: "AutoRepeat",
  description: "One click keeps pickpocketing and stall thieving going (::autorepeat to toggle).",
  register(api) {
    api.persistAttribute(ATTRIBUTE, false);
    api.onCustomEvent("thieving:done", again);
    api.onCustomEvent("thieving:pickpocket-target", pouches);
    api.registerCommand("autorepeat", toggle, undefined, "Turn auto-repeat for thieving on or off");
  },
};
