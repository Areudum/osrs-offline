/**
 * The achievements window (::achievements): the shared progress window with a tab per tier and a
 * row per achievement (unfinished first), each with its goal, a progress bar and its rewards (paid
 * automatically when done). Check now re-checks every goal.
 */
const { createProgressWindow } = require("../../interface/progressWindow");
const Tracker = require("./Tracker.Achievements");
const IdleWorld = require("../../idleworld/IdleWorld");

let api;

const GROUP_ID = 30042;
const TIERS = Tracker.DATA.tiers;
const TAB_ATTRIBUTE = "achievements:tab";

function rows(player, tier) {
  const finished = Tracker.done(player);
  const saved = player.getAttribute("achievements:counters") ?? { bosses: {} };
  saved.bosses ??= {};
  return Tracker.ALL.filter((entry) => entry.tier === tier)
    .map((entry) => {
      const [have, need] = Tracker.progress(player, entry, saved);
      const done = finished.has(entry.key);
      // The description without its "(examples ...)" tail, so it fits beside the reward box.
      const about = entry.description.replace(/\s*\([^)]*\)/g, "");
      return { name: entry.name, about, have, need, done, rewards: Tracker.rewardsOf(entry).slice(0, 3), button: null };
    })
    .sort((a, b) => Number(a.done) - Number(b.done));
}

function summary(player, tier) {
  const finished = Tracker.done(player);
  const inTier = Tracker.ALL.filter((entry) => entry.tier === tier);
  const doneHere = inTier.filter((entry) => finished.has(entry.key)).length;
  const paid = (player.getAttribute(Tracker.BONUS_ATTRIBUTE) ?? []).includes(tier);
  return `${doneHere}/${inTier.length} done  -  ${paid ? "tier bonus paid" : "finish all for a tier bonus"}`;
}

const WINDOW = createProgressWindow(GROUP_ID, {
  title: "Achievements",
  tabs: TIERS,
  footer: "Check now",
  rows,
  summary,
  onFooter(player) {
    Tracker.check(player);
  },
});

function openCommand({ player, tier }) {
  // Idle World: achievements live in Tasks (General).
  if (IdleWorld.active()) {
    api.emitCustomEvent("tasks:open", { player });
    return true;
  }
  const tab = Number.isInteger(tier) ? tier : Number(player.getAttribute(TAB_ATTRIBUTE));
  WINDOW.open(player, Number.isInteger(tab) && tab >= 0 && tab < TIERS.length ? tab : 0);
  return true;
}

function attach(pluginApi) {
  api = pluginApi;
  WINDOW.attach(api);
  api.persistAttribute(TAB_ATTRIBUTE, 0);
  api.registerCommand("achievements", openCommand, undefined, "Open your achievements");
  api.onCustomEvent("achievements:open", openCommand);
}

module.exports = { attach, rows, GROUP_ID };
