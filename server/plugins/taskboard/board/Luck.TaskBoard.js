/**
 * The luck stat (::luck): every drop-rate boost the player has, from every system, in one list.
 * Plugins that boost drops answer "luck:report" { player, sources } by pushing
 * { name, percent, when }; boosts that apply to all drops add up to the headline number.
 */
const ALL = "all drops";

/** The sources and the total of the ones that apply to every drop. */
function luckOf(api, player) {
  const request = { player, sources: [] };
  api.emitCustomEvent("luck:report", request);
  const total = request.sources.filter((source) => source.when === ALL).reduce((sum, source) => sum + source.percent, 0);
  return { total, sources: request.sources };
}

function attach(api) {
  api.registerCommand("luck", ({ player }) => {
    const { total, sources } = luckOf(api, player);
    player.sendMessage(`<col=ff981f>Luck: +${total}% drop rate on all drops.</col>`);
    if (sources.length === 0) player.sendMessage("No drop-rate boosts yet: talents, sacrifice perks and boss mastery all add to it.");
    for (const source of sources) player.sendMessage(`  ${source.name}: +${source.percent}% (${source.when})`);
    return true;
  }, undefined, "Show your drop-rate boosts");
}

module.exports = { attach, luckOf, ALL };
