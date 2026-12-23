// Reads and clicks a design kit window (plugins/interface/designKit.js) by its words, as a player does.
const { C } = require("../../plugins/interface/designKit");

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

/**
 * What's wrong with a scene's layout: words cut short, parts the pools had no room for, words wider or
 * taller than their box, parts outside the window, and words lying over other words. An empty list is a
 * tidy window. (Words drawn on a badge lie over a picture, never over words.)
 */
function flawsOf(scene) {
  const flaws = [...(scene.cut ?? []).map((words) => `cut: ${plain(words)}`), ...[...(scene.dropped ?? [])].map(([pool, count]) => `no room in the pool: ${pool} +${count}`)];
  const texts = [];
  const view = scene.parts.get(C.VIEW)?.place;
  for (const part of scene.parts.values()) {
    const [x, y, width, height] = part.place;
    if (x < -0.5 || y < -0.5) flaws.push(`outside: ${part.kind} ${part.words ?? ""} at ${part.place}`);
    if (part.where !== "view" && (x + width > scene.width + 0.5 || y + height > scene.height + 0.5)) flaws.push(`outside: ${part.kind} ${part.words ?? ""} at ${part.place}`);
    if (part.where === "view" && view && x + width > view[2] + 0.5) flaws.push(`too wide: ${part.kind} ${part.words ?? ""} at ${part.place}`);
    if (!part.words || !part.drawn) continue;
    if (part.drawn > width + 0.5) flaws.push(`wider than its box: ${plain(part.words)}`);
    const tall = part.lines * part.line;
    if (tall > height + 4) flaws.push(`taller than its box: ${plain(part.words)} (${tall} > ${height})`);
    const left = part.align === 0 ? x : part.align === 1 ? x + (width - part.drawn) / 2 : x + width - part.drawn;
    const top = part.valign === 0 ? y : part.valign === 1 ? y + (height - tall) / 2 : y + height - tall;
    texts.push({ words: plain(part.words), where: part.where, left, top, right: left + part.drawn, bottom: top + tall });
  }
  for (let i = 0; i < texts.length; i++) for (let j = i + 1; j < texts.length; j++) {
    const [a, b] = [texts[i], texts[j]];
    if (a.where === b.where && Math.min(a.right, b.right) - Math.max(a.left, b.left) > 1 && Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) > 3) flaws.push(`"${a.words}" over "${b.words}"`);
  }
  return flaws;
}

/** An upright phone, a phone on its side, a desktop browser and the largest window. */
const SIZES = { portrait: { width: 512, height: 758 }, landscape: { width: 440, height: 334 }, desktop: { width: 552, height: 470 }, large: { width: 720, height: 640 } };

module.exports = { flawsOf, SIZES, textsOf, partOf, press, plain };
