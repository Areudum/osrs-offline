// Reads and clicks a design kit window (plugins/interface/designKit.js) by its words, as a player does.
const plain = (words) => String(words ?? "").replace(/<br>/g, " ").replace(/<[^>]*>/g, "");

/** Every text the window shows a player, in order, without its colours. */
const textsOf = (kit, player) => [...kit.sceneOf(player).parts.values()].filter((part) => part.words).map((part) => plain(part.words));
/** The text a button (or any words) matches: its part, or undefined. */
const partOf = (kit, player, match) => [...kit.sceneOf(player).parts.values()].find((part) => part.words && match.test(plain(part.words)));

/** Clicks what lies on top at the first words matching `match` that are a button. */
function press(kit, player, match, opId = 1) {
  const scene = kit.sceneOf(player);
  const found = [...scene.parts.values()].filter((part) => part.words && match.test(plain(part.words)));
  if (!found.length) throw new Error(`Nothing says ${match} in ${JSON.stringify(textsOf(kit, player))}`);
  for (const words of found) {
    const x = words.place[0] + words.place[2] / 2;
    const y = words.place[1] + words.place[3] / 2;
    const under = [...scene.parts].filter(([component, part]) => scene.clicks.has(component) && part.where === words.where
      && x >= part.place[0] && x <= part.place[0] + part.place[2] && y >= part.place[1] && y <= part.place[1] + part.place[3]);
    // The pools fill in the order things are drawn, so the last one on the spot is on top.
    if (under.length) return kit.click({ player, buttonId: kit.uid(under.at(-1)[0]), opId });
  }
  throw new Error(`${match} isn't a button`);
}

module.exports = { textsOf, partOf, press, plain };
