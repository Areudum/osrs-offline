/**
 * Which combat styles a boss needs (Idle World, custom; data/boss-styles.json), as the Boss log shows
 * them: the Stats tab's Attack, Ranged and Magic symbols on its card, and a "What to bring" box on its page.
 */
const { skillSprite } = require("../../interface/designKit");
const DATA = require("../data/boss-styles.json");

const LOOK = { melee: ["Melee", "Attack"], ranged: ["Ranged", "Ranged"], magic: ["Magic", "Magic"] };
const SYMBOL = 17;

/** { bring, also, note } of a boss by its Boss log name (an Echo: its boss's); null when it isn't listed. */
function stylesOf(boss) {
  const entry = DATA.bosses[boss.replace(/ \(Echo\)$/, "")];
  return entry ? { bring: entry.bring, also: entry.also ?? [], note: entry.note ?? null } : null;
}

const nameOf = (style) => LOOK[style][0];
const spriteOf = (style) => skillSprite(LOOK[style][1]);
const listed = (styles) => styles.map(nameOf).join(" or ");

/** The needed styles' symbols in a card's corner, ending at `right`, standing on `bottom`. */
function drawSymbols(cell, boss, right, bottom) {
  const bring = stylesOf(boss)?.bring ?? [];
  bring.forEach((style, index) => cell.sprite(spriteOf(style), right - (bring.length - index) * (SYMBOL + 1), bottom - SYMBOL, SYMBOL, SYMBOL));
}

/** The page's box: a tile per needed style, what works instead, and the note. */
function drawBring(pen, boss) {
  const styles = stylesOf(boss);
  if (!styles) return;
  pen.card({}, (c) => {
    c.heading("What to bring", styles.bring.length > 1 ? "All of these" : null);
    if (styles.bring.length) {
      c.grid(styles.bring, { columns: 3, height: 34, gap: 4 }, (cell, style) => {
        cell.panel(0, 0, cell.width, cell.height, "done");
        cell.sprite(spriteOf(style), 7, 5, 24, 24);
        cell.text(nameOf(style), 36, 0, cell.width - 40, cell.height, { font: "bold" });
      });
    }
    // With several to bring, the note says what can stand in for which.
    if (styles.also.length && !(styles.bring.length > 1 && styles.note)) c.line(`${listed(styles.also)} ${styles.also.length > 1 ? "work" : "works"} too.`, { color: "muted", gap: 2 });
    if (styles.note) c.line(styles.note, { color: styles.bring.length ? "muted" : "text", lines: 3 });
  });
}

module.exports = { stylesOf, drawSymbols, drawBring, DATA };
