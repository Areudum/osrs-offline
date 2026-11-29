const attachSummary = require("./sidejournaldefaults/Summary.SideJournalDefaults");

function attachExplicitSummary(api) {
  // On by default (it shows the token balances); a world can still switch it off.
  const world = api.core.WorldDefinition?.readWorldConfig?.() ?? {};
  if (world.plugins?.CustomCharacterSummary !== false) attachSummary(api);
}

module.exports = {
  name: "CustomCharacterSummary",
  description: "Our own Character Summary tab for the side journal, with the token balances. On unless the world turns it off; needs SideJournalDefaults.",
  enabled: true,
  dependsOn: ["SideJournalDefaults"],
  register(api) {
    attachExplicitSummary(api);
  },
};
